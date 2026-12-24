import { createWriteStream } from 'node:fs'
import { mkdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { app } from 'electron'
import type { Download, DownloadRequest } from '@shared/types'
import { getChannel } from '@main/db/repo/catalog'
import * as repo from '@main/db/repo/downloads'
import { getSettings } from '@main/db/repo/settings'
import { sanitize } from '@shared/filename'
import { getEpisode } from '@main/db/repo/vod'
import { buildHeaders } from '@main/util/http'
import { createLogger, errorMessage } from '@main/util/logger'
import { resolveProviderStream } from './resolve'
import { connections } from './connections'
import { awake } from '@main/util/awake'

const log = createLogger('downloader')

export type DownloadListener = (download: Download) => void
export type DownloadRemovedListener = (id: number) => void

/** Progress is written to the UI at most this often, not per chunk. */
const PROGRESS_INTERVAL_MS = 700

/** Rows are persisted less often than the UI updates, to spare the disk. */
const PERSIST_INTERVAL_MS = 4000

/**
 * How long a transfer may receive nothing before it is given up on.
 *
 * A gap rather than a total, because a download is legitimately long: a film
 * on a slow line is an hour, and no total that allows for that would ever
 * catch a provider that simply stopped. Two minutes is generous for a server
 * that is still there — and the partial file is kept, so resuming picks up
 * from where it stopped rather than starting again.
 */
const STALL_MS = 120_000

interface ActiveJob {
  id: number
  controller: AbortController
  filePath: string
  /** Set when the user paused, so an aborted request is not reported as failure. */
  paused: boolean
  /** Set when the user cancelled, so the partial file is deleted. */
  cancelled: boolean
  /** Gives this transfer's provider connection back. See `./connections`. */
  release: () => void
}

/**
 * Downloads VOD titles for offline viewing.
 *
 * Unlike recording, this does not go through ffmpeg: a VOD item is already a
 * finished file on the provider's server, so a plain HTTP transfer produces a
 * byte-identical copy, costs no CPU, and — because providers support range
 * requests — can resume after a pause, a crash or a lost connection.
 */
class Downloader {
  private readonly jobs = new Map<number, ActiveJob>()
  private listener: DownloadListener | null = null
  private removedListener: DownloadRemovedListener | null = null
  private draining = false

  onChange(listener: DownloadListener): void {
    this.listener = listener
  }

  onRemoved(listener: DownloadRemovedListener): void {
    this.removedListener = listener
  }

  private emitRemoved(id: number): void {
    if (this.removedListener) this.removedListener(id)
  }

  private emit(download: Download | null, speed?: number): void {
    if (download && this.listener) this.listener(speed === undefined ? download : { ...download, speed })
  }

  async outputDirectory(): Promise<string> {
    const configured = getSettings().downloadsPath
    const directory = configured ?? join(app.getPath('videos'), 'LiberCast', 'Downloads')
    await mkdir(directory, { recursive: true })
    return directory
  }

  /** Adds to the queue. The runner starts it when a slot frees up. */
  enqueue(request: DownloadRequest): Download {
    const channel = getChannel(request.channelId)
    if (!channel) throw new Error('Title not found')

    const download = repo.createDownload({
      itemType: request.itemType,
      itemId: request.itemId,
      channelId: channel.id,
      playlistId: channel.playlistId,
      title: request.title,
      subtitle: request.subtitle ?? null,
      posterUrl: request.posterUrl ?? channel.logoUrl
    })

    this.emit(download)
    void this.drain()
    return download
  }

  pause(id: number): Download | null {
    const job = this.jobs.get(id)
    if (job) {
      job.paused = true
      job.controller.abort()
      return repo.getDownload(id)
    }

    // Queued but not started yet.
    const updated = repo.updateDownload(id, { status: 'paused' })
    this.emit(updated)
    return updated
  }

  resume(id: number): Download | null {
    const updated = repo.updateDownload(id, { status: 'queued', error: null })
    this.emit(updated)
    void this.drain()
    return updated
  }

  /**
   * Abandons a download and takes the row with it.
   *
   * Cancelling used to leave the row behind at status `cancelled`, which was
   * a tombstone and nothing else: the partial file had already been deleted
   * and the byte count zeroed, so there was nothing to resume from, and the
   * list gave a cancelled row no button but the one that deletes it. Every
   * cancel left a line for the user to tidy up by hand, and the only thing
   * the line recorded was that they had changed their mind.
   *
   * Pausing is what keeps a row and a partial file. Cancelling means it should
   * not have started, so the whole thing goes — which is also what makes the
   * second press of the same button, half a second later, do what it looks
   * like it does.
   */
  cancel(id: number): Download | null {
    const job = this.jobs.get(id)
    if (job) {
      // The transfer tears itself down in `run`'s catch, which removes the row
      // once the file handle is closed — deleting it from under a writer would
      // leave the file behind on Windows.
      job.cancelled = true
      job.controller.abort()
      return repo.getDownload(id)
    }

    const download = repo.getDownload(id)
    if (download?.filePath) void rm(download.filePath, { force: true })

    repo.removeDownload(id)
    this.emitRemoved(id)
    return null
  }

  async remove(id: number, deleteFile: boolean): Promise<void> {
    const download = repo.getDownload(id)
    if (this.jobs.has(id)) this.cancel(id)
    if (deleteFile && download?.filePath) await rm(download.filePath, { force: true })
    repo.removeDownload(id)
  }

  stopAll(): void {
    for (const job of this.jobs.values()) {
      job.paused = true
      job.controller.abort()
    }
  }

  /** Recovers rows a crash left mid-flight, then starts anything queued. */
  start(): void {
    const recovered = repo.reconcileOnStartup()
    if (recovered > 0) log.info(`${recovered} download(s) paused after an unclean shutdown`)
    void this.drain()
  }

  /**
   * Starts queued downloads until the concurrency limit is reached.
   *
   * The limit defaults to one on purpose: a download holds a provider
   * connection, and most Xtream accounts allow very few, so a parallel download
   * would stop the user watching anything.
   */
  private async drain(): Promise<void> {
    if (this.draining) return
    this.draining = true

    try {
      const limit = Math.max(1, getSettings().maxConcurrentDownloads)
      let slots = limit - this.jobs.size
      if (slots <= 0) return

      for (const download of repo.nextQueued(slots)) {
        if (this.jobs.has(download.id)) continue

        /*
         * Claimed here, before anything can yield.
         *
         * `run` is launched without awaiting and does several awaits of its
         * own — resolving the provider stream, finding the output folder,
         * measuring a partial file — before it registers itself. The row
         * stayed `queued` for all of that, and `this.jobs` stayed empty, so a
         * second pass through here would pick the same download up again:
         * two writers on one file, and more provider connections than the
         * limit allows, which on a two-connection account means the user
         * cannot watch anything.
         *
         * A placeholder in the map closes that window. `run` replaces it with
         * the real job once it has something to abort.
         */
        this.jobs.set(download.id, {
          id: download.id,
          controller: new AbortController(),
          filePath: download.filePath ?? '',
          paused: false,
          cancelled: false,
          // Counted from the moment the slot is claimed, not from the moment
          // bytes start moving: resolving the provider URL is itself a request
          // to the same account, and it is the slowest part.
          release: connections.hold(download.playlistId, 'download', download.title)
        })

        slots -= 1
        void this.run(download)
        if (slots <= 0) break
      }
    } finally {
      this.draining = false
    }
  }

  private async run(download: Download): Promise<void> {
    /*
     * The placeholder `drain` left is the job — it is filled in, not replaced.
     *
     * It used to be replaced with a freshly built object, and the flags went
     * with it. `pause` and `cancel` find the job by id and set `paused` or
     * `cancelled` on whatever is in the map at that moment, so a user who
     * pressed cancel during the first second — while the provider was being
     * asked for a URL, which is the slowest part — set it on an object this
     * function was about to throw away. The download carried on to the end,
     * and the row said cancelled.
     *
     * The controller goes the same way. `drain` made one so `cancel` would
     * have something to abort; aborting it did nothing, because the request
     * was made with a different one.
     */
    const job = this.jobs.get(download.id)
    if (!job) return
    const controller = job.controller
    const mayNowSleep = awake.hold(`downloading ${download.title}`)

    let filePath = download.filePath
    let startAt: number

    try {
      // 'download', not 'play': a download queued while unlocked finishes
      // even if the lock re-engages partway through. Playing the file back
      // goes through the check.
      const provider = await resolveProviderStream(
        download.itemType === 'episode'
          ? { type: 'episode', id: download.itemId }
          : { type: 'channel', id: download.itemId },
        'download'
      )

      if (!filePath) {
        const directory = await this.outputDirectory()
        filePath = join(directory, fileNameFor(download, provider.url))
      }

      // A partial file from an earlier attempt is the resume point.
      startAt = await sizeOf(filePath)

      // Whoever asked to stop while this was being worked out has already set
      // their flag on `job`; honour it rather than starting the transfer.
      if (job.cancelled || job.paused) throw new Error('Stopped before it began')

      job.filePath = filePath

      this.emit(
        repo.updateDownload(download.id, {
          status: 'downloading',
          filePath,
          error: null,
          bytesDone: startAt
        })
      )

      const headers = buildHeaders({ userAgent: provider.userAgent, referrer: provider.referrer })
      if (startAt > 0) headers['Range'] = `bytes=${startAt}-`

      const response = await fetch(provider.url, { headers, signal: controller.signal })

      if (!response.ok) throw new Error(`Provider returned HTTP ${response.status}`)
      if (!response.body) throw new Error('Provider sent an empty response')

      // 206 means the range was honoured. A 200 in reply to a range request
      // means the server ignored it and is resending from the start, so the
      // partial file has to be discarded rather than appended to.
      const resumed = startAt > 0 && response.status === 206
      if (startAt > 0 && !resumed) {
        log.warn(`provider ignored the range request for download ${download.id}; restarting`)
        startAt = 0
      }

      const contentLength = Number(response.headers.get('content-length') ?? '0')
      const total = Number.isFinite(contentLength) && contentLength > 0 ? contentLength + startAt : 0
      if (total > 0) repo.updateDownload(download.id, { bytesTotal: total })

      await this.transfer(job, response.body, startAt, total)

      const finalSize = await sizeOf(filePath)
      this.emit(
        repo.updateDownload(download.id, {
          status: 'completed',
          bytesDone: finalSize,
          bytesTotal: finalSize,
          finishedAt: Date.now()
        })
      )
      log.info(`download ${download.id} completed, ${(finalSize / 1_048_576).toFixed(1)} MB`)
    } catch (error) {
      // `job` is the same object throughout now, so a flag set at any point —
      // including before the transfer started — is still here.
      const done = filePath ? await sizeOf(filePath) : 0

      if (job.cancelled) {
        // Nothing survives a cancel: not the partial file, and not the row.
        // See `cancel`.
        if (filePath) await rm(filePath, { force: true })
        repo.removeDownload(download.id)
        this.emitRemoved(download.id)
      } else if (job.paused) {
        // The partial file stays; resuming picks up from its length.
        this.emit(repo.updateDownload(download.id, { status: 'paused', bytesDone: done }))
      } else {
        const message = errorMessage(error)
        log.error(`download ${download.id} failed`, message)
        this.emit(
          repo.updateDownload(download.id, {
            status: 'failed',
            error: message,
            bytesDone: done,
            finishedAt: Date.now()
          })
        )
      }
    } finally {
      job.release()
      mayNowSleep()
      this.jobs.delete(download.id)
      void this.drain()
    }
  }

  private async transfer(
    job: ActiveJob,
    body: ReadableStream<Uint8Array>,
    startAt: number,
    total: number
  ): Promise<void> {
    // Appending when resuming, truncating when starting over.
    const sink = createWriteStream(job.filePath, { flags: startAt > 0 ? 'a' : 'w' })

    let done = startAt
    let lastEmit = 0
    let lastPersist = Date.now()
    let windowBytes = 0
    let windowStart = Date.now()

    const source = Readable.fromWeb(body as never)

    /*
     * A provider that stops sending used to stop the download for good.
     *
     * `pipeline` waits on the source, the source waits on a socket the
     * provider has quietly abandoned, and nothing times it out: the row says
     * `downloading` for ever, the slot is never freed, and the queue behind
     * it never moves. The watchdog below is reset by every chunk, so only a
     * silence trips it.
     */
    let idle: ReturnType<typeof setTimeout> | undefined
    const bump = (): void => {
      clearTimeout(idle)
      idle = setTimeout(() => {
        log.warn(`download ${job.id} received nothing for ${STALL_MS / 1000}s; giving up`)
        source.destroy(new Error('The provider stopped sending'))
      }, STALL_MS)
    }
    bump()

    source.on('data', (chunk: Buffer) => {
      bump()
      done += chunk.length
      windowBytes += chunk.length

      const now = Date.now()
      if (now - lastEmit < PROGRESS_INTERVAL_MS) return

      const speed = windowBytes / ((now - windowStart) / 1000 || 1)
      lastEmit = now
      windowBytes = 0
      windowStart = now

      // The UI updates from this in-memory value; the row is written far less
      // often, because a multi-gigabyte download would otherwise mean thousands
      // of pointless writes.
      const persist = now - lastPersist > PERSIST_INTERVAL_MS
      if (persist) lastPersist = now

      const row = persist
        ? repo.updateDownload(job.id, { bytesDone: done })
        : { ...(repo.getDownload(job.id) as Download), bytesDone: done, bytesTotal: total }

      this.emit(row, speed)
    })

    try {
      await pipeline(source, sink)
    } finally {
      clearTimeout(idle)
    }
  }
}

async function sizeOf(path: string | null): Promise<number> {
  if (!path) return 0
  try {
    return (await stat(path)).size
  } catch {
    return 0
  }
}

/** Windows rejects several characters in file names, and long names break tools. */
/**
 * A download's filename: the title, the episode if there is one, the
 * extension.
 *
 * No template here — a download is named after the thing it is, and there is
 * no clock or channel to arrange. It shares the sanitiser, though, which is
 * the half that was wrong: this function used to produce `CON.mp4` for a film
 * called "Con", and Windows will not create that file.
 */
export function safeFileName(title: string, subtitle: string | null, extension: string): string {
  const base = [title, subtitle].filter(Boolean).join(' - ')
  const clean = sanitize(base)
  return `${clean === 'Recording' ? 'Download' : clean}.${extension}`
}

export function extensionFor(url: string): string {
  const match = /\.([a-z0-9]{2,5})(?:\?|$)/i.exec(url)
  return match ? match[1]!.toLowerCase() : 'mp4'
}

function fileNameFor(download: Download, url: string): string {
  // Episodes carry their series name in `title` and the episode in `subtitle`,
  // which together make a name that sorts sensibly in a file manager.
  const episode = download.itemType === 'episode' ? getEpisode(download.itemId) : null
  const subtitle =
    download.subtitle ??
    (episode ? `S${pad(episode.season)}E${pad(episode.episode)} ${episode.title}` : null)

  return safeFileName(download.title, subtitle, extensionFor(url))
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

export const downloader = new Downloader()

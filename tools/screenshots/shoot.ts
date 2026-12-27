/**
 * The screenshots in the README.
 *
 * Like `tools/walkthrough`, this runs the real main process on a scratch
 * database, so the pictures show the application and not a drawing of it. What
 * differs is what it is given: a catalogue made to be looked at, artwork, and a
 * small provider on this computer that has something to play.
 *
 *   npm run build && node tools/screenshots/run.mjs
 *
 * On a computer without a display, put `xvfb-run -a -s "-screen 0 3200x2000x24"`
 * in front. The pictures land in docs/screenshots and are committed.
 */
import { app, BrowserWindow } from 'electron'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as art from './art'
import { FEATURED_SERIES, FILMS, SERIES, STATIONS, type Title } from './catalogue'

const scratch = mkdtempSync(join(tmpdir(), 'libercast-shots-'))
app.setPath('userData', scratch)

const root = process.cwd()
const OUT = join(root, 'docs', 'screenshots')

/** The window, in the application's own pixels. Every one becomes two by two. */
const [WIDTH, HEIGHT] = [1440, 810]
app.commandLine.appendSwitch('force-device-scale-factor', '2')
app.commandLine.appendSwitch('mute-audio')

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const settle = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const ON_AIR: Record<string, () => string> = {
  Sport: art.match,
  News: art.news,
  Music: art.concert,
  Documentary: art.nature
}

/** One still, as a few seconds of television. */
async function clip(name: string, picture: string, ffmpeg: string): Promise<string> {
  const page = new BrowserWindow({ width: 960, height: 540, useContentSize: true, show: true, frame: false })
  const source = join(scratch, `${name}.svg`)
  writeFileSync(source, picture)
  const html = join(scratch, `${name}.html`)
  writeFileSync(html, `<body style="margin:0;overflow:hidden"><img src="${name}.svg" style="width:100vw;display:block">`)
  await page.loadFile(html)
  await settle(900)
  const png = join(scratch, `${name}.png`)
  writeFileSync(png, (await page.capturePage()).toPNG())
  page.destroy()

  const file = join(scratch, `${name}.mp4`)
  const made = spawnSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-loop', '1', '-framerate', '25', '-i', png,
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
    '-t', '20', '-vf', 'scale=1920:1080', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-g', '25',
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', file
  ])
  if (made.status !== 0) throw new Error(`ffmpeg could not make ${name}: ${String(made.stderr)}`)
  return file
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true })

  /* Imported after userData is set, because opening the database uses it. */
  const { getDb } = await import('@main/db')
  const { registerIpcHandlers } = await import('@main/ipc')
  const { ffmpegPath } = await import('@main/media/binaries')
  const { createPlaylist, markSynced } = await import('@main/db/repo/playlists')
  const { setPassword } = await import('@main/secure/credentials')
  const { setSettings } = await import('@main/db/repo/settings')
  const { importCatalog } = await import('@main/db/repo/import')
  const { toggleFavorite, markWatched } = await import('@main/db/repo/catalog')
  const { saveProgress, saveVodInfo, saveEpisodes, listEpisodes } = await import('@main/db/repo/vod')
  const { insertPrograms, saveState } = await import('@main/db/repo/epg')
  const { createRecording, updateRecording } = await import('@main/db/repo/recordings')
  const { createDownload, updateDownload } = await import('@main/db/repo/downloads')
  const { addReminder } = await import('@main/db/repo/reminders')
  const db = getDb()
  const ffmpeg = ffmpegPath()

  // Kept open throughout: closing the last window ends an Electron application.
  const window = new BrowserWindow({
    width: WIDTH, height: HEIGHT, useContentSize: true, show: true, frame: false,
    backgroundColor: '#0b0d12',
    webPreferences: { preload: join(root, 'out', 'preload', 'index.js'), sandbox: true, backgroundThrottling: false }
  })

  const clips = new Map<string, string>()
  for (const [category, draw] of Object.entries(ON_AIR)) clips.set(category, await clip(category, draw(), ffmpeg))

  /* The provider. */
  const running = new Set<ChildProcess>()
  const titles = [...FILMS, ...SERIES]
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname)
    const [, what, a, b, c] = path.split('/')
    const picture = (body: string): void => void response.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end(body)

    if (what === 'poster') {
      const title = titles[Number(a)]!
      return picture(art.poster(title.picture, title.lines, title.tagline, title.lettering, title.atTop ?? false))
    }
    if (what === 'still') return picture(art.still({ ...titles[Number(a)]!.picture, seed: Number(b) }, 960, 540))
    if (what === 'backdrop') return picture(art.still(titles[Number(a)]!.picture))
    if (what === 'logo') {
      const station = STATIONS[Number(a)]!
      return picture(art.logo(station.mark, station.colour, station.suffix ?? ''))
    }
    if (what === 'live') {
      const file = clips.get(STATIONS[Number.parseInt(c ?? '', 10)]?.category ?? '') ?? clips.get('Documentary')!
      const child = spawn(ffmpeg, ['-loglevel', 'error', '-re', '-stream_loop', '-1', '-i', file, '-c', 'copy', '-f', 'mpegts', '-'])
      running.add(child)
      response.writeHead(200, { 'Content-Type': 'video/mp2t' })
      child.stdout.pipe(response)
      response.on('close', () => child.kill('SIGKILL'))
      child.on('exit', () => running.delete(child))
      return
    }
    response.writeHead(404).end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  /* The sources. */
  const main = createPlaylist({ name: 'Living room', kind: 'xtream', url: base, username: 'example' })
  setPassword(main.id, 'example')
  const second = createPlaylist({ name: 'Backup list', kind: 'm3u', url: 'http://list.invalid/tv.m3u' })
  const portal = createPlaylist({ name: 'Set-top box', kind: 'stalker', url: 'http://portal.invalid/c/', macAddress: '00:1A:79:00:00:01' })

  const groups = (names: string[]): { externalId: string; name: string }[] =>
    [...new Set(names)].map((name) => ({ externalId: name, name }))
  const live = STATIONS.map((station, i) => ({
    externalId: String(i), name: station.name, categoryExternalId: station.category, number: 101 + i,
    logoUrl: `${base}/logo/${i}`, epgChannelId: `station-${i}`, streamUrl: `${base}/live/example/example/${i}.ts`,
    containerExtension: 'ts', isAdult: false, catchupDays: i % 2 === 0 ? 7 : 0
  }))
  const vod = (kind: 'movie' | 'series', list: Title[], offset: number) =>
    list.map((title, i) => ({
      externalId: `${kind}:${offset + i}`, name: title.name, categoryExternalId: title.category, number: null,
      logoUrl: `${base}/poster/${offset + i}`, epgChannelId: null, streamUrl: `${base}/${kind}/${offset + i}.mp4`,
      containerExtension: 'mp4', isAdult: false, rating: title.rating, year: title.year, providerAddedAt: Date.now() - i * DAY
    }))
  importCatalog(main.id, 'live', groups(STATIONS.map((s) => s.category)), live)
  importCatalog(main.id, 'movie', groups(FILMS.map((f) => f.category)), vod('movie', FILMS, 0))
  importCatalog(main.id, 'series', groups(SERIES.map((s) => s.category)), vod('series', SERIES, FILMS.length))
  for (const source of [second, portal]) importCatalog(source.id, 'live', groups(STATIONS.map((s) => s.category)), live.slice(0, 12))
  for (const source of [main, second, portal]) markSynced(source.id)

  const idOf = (name: string): number =>
    (db.prepare('SELECT id FROM channels WHERE playlist_id = ? AND name = ?').get(main.id, name) as { id: number }).id

  STATIONS.filter((s) => s.favorite).forEach((s) => toggleFavorite(idOf(s.name)))
  for (const name of ['Orion One HD', 'Lumen Jazz', 'Crest Racing HD', 'Alto Travel HD', 'Lumen Cinema HD', 'Vale News', 'Alto Sports 1 HD']) {
    markWatched(idOf(name))
    await settle(5)
  }
  FILMS.filter((f) => f.watched).forEach((film) => {
    const id = idOf(film.name)
    saveProgress({ itemType: 'movie', itemId: id, channelId: id, positionSecs: 7080 * film.watched!, durationSecs: 7080 })
  })

  /* What the series says about itself. */
  const showIndex = titles.findIndex((title) => title.name === FEATURED_SERIES.name)
  const show = idOf(FEATURED_SERIES.name)
  saveVodInfo(show, {
    plot: FEATURED_SERIES.plot, cast: FEATURED_SERIES.cast, director: FEATURED_SERIES.director, genre: FEATURED_SERIES.genre,
    releaseDate: String(titles[showIndex]!.year), rating: titles[showIndex]!.rating, durationSecs: null,
    backdropUrl: `${base}/backdrop/${showIndex}`, trailerId: null
  })
  saveEpisodes(
    show,
    FEATURED_SERIES.seasons.flatMap((season, s) =>
      season.map((title, e) => ({
        externalId: `${s + 1}0${e + 1}`, season: s + 1, episode: e + 1, title, plot: FEATURED_SERIES.plots[e]!,
        durationSecs: (47 + ((e * 5) % 9)) * 60, containerExtension: 'mp4', stillUrl: `${base}/still/${showIndex}/${200 + s * 10 + e}`
      }))
    )
  )
  const episodes = listEpisodes(show)
  episodes.slice(0, 2).forEach((episode) =>
    saveProgress({ itemType: 'episode', itemId: episode.id, channelId: show, positionSecs: 2900, durationSecs: 2900 })
  )
  saveProgress({ itemType: 'episode', itemId: episodes[2]!.id, channelId: show, positionSecs: 1500, durationSecs: 3420 })

  /* The guide: every station's evening, from three hours ago. */
  const start = Math.floor(Date.now() / HOUR) * HOUR - 3 * HOUR
  const guide = STATIONS.flatMap((station, i) => {
    // The match is on, whatever time the pictures are taken.
    let at = station.category === 'Sport' && station.suffix === '1' ? Date.now() - 125 * MINUTE : start + ((i * 5) % 4) * 5 * MINUTE
    at = Math.round(at / (5 * MINUTE)) * 5 * MINUTE
    return [...station.day, ...station.day, ...station.day].map(([title, minutes]) => {
      const startsAt = at
      at += minutes * MINUTE
      return { channelId: `station-${i}`, title, description: `${title}, on ${station.name}.`, category: station.category, startsAt, endsAt: at }
    })
  })
  insertPrograms(main.id, guide)
  saveState(main.id, guide.length, STATIONS.length, `${base}/xmltv.php`)

  /* The library. */
  const record = (name: string, title: string, startsAt: number, minutes: number, status: 'completed' | 'scheduled' | 'recording', bytes: number): void => {
    const made = createRecording({
      channelId: idOf(name), playlistId: main.id, title, channelName: name, startsAt, endsAt: startsAt + minutes * MINUTE, status
    })
    if (bytes > 0) updateRecording(made.id, { bytes, filePath: join(scratch, 'recording.mp4') })
    if (status === 'completed') updateRecording(made.id, { finishedAt: startsAt + minutes * MINUTE })
  }
  const five = (time: number): number => Math.round(time / (5 * MINUTE)) * 5 * MINUTE
  record('Crest Racing HD', 'Rally of the Lakes', five(Date.now() + 26 * HOUR), 120, 'scheduled', 0)
  record('Lumen Cinema HD', 'Midnight Ledger', five(Date.now() + 3 * HOUR), 105, 'scheduled', 0)
  record('Crest Music', 'Live from the Crest Arena', five(Date.now() - 24 * MINUTE), 120, 'recording', 1_310_000_000)
  record('Lumen Docs HD', 'Rivers of the North', five(Date.now() - 22 * HOUR), 50, 'completed', 2_240_000_000)
  record('Alto Sports 1 HD', 'Football: Orrin v Maren', five(Date.now() - 50 * HOUR), 120, 'completed', 5_870_000_000)
  record('Civic One HD', 'The Kitchen Table', five(Date.now() - 75 * HOUR), 45, 'completed', 1_120_000_000)
  const downloads: [string, 'completed' | 'downloading' | 'paused', number, number][] = [
    ['Dunes of Ilyra', 'downloading', 2_600_000_000, 1_480_000_000],
    ['A Quiet Orbit', 'completed', 1_900_000_000, 1_900_000_000],
    ['Salt and Cedar', 'paused', 2_100_000_000, 420_000_000]
  ]
  for (const [name, status, bytesTotal, bytesDone] of downloads) {
    const id = idOf(name)
    const made = createDownload({
      itemType: 'movie', itemId: id, channelId: id, playlistId: main.id, title: name, subtitle: null,
      posterUrl: `${base}/poster/${titles.findIndex((title) => title.name === name)}`
    })
    updateDownload(made.id, { status, bytesTotal, bytesDone })
  }
  addReminder({ channelId: idOf('Vale News'), title: 'The Interview', startsAt: five(Date.now() + 2 * HOUR), endsAt: five(Date.now() + 3 * HOUR) })

  const tiles = ['Alto Sports 1 HD', 'Vale News', 'Crest Music', 'Lumen Docs HD'].map(idOf)
  setSettings({
    // Asked once at first launch, and not what the pictures are about.
    autoCheckUpdates: false,
    muted: false, volume: 0.7, resumeLastChannel: false, autoRefreshHours: 0,
    multiViewColumns: 2, multiViewRows: 2, multiViewChannels: tiles
  })

  registerIpcHandlers()
  await window.loadFile(join(root, 'out', 'renderer', 'index.html'))
  await settle(2500)

  const run = <T>(script: string): Promise<T> => window.webContents.executeJavaScript(script, true) as Promise<T>
  const click = async (selector: string, text = ''): Promise<void> => {
    const found = await run<boolean>(`(() => {
      const item = [...document.querySelectorAll(${JSON.stringify(selector)})]
        .find((element) => element.textContent.includes(${JSON.stringify(text)}))
      item?.click()
      return Boolean(item)
    })()`)
    if (!found) throw new Error(`nothing to click: ${selector} ${text}`)
  }
  /** Waits for every picture, and for this many videos to be moving. */
  const ready = async (videos: number): Promise<void> => {
    for (let i = 0; i < 120; i++) {
      const done = await run<boolean>(`(() => {
        const images = [...document.images].filter((image) => image.getClientRects().length && image.getBoundingClientRect().top < innerHeight)
        const playing = [...document.querySelectorAll('video')].filter((video) => video.currentTime > 1.5 && video.getClientRects().length)
        return images.every((image) => image.complete && image.naturalWidth > 0) && playing.length >= ${videos} && !document.querySelector('.spinner')
      })()`)
      if (done) return settle(700)
      await settle(250)
    }
    throw new Error('the screen never finished loading')
  }
  /** Faults that a first look at these pictures found, and that no test had. */
  const faults = (): Promise<string[]> =>
    run(`(() => {
      const box = (element) => element.getBoundingClientRect()
      const seen = (selector) => [...document.querySelectorAll(selector)].filter((element) => element.getClientRects().length)
      const found = []
      for (const image of seen('[class*="__logo"] img, .tile__art img'))
        if (box(image).bottom > box(image.parentElement).bottom + 1) found.push('a logo is cut off in ' + image.parentElement.className)
      for (const fill of seen('.progressbar__fill'))
        if (parseFloat(fill.style.width) > 5 && box(fill).width < 2) found.push('an empty progress bar in ' + fill.parentElement.parentElement.className)
      if (seen('.sheet__hero').length && !seen('.sheet__backdrop').some((b) => box(b).height > 100)) found.push('no picture behind the title')
      for (const bar of seen('.player__bar')) {
        if (bar.scrollWidth > bar.clientWidth + 1) found.push('the player bar is wider than the player')
        if (box(bar).height > 130) found.push('the player bar is ' + box(bar).height + ' high')
      }
      return [...new Set(found)]
    })()`)
  const shoot = async (name: string): Promise<void> => {
    const wrong = await faults()
    if (wrong.length > 0) throw new Error(`${name}: ${wrong.join('; ')}`)
    // Nothing under the pointer, and nothing that looks clicked a moment ago.
    window.webContents.sendInputEvent({ type: 'mouseMove', x: 0, y: 0 })
    await run('document.activeElement?.blur()')
    await settle(350)
    const image = await window.capturePage()
    const png = join(scratch, 'shot.png')
    writeFileSync(png, image.toPNG())
    const file = join(OUT, `${name}.webp`)
    const made = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', png, '-c:v', 'libwebp', '-quality', '90', '-compression_level', '6', '-preset', 'text', file])
    if (made.status !== 0) throw new Error(`ffmpeg could not write ${name}: ${String(made.stderr)}`)
    console.log(`  ${name}.webp`)
  }

  await click('.navitem', 'Home')
  await ready(0)
  await shoot('home')

  await click('.navitem', 'Guide')
  await settle(900)
  await ready(0)
  await shoot('guide')

  await click('.navitem', 'Movies')
  await settle(900)
  await ready(0)
  await shoot('movies')

  await click('.navitem', 'Series')
  await settle(900)
  await click('.poster', FEATURED_SERIES.name)
  await settle(900)
  await ready(0)
  await shoot('series')

  await click('.navitem', 'Library')
  await settle(900)
  await ready(0)
  await shoot('library')

  await click('.navitem', 'Multi-view')
  await ready(4)
  await shoot('multiview')

  await click('.navitem', 'Live TV')
  await settle(900)
  await click('.chanrow', 'Alto Sports 1 HD')
  await ready(1)
  await shoot('live')

  // The same application by day.
  setSettings({ theme: 'light' })
  await window.loadFile(join(root, 'out', 'renderer', 'index.html'))
  await settle(2500)
  await click('.navitem', 'Movies')
  await settle(900)
  await ready(0)
  await shoot('light')

  for (const child of running) child.kill('SIGKILL')
  server.close()
  window.destroy()
  try {
    rmSync(scratch, { recursive: true, force: true })
  } catch {
    // Windows keeps the database open until the process has ended.
  }
  app.exit(0)
}

app.on('window-all-closed', () => undefined)
app.whenReady().then(main).catch((error) => {
  console.error(error)
  app.exit(1)
})

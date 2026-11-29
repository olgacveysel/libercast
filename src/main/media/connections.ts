import { getPlaylist } from '@main/db/repo/playlists'
import { createLogger } from '@main/util/logger'

const log = createLogger('connections')

/** What a connection is being spent on. */
export type ConnectionUse = 'playback' | 'recording' | 'download'

export interface Hold {
  id: string
  playlistId: number
  use: ConnectionUse
  /** Something a person would recognise: a channel or a title, never a URL. */
  label: string
  since: number
}

export interface Contention {
  /** What the provider says the account allows. 0 when it never said. */
  limit: number
  /** Connections this app is holding on that account, not counting the new one. */
  inUse: number
  /** The holds behind `inUse`, newest last. */
  holders: Hold[]
  /** True when taking one more would put the app over the provider's number. */
  over: boolean
}

/**
 * What this app currently has open against each provider.
 *
 * IPTV accounts are sold by the connection, and most of them allow one or two.
 * Every part of this app that opens a provider URL — playback, a recording,
 * a download — spends one for as long as it runs, and until now none of them
 * knew about the others. Starting a recording while watching simply opened a
 * second connection; on a one-connection account the provider then dropped
 * one, and what the user saw was the picture freezing or the sound sliding
 * out of step a minute or two later, with nothing anywhere to say why.
 *
 * This is deliberately a ledger and not a lock. It does not queue anything and
 * it refuses nothing: a user who wants to record over their own playback is
 * entitled to, and a scheduled recording that declined to run because
 * something was playing would be a far worse failure than a degraded picture.
 * What it buys is the ability to say so — in the log, and on the recording
 * itself — instead of leaving someone to work it out from a frozen screen.
 *
 * It also only ever knows about *this* app. The same account open on a phone,
 * or left playing on a television, is a connection nobody here can see. So the
 * count is a floor, never a total, and every message built from it has to read
 * as one.
 */
class ConnectionLedger {
  private readonly holds = new Map<string, Hold>()
  private counter = 0

  /**
   * Registers a connection and hands back the function that gives it up.
   *
   * A release function rather than an id to pass around: the caller that opens
   * the connection is the caller that must close it, and a closure is harder
   * to forget than a matching call somewhere further down the file. Releasing
   * twice is a no-op, because exit handlers fire in orders nobody planned.
   */
  hold(playlistId: number | null | undefined, use: ConnectionUse, label: string): () => void {
    // A local recording or a download being replayed has no provider behind
    // it and so costs nothing. Taking null here rather than making every
    // caller test for it keeps the test out of five different files.
    if (playlistId == null) return () => undefined

    const id = `${use}:${(this.counter += 1)}`
    this.holds.set(id, { id, playlistId, use, label, since: Date.now() })
    return () => {
      this.holds.delete(id)
    }
  }

  /** Everything open against one provider, oldest first. */
  heldBy(playlistId: number): Hold[] {
    return [...this.holds.values()]
      .filter((hold) => hold.playlistId === playlistId)
      .sort((a, b) => a.since - b.since)
  }

  /** Everything open, across all providers. For diagnostics. */
  all(): Hold[] {
    return [...this.holds.values()].sort((a, b) => a.since - b.since)
  }

  /**
   * Whether one more connection on this provider would be one too many.
   *
   * `limit` of 0 means the panel never reported a number, which is common
   * enough that it cannot be treated as a refusal. In that case `over` is
   * decided by the user's own "spend as few connections as possible" setting,
   * which is the only other evidence there is that an account is tight — it is
   * what the Settings panel sets when a provider reports a limit of one.
   */
  contention(playlistId: number | null | undefined, frugal: boolean): Contention {
    if (playlistId == null) return { limit: 0, inUse: 0, holders: [], over: false }

    const holders = this.heldBy(playlistId)
    const inUse = holders.length
    const limit = limitFor(playlistId)

    const over = limit > 0 ? inUse + 1 > limit : frugal && inUse > 0

    return { limit, inUse, holders, over }
  }

  /** Written to the log when something is about to contend, so the file explains itself. */
  describe(playlistId: number | null | undefined): string {
    if (playlistId == null) return 'nothing open'

    const holders = this.heldBy(playlistId)
    if (holders.length === 0) return 'nothing open'
    return holders.map((hold) => `${hold.use} (${hold.label})`).join(', ')
  }

  /** Dropped on the way out, so a restarted server does not inherit a phantom count. */
  clear(): void {
    if (this.holds.size > 0) log.debug(`releasing ${this.holds.size} connection hold(s)`)
    this.holds.clear()
  }
}

/**
 * The provider's own number, or 0.
 *
 * Read from the playlist rather than asked for, because the one moment it is
 * needed — a recording about to start — is the worst possible moment to spend
 * a request on an account that is already at its limit.
 */
export function limitFor(playlistId: number): number {
  try {
    return getPlaylist(playlistId)?.maxConnections ?? 0
  } catch {
    // No database yet, which happens in tests and before the first window.
    return 0
  }
}

export const connections = new ConnectionLedger()


/**
 * What to tell the user about a connection they are about to be short of.
 *
 * Written in the main process rather than translated in the renderer for the
 * same reason the recording failure reasons are: it is stored on the row and
 * read later, possibly by a different screen, and a sentence frozen at the
 * moment it was true is more use than one re-rendered against a state that
 * has since changed.
 *
 * It says "may" and not "will" on purpose. The count covers this app alone —
 * the same account playing on a television in another room is a connection
 * that cannot be seen from here — so the number is a floor and the sentence
 * has to read as one.
 */
export function contentionWarning(contention: Contention): string {
  const uses = summarise(contention.holders)

  if (contention.limit > 0) {
    const allows =
      contention.limit === 1
        ? 'This source allows one connection at a time'
        : `This source allows ${contention.limit} connections at a time`
    return (
      `${allows}, and the app is already using ${uses}. ` +
      'Live playback may freeze or drift out of sync while this records.'
    )
  }

  return (
    `The app is already using this source for ${uses}. ` +
    'If your provider allows only one connection at a time, live playback may ' +
    'freeze or drift out of sync while this records.'
  )
}

/** "playback" / "playback and a download" / "playback and 2 downloads". */
function summarise(holders: Hold[]): string {
  const counts = new Map<ConnectionUse, number>()
  for (const hold of holders) counts.set(hold.use, (counts.get(hold.use) ?? 0) + 1)

  const names: Record<ConnectionUse, [string, string]> = {
    playback: ['playback', 'streams'],
    recording: ['another recording', 'other recordings'],
    download: ['a download', 'downloads']
  }

  const parts = [...counts.entries()].map(([use, count]) => {
    const [one, many] = names[use]
    return count === 1 ? one : `${count} ${many}`
  })

  const last = parts[parts.length - 1]
  if (last === undefined) return 'nothing'
  if (parts.length === 1) return last
  return `${parts.slice(0, -1).join(', ')} and ${last}`
}

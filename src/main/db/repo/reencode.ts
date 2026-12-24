import { createHash } from 'node:crypto'
import { getDb } from '../index'

/**
 * Streams the player could not decode as sent, kept between runs.
 *
 * Found out the hard way each time: the channel is copied, dies within a
 * second, and is opened again re-encoded. Remembering it makes that happen
 * once rather than once per launch.
 */

/** Then it is tried as sent again, in case the provider has changed it. */
const REMEMBER_MS = 30 * 24 * 3600_000

/** An Xtream address has the password in its path, so only a digest is kept. */
function digest(key: string): string {
  return createHash('sha256').update(key).digest('hex')
}

export function rememberReencode(key: string): void {
  getDb()
    .prepare('INSERT OR REPLACE INTO stream_reencode (key, learned_at) VALUES (?, ?)')
    .run(digest(key), Date.now())
}

export function needsReencode(key: string, now = Date.now()): boolean {
  const row = getDb().prepare('SELECT learned_at FROM stream_reencode WHERE key = ?').get(digest(key)) as
    | { learned_at: number }
    | undefined
  return row !== undefined && now - row.learned_at < REMEMBER_MS
}

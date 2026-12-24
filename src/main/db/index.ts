import { chmodSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import Database from 'better-sqlite3'
import { backfillMatchKeys } from './backfill'
import { CLEARS_GUIDE_MATCHES, migrate, REMOVES_PASSWORDS } from './migrations'
import { adoptPreviousUserData, databaseFileName } from './relocate'
import { createLogger, errorMessage } from '@main/util/logger'

const log = createLogger('db')

let instance: Database.Database | null = null
let guideNeedsMatching = false

/** Whether opening the database cleared the guide matches, asked at start-up. */
export function guideWasCleared(): boolean {
  return guideNeedsMatching
}

/**
 * Writes the whole file again, once.
 *
 * SQLite leaves replaced data readable in the unused parts of the file and in
 * the write-ahead log, including copies it moved about years ago. A password
 * that has been taken out of every row is still there until this is done.
 */
function rewriteFile(db: Database.Database): void {
  try {
    db.exec('VACUUM')
    db.pragma('wal_checkpoint(TRUNCATE)')
  } catch (error) {
    // Most likely a full disk. The rows are clean either way.
    log.warn('could not rewrite the database file', errorMessage(error))
  }
}

export function getDb(): Database.Database {
  if (instance) return instance

  // Renaming the app moved this folder, so anything left behind by an earlier
  // name is carried over before the database is opened — otherwise the rename
  // would look to the user like the app forgetting everything.
  adoptPreviousUserData()

  const file = join(app.getPath('userData'), databaseFileName())
  const db = new Database(file)

  // WAL keeps reads fast while a sync writes tens of thousands of rows.
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = NORMAL')
  db.pragma('foreign_keys = ON')
  // A large playlist import touches a lot of pages; give SQLite room to cache.
  db.pragma('cache_size = -32000')

  // After the pragmas, not before: the -wal and -shm files do not exist until
  // WAL mode is switched on, so doing this earlier would silently set the mode
  // on the main file alone and leave the write-ahead log world-readable.
  //
  // It matters where the OS has no keyring, because then the password in this
  // file is only as private as the file. Owner-only is what a keyring would
  // have given us, and it costs nothing where there is one. Windows ignores
  // POSIX modes and protects the profile directory with its own ACL, so this
  // is skipped there rather than becoming a second mechanism to keep straight.
  if (process.platform !== 'win32') {
    for (const path of [file, `${file}-wal`, `${file}-shm`]) {
      try {
        chmodSync(path, 0o600)
      } catch {
        // A mode that cannot be set is not a reason to refuse to start.
      }
    }
  }

  const applied = migrate(db)
  if (applied.includes(REMOVES_PASSWORDS)) rewriteFile(db)
  guideNeedsMatching = applied.includes(CLEARS_GUIDE_MATCHES)
  // Needs JavaScript, so it cannot live in a migration.
  backfillMatchKeys(db)

  instance = db
  return db
}

/**
 * Tells SQLite how big its tables actually are.
 *
 * Without statistics the planner assumes every table holds about a million
 * rows, and chooses between indexes on that fiction. On a large catalogue it
 * gets one choice badly wrong: "what did I watch recently" reads
 * `watch_history`, which holds tens of rows, joined to `channels`, which holds
 * hundreds of thousands — and the planner drives it from `channels`, scanning
 * every live channel and probing the history for each one. Measured on 150,000
 * channels that is 19 ms to return twenty rows, on the screen that opens first.
 * With statistics it scans the history's own index and stops after twenty:
 * **0.2 ms**.
 *
 * The index it needed was always there. Nothing was missing but the row counts.
 *
 * `optimize` rather than `ANALYZE` because it re-analyses only what has
 * changed, so calling it after every sync costs almost nothing on the syncs
 * that changed almost nothing.
 */
export function optimizeDb(): void {
  try {
    instance?.pragma('optimize')
  } catch {
    // Advisory. A planner working from guesses is slower, not broken.
  }
}

export function closeDb(): void {
  // Last chance to record what this session changed, for the next one.
  optimizeDb()
  instance?.close()
  instance = null
}

/**
 * Normalizes a name for search and matching: lowercased, accent-stripped,
 * punctuation collapsed. Stored alongside the display name so LIKE queries
 * stay index-friendly instead of calling a function per row.
 */
export function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

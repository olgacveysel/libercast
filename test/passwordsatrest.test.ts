/**
 * No provider password in the database file, in any form a text search finds.
 *
 * Checked against the bytes on disk rather than the rows, because deleting a
 * row does not take its contents out of the file.
 */
import Database from 'better-sqlite3'
import { app } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { closeDb, getDb } from '@main/db'
import { MIGRATIONS } from '@main/db/migrations'
import { databaseFileName } from '@main/db/relocate'
import { rememberProbe } from '@main/media/probe'
import { XtreamClient } from '@main/sources/xtream'

let failures = 0
function check(label: string, condition: boolean, detail?: unknown): void {
  if (condition) console.log(`  PASS  ${label}`)
  else {
    failures++
    console.log(`  FAIL  ${label}`, detail ?? '')
  }
}

const file = join(app.getPath('userData'), databaseFileName())
const onDisk = (text: string): boolean =>
  [file, `${file}-wal`].some((path) => existsSync(path) && readFileSync(path).includes(text))

async function main(): Promise<void> {
  console.log('\nUpgrading a database that has them')
  const old = new Database(file)
  old.pragma('journal_mode = WAL')
  old.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)')
  for (const migration of MIGRATIONS.filter((m) => m.version <= 18)) {
    old.exec(migration.up)
    old.prepare('INSERT INTO schema_migrations VALUES (?, ?, 0)').run(migration.version, migration.name)
  }
  const source = old.prepare(
    `INSERT INTO playlists (name, kind, url, epg_offset_min, enabled, sort_order, created_at) VALUES (?, ?, 'http://p', 0, 1, 0, 0)`)
  source.run('Panel', 'xtream')
  source.run('List', 'm3u')
  const row = old.prepare(
    `INSERT INTO channels (playlist_id, external_id, name, name_folded, stream_url, added_at, seen_at) VALUES (?, ?, 'x', 'x', ?, 0, 0)`)
  old.transaction(() => {
    for (let i = 0; i < 500; i++) row.run(1, String(i), `http://p/live/someone/hunter2pw/${i}.ts`)
  })()
  row.run(2, 'a', 'http://list.example/a.ts')
  old.prepare(`INSERT INTO stream_probes VALUES ('p/live/someone/hunter2pw/1.ts', '{}', 1, 0)`).run()
  old.close()
  check('the old file really does contain the password', onDisk('hunter2pw'))

  const db = getDb()
  check('the upgraded one does not', !onDisk('hunter2pw'))
  const urls = db.prepare('SELECT stream_url AS url FROM channels WHERE external_id IN (?, ?) ORDER BY id').all('7', 'a') as { url: string }[]
  check('the rows are still there to be played', urls[0]?.url === 'xtream:7', urls)
  check('and a plain list keeps its addresses, which are all it has', urls[1]?.url === 'http://list.example/a.ts', urls)

  console.log('\nWriting new ones')
  rememberProbe('http://p/live/someone/hunter2pw/3.ts', {
    video: 'h264', audio: 'aac', durationSecs: null, container: 'mpegts',
    tracks: { audio: [], subtitle: [] }, videoInfo: null, ok: true, error: null
  }, true)
  check('playing a channel does not write it back', !onDisk('hunter2pw'))

  const real = globalThis.fetch
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input)
    const body = /categories/.test(url) ? [] : [{ stream_id: 9, name: 'Vale News', container_extension: 'mkv' }]
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  const client = new XtreamClient({ baseUrl: 'http://p', username: 'someone', password: 'hunter2pw' })
  const live = (await client.liveCatalog()).channels
  const films = (await client.movieCatalog()).channels
  globalThis.fetch = real
  check('a sync brings back a channel and a film', live.length === 1 && films.length === 1, { live, films })
  check('and neither carries the password', !JSON.stringify([live, films]).includes('hunter2pw'), { live, films })

  closeDb()
  console.log(failures === 0 ? '\nAll checks passed.\n' : `\n${failures} check(s) failed.\n`)
  process.exit(failures === 0 ? 0 : 1)
}
void main()

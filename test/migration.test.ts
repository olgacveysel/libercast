import Database from 'better-sqlite3'
import { CLEARS_GUIDE_MATCHES, MIGRATIONS, migrate } from '@main/db/migrations'

let failures = 0
function check(label: string, condition: boolean, detail?: unknown): void {
  if (condition) console.log(`  PASS  ${label}`)
  else {
    failures++
    console.log(`  FAIL  ${label}`, detail ?? '')
  }
}

/**
 * Existing installs already hold a v1 database full of the user's favorites and
 * history, so the upgrade has to backfill in place rather than start over.
 * This builds a real v1 database, populates it the way a v1 sync would, and
 * then runs the migration.
 */
console.log('\nUpgrading a populated v1 database')

const db = new Database(':memory:')
db.pragma('foreign_keys = ON')

const v1 = MIGRATIONS.find((m) => m.version === 1)!
db.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)')
db.exec(v1.up)
db.prepare('INSERT INTO schema_migrations VALUES (1, ?, ?)').run(v1.name, Date.now())

check('v1 schema has no kind column', !hasColumn(db, 'channels', 'kind'))

db.prepare(
  `INSERT INTO playlists (name, kind, url, epg_offset_min, enabled, sort_order, created_at)
   VALUES ('Provider', 'xtream', 'http://ex.com', 0, 1, 0, ?)`
).run(Date.now())

db.prepare(
  `INSERT INTO categories (playlist_id, external_id, name, kind, sort_order) VALUES (1, 'c1', 'Sports', 'live', 0)`
).run()
db.prepare(
  `INSERT INTO categories (playlist_id, external_id, name, kind, sort_order) VALUES (1, 'c2', 'Action', 'movie', 0)`
).run()

const insertChannel = db.prepare(
  `INSERT INTO channels
     (playlist_id, category_id, external_id, name, name_folded, stream_url, added_at, seen_at)
   VALUES (1, ?, ?, ?, ?, ?, ?, ?)`
)
const now = Date.now()
insertChannel.run(1, '900', 'Harbour Sports', 'harbour sports', 'http://ex.com/live/1.ts', now, now)
insertChannel.run(2, 'vod:12', 'Some Film', 'some film', 'http://ex.com/movie/12.mp4', now, now)
// An orphan: its category was already pruned, so only the id prefix identifies it.
insertChannel.run(null, 'series:7', 'Some Show', 'some show', '', now, now)

db.prepare('INSERT INTO favorites (channel_id, added_at) VALUES (1, ?)').run(now)
db.prepare('INSERT INTO watch_history (channel_id, last_watched_at, watch_count) VALUES (1, ?, 3)').run(now)

migrate(db)

check('kind column added', hasColumn(db, 'channels', 'kind'))
check('user rows survive', (db.prepare('SELECT COUNT(*) AS n FROM channels').get() as { n: number }).n === 3)
check('favorites survive', (db.prepare('SELECT COUNT(*) AS n FROM favorites').get() as { n: number }).n === 1)
check(
  'watch history survives with its count',
  (db.prepare('SELECT watch_count AS n FROM watch_history WHERE channel_id = 1').get() as { n: number }).n === 3
)

const kinds = db.prepare('SELECT external_id, kind FROM channels ORDER BY id').all() as {
  external_id: string
  kind: string
}[]
check('live channel backfilled from its category', kinds[0]?.kind === 'live', kinds[0])
check('movie backfilled from its category', kinds[1]?.kind === 'movie', kinds[1])
check('orphan backfilled from its id prefix', kinds[2]?.kind === 'series', kinds[2])

for (const table of ['vod_info', 'series_episodes', 'playback_progress', 'epg_state']) {
  check(`${table} created`, tableExists(db, table))
}

console.log('\nFolders, on a database that predates them')

check('playlist_folders created', tableExists(db, 'playlist_folders'))
check('playlists gained folder_id', hasColumn(db, 'playlists', 'folder_id'))

// The upgrade story: nothing moves. A source configured before folders
// existed stays exactly where it was, and the sidebar is unchanged until
// somebody makes a folder on purpose.
const ungrouped = db.prepare('SELECT folder_id FROM playlists WHERE id = 1').get() as {
  folder_id: number | null
}
check('an existing source is ungrouped, not swept into a default folder', ungrouped.folder_id === null)

db.prepare("INSERT INTO playlist_folders (name, sort_order, collapsed, created_at) VALUES ('Living room', 0, 0, ?)").run(
  Date.now()
)
db.prepare('UPDATE playlists SET folder_id = 1 WHERE id = 1').run()
check(
  'a source can be put in a folder',
  (db.prepare('SELECT folder_id FROM playlists WHERE id = 1').get() as { folder_id: number | null })
    .folder_id === 1
)

// The one that matters. A folder is a label; deleting it must cost the user
// the grouping and nothing else. If this ever became CASCADE it would delete
// configured providers and their stored credentials, and the symptom would be
// "my sources vanished when I tidied up".
const channelsBefore = (db.prepare('SELECT COUNT(*) AS n FROM channels').get() as { n: number }).n
db.prepare('DELETE FROM playlist_folders WHERE id = 1').run()

const survivor = db.prepare('SELECT folder_id FROM playlists WHERE id = 1').get() as
  | { folder_id: number | null }
  | undefined
check('deleting a folder leaves the source alone', survivor !== undefined)
check('and puts it back to ungrouped', survivor?.folder_id === null)
check(
  'and takes none of its channels with it',
  (db.prepare('SELECT COUNT(*) AS n FROM channels').get() as { n: number }).n === channelsBefore
)

/*
 * The connection limit and the recording warning.
 *
 * Both are columns a v1 database has never seen, and both are read on paths
 * that run before anything would have written to them — a recording starting
 * on a freshly upgraded install reads the limit, finds nothing, and has to
 * carry on rather than throw. The defaults are what make that true, so they
 * are worth asserting rather than assuming.
 */
check('an upgraded database has the connection limit column', hasColumn(db, 'playlists', 'max_connections'))
check(
  'and an existing source defaults to an unknown limit, not a limit of none',
  (db.prepare('SELECT max_connections FROM playlists WHERE id = 1').get() as { max_connections: number })
    .max_connections === 0
)

check('an upgraded database has the recording warning column', hasColumn(db, 'recordings', 'warning'))
check(
  'and a recording that predates it has no warning rather than an empty one',
  (() => {
    db.prepare(
      `INSERT INTO recordings (channel_id, playlist_id, title, channel_name, status, starts_at, ends_at, bytes, created_at)
       VALUES (1, 1, 'A Match', 'Harbour Sports', 'completed', ?, ?, 0, ?)`
    ).run(now, now + 3600_000, now)
    const row = db.prepare('SELECT warning FROM recordings ORDER BY id DESC LIMIT 1').get() as {
      warning: string | null
    }
    return row.warning === null
  })()
)

// Guide corrections from before they could point into another source's guide.
console.log('\nUpgrading guide corrections')
const corrected = new Database(':memory:')
corrected.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)')
for (const step of MIGRATIONS.filter((m) => m.version < CLEARS_GUIDE_MATCHES)) {
  corrected.exec(step.up)
  corrected.prepare('INSERT INTO schema_migrations VALUES (?, ?, ?)').run(step.version, step.name, now)
}
corrected
  .prepare(`INSERT INTO playlists (name, kind, url, epg_offset_min, enabled, sort_order, created_at) VALUES ('P', 'm3u', 'x', 0, 1, 0, ?)`)
  .run(now)
const correction = corrected.prepare(
  `INSERT INTO channels (playlist_id, external_id, name, name_folded, stream_url, kind, epg_override_id, epg_override_auto, added_at, seen_at)
   VALUES (1, ?, 'Vale', 'vale', 'x', 'live', 'vale.uk', ?, ?, ?)`
)
correction.run('guessed', 1, now, now)
correction.run('chosen', 0, now, now)
check('the step is reported, so matching runs again', migrate(corrected).includes(CLEARS_GUIDE_MATCHES))
const corrections = corrected
  .prepare('SELECT epg_override_id AS id, epg_override_source AS source FROM channels ORDER BY id')
  .all() as { id: string | null; source: number | null }[]
check('a guess is cleared', corrections[0]?.id === null, corrections[0])
check('a choice by hand is kept, in its own guide', corrections[1]?.id === 'vale.uk' && corrections[1].source === null, corrections[1])

migrate(db)
check('re-running the migration is a no-op', (db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get() as { n: number }).n === MIGRATIONS.length)

console.log(failures === 0 ? '\nAll checks passed.\n' : `\n${failures} check(s) failed.\n`)
process.exit(failures === 0 ? 0 : 1)

function hasColumn(database: Database.Database, table: string, column: string): boolean {
  const rows = database.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
  return rows.some((row) => row.name === column)
}

function tableExists(database: Database.Database, table: string): boolean {
  return (
    database.prepare("SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !==
    undefined
  )
}

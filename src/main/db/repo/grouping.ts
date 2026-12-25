import { runNow, type Steps } from '@main/util/steps'
import { getDb } from '../index'

/**
 * Which group each channel belongs to in the all-sources list.
 *
 * The merged list shows one row per channel across every provider, and
 * deciding what "the same channel" means is the expensive part: normalise the
 * name, work out which country prefixes may be dropped, and check that each
 * unprefixed form is claimed by only one prefix — "UK harbour sports 2" and
 * "DE harbour sports 2" both reduce to "harbour sports 2", so all three stay
 * apart, because those are different feeds.
 *
 * That whole analysis was being redone for every page and every keystroke.
 * Measured on 150,000 channels it cost 480 ms a page, with another 164 for
 * the count beside it. Nothing in it depends on anything that changes between
 * reads: it is a function of the names and the providers, and those change
 * when a sync runs and at no other time.
 *
 * So it is resolved here, once, into `channels.group_key`, and the merged
 * query reads the answer. 480 ms becomes 63.
 */

/** The grouping key before prefixes are considered. */
const RAW_KEY = "CASE WHEN ch.match_key = '' THEN 'id:' || ch.id ELSE ch.match_key END"

/**
 * The key with a short leading word removed, or null when there is not one.
 *
 * Three or fewer letters and no digit: long enough to catch tr, uk, de and
 * ger, short enough to leave real first words alone. A digit disqualifies it,
 * because a number at the front identifies the channel rather than the
 * provider's filing.
 */
const WITHOUT_PREFIX = (key: string): string =>
  `CASE WHEN instr(${key}, ' ') BETWEEN 2 AND 4
         AND substr(${key}, 1, instr(${key}, ' ') - 1) NOT GLOB '*[0-9]*'
        THEN substr(${key}, instr(${key}, ' ') + 1) END`

const PREFIX = (key: string): string => `substr(${key}, 1, instr(${key}, ' ') - 1)`

/**
 * Resolves the grouping for the whole catalogue.
 *
 * Whole, not per playlist, and that is not laziness: whether a prefixed name
 * may collapse onto its unprefixed form depends on what every *other*
 * provider offers, so importing one playlist can change the grouping of
 * another's channels.
 *
 * Only rows whose answer changed are written. Most syncs change none, and
 * writing all of them again was most of what this cost.
 */
export function rebuildGrouping(): void {
  runNow(groupingSteps())
}

/** Channels looked at between two pauses. */
const IDS_PER_STEP = 2000

/** Two passes may overlap, so each keeps its working table under its own name. */
let passes = 0

export function* groupingSteps(): Steps<void> {
  const db = getDb()
  const table = `temp.grouping_${(passes += 1)}`

  db.exec(
    `CREATE TEMP TABLE ${table.slice(5)} AS SELECT DISTINCT gkey FROM (SELECT ${RAW_KEY} AS gkey FROM channels ch)`
  )
  yield
  try {
    db.exec(`CREATE UNIQUE INDEX ${table}_key ON ${table.slice(5)}(gkey)`)
    yield

    // Names that may lose their prefix: the bare form exists, and only one
    // prefix ever stands in front of it.
    const usable = new Set(
      db
        .prepare(
          `SELECT ${WITHOUT_PREFIX('k.gkey')} AS base
           FROM ${table} k
           WHERE ${WITHOUT_PREFIX('k.gkey')} IS NOT NULL
             AND ${WITHOUT_PREFIX('k.gkey')} IN (SELECT gkey FROM ${table})
           GROUP BY base
           HAVING COUNT(DISTINCT ${PREFIX('k.gkey')}) = 1`
        )
        .pluck()
        .all() as string[]
    )
    yield

    const read = db.prepare(
      `SELECT ch.id AS id, ${RAW_KEY} AS gkey, ch.group_key AS groupKey, ch.playlist_sort AS sort,
              COALESCE((SELECT p.sort_order FROM playlists p WHERE p.id = ch.playlist_id), 0) AS wantedSort
       FROM channels ch WHERE ch.id > ? ORDER BY ch.id LIMIT ${IDS_PER_STEP}`
    )
    const strip = db.prepare(`SELECT ${WITHOUT_PREFIX('one.gkey')} FROM (SELECT ? AS gkey) one`).pluck()
    const write = db.prepare('UPDATE channels SET group_key = ?, playlist_sort = ? WHERE id = ?')

    const piece = db.transaction((after: number): number | null => {
      const rows = read.all(after) as { id: number; gkey: string; groupKey: string; sort: number; wantedSort: number }[]
      for (const row of rows) {
        const base = usable.size > 0 ? (strip.get(row.gkey) as string | null) : null
        const wanted = base !== null && usable.has(base) ? base : row.gkey
        // The sort is the provider's position in the user's ordering, which
        // decides whose copy represents a group when nobody has starred one.
        if (wanted !== row.groupKey || row.wantedSort !== row.sort) write.run(wanted, row.wantedSort, row.id)
      }
      return rows.length === IDS_PER_STEP ? rows[rows.length - 1]!.id : null
    })

    for (let after: number | null = 0; after !== null; ) {
      after = piece(after)
      yield
    }
  } finally {
    db.exec(`DROP TABLE IF EXISTS ${table}`)
  }
}

/**
 * Packs a provider's position and a channel's id into one sortable number.
 *
 * `MIN()` over this is "the first copy in the user's own order", which is
 * what choosing a group's representative means — and it is a single
 * aggregate, so the whole choice happens in the same streamed pass that
 * counts the providers, with no window function and no sort.
 *
 * 2^32 as the stride, not a round decimal: SQLite integers are 64-bit, so
 * this is exact for any id below four billion and any ordering below two
 * billion, which is to say always. `% STRIDE` gives the id back unharmed.
 */
export const SORT_STRIDE = 4294967296

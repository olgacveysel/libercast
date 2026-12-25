import type { ContentKind } from '@shared/types'
import { normalizedKey } from '@main/sources/epgMatch'
import { saveEpisodes } from './vod'
import type { ParsedCategory, ParsedChannel } from '@main/sources/types'
import { fold, getDb } from '../index'
import { groupingSteps } from './grouping'
import { createLogger } from '@main/util/logger'
import { runNow, type Steps } from '@main/util/steps'

const log = createLogger('import')

export interface ImportCounts {
  categories: number
  channels: number
  removed: number
  /**
   * Set when the stale-row sweep was deliberately skipped.
   *
   * Not an error: the catalogue that did arrive is stored either way. It
   * means some rows the provider stopped listing are still here, and will go
   * on the next sync that looks healthy.
   */
  pruneSkipped?: 'empty' | 'shrank'
}

/**
 * Below this share of what is already stored, a sync is treated as suspect.
 *
 * Providers do trim their line-ups, but not by four fifths in one go. A
 * wrong guess here costs a stale row until the next sync; a wrong prune
 * costs the user their favourites and history, because those cascade off
 * `channels`. The two mistakes are not the same size, so this errs towards
 * keeping things.
 */
const SUSPECT_SHRINK = 0.2

/** Below this, a catalogue is too small for a ratio to mean anything. */
const SHRINK_FLOOR = 50

/**
 * Replaces one content kind of a playlist's catalog.
 *
 * Rows are upserted rather than deleted and re-inserted so that channel ids stay
 * stable — favorites, history and progress reference them. Anything the provider
 * stopped returning is removed afterwards by comparing `seen_at`.
 *
 * The prune is scoped to `kind`. It must be: a sync calls this three times for
 * the same playlist (live, then movies, then series), and an unscoped delete
 * would make each pass wipe the previous one's rows.
 */
export function importCatalog(
  playlistId: number,
  kind: ContentKind,
  categories: ParsedCategory[],
  channels: ParsedChannel[]
): ImportCounts {
  return runNow(importSteps(playlistId, kind, categories, channels))
}

/** Rows stored between two pauses. A few milliseconds' worth. */
const ROWS_PER_STEP = 200

/**
 * The same, a piece at a time.
 *
 * Each piece is a transaction of its own, so a sync that fails partway leaves
 * the new rows it got to beside the old ones. Nothing is lost by that: rows are
 * only ever removed at the very end, when everything has been stored.
 */
export function* importSteps(
  playlistId: number,
  kind: ContentKind,
  categories: ParsedCategory[],
  channels: ParsedChannel[]
): Steps<ImportCounts> {
  const db = getDb()
  const stamp = Date.now()

  const upsertCategory = db.prepare(
    `INSERT INTO categories (playlist_id, external_id, name, kind, sort_order)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(playlist_id, kind, external_id) DO UPDATE SET
       name = excluded.name,
       sort_order = excluded.sort_order`
  )

  const findCategory = db.prepare(
    'SELECT id FROM categories WHERE playlist_id = ? AND kind = ? AND external_id = ?'
  )

  const upsertChannel = db.prepare(
    `INSERT INTO channels
       (playlist_id, category_id, external_id, kind, name, name_folded, number, logo_url,
        epg_channel_id, stream_url, container_extension, is_adult, catchup_days, match_key,
        rating, year, provider_added_at, group_key,
        hidden, added_at, seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
     ON CONFLICT(playlist_id, external_id) DO UPDATE SET
       category_id = excluded.category_id,
       kind = excluded.kind,
       name = excluded.name,
       name_folded = excluded.name_folded,
       number = excluded.number,
       logo_url = excluded.logo_url,
       epg_channel_id = excluded.epg_channel_id,
       stream_url = excluded.stream_url,
       container_extension = excluded.container_extension,
       is_adult = excluded.is_adult,
       catchup_days = excluded.catchup_days,
       match_key = excluded.match_key,
       -- Only overwritten when the provider sent something. A panel that
       -- omits the rating on one sync must not erase the one it sent on the
       -- last, or a catalogue degrades a little every time it refreshes.
       rating = COALESCE(excluded.rating, channels.rating),
       year = COALESCE(excluded.year, channels.year),
       provider_added_at = COALESCE(excluded.provider_added_at, channels.provider_added_at),
       seen_at = excluded.seen_at`
  )

  let removed = 0
  let pruneSkipped: ImportCounts['pruneSkipped']

  /*
   * Whether it is safe to delete what this sync did not mention.
   *
   * The sweep below removes every row of this kind the provider did not
   * return. That is correct when the provider answered properly and
   * catastrophic when it did not: an Xtream panel having a bad minute, a
   * playlist served as an error page, an expired account answering with an
   * empty list — any of those deletes the whole catalogue, and favourites,
   * history and progress go with it on the foreign key.
   *
   * None of that is hypothetical enough to leave to chance, and the recovery
   * is a re-sync the user does not know they need.
   */
  const existing = (
    db
      .prepare('SELECT COUNT(*) AS n FROM channels WHERE playlist_id = ? AND kind = ?')
      .get(playlistId, kind) as { n: number }
  ).n

  if (channels.length === 0 && existing > 0) {
    pruneSkipped = 'empty'
  } else if (existing >= SHRINK_FLOOR && channels.length < existing * SUSPECT_SHRINK) {
    pruneSkipped = 'shrank'
  }

  /** Runs `each` over a list in transactions of a few rows, pausing between. */
  function* inPieces<T>(items: T[], each: (item: T) => void, size = ROWS_PER_STEP): Steps<void> {
    const piece = db.transaction((from: number) => {
      for (let i = from; i < Math.min(from + size, items.length); i++) each(items[i]!)
    })
    for (let from = 0; from < items.length; from += size) {
      piece(from)
      yield
    }
  }

  const categoryIds = new Map<string, number>()
  db.transaction(() => {
    categories.forEach((category, index) => {
      upsertCategory.run(playlistId, category.externalId, category.name, kind, index)
      const row = findCategory.get(playlistId, kind, category.externalId) as { id: number } | undefined
      if (row) categoryIds.set(category.externalId, row.id)
    })
  })()
  yield

  yield* inPieces(channels, (channel) => {
    const categoryId = channel.categoryExternalId ? categoryIds.get(channel.categoryExternalId) ?? null : null
    upsertChannel.run(
      playlistId,
      categoryId,
      channel.externalId,
      kind,
      channel.name,
      fold(channel.name),
      channel.number ?? null,
      channel.logoUrl ?? null,
      channel.epgChannelId ?? null,
      channel.streamUrl,
      channel.containerExtension ?? null,
      channel.isAdult ? 1 : 0,
      Math.max(0, Math.trunc(channel.catchupDays ?? 0)),
      // What the same channel on another provider will also normalise to.
      normalizedKey(channel.name),
      channel.rating ?? null,
      channel.year ?? null,
      channel.providerAddedAt ?? null,
      // Good enough until the grouping below: left empty, every new channel
      // would be one and the same in the all-sources list for that long.
      normalizedKey(channel.name) || `new:${playlistId}:${channel.externalId}`,
      stamp,
      stamp
    )
  })

  /*
   * Episodes a portal already told us about.
   *
   * Only portals set this: they put a show's episode numbers on the listing
   * row, so the episodes arrive with the catalogue and there is no per-show
   * call to make. Xtream fetches its episodes lazily instead, when somebody
   * opens a show, and leaves this undefined.
   *
   * Each show's episodes are written together, so a sync that fails partway
   * leaves a show with either its old ones or its new ones.
   */
  const withEpisodes = channels.filter((channel) => (channel.episodeNumbers?.length ?? 0) > 0)
  if (withEpisodes.length > 0) {
    const findChannel = db.prepare(
      'SELECT id FROM channels WHERE playlist_id = ? AND kind = ? AND external_id = ?'
    )
    const upsertEpisode = db.prepare(
      `INSERT INTO series_episodes
         (channel_id, external_id, season, episode, title, plot, duration_secs,
          container_extension, still_url)
       VALUES (?, ?, 1, ?, ?, NULL, NULL, NULL, NULL)
       ON CONFLICT(channel_id, external_id) DO UPDATE SET
         season = excluded.season,
         episode = excluded.episode,
         title = excluded.title`
    )
    const dropOthers = db.prepare(
      `DELETE FROM series_episodes
       WHERE channel_id = ?
         AND external_id NOT IN (SELECT value FROM json_each(?))`
    )

    yield* inPieces(withEpisodes, (channel) => {
      const row = findChannel.get(playlistId, kind, channel.externalId) as { id: number } | undefined
      if (!row) return

      const numbers = channel.episodeNumbers ?? []
      for (const number of numbers) {
        // A portal has no season dimension here — the number *is* the
        // episode, and it is also the identifier `create_link` is given, so
        // it is stored as the external id rather than renumbered.
        upsertEpisode.run(row.id, String(number), number, `Episode ${number}`)
      }
      // A show that lost episodes between syncs should lose them here too.
      dropOthers.run(row.id, JSON.stringify(numbers.map((number) => String(number))))
    }, 20)
  }

  // Shows whose episodes came along complete.
  const complete = channels.filter((channel) => channel.episodes !== undefined)
  if (complete.length > 0) {
    const findShow = db.prepare(
      'SELECT id FROM channels WHERE playlist_id = ? AND kind = ? AND external_id = ?'
    )
    const dropMissing = db.prepare(
      `DELETE FROM series_episodes
       WHERE channel_id = ? AND external_id NOT IN (SELECT value FROM json_each(?))`
    )
    yield* inPieces(complete, (channel) => {
      const row = findShow.get(playlistId, kind, channel.externalId) as { id: number } | undefined
      if (!row) return
      saveEpisodes(row.id, channel.episodes!)
      dropMissing.run(row.id, JSON.stringify(channel.episodes!.map((episode) => episode.externalId)))
    }, 10)
  }

  // Stale rows: this playlist AND this kind, not touched by this import.
  //
  // Skipped when the result looks wrong. What arrived is still stored, so a
  // genuine change is picked up; what is left behind is some rows the
  // provider no longer lists, which the next healthy sync removes.
  if (pruneSkipped) {
    log.warn(
      `not pruning ${kind} for playlist ${playlistId}: the sync returned ` +
        `${channels.length} where ${existing} are stored. ` +
        `Leaving the catalogue alone rather than deleting it.`
    )
  } else {
    const stale = db
      .prepare('SELECT id FROM channels WHERE playlist_id = ? AND kind = ? AND seen_at < ?')
      .pluck()
      .all(playlistId, kind, stamp) as number[]
    const drop = db.prepare('DELETE FROM channels WHERE id = ?')
    yield* inPieces(stale, (id) => {
      removed += drop.run(id).changes
    })
  }

  // Categories follow the same rule: deleting them while keeping the
  // channels would leave every row unfiled.
  if (!pruneSkipped) {
    db.prepare(
      `DELETE FROM categories
       WHERE playlist_id = ? AND kind = ?
         AND external_id NOT IN (SELECT value FROM json_each(?))`
    ).run(playlistId, kind, JSON.stringify(categories.map((c) => c.externalId)))
  }
  yield

  /*
    The grouping depends on every provider's names at once — whether a
    prefixed name may collapse onto its unprefixed form is decided by what
    the *other* sources offer — so importing one playlist can change how
    another's channels group. Resolved for the whole catalogue, here, where
    the names last changed.
  */
  yield* groupingSteps()

  return { categories: categories.length, channels: channels.length, removed, pruneSkipped }
}

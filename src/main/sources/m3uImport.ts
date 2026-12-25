import { getDb } from '@main/db'
import { importSteps, type ImportCounts } from '@main/db/repo/import'
import { getRules, setRules } from '@main/secure/parental'
import { runNow, type Steps } from '@main/util/steps'
import type { SortedPlaylist } from './m3uKinds'

export interface M3uCounts {
  live: ImportCounts
  movies: number
  series: number
  categories: number
  removed: number
}

/**
 * Stores a playlist's channels, films and shows.
 *
 * Films go first. They used to be stored as channels, under the same id, and
 * storing them again moves the row and keeps the favourite on it. If channels
 * went first, their clean-up would delete every film before it could move.
 */
export function importPlaylist(playlistId: number, sorted: SortedPlaylist): M3uCounts {
  return runNow(playlistSteps(playlistId, sorted))
}

/** The same, a piece at a time. See `importSteps`. */
export function* playlistSteps(playlistId: number, sorted: SortedPlaylist): Steps<M3uCounts> {
  const locks = lockedCategories(playlistId)
  const known = vodCategories(playlistId)

  // Skipped when there are none: most lists have only channels.
  const movies =
    sorted.movies.channels.length > 0
      ? yield* importSteps(playlistId, 'movie', sorted.movies.categories, sorted.movies.channels)
      : null
  const series =
    sorted.series.channels.length > 0
      ? yield* importSteps(playlistId, 'series', sorted.series.categories, sorted.series.channels)
      : null

  forgetEpisodesAsChannels(playlistId)
  carryLocks(playlistId, locks, known)

  const live = yield* importSteps(playlistId, 'live', sorted.live.categories, sorted.live.channels)
  return {
    live,
    movies: movies?.channels ?? 0,
    series: series?.channels ?? 0,
    categories: live.categories + (movies?.categories ?? 0) + (series?.categories ?? 0),
    removed: live.removed + (movies?.removed ?? 0) + (series?.removed ?? 0)
  }
}

/**
 * Episodes that an earlier version stored as channels.
 *
 * Named one by one rather than left to the usual clean-up, which rightly
 * refuses to run when most of a source's channels vanish at once.
 */
function forgetEpisodesAsChannels(playlistId: number): void {
  getDb()
    .prepare(
      `DELETE FROM channels
       WHERE playlist_id = ? AND kind = 'live' AND external_id IN (
         SELECT e.external_id FROM series_episodes e
         JOIN channels show ON show.id = e.channel_id
         WHERE show.playlist_id = ?
       )`
    )
    .run(playlistId, playlistId)
}

/** The categories of this source that are locked, by the provider's name. */
function lockedCategories(playlistId: number): string[] {
  const locked = new Set(getRules().lockedCategoryIds)
  if (locked.size === 0) return []
  const rows = getDb()
    .prepare("SELECT id, external_id AS externalId FROM categories WHERE playlist_id = ? AND kind = 'live'")
    .all(playlistId) as { id: number; externalId: string }[]
  return rows.filter((row) => locked.has(row.id)).map((row) => row.externalId)
}

function vodCategories(playlistId: number): { id: number; externalId: string }[] {
  return getDb()
    .prepare("SELECT id, external_id AS externalId FROM categories WHERE playlist_id = ? AND kind <> 'live'")
    .all(playlistId) as { id: number; externalId: string }[]
}

/**
 * Locks a film or show category that has just split off from a locked one.
 * Only a new one, so that unlocking it afterwards is not undone by a sync.
 */
function carryLocks(playlistId: number, locked: string[], before: { id: number }[]): void {
  if (locked.length === 0) return
  const known = new Set(before.map((category) => category.id))
  const fresh = vodCategories(playlistId).filter(
    (category) => !known.has(category.id) && locked.includes(category.externalId)
  )
  if (fresh.length === 0) return

  const rules = getRules()
  setRules({ ...rules, lockedCategoryIds: [...rules.lockedCategoryIds, ...fresh.map((category) => category.id)] })
}

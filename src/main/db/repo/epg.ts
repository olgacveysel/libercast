import type { EpgProgram, EpgState, GuideRow, GuideWindow, ChannelQuery } from '@shared/types'
import type { ParsedProgramme } from '@main/sources/types'
import type { Steps } from '@main/util/steps'
import { getDb } from '../index'
import { queryChannels } from './catalog'

interface EpgRow {
  id: number
  playlist_id: number
  epg_channel_id: string
  title: string
  description: string | null
  category: string | null
  starts_at: number
  ends_at: number
}

function toProgram(row: EpgRow): EpgProgram {
  return {
    id: row.id,
    epgChannelId: row.epg_channel_id,
    title: row.title,
    description: row.description,
    category: row.category,
    startsAt: row.starts_at,
    endsAt: row.ends_at
  }
}

/** Drops a playlist's guide data before a refresh writes the new set. */
/**
 * The highest programme id currently stored, as a watermark.
 *
 * The refresh used to delete the old guide before downloading the new one,
 * which meant a provider being slow or down left the user with no guide at
 * all until the next successful refresh. Rows cannot simply be buffered
 * instead — a full XMLTV feed is too large to hold — so the new set is
 * written alongside the old and one of the two is dropped at the end.
 *
 * The id does the work: it is autoincrement, so everything inserted after
 * this point sorts above it, and no schema change is needed to tell the two
 * apart.
 */
export function programmeWatermark(playlistId: number): number {
  const row = getDb()
    .prepare('SELECT COALESCE(MAX(id), 0) AS high FROM epg_programs WHERE playlist_id = ?')
    .get(playlistId) as { high: number }
  return row.high
}

/** Programmes removed between two pauses. */
const PROGRAMMES_PER_STEP = 2000
/** And channels, whose programmes run to a few hundred each. */
const CHANNELS_PER_STEP = 10

/**
 * Removes one source's programmes on one side of the watermark.
 *
 * Channel by channel, because that is how they lie in the index and mostly in
 * the table: taking them in order of id touched every page again and again, and
 * was fifteen times slower than one large delete.
 */
function* dropSide(playlistId: number, side: '<=' | '>', watermark: number): Steps<void> {
  const db = getDb()
  const channels = db
    .prepare('SELECT DISTINCT epg_channel_id FROM epg_programs WHERE playlist_id = ?')
    .pluck()
    .all(playlistId) as string[]
  const drop = db.prepare(
    `DELETE FROM epg_programs WHERE playlist_id = ? AND epg_channel_id = ? AND id ${side} ?`
  )
  const piece = db.transaction((from: number) => {
    for (const channel of channels.slice(from, from + CHANNELS_PER_STEP)) drop.run(playlistId, channel, watermark)
  })
  for (let from = 0; from < channels.length; from += CHANNELS_PER_STEP) {
    yield
    piece(from)
  }
}

/** Drops the guide that was there before the watermark: the refresh worked. */
export function dropProgramsUpTo(playlistId: number, watermark: number): Steps<void> {
  return dropSide(playlistId, '<=', watermark)
}

/** Drops what this refresh inserted: it did not work, so the old guide stays. */
export function dropProgramsAfter(playlistId: number, watermark: number): Steps<void> {
  return dropSide(playlistId, '>', watermark)
}

export function clearPrograms(playlistId: number): void {
  getDb().prepare('DELETE FROM epg_programs WHERE playlist_id = ?').run(playlistId)
}

export function insertPrograms(playlistId: number, programmes: ParsedProgramme[]): number {
  const db = getDb()
  const insert = db.prepare(
    `INSERT INTO epg_programs
       (playlist_id, epg_channel_id, title, description, category, starts_at, ends_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )

  const write = db.transaction(() => {
    for (const programme of programmes) {
      insert.run(
        playlistId,
        programme.channelId,
        programme.title,
        programme.description,
        programme.category,
        programme.startsAt,
        programme.endsAt
      )
    }
  })
  write()

  return programmes.length
}

/** Guide data older than the cutoff is dead weight; drop it after a refresh. */
export function* prunePrograms(before: number): Steps<number> {
  const drop = getDb().prepare(
    `DELETE FROM epg_programs WHERE id IN (
       SELECT id FROM epg_programs WHERE ends_at < ? LIMIT ${PROGRAMMES_PER_STEP}
     )`
  )
  for (let total = 0; ; ) {
    const { changes } = drop.run(before)
    total += changes
    if (changes < PROGRAMMES_PER_STEP) return total
    yield
  }
}

/**
 * How many of a playlist's channels have at least one programme.
 * The usual EPG complaint is a `tvg-id` mismatch, and this is what surfaces it.
 */
export function coverage(playlistId: number): { matched: number; total: number } {
  return getDb()
    .prepare(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(EXISTS (
                SELECT 1 FROM epg_programs p
                WHERE p.playlist_id = ${EFFECTIVE_EPG_SOURCE} AND p.epg_channel_id = ${EFFECTIVE_EPG_ID}
              )), 0) AS matched
       FROM channels ch
       WHERE ch.playlist_id = ? AND ch.kind = 'live'`
    )
    .get(playlistId) as { matched: number; total: number }
}

export function saveState(
  playlistId: number,
  programmeCount: number,
  matchedChannels: number,
  sourceUrl: string
): void {
  getDb()
    .prepare(
      `INSERT INTO epg_state (playlist_id, refreshed_at, programme_count, matched_channels, source_url)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(playlist_id) DO UPDATE SET
         refreshed_at = excluded.refreshed_at,
         programme_count = excluded.programme_count,
         matched_channels = excluded.matched_channels,
         source_url = excluded.source_url`
    )
    .run(playlistId, Date.now(), programmeCount, matchedChannels, sourceUrl)
}

export function getState(playlistId: number): EpgState | null {
  const row = getDb().prepare('SELECT * FROM epg_state WHERE playlist_id = ?').get(playlistId) as
    | { refreshed_at: number; programme_count: number; matched_channels: number; source_url: string | null }
    | undefined

  if (!row) {
    // Never refreshed, but its channels may be in another source's guide.
    const { matched } = coverage(playlistId)
    return matched > 0
      ? { refreshedAt: null, programmeCount: 0, matchedChannels: matched, sourceUrl: null }
      : null
  }
  return {
    refreshedAt: row.refreshed_at,
    programmeCount: row.programme_count,
    matchedChannels: row.matched_channels,
    sourceUrl: row.source_url
  }
}

/**
 * One window of the guide grid: a page of channels and every programme that
 * overlaps the window, fetched in two queries rather than one per row.
 */
export function guideWindow(
  query: ChannelQuery,
  startsAt: number,
  endsAt: number
): GuideWindow {
  const channels = queryChannels({ ...query, kind: 'live' })
  const wanted = guideKeys(channels.map((c) => ({ sourceId: c.epgSourceId, epgChannelId: c.epgChannelId })))

  const byChannel = new Map<string, EpgProgram[]>()

  if (wanted.count > 0) {
    const rows = getDb()
      .prepare(
        `SELECT * FROM epg_programs
         WHERE (playlist_id, epg_channel_id) IN (${wanted.sql})
           AND starts_at < ? AND ends_at > ?
         ORDER BY starts_at`
      )
      .all(...wanted.params, endsAt, startsAt) as EpgRow[]

    for (const row of rows) {
      const key = guideKey(row.playlist_id, row.epg_channel_id)
      const bucket = byChannel.get(key)
      if (bucket) bucket.push(toProgram(row))
      else byChannel.set(key, [toProgram(row)])
    }
  }

  const rows: GuideRow[] = channels.map((channel) => ({
    channel,
    programmes: channel.epgChannelId
      ? byChannel.get(guideKey(channel.epgSourceId, channel.epgChannelId)) ?? []
      : []
  }))

  return { startsAt, endsAt, rows, totalChannels: rows.length }
}

export function programmesForChannel(
  sourceId: number,
  epgChannelId: string,
  from: number,
  to: number
): EpgProgram[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM epg_programs
       WHERE playlist_id = ? AND epg_channel_id = ? AND starts_at < ? AND ends_at > ?
       ORDER BY starts_at`
    )
    .all(sourceId, epgChannelId, to, from) as EpgRow[]
  return rows.map(toProgram)
}

/* ------------------------------------------------------------------ */
/* Guide channel matching                                              */
/* ------------------------------------------------------------------ */

import type { EpgGuideChannel, EpgMatchRow } from '@shared/types'
import { fold } from '../index'

/**
 * The id a channel actually uses for the guide.
 *
 * A manual or automatic correction wins over whatever the provider advertised,
 * and this expression is spliced into every query that joins guide data so the
 * correction cannot be forgotten in one of them.
 */
export const EFFECTIVE_EPG_ID = "COALESCE(NULLIF(ch.epg_override_id, ''), NULLIF(ch.epg_channel_id, ''))"

/**
 * The source whose guide that id is in.
 *
 * An id means nothing without it. Providers number their guides "ch12", and
 * two accounts with one provider hold the same ids twice, so looking an id up
 * on its own finds somebody else's channel or every programme two times over.
 */
export const EFFECTIVE_EPG_SOURCE =
  "CASE WHEN NULLIF(ch.epg_override_id, '') IS NULL THEN ch.playlist_id ELSE COALESCE(ch.epg_override_source, ch.playlist_id) END"

export function guideKey(sourceId: number, epgChannelId: string): string {
  return `${sourceId} ${epgChannelId}`
}

/** The right-hand side of `(playlist_id, epg_channel_id) IN (…)`. */
export function guideKeys(
  wanted: { sourceId: number; epgChannelId: string | null }[]
): { sql: string; params: unknown[]; count: number } {
  const unique = new Map<string, [number, string]>()
  for (const { sourceId, epgChannelId } of wanted) {
    if (epgChannelId) unique.set(guideKey(sourceId, epgChannelId), [sourceId, epgChannelId])
  }
  return {
    sql: `VALUES ${[...unique].map(() => '(?, ?)').join(', ')}`,
    params: [...unique.values()].flat(),
    count: unique.size
  }
}

export function replaceGuideChannels(playlistId: number, channels: EpgGuideChannel[]): number {
  const db = getDb()

  const insert = db.prepare(
    `INSERT INTO epg_channels (playlist_id, epg_channel_id, display_name, name_folded, icon_url)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(playlist_id, epg_channel_id) DO UPDATE SET
       display_name = excluded.display_name,
       name_folded = excluded.name_folded,
       icon_url = excluded.icon_url`
  )

  const write = db.transaction(() => {
    db.prepare('DELETE FROM epg_channels WHERE playlist_id = ?').run(playlistId)
    for (const channel of channels) {
      insert.run(playlistId, channel.epgChannelId, channel.displayName, fold(channel.displayName), channel.iconUrl)
    }
  })
  write()

  return channels.length
}

export function listGuideChannels(playlistId: number): EpgGuideChannel[] {
  return (
    getDb()
      .prepare(
        `SELECT epg_channel_id AS epgChannelId, display_name AS displayName, icon_url AS iconUrl
         FROM epg_channels WHERE playlist_id = ? ORDER BY display_name`
      )
      .all(playlistId) as EpgGuideChannel[]
  )
}

/**
 * Every live channel with its current matching state.
 *
 * `matched` is computed against real programme rows rather than against the
 * channel list, because a feed can declare a channel and then carry no
 * programmes for it — which looks identical to a broken match from the guide.
 */
export function matchRows(playlistId: number, onlyUnmatched: boolean): EpgMatchRow[] {
  const rows = getDb()
    .prepare(
      `SELECT ch.id AS channelId,
              ch.name AS channelName,
              ch.logo_url AS logoUrl,
              NULLIF(ch.epg_channel_id, '') AS providerEpgId,
              NULLIF(ch.epg_override_id, '') AS overrideId,
              ch.epg_override_auto AS overrideAuto,
              gc.display_name AS matchedName,
              CASE WHEN gc.playlist_id <> ch.playlist_id THEN src.name END AS matchedSource,
              CASE WHEN EXISTS (
                SELECT 1 FROM epg_programs p
                WHERE p.playlist_id = ${EFFECTIVE_EPG_SOURCE}
                  AND p.epg_channel_id = ${EFFECTIVE_EPG_ID}
              ) THEN 1 ELSE 0 END AS matched
       FROM channels ch
       LEFT JOIN epg_channels gc
              ON gc.playlist_id = ${EFFECTIVE_EPG_SOURCE}
             AND gc.epg_channel_id = ${EFFECTIVE_EPG_ID}
       LEFT JOIN playlists src ON src.id = gc.playlist_id
       WHERE ch.playlist_id = ? AND ch.kind = 'live' AND ch.hidden = 0
       ORDER BY ch.name_folded`
    )
    .all(playlistId) as (Omit<EpgMatchRow, 'overrideAuto' | 'matched'> & {
    overrideAuto: number
    matched: number
  })[]

  const mapped = rows.map((row) => ({
    ...row,
    overrideAuto: row.overrideAuto === 1,
    matched: row.matched === 1
  }))

  return onlyUnmatched ? mapped.filter((row) => !row.matched) : mapped
}

/** A choice made by hand, or null to go back to the provider's own id. */
export function setOverride(channelId: number, epgChannelId: string | null, sourceId: number | null): void {
  getDb()
    .prepare(
      'UPDATE channels SET epg_override_id = ?, epg_override_source = ?, epg_override_auto = 0 WHERE id = ?'
    )
    .run(epgChannelId, epgChannelId === null ? null : sourceId, channelId)
}

/* ---- what the matcher reads and writes ---- */

/** Every guide channel that has something on, in every source. */
export function guideEntries(): { sourceId: number; epgChannelId: string; displayName: string }[] {
  return getDb()
    .prepare(
      `SELECT gc.playlist_id AS sourceId, gc.epg_channel_id AS epgChannelId, gc.display_name AS displayName
       FROM epg_channels gc
       WHERE EXISTS (
         SELECT 1 FROM epg_programs p
         WHERE p.playlist_id = gc.playlist_id AND p.epg_channel_id = gc.epg_channel_id
       )
       ORDER BY gc.playlist_id, gc.id`
    )
    .all() as { sourceId: number; epgChannelId: string; displayName: string }[]
}

export interface MatchableChannel {
  channelId: number
  name: string
  category: string
  providerEpgId: string | null
  overrideId: string | null
  overrideSource: number | null
  overrideAuto: boolean
  /** Whether the provider's id leads to programmes, so nothing needs finding. */
  ownIdWorks: boolean
}

export function channelsToMatch(playlistId: number): MatchableChannel[] {
  const db = getDb()
  const working = new Set(
    db
      .prepare('SELECT DISTINCT epg_channel_id FROM epg_programs WHERE playlist_id = ?')
      .pluck()
      .all(playlistId) as string[]
  )

  const rows = db
    .prepare(
      `SELECT ch.id AS channelId, ch.name AS name, COALESCE(cat.name, '') AS category,
              NULLIF(ch.epg_channel_id, '') AS providerEpgId,
              NULLIF(ch.epg_override_id, '') AS overrideId,
              ch.epg_override_source AS overrideSource,
              ch.epg_override_auto AS overrideAuto
       FROM channels ch
       LEFT JOIN categories cat ON cat.id = ch.category_id
       WHERE ch.playlist_id = ? AND ch.kind = 'live' AND ch.hidden = 0`
    )
    .all(playlistId) as (Omit<MatchableChannel, 'overrideAuto' | 'ownIdWorks'> & { overrideAuto: number })[]

  return rows.map((row) => ({
    ...row,
    overrideAuto: row.overrideAuto === 1,
    ownIdWorks: row.providerEpgId !== null && working.has(row.providerEpgId)
  }))
}

export interface GuideChoice {
  channelId: number
  epgChannelId: string | null
  sourceId: number | null
}

/** Stores what the matcher found, except where somebody chose meanwhile. */
export function applyGuideChoices(choices: GuideChoice[]): void {
  const db = getDb()
  const update = db.prepare(
    `UPDATE channels SET epg_override_id = ?, epg_override_source = ?, epg_override_auto = ?
     WHERE id = ? AND (NULLIF(epg_override_id, '') IS NULL OR epg_override_auto = 1)`
  )
  db.transaction(() => {
    for (const { channelId, epgChannelId, sourceId } of choices) {
      update.run(epgChannelId, sourceId, epgChannelId === null ? 0 : 1, channelId)
    }
  })()
}

/** Keeps the count on the guide screen true after a matching pass. */
export function refreshMatchedCount(playlistId: number): void {
  const stored = getDb().prepare('SELECT 1 FROM epg_state WHERE playlist_id = ?').get(playlistId)
  if (!stored) return
  getDb()
    .prepare('UPDATE epg_state SET matched_channels = ? WHERE playlist_id = ?')
    .run(coverage(playlistId).matched, playlistId)
}

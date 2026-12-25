/**
 * Telling films and episodes apart from channels in an M3U playlist.
 *
 * The format has one kind of entry, so a provider's list of 2,000 channels,
 * 17,000 films and 58,000 episodes arrives as 77,000 of the same thing. What
 * gives them away is the address and the name, and the rule for doubt is that
 * an entry stays a channel: a film among the channels can still be found and
 * played, a channel filed as a film loses its guide and its recordings.
 */

import { createHash } from 'node:crypto'
import type { ParsedCatalog, ParsedCategory, ParsedChannel, ParsedEpisode } from './types'

export interface SortedPlaylist {
  live: ParsedCatalog
  movies: ParsedCatalog
  series: ParsedCatalog
}

/** Containers nobody broadcasts in. */
const FILM_ONLY = new Set(['mkv', 'avi', 'm4v', 'mov', 'divx'])
/** Mostly films, but some small stations stream in these. */
const FILM_USUALLY = new Set(['mp4', 'mpg', 'mpeg', 'wmv', 'flv', 'webm'])

/** "Harbour Nights S02E05 - The Storm": show, season, episode, title. */
const EPISODE = /^(.+?)[\s._-]*\bS(\d{1,3})[\s._-]*E(\d{1,4})\b[\s._:-]*(.*)$/iu
/** "Harbour Nights (2019)", also with a word or two about quality after it. */
const YEAR = /\(((?:19|20)\d{2})\)(?:\s*(?:4k|uhd|fhd|hd|vf|vostfr|multi))*\s*$/i

type Verdict = 'episode' | 'film' | 'maybe' | 'channel'

/** The folder Xtream panels put in front of the account: /movie/user/pass/1.mkv */
function folder(url: string): string {
  return /^[a-z][a-z0-9+.-]*:\/\/[^/]+\/(live|movie|series)\//i.exec(url)?.[1]?.toLowerCase() ?? ''
}

function judge(channel: ParsedChannel): Verdict {
  const place = folder(channel.streamUrl)
  if (place === 'live') return 'channel'
  if (EPISODE.test(channel.name)) return 'episode'
  // A series address with no episode number in the name can only be played as
  // it is, which is what a film does.
  if (place === 'movie' || place === 'series') return 'film'

  const extension = channel.containerExtension ?? ''
  if (FILM_ONLY.has(extension)) return 'film'
  if (FILM_USUALLY.has(extension)) return YEAR.test(channel.name) ? 'film' : 'maybe'
  return YEAR.test(channel.name) ? 'maybe' : 'channel'
}

export function sortByKind(catalog: ParsedCatalog): SortedPlaylist {
  const verdicts = catalog.channels.map(judge)

  // The doubtful ones go with their neighbours: a bare .mp4 in a category of
  // films is a film, and in a list of stations it is a station.
  const neighbours = new Map<string | null, { films: number; channels: number }>()
  catalog.channels.forEach((channel, i) => {
    const tally = neighbours.get(channel.categoryExternalId) ?? { films: 0, channels: 0 }
    if (verdicts[i] === 'channel') tally.channels += 1
    else if (verdicts[i] !== 'maybe') tally.films += 1
    neighbours.set(channel.categoryExternalId, tally)
  })

  const live: ParsedChannel[] = []
  const movies: ParsedChannel[] = []
  const shows = new Map<string, ParsedChannel & { episodes: ParsedEpisode[] }>()

  catalog.channels.forEach((channel, i) => {
    const verdict = verdicts[i]!
    const around = neighbours.get(channel.categoryExternalId)!

    if (verdict === 'episode') addEpisode(shows, channel)
    else if (verdict === 'film' || (verdict === 'maybe' && around.films > around.channels)) {
      const year = YEAR.exec(channel.name)
      movies.push({ ...channel, number: null, epgChannelId: null, year: year ? Number(year[1]) : null })
    } else live.push(channel)
  })

  const only = (kind: ParsedCatalog['kind'], channels: ParsedChannel[]): ParsedCatalog => {
    const used = new Set(channels.map((channel) => channel.categoryExternalId))
    const categories: ParsedCategory[] = catalog.categories.filter((c) => used.has(c.externalId))
    return { kind, categories, channels }
  }

  return { live: only('live', live), movies: only('movie', movies), series: only('series', [...shows.values()]) }
}

function addEpisode(
  shows: Map<string, ParsedChannel & { episodes: ParsedEpisode[] }>,
  channel: ParsedChannel
): void {
  const [, rawShow, season, episode, title] = EPISODE.exec(channel.name)!
  const name = rawShow!.trim()

  // Per category, because the same show is often listed twice, dubbed in one
  // and subtitled in the other, and those must not be shuffled together.
  const key = `${channel.categoryExternalId ?? ''}|${name.toLowerCase()}`
  let show = shows.get(key)
  if (!show) {
    show = {
      externalId: `series:${createHash('sha1').update(key).digest('hex').slice(0, 16)}`,
      name,
      categoryExternalId: channel.categoryExternalId,
      number: null,
      logoUrl: channel.logoUrl ?? null,
      epgChannelId: null,
      streamUrl: '',
      containerExtension: null,
      isAdult: false,
      episodes: []
    }
    shows.set(key, show)
  }

  show.logoUrl ??= channel.logoUrl ?? null
  show.isAdult ||= channel.isAdult ?? false
  show.episodes.push({
    externalId: channel.externalId,
    season: Number(season),
    episode: Number(episode),
    title: title!.trim() || `Episode ${Number(episode)}`,
    plot: null,
    durationSecs: null,
    containerExtension: channel.containerExtension ?? null,
    stillUrl: null,
    streamUrl: channel.streamUrl
  })
}

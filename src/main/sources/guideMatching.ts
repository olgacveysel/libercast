import type { EpgAutoMatchResult, EpgMatchSuggestion } from '@shared/types'
import * as epgRepo from '@main/db/repo/epg'
import { listPlaylists } from '@main/db/repo/playlists'
import { createLogger, errorMessage } from '@main/util/logger'
import { rankCandidates } from './epgMatch'
import { channelCountry, describeName, GuideIndex, type GuideEntry } from './guideMatch'

const log = createLogger('epg')

/**
 * Channels handled before the app gets a turn. Lists reach a quarter of a
 * million rows, and this runs in the process that also feeds the picture.
 */
const SLICE = 2000

const breathe = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/** One at a time: two passes over the same rows would undo each other. */
let queue: Promise<unknown> = Promise.resolve()

/**
 * Finds guide entries for channels whose own guide id leads nowhere.
 *
 * Every source's guide is searched, the channel's own first. Many sources have
 * no guide at all, and the same channel is often listed in another one's.
 *
 * Choices made by hand are never touched, because being told your fix was
 * undone is worse than never having had the feature.
 */
export function matchGuides(playlistIds: number[]): Promise<EpgAutoMatchResult> {
  const run = queue.then(() => matchNow(playlistIds))
  queue = run.catch(() => undefined)
  return run
}

/** For when a guide or a list has changed. Never the reason something fails. */
export async function matchEverySource(): Promise<void> {
  try {
    await matchGuides(listPlaylists().map((playlist) => playlist.id))
  } catch (error) {
    log.warn('could not match channels to the guide', errorMessage(error))
  }
}

async function matchNow(playlistIds: number[]): Promise<EpgAutoMatchResult> {
  const total: EpgAutoMatchResult = { examined: 0, matched: 0, borrowed: 0, ambiguous: 0, absent: 0 }
  const entries = epgRepo.guideEntries()
  await findOutWhoUses(entries)
  const index = new GuideIndex(entries)

  for (const playlistId of playlistIds) {
    const result: EpgAutoMatchResult = { examined: 0, matched: 0, borrowed: 0, ambiguous: 0, absent: 0 }
    const changes: epgRepo.GuideChoice[] = []

    let seen = 0
    for (const row of epgRepo.channelsToMatch(playlistId)) {
      if (++seen % SLICE === 0) await breathe()
      if (row.overrideId && !row.overrideAuto) continue

      let choice: GuideEntry | null = null
      if (!row.ownIdWorks) {
        result.examined += 1
        const outcome = index.find({ ...row, sourceId: playlistId })
        if (outcome.kind === 'match') {
          choice = outcome.entry
          result.matched += 1
          if (choice.sourceId !== playlistId) result.borrowed += 1
        } else {
          result[outcome.kind] += 1
        }
      }

      // Nearly every pass finds what the last one did, so only news is written.
      if ((choice?.epgChannelId ?? null) !== row.overrideId || (choice?.sourceId ?? null) !== row.overrideSource) {
        changes.push({
          channelId: row.channelId,
          epgChannelId: choice?.epgChannelId ?? null,
          sourceId: choice?.sourceId ?? null
        })
      }
    }

    epgRepo.applyGuideChoices(changes)
    epgRepo.refreshMatchedCount(playlistId)
    if (changes.length > 0) {
      log.info(
        `source ${playlistId}: ${result.matched} channel(s) matched to the guide by name ` +
          `(${result.borrowed} from another source's guide), ${result.ambiguous} in several countries, ` +
          `${result.absent} in no guide`
      )
    }

    for (const key of Object.keys(total) as (keyof EpgAutoMatchResult)[]) total[key] += result[key]
    await breathe()
  }

  return total
}

/**
 * Guide entries often carry no country, but the channels that already use one
 * do: an entry used only from "Almanya - Germany" is the German one.
 */
async function findOutWhoUses(entries: GuideEntry[]): Promise<void> {
  const bySource = new Map<number, Map<string, GuideEntry>>()
  for (const entry of entries) {
    if (describeName(entry.displayName).country) continue
    const own = bySource.get(entry.sourceId) ?? new Map<string, GuideEntry>()
    own.set(entry.epgChannelId, entry)
    bySource.set(entry.sourceId, own)
  }

  for (const [sourceId, own] of bySource) {
    const countries = new Map<GuideEntry, Set<string>>()
    let seen = 0
    for (const row of epgRepo.channelsToMatch(sourceId)) {
      if (++seen % SLICE === 0) await breathe()
      const entry = row.providerEpgId ? own.get(row.providerEpgId) : undefined
      if (!entry) continue
      const country = channelCountry({ ...row, sourceId, providerEpgId: null })
      if (!country) continue
      const known = countries.get(entry) ?? new Set<string>()
      countries.set(entry, known.add(country))
    }
    for (const [entry, known] of countries) entry.usedIn = known.size === 1 ? [...known][0]! : null
  }
}

/** Ranked guide channels for one provider channel, for the override screen. */
export function suggestionsFor(playlistId: number, channelName: string): EpgMatchSuggestion[] {
  const names = new Map(listPlaylists().map((playlist) => [playlist.id, playlist.name]))
  const wanted = describeName(channelName).country

  // Two accounts with one provider bring the same guide twice.
  const offered = new Set<string>()
  const entries = epgRepo
    .guideEntries()
    .sort((a, b) => Number(b.sourceId === playlistId) - Number(a.sourceId === playlistId))
    .filter((entry) => {
      const key = `${entry.epgChannelId}\n${entry.displayName}`
      if (offered.has(key)) return false
      offered.add(key)
      return true
    })

  const sameCountry = (name: string): number =>
    wanted !== null && describeName(name).country === wanted ? 1 : 0

  return rankCandidates(channelName, entries, 60)
    .sort((a, b) => b.score - a.score || sameCountry(b.displayName) - sameCountry(a.displayName))
    .slice(0, 25)
    .map((entry) => ({
      epgChannelId: entry.epgChannelId,
      displayName: entry.displayName,
      score: entry.score,
      sourceId: entry.sourceId,
      sourceName: entry.sourceId === playlistId ? null : names.get(entry.sourceId) ?? null
    }))
}

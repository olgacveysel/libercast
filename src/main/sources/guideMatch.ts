/**
 * Finding the guide entry for a channel whose own guide id leads nowhere.
 *
 * The rule is that the wrong guide is worse than none. Scoring how alike two
 * names look was tried first, and on real lists most of what it accepted was
 * wrong: a short guide name is contained in a great many longer ones, so every
 * "Series 24/7 | …" row was given the listings of a channel called "Series".
 * So names have to be the *same* here, once everything that is not the name —
 * country, picture quality, feed numbers, decorative letters — is taken off,
 * and the countries must not contradict each other.
 *
 * Separate from `epgMatch`, whose rules decide which streams may replace each
 * other during playback and are relied on elsewhere.
 */

import { categoryCountry, idCountry, leadingCountry, trailingCountry } from './countries'

export interface GuideEntry {
  /** The source whose guide this entry is in. */
  sourceId: number
  epgChannelId: string
  displayName: string
  /** Country of the channels already using this entry, when they agree. */
  usedIn?: string | null
}

export interface ChannelToMatch {
  sourceId: number
  name: string
  category: string
  providerEpgId: string | null
}

export type GuideOutcome =
  | { kind: 'match'; entry: GuideEntry }
  /** The name is there, for several countries, and nothing says which. */
  | { kind: 'ambiguous' }
  /** No guide lists this channel, which no matching can fix. */
  | { kind: 'absent' }

/** Letters some lists use for decoration, which Unicode does not fold itself. */
const STYLED: Record<string, string> = {
  ᴀ: 'a', ʙ: 'b', ᴄ: 'c', ᴅ: 'd', ᴇ: 'e', ꜰ: 'f', ɢ: 'g', ʜ: 'h', ɪ: 'i', ᴊ: 'j', ᴋ: 'k', ʟ: 'l', ᴍ: 'm',
  ɴ: 'n', ᴏ: 'o', ᴘ: 'p', ǫ: 'q', ʀ: 'r', ꜱ: 's', ᴛ: 't', ᴜ: 'u', ᴠ: 'v', ᴡ: 'w', ʏ: 'y', ᴢ: 'z',
  ı: 'i', ß: 'ss', ø: 'o', đ: 'd', ł: 'l', æ: 'ae', œ: 'oe'
}
const STYLED_LETTERS = new RegExp(`[${Object.keys(STYLED).join('')}]`, 'gu')

/** Words about the picture, the sound or the subtitles, never the channel. */
const QUALITY = new Set(
  ('hd fhd uhd qhd quadhd sd hq lq 4k 8k hdr hdr10 1080 1080p 1080i 720 720p 576p 576i 540p 480p 360p 240p ' +
    'hevc h264 h265 x264 x265 raw vip premium+++ 25fps 30fps 50fps 60fps fps legendado dublado').split(' ')
)
/** "Line 1", "Backup 2": the word and the number after it are both the feed's. */
const FEED = new Set('hat line opt option alt backup yedek server src source feed stream mirror'.split(' '))
/** Added and left out freely: "Alto TV" and "Alto" are one channel. */
const FILLER = new Set('tv channel kanal television network'.split(' '))
/** Notes some public lists add: "[Geo-blocked]", "(A)". */
const NOTES = /\[(?:not 24\/7|geo-?blocked)\]|[([]\s*\p{L}\s*[)\]]/giu

export function guideWords(value: string): string[] {
  const raw = value
    .replace(NOTES, ' ')
    .replace(/\bh\.(?=26[45]\b)/gi, 'h')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(STYLED_LETTERS, (letter) => STYLED[letter]!)
    .split(/[^\p{L}\p{N}+]+/u)
    .filter((word) => word.length > 0 && !/^\+{1,}$/.test(word))

  const words: string[] = []
  for (let i = 0; i < raw.length; i++) {
    const word = raw[i]!
    if (FEED.has(word)) {
      if (/^\d+$/.test(raw[i + 1] ?? '')) i += 1
      continue
    }
    if (!QUALITY.has(word)) words.push(word)
  }
  return words
}

/** Joined without spaces, so "Alto2" is "Alto 2" — but "1 12" is not "11 2". */
function join(words: string[]): string {
  return words.join(' ').replace(/(\d) (?=\d)/g, '$1.').replace(/ /g, '')
}

interface NameParts {
  country: string | null
  /** The whole name. */
  exact: string
  /** Without filler words, or empty when too little is left to go by. */
  loose: string
}

/** Takes a name apart into its country and what identifies the channel. */
export function describeName(name: string): NameParts {
  const lead = leadingCountry(name)
  let words = guideWords(lead.rest)
  let country = lead.country

  const trail = trailingCountry(words)
  if (trail) {
    // "UK: Alto Germany" is some third thing; leave its name whole.
    if (country === null || country === trail.country) {
      words = words.slice(0, -trail.length)
      country = trail.country
    }
  }

  const core = join(words.filter((word) => !FILLER.has(word)))
  return {
    country,
    exact: join(words),
    // "Kanal 8" and "8 TV" must not meet at "8", nor "K-TV" and "K" at "k".
    loose: (core.match(/\p{L}/gu) ?? []).length >= 3 ? core : ''
  }
}

/** The channel's country, from the most to the least deliberate sign of it. */
export function channelCountry(channel: ChannelToMatch): string | null {
  return (
    describeName(channel.name).country ??
    (channel.category ? categoryCountry(channel.category, guideWords(channel.category)) : null) ??
    (channel.providerEpgId ? idCountry(channel.providerEpgId) : null)
  )
}

interface Indexed {
  entry: GuideEntry
  country: string | null
}

/** Guide entries, looked up by name rather than compared one by one. */
export class GuideIndex {
  private readonly exact = new Map<string, Indexed[]>()
  private readonly loose = new Map<string, Indexed[]>()

  constructor(entries: GuideEntry[]) {
    for (const entry of entries) {
      const parts = describeName(entry.displayName)
      const item = { entry, country: parts.country ?? entry.usedIn ?? idCountry(entry.epgChannelId) }
      if (parts.exact) push(this.exact, parts.exact, item)
      if (parts.loose) push(this.loose, parts.loose, item)
    }
  }

  find(channel: ChannelToMatch): GuideOutcome {
    const parts = describeName(channel.name)
    const country = channelCountry(channel)
    let ambiguous = false

    for (const [index, key] of [
      [this.exact, parts.exact],
      [this.loose, parts.loose]
    ] as const) {
      const found = key ? index.get(key) : undefined
      if (!found) continue

      const own = found.filter((item) => item.entry.sourceId === channel.sourceId)
      const result = this.choose(own, country, true) ?? this.choose(found, country, false)
      if (result === 'ambiguous') ambiguous = true
      else if (result) return { kind: 'match', entry: result }
    }

    return { kind: ambiguous ? 'ambiguous' : 'absent' }
  }

  private choose(items: Indexed[], country: string | null, own: boolean): GuideEntry | 'ambiguous' | null {
    if (items.length === 0) return null

    if (country) {
      const same = items.find((item) => item.country === country)
      if (same) return same.entry
      // A provider's own guide often leaves the country off. Somebody else's
      // guide without a country could be anyone's, so that is not taken.
      return own ? items.find((item) => item.country === null)?.entry ?? null : null
    }

    if (!own) return 'ambiguous'
    const countries = new Set(items.map((item) => item.country))
    return countries.size === 1 ? items[0]!.entry : 'ambiguous'
  }
}

function push(map: Map<string, Indexed[]>, key: string, item: Indexed): void {
  const list = map.get(key)
  if (list) list.push(item)
  else map.set(key, [item])
}

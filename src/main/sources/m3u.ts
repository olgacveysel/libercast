import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { ParsedCatalog, ParsedChannel, ParsedCategory } from './types'
import { requestText, type FetchOptions } from '@main/util/http'
import { runInSteps, runNow, type Steps } from '@main/util/steps'

const EXTINF = /^#EXTINF:\s*-?\d+(?:\.\d+)?/
const ATTRIBUTE = /([a-zA-Z0-9-_]+)="([^"]*)"/g
const UNCATEGORIZED = '__uncategorized__'

interface Entry {
  attributes: Record<string, string>
  title: string
  url: string
  /** #EXTVLCOPT / #EXTGRP directives seen between EXTINF and the URL. */
  group?: string
}

/**
 * Parses an M3U playlist.
 *
 * Written as a single pass over lines rather than a regex over the whole file,
 * because provider playlists reach 40-80 MB and a global regex on a string that
 * size stalls the process for seconds.
 */
export function parseM3u(content: string): ParsedCatalog {
  return runNow(parseSteps(content))
}

/** Lines, or entries, handled between two pauses. */
const PER_STEP = 1000

/** The same, a piece at a time. See `util/steps`. */
export function* parseSteps(content: string): Steps<ParsedCatalog> {
  const entries: Entry[] = []
  let pending: Entry | null = null
  let read = 0

  for (const rawLine of content.split(/\r?\n/)) {
    if (++read % PER_STEP === 0) yield
    const line = rawLine.trim()
    if (line.length === 0) continue

    if (line.startsWith('#EXTINF:')) {
      const start = EXTINF.exec(line)
      const comma = start ? titleComma(line, start[0].length) : -1
      if (!start || comma === -1) continue
      pending = {
        attributes: parseAttributes(line.slice(start[0].length, comma)),
        title: line.slice(comma + 1).trim(),
        url: ''
      }
      continue
    }

    if (line.startsWith('#EXTGRP:')) {
      if (pending) pending.group = line.slice('#EXTGRP:'.length).trim()
      continue
    }

    // Any other directive (#EXTVLCOPT, #EXTM3U, comments) is not needed here.
    if (line.startsWith('#')) continue

    if (pending) {
      pending.url = line
      entries.push(pending)
      pending = null
    }
  }

  return yield* toCatalog(entries)
}

/**
 * Where the attributes end and the title starts: the first comma that is not
 * inside quotes. `tvg-name="Harbour, Part 2"` and browser names both have
 * commas of their own, and cutting there loses the category and leaves the
 * remaining attributes in the title.
 */
function titleComma(line: string, from: number): number {
  let quoted = false
  for (let i = from; i < line.length; i++) {
    const letter = line.charCodeAt(i)
    if (letter === 34) quoted = !quoted
    else if (letter === 44 && !quoted) return i
  }
  // A quote that never closes. The comma after the last one is the best guess.
  const last = line.indexOf(',', Math.max(from, line.lastIndexOf('"')))
  return last === -1 ? line.indexOf(',', from) : last
}

function parseAttributes(source: string): Record<string, string> {
  const attributes: Record<string, string> = {}
  let match: RegExpExecArray | null
  ATTRIBUTE.lastIndex = 0
  while ((match = ATTRIBUTE.exec(source)) !== null) {
    attributes[match[1]!.toLowerCase()] = match[2] ?? ''
  }
  return attributes
}

function* toCatalog(entries: Entry[]): Steps<ParsedCatalog> {
  const categories = new Map<string, ParsedCategory>()
  const channels: ParsedChannel[] = []
  const seen = new Set<string>()

  let done = 0
  for (const entry of entries) {
    if (++done % PER_STEP === 0) yield
    if (!entry.url) continue

    const groupName = entry.attributes['group-title'] || entry.group || ''
    const categoryId = groupName ? slug(groupName) : UNCATEGORIZED

    if (!categories.has(categoryId)) {
      categories.set(categoryId, { externalId: categoryId, name: groupName || 'Uncategorized' })
    }

    // M3U has no stable id, so derive one from the stream URL. Using the URL
    // means favorites survive a re-sync as long as the provider keeps the link.
    let externalId = hash(entry.url)
    if (seen.has(externalId)) externalId = hash(`${entry.url}|${entry.title}|${channels.length}`)
    seen.add(externalId)

    const number = entry.attributes['tvg-chno'] ?? entry.attributes['channel-number']

    channels.push({
      externalId,
      name: entry.attributes['tvg-name']?.trim() || entry.title || 'Unnamed',
      categoryExternalId: categoryId,
      number: number ? Number.parseInt(number, 10) || null : null,
      logoUrl: entry.attributes['tvg-logo'] || null,
      epgChannelId: entry.attributes['tvg-id'] || null,
      streamUrl: entry.url,
      containerExtension: extensionOf(entry.url),
      isAdult: looksAdult(groupName) || looksAdult(entry.title)
    })
  }

  return {
    kind: 'live',
    categories: [...categories.values()].sort((a, b) => a.name.localeCompare(b.name)),
    channels
  }
}

export async function loadM3u(
  source: { url?: string; filePath?: string | null },
  options: FetchOptions = {}
): Promise<ParsedCatalog> {
  if (source.filePath) {
    return runInSteps(parseSteps(await readFile(source.filePath, 'utf8')))
  }
  if (!source.url) throw new Error('M3U source needs either a URL or a file path')
  return runInSteps(parseSteps(await requestText(source.url, { ...options, timeoutMs: 120_000 })))
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || UNCATEGORIZED
}

function hash(value: string): string {
  return createHash('sha1').update(value).digest('hex').slice(0, 16)
}

function extensionOf(url: string): string | null {
  const match = /\.([a-z0-9]{2,5})(?:\?|$)/i.exec(url)
  return match ? match[1]!.toLowerCase() : null
}

const ADULT_PATTERN = /\b(xxx|adult|porn|18\+|erotic)\b/i

function looksAdult(value: string): boolean {
  return ADULT_PATTERN.test(value)
}

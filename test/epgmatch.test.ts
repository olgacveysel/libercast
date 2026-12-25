import { getDb } from '@main/db'
import { importCatalog } from '@main/db/repo/import'
import { createPlaylist, removePlaylist } from '@main/db/repo/playlists'
import * as catalog from '@main/db/repo/catalog'
import * as epgRepo from '@main/db/repo/epg'
import { matchEverySource, matchGuides, suggestionsFor } from '@main/sources/guideMatching'
import { normalizeName, rankCandidates, similarity } from '@main/sources/epgMatch'
import { parseChannelBlock, scanXmltv } from '@main/sources/xmltv'
import type { ParsedProgramme } from '@main/sources/types'

let failures = 0
function check(label: string, condition: boolean, detail?: unknown): void {
  if (condition) console.log(`  PASS  ${label}`)
  else {
    failures++
    console.log(`  FAIL  ${label}`, detail ?? '')
  }
}

async function main(): Promise<void> {
  console.log('\nName normalisation')
  check('lowercases and splits', normalizeName('Civic One').join(',') === 'civic,one')
  check('drops quality markers', normalizeName('Harbour Sports HD').join(',') === 'harbour,sports')
  check('drops several at once', normalizeName('Harbour Sports FHD 1080p').join(',') === 'harbour,sports')
  check(
    'splits on pipes and brackets',
    normalizeName('TR | Alto Sports 2 (Hat 1)').join(',') === 'tr,alto,sports,2',
    normalizeName('TR | Alto Sports 2 (Hat 1)')
  )
  // "Hat 1" is which feed, not which channel; keeping that 1 would make the
  // digit rule reject the correct guide entry.
  check('drops a feed qualifier and its number', !normalizeName('Alto Sports 2 (Hat 1)').includes('1'))
  check('drops other feed words too', normalizeName('Beacon Backup 3').join(',') === 'beacon')
  check('but keeps a real channel number', normalizeName('Alto Sports 2').join(',') === 'alto,sports,2')
  check('strips accents', normalizeName('Kanal Güneş').join(',') === 'gunes', normalizeName('Kanal Güneş'))
  check('keeps digits', normalizeName('Alto Sports 4').includes('4'))

  console.log('\nSimilarity')
  check('identical names score 1', similarity('Civic One', 'Civic One') === 1)
  check('quality suffixes do not matter', similarity('Harbour Sports HD', 'Harbour Sports') === 1)
  check('case and punctuation do not matter', similarity('CIVIC ONE!', 'civic one') === 1)
  check('a prefix qualifier still matches well', similarity('TR | Alto Sports 2', 'Alto Sports 2') > 0.82)
  check('a country suffix still matches', similarity('Alto Sports 2', 'Alto Sports 2 Turkey') > 0.82)

  // The rule that matters most: numbers identify the channel.
  check('different numbers never match', similarity('Alto Sports 2', 'Alto Sports 4') === 0)
  check('even with identical words', similarity('Harbour Sports 1 HD', 'Harbour Sports 5 HD') === 0)
  check('a numbered and unnumbered name can still match', similarity('Alto Sports', 'Alto Sports 2') > 0)
  check('unrelated names score low', similarity('Civic One', 'Cartoon Network') < 0.4, similarity('Civic One', 'Cartoon Network'))

  const candidates = [
    { epgChannelId: 'alto2.tr', displayName: 'Alto Sports 2 HD' },
    { epgChannelId: 'alto4.tr', displayName: 'Alto Sports 4 HD' },
    { epgChannelId: 'civic1.uk', displayName: 'Civic One' },
    { epgChannelId: 'beacon.us', displayName: 'Beacon International' }
  ]

  console.log('\nRanking for the override list')
  const ranked = rankCandidates('Alto Sports 2', candidates)
  check('best candidate is first', ranked[0]?.epgChannelId === 'alto2.tr', ranked[0])
  check('the wrong number is excluded entirely', !ranked.some((r) => r.epgChannelId === 'alto4.tr'))
  check('scores descend', ranked.every((r, i) => i === 0 || r.score <= ranked[i - 1]!.score))

  console.log('\nXMLTV channel declarations')
  const block = ' id="alto2.tr"><display-name>Alto Sports 2</display-name><icon src="http://x/2.png" />'
  const parsed = parseChannelBlock(block)
  check('reads the id', parsed?.id === 'alto2.tr')
  check('reads the display name', parsed?.displayName === 'Alto Sports 2')
  check('reads the icon', parsed?.iconUrl === 'http://x/2.png')
  check('rejects a block with no id', parseChannelBlock('><display-name>X</display-name>') === null)

  const DOC = `<?xml version="1.0"?>
<tv>
  <channel id="alto2.tr"><display-name>Alto Sports 2</display-name></channel>
  <channel id="civic1.uk"><display-name>Civic One</display-name></channel>
  <programme start="20260906120000 +0000" stop="20260906130000 +0000" channel="alto2.tr"><title>Match</title></programme>
</tv>`

  const seenChannels: { id: string; displayName: string }[] = []
  const seenProgrammes: ParsedProgramme[] = []

  async function* source(chunks: string[]): AsyncGenerator<string> {
    for (const chunk of chunks) yield chunk
  }

  await scanXmltv(source([DOC]), {
    onChannel: (channel) => seenChannels.push({ id: channel.id, displayName: channel.displayName }),
    onBatch: (batch) => seenProgrammes.push(...batch)
  })

  check('both channels are captured', seenChannels.length === 2, seenChannels)
  check('and the programme still is', seenProgrammes.length === 1)

  // Channels and programmes must both survive being cut across chunks.
  const fragments: string[] = []
  for (let i = 0; i < DOC.length; i += 6) fragments.push(DOC.slice(i, i + 6))

  const fragChannels: string[] = []
  const fragProgrammes: ParsedProgramme[] = []
  await scanXmltv(source(fragments), {
    onChannel: (channel) => fragChannels.push(channel.id),
    onBatch: (batch) => fragProgrammes.push(...batch)
  })
  check(`channels survive ${fragments.length} fragment boundaries`, fragChannels.length === 2, fragChannels)
  check('programmes survive too', fragProgrammes.length === 1, fragProgrammes.length)

  console.log('\nFeeds that are broken')
  const read = async (doc: string, size = 65_536): Promise<string[]> => {
    const titles: string[] = []
    const chunks: string[] = []
    for (let i = 0; i < doc.length; i += size) chunks.push(doc.slice(i, i + size))
    await scanXmltv(source(chunks), { onBatch: (batch) => titles.push(...batch.map((p) => p.title)) })
    return titles
  }
  const show = (title: string): string =>
    `<programme start="20260906120000" stop="20260906130000" channel="a"><title>${title}</title></programme>`
  const survived = await read(show('One') + show('T&#99999999;wo') + show('Thr&#xD800;ee') + show('Four'))
  check('a number that is no character costs only itself', survived.join() === 'One,Two,Three,Four', survived)
  const began = Date.now()
  const afterwards = await read('<programme start="1" channel="a">' + 'x'.repeat(20_000_000) + show('After'))
  check(`an element that never ends is given up on (${Date.now() - began} ms)`, afterwards.join() === 'After' && Date.now() - began < 5000, afterwards.length)

  console.log('\nEnd to end against the database')
  getDb()
  const playlist = createPlaylist({ name: 'Provider', kind: 'xtream', url: 'http://x', username: 'u' })

  // Channels whose ids do not appear in the feed — the failure this fixes.
  importCatalog(
    playlist.id,
    'live',
    [{ externalId: 'sport', name: 'Sports' }],
    [
      mk('1', 'Alto Sports 2 (Hat 1)', 'wrong-id-2'),
      mk('2', 'Alto Sports 4 (Hat 1)', 'wrong-id-4'),
      mk('3', 'Civic One HD', ''),
      mk('4', 'Some Local Channel', 'local-1')
    ]
  )

  epgRepo.replaceGuideChannels(playlist.id, [
    { epgChannelId: 'alto2.tr', displayName: 'Alto Sports 2 HD', iconUrl: null },
    { epgChannelId: 'alto4.tr', displayName: 'Alto Sports 4 HD', iconUrl: null },
    { epgChannelId: 'civic1.uk', displayName: 'Civic One', iconUrl: null }
  ])

  const now = Date.now()
  const addProgramme = (id: string, title: string): void =>
    epgRepo.insertPrograms(playlist.id, [
      {
        channelId: id,
        title,
        description: null,
        category: null,
        startsAt: now - 600_000,
        endsAt: now + 600_000
      }
    ]) as unknown as void

  addProgramme('alto2.tr', 'Match of the Day')
  addProgramme('alto4.tr', 'Other Match')
  addProgramme('civic1.uk', 'The News')

  check('nothing matches before the fix', epgRepo.coverage(playlist.id).matched === 0)
  check(
    'and the channel list shows no programme',
    catalog.queryChannels({ playlistId: playlist.id, limit: 10 }).every((c) => c.now === null)
  )

  const result = await matchGuides([playlist.id])
  check('three channels were matched by name', result.matched === 3, result)
  check('the local channel could not be', result.absent === 1 && result.ambiguous === 0, result)

  const after = epgRepo.matchRows(playlist.id, false)
  const alto2 = after.find((r) => r.channelName.includes('Sports 2'))!
  const alto4 = after.find((r) => r.channelName.includes('Sports 4'))!

  check('Alto 2 points at the right guide channel', alto2.overrideId === 'alto2.tr', alto2.overrideId)
  check('Alto 4 points at its own, not its neighbour', alto4.overrideId === 'alto4.tr', alto4.overrideId)
  check('a channel with no id at all was matched', after.find((r) => r.channelName.includes('Civic'))?.matched === true)
  check('the unmatched one is still reported', after.find((r) => r.channelName.includes('Local'))?.matched === false)

  // The whole point: programmes now reach the channel list.
  const rows = catalog.queryChannels({ playlistId: playlist.id, limit: 10 })
  check(
    'Alto 2 now shows its own programme',
    rows.find((c) => c.name.includes('Sports 2'))?.now?.title === 'Match of the Day',
    rows.find((c) => c.name.includes('Sports 2'))?.now
  )
  check(
    'and Alto 4 shows its own, not the same one',
    rows.find((c) => c.name.includes('Sports 4'))?.now?.title === 'Other Match'
  )
  check('coverage reflects the repair', epgRepo.coverage(playlist.id).matched === 3)

  console.log('\nManual overrides are respected')
  const local = after.find((r) => r.channelName.includes('Local'))!
  epgRepo.setOverride(local.channelId, 'civic1.uk', playlist.id)

  const second = await matchGuides([playlist.id])
  check('a re-run does not undo a manual choice', (() => {
    const row = epgRepo.matchRows(playlist.id, false).find((r) => r.channelId === local.channelId)!
    return row.overrideId === 'civic1.uk' && !row.overrideAuto
  })(), second)

  epgRepo.setOverride(alto2.channelId, 'alto4.tr', playlist.id)
  check(
    'a manual override wins over the provider id',
    catalog.queryChannels({ playlistId: playlist.id, limit: 10 }).find((c) => c.name.includes('Sports 2'))
      ?.now?.title === 'Other Match'
  )

  epgRepo.setOverride(alto2.channelId, null, null)
  check(
    'clearing an override falls back to the provider id',
    epgRepo.matchRows(playlist.id, false).find((r) => r.channelId === alto2.channelId)?.matched === false
  )

  console.log('\nSuggestions')
  const suggestions = suggestionsFor(playlist.id, 'Alto Sports 2 (Hat 1)')
  check('the best suggestion is first', suggestions[0]?.epgChannelId === 'alto2.tr', suggestions[0])
  check('the wrong number is not suggested', !suggestions.some((s) => s.epgChannelId === 'alto4.tr'))

  console.log('\nSeveral sources')
  const programme = (source: number, id: string, title: string): void => {
    epgRepo.insertPrograms(source, [
      { channelId: id, title, description: null, category: null, startsAt: now - 600_000, endsAt: now + 600_000 }
    ])
  }
  const add = (name: string, channels: ReturnType<typeof mk>[], category = 'Sports'): number => {
    const { id } = createPlaylist({ name, kind: 'xtream', url: `http://${name}`, username: 'u' })
    importCatalog(id, 'live', [{ externalId: 'sport', name: category }], channels)
    return id
  }
  const nowOn = (source: number, name: string): string | undefined =>
    catalog.queryChannels({ playlistId: source, limit: 50 }).find((c) => c.name === name)?.now?.title

  // Two providers that both number their guides, which is what numbering does.
  const one = add('First', [mk('1', 'DE: Vale News', 'ch7')])
  const two = add('Second', [mk('1', 'FR: Orion', 'ch7'), mk('2', 'Unlisted', 'ch99')])
  epgRepo.replaceGuideChannels(one, [{ epgChannelId: 'ch7', displayName: 'Vale News', iconUrl: null }])
  epgRepo.replaceGuideChannels(two, [{ epgChannelId: 'ch7', displayName: 'FR: Orion', iconUrl: null }])
  programme(one, 'ch7', 'Vale Tonight')
  programme(two, 'ch7', 'Le Film')

  check("the same id in two guides is two channels", nowOn(one, 'DE: Vale News') === 'Vale Tonight')
  check('for the other source as well', nowOn(two, 'FR: Orion') === 'Le Film')
  const grid = epgRepo.guideWindow({ playlistId: one, limit: 10 }, now - 3_600_000, now + 3_600_000)
  check('and the grid shows each programme once', grid.rows[0]?.programmes.length === 1, grid.rows[0]?.programmes)
  const schedule = epgRepo.programmesForChannel(one, 'ch7', now - 3_600_000, now + 3_600_000)
  check('as does the schedule', schedule.length === 1, schedule)

  // A list with no guide of its own.
  const bare = add('Bare', [
    mk('1', 'DE | Vale News FHD', 'ch99'),
    mk('2', 'TR | Vale News', ''),
    mk('3', 'FR | Orion HD', ''),
    mk('4', 'SERIES 24/7 | Orion Nights', '')
  ])
  check('a source without a guide has no state', epgRepo.getState(bare) === null)
  const borrowed = await matchGuides([bare])
  check('it borrows from the others', borrowed.matched === 2 && borrowed.borrowed === 2, borrowed)
  check('the guide entry took its country from the channel using it', nowOn(bare, 'DE | Vale News FHD') === 'Vale Tonight')
  check('and the right one was found for the other', nowOn(bare, 'FR | Orion HD') === 'Le Film')
  check('another country is left empty', nowOn(bare, 'TR | Vale News') === undefined)
  check('so is a row that only contains the name', nowOn(bare, 'SERIES 24/7 | Orion Nights') === undefined)
  check('the guide screen can say so', epgRepo.getState(bare)?.matchedChannels === 2 && epgRepo.getState(bare)?.refreshedAt === null)

  const bareRows = epgRepo.matchRows(bare, false)
  check('the row names the source it uses', bareRows.find((r) => r.channelName.startsWith('FR'))?.matchedSource === 'Second')

  const offered = suggestionsFor(bare, 'TR | Vale News')
  check("another source's guide can be picked by hand", offered[0]?.sourceName === 'First', offered[0])
  const turkish = bareRows.find((r) => r.channelName.startsWith('TR'))!
  epgRepo.setOverride(turkish.channelId, offered[0]!.epgChannelId, offered[0]!.sourceId)
  check('and is then shown', nowOn(bare, 'TR | Vale News') === 'Vale Tonight')

  removePlaylist(two)
  await matchEverySource()
  check('losing a source clears what was borrowed from it', nowOn(bare, 'FR | Orion HD') === undefined)
  check('and leaves no trace of it', epgRepo.matchRows(bare, false).find((r) => r.channelName.startsWith('FR'))?.overrideId === null)
  check('a choice by hand survives every pass', nowOn(bare, 'TR | Vale News') === 'Vale Tonight')

  console.log('\nA very large list')
  const big = add('Big', Array.from({ length: 50_000 }, (_, i) => mk(String(i), `DE: Channel Number ${i} HD`, '')))
  let turns = 0
  const ticker = setInterval(() => (turns += 1), 1)
  const started = Date.now()
  const many = await matchGuides([big])
  clearInterval(ticker)
  const took = Date.now() - started
  check(`50,000 channels in ${took} ms`, many.examined === 50_000 && took < 15_000, many)
  check('and the app got its turns meanwhile', turns > 5, turns)
}

function mk(externalId: string, name: string, epgChannelId: string) {
  return {
    externalId,
    name,
    categoryExternalId: 'sport',
    number: null,
    logoUrl: null,
    epgChannelId,
    streamUrl: `http://x/${externalId}.ts`,
    containerExtension: 'ts',
    isAdult: false
  }
}

void main().then(
  () => {
    console.log(failures === 0 ? '\nAll checks passed.\n' : `\n${failures} check(s) failed.\n`)
    process.exit(failures === 0 ? 0 : 1)
  },
  (error) => {
    console.error('\nTest run threw:', error)
    process.exit(1)
  }
)

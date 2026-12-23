import { createServer, type Server } from 'node:http'
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { getDb } from '@main/db'
import { importCatalog } from '@main/db/repo/import'
import { createPlaylist } from '@main/db/repo/playlists'
import * as catalog from '@main/db/repo/catalog'
import { rejectAlternate, unrejectAlternate } from '@main/db/repo/failoverRejects'
import { getSettings, setSettings } from '@main/db/repo/settings'
import { binaries, resetBinaryCache } from '@main/media/binaries'
import { needsReencode, openStream } from '@main/media/openStream'
import { streamServer } from '@main/media/streamServer'
import {
  findAlternates,
  MIN_SCORE,
  narrowingTerm,
  NEAR_MISS_SCORE,
  rankAlternates,
  rankAlternatesDetailed
} from '@main/sources/failover'

const run = promisify(execFile)

let failures = 0
function check(label: string, condition: boolean, detail?: unknown): void {
  if (condition) console.log(`  PASS  ${label}`)
  else {
    failures++
    console.log(`  FAIL  ${label}`, detail ?? '')
  }
}

const work = mkdtempSync(join(tmpdir(), 'libercast-failover-'))

/** Which URLs each fake provider was asked for, so a retry can be caught. */
const asked: { good: string[]; dead: string[] } = { good: [], dead: [] }

function provider(name: 'good' | 'dead', clip: Buffer | null): Promise<Server> {
  return new Promise((resolve) => {
    const server = createServer((request, response) => {
      asked[name]!.push(request.url ?? '')

      if (clip === null) {
        // What a panel actually does when an account is out of connections:
        // an HTML page with a 200-ish shape, not a clean network error.
        response.writeHead(403, { 'Content-Type': 'text/html' })
        response.end('<html><body>Account is on maximum connections</body></html>')
        return
      }

      response.writeHead(200, { 'Content-Type': 'video/mp2t' })
      response.end(clip)
    })
    server.listen(0, '127.0.0.1', () => resolve(server))
  })
}

async function main(): Promise<void> {
  console.log('\nNarrowing before scoring')

  // Scoring every channel of every other provider would read tens of thousands
  // of rows per failover, so the longest identifying word narrows it first.
  check('the longest real word is used', narrowingTerm('Alto Sports 2 HD') === 'sports')
  check('numbers are never the narrowing term', narrowingTerm('KTV 1') === null)
  check('short words are not worth narrowing on', narrowingTerm('TV 5') === null)
  check('quality markers are not used', narrowingTerm('Civic One HD') !== 'hd', narrowingTerm('Civic One HD'))

  console.log('\nRanking what the other providers carry')

  const candidates = [
    { channelId: 10, playlistId: 2, playlistName: 'Backup', name: 'ALTO SPORTS 2' },
    { channelId: 11, playlistId: 2, playlistName: 'Backup', name: 'Alto Sports 4 HD' },
    { channelId: 12, playlistId: 3, playlistName: 'Third', name: 'TR | Alto Sports 2 (Hat 1)' },
    { channelId: 13, playlistId: 2, playlistName: 'Backup', name: 'Lumen Channel' }
  ]
  const ranked = rankAlternates('Alto Sports 2 HD', candidates)

  check('the same channel elsewhere is found', ranked.length === 2, ranked)
  // The single most important rule here: failing over onto the wrong match of
  // the same competition is worse than showing no picture at all.
  check('a different channel number is never a fallback',
    ranked.every((r) => r.channelId !== 11), ranked)
  check('an unrelated channel is not a fallback',
    ranked.every((r) => r.channelId !== 13), ranked)
  check('the closest name comes first', ranked[0]?.channelId === 10, ranked)
  check('a channel already known dead is skipped',
    rankAlternates('Alto Sports 2 HD', candidates, [10])[0]?.channelId === 12)
  check('excluding everything leaves nothing',
    rankAlternates('Alto Sports 2 HD', candidates, [10, 12]).length === 0)

  console.log('\nWhat the threshold is turning away')

  // The threshold is a judgement about someone else's naming conventions, and
  // 0.86 was picked without ever seeing two real provider lists side by side.
  // These are the pairs a user would need to see before saying it is wrong.
  const detailed = rankAlternatesDetailed('Alto Sports 2 HD', [
    { channelId: 20, playlistId: 2, playlistName: 'Backup', name: 'ALTO SPORTS 2' },
    { channelId: 21, playlistId: 2, playlistName: 'Backup', name: 'Alto Spor 2' },
    { channelId: 22, playlistId: 2, playlistName: 'Backup', name: 'Lumen Channel' }
  ])

  check('a clear match is accepted', detailed.accepted.some((a) => a.channelId === 20), detailed.accepted)
  check('a close spelling is reported rather than played',
    detailed.nearMisses.some((a) => a.channelId === 21), detailed.nearMisses)
  check('and is never among the accepted',
    !detailed.accepted.some((a) => a.channelId === 21), detailed.accepted)
  // Reporting everything would be the same as reporting nothing.
  check('something unrelated is not reported either',
    !detailed.nearMisses.some((a) => a.channelId === 22), detailed.nearMisses)
  check('a near miss carries its score, which is the point',
    detailed.nearMisses.every((a) => a.score >= NEAR_MISS_SCORE && a.score < MIN_SCORE),
    detailed.nearMisses)

  console.log('\nAgainst two real providers, one of them broken')

  resetBinaryCache()
  const { ffmpeg } = binaries()
  if (!ffmpeg) {
    console.log('  SKIP  no usable ffmpeg in this environment')
    console.log(failures === 0 ? '\nfailover: all passed' : `\nfailover: ${failures} failed`)
    process.exit(failures === 0 ? 0 : 1)
  }

  const fixture = join(work, 'clip.ts')
  await run(ffmpeg, [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc=d=4:s=320x240',
    '-f', 'lavfi', '-i', 'sine=d=4',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-y', fixture
  ])
  const clip = readFileSync(fixture)

  const dead = await provider('dead', null)
  const good = await provider('good', clip)
  const deadPort = (dead.address() as AddressInfo).port
  const goodPort = (good.address() as AddressInfo).port

  getDb()

  // The setting used to be a boolean and some installs still hold one, so the
  // old value is written here deliberately: everything below this line is also
  // a test that `true` still means what it used to.
  setSettings({ sourceFailover: true as unknown as 'ask' })
  check('an install from before the mode existed reads as "ask"',
    getSettings().sourceFailover === 'ask', getSettings().sourceFailover)

  const main1 = createPlaylist({ name: 'Main provider', kind: 'm3u', url: 'http://m3u/1' })
  const backup = createPlaylist({ name: 'Backup provider', kind: 'm3u', url: 'http://m3u/2' })

  const channel = (externalId: string, name: string, port: number) => ({
    externalId,
    name,
    categoryExternalId: null,
    number: null,
    logoUrl: null,
    epgChannelId: null,
    streamUrl: `http://127.0.0.1:${port}/${externalId}.ts`,
    containerExtension: 'ts',
    isAdult: false
  })

  importCatalog(main1.id, 'live', [], [
    channel('a-alto2', 'Alto Sports 2 HD', deadPort),
    channel('a-alto4', 'Alto Sports 4 HD', deadPort),
    channel('a-only', 'Channel Nobody Else Has', deadPort)
  ])
  importCatalog(backup.id, 'live', [], [
    channel('b-alto2', 'ALTO SPORTS 2', goodPort),
    // Deliberately no Alto 2 counterpart for the 4: the digit rule has to stop
    // a fallback onto a different match.
    channel('b-other', 'Lumen Channel', goodPort)
  ])
  // The case this whole feature exists for: a name one word away from the one
  // asked for, where that word is a region. It scores 0.95 under the subset
  // rule — high enough that it used to be played without anyone being told.
  const regional = createPlaylist({ name: 'Regional provider', kind: 'm3u', url: 'http://m3u/3' })
  importCatalog(regional.id, 'live', [], [
    channel('c-alto2tr', 'Alto Sports 2 Turkey', goodPort)
  ])

  const all = catalog.queryChannels({ playlistId: main1.id, kind: 'live', limit: 50 })
  const alto2 = all.find((c) => c.name === 'Alto Sports 2 HD')!
  const alto4 = all.find((c) => c.name === 'Alto Sports 4 HD')!
  const lonely = all.find((c) => c.name === 'Channel Nobody Else Has')!

  const found = findAlternates(alto2.id)
  check('both other providers\' copies are found through the database',
    found.length === 2, found.map((a) => a.name))
  check('the exact one comes first', found[0]?.playlistName === 'Backup provider', found)
  check('a channel with no counterpart finds none', findAlternates(lonely.id).length === 0)
  check('and neither does one whose number only exists here',
    findAlternates(alto4.id).length === 0, findAlternates(alto4.id))

  /** Unwraps a result that is expected to be a playing stream. */
  const played = (result: Awaited<ReturnType<typeof openStream>>) => {
    if (result.kind !== 'playing') {
      throw new Error(`expected a stream, got a question: ${JSON.stringify(result.choice)}`)
    }
    return result.outcome
  }

  console.log('\nOpening through a dead source')

  const outcome = played(await openStream({ source: { type: 'channel', id: alto2.id }, owner: 'test' }))
  check('it played', outcome.session.url.startsWith('http://127.0.0.1'), outcome.session.url)
  check('from the backup, not the source that refused',
    outcome.playingChannelId !== alto2.id, outcome.playingChannelId)
  check('the switch is reported', outcome.switched !== null, outcome.switched)
  check('it names the source that failed', outcome.switched?.from === 'Main provider', outcome.switched)
  check('and the one that took over', outcome.switched?.to === 'Backup provider', outcome.switched)
  check('the dead provider really was tried first', asked.dead.length > 0, asked)
  check('and the working one really served it', asked.good.length > 0, asked)
  streamServer.close(outcome.session.id)

  console.log('\nWhen the first source must not be tried again')

  const before = asked.dead.length
  const second = played(
    await openStream({
      source: { type: 'channel', id: alto2.id },
      owner: 'test',
      exclude: [alto2.id]
    })
  )
  check('a channel already known dead is skipped entirely', asked.dead.length === before, asked.dead.length)
  check('and it still plays', second.playingChannelId !== alto2.id, second.playingChannelId)
  check('the switch is still reported', second.switched !== null, second.switched)
  streamServer.close(second.session.id)

  console.log('\nWhen there is nothing to fall back to')

  // Unchanged behaviour, and deliberately so: ffmpeg is more tolerant than
  // ffprobe, and a panel that answers the probe badly often streams fine. With
  // nothing else to try, playing through and carrying the explanation beats
  // refusing on the strength of a pre-flight check.
  const alone = played(await openStream({ source: { type: 'channel', id: lonely.id }, owner: 'test' }))
  check('a channel with no alternate is still played', alone.session.url.length > 0)
  check('nothing is reported as switched', alone.switched === null, alone.switched)
  check('but the refusal is carried as a warning', alone.session.warning !== null, alone.session.warning)
  check('and the warning says what the provider said',
    alone.session.warning?.includes('403') === true, alone.session.warning)
  streamServer.close(alone.session.id)

  /*
   * The player strikes a source off after its second failure. When that source
   * is the only one, the list of things to try came out empty and the user was
   * told "that stream could not be opened" with nothing having been tried.
   */
  const triedBefore = asked.dead.length
  const again = played(
    await openStream({ source: { type: 'channel', id: lonely.id }, owner: 'test', exclude: [lonely.id] })
  )
  check('the only source is tried again rather than given up on',
    asked.dead.length > triedBefore, { before: triedBefore, after: asked.dead.length })
  check('and playing it is not reported as a switch', again.switched === null, again.switched)
  check('and what the provider said still comes through',
    again.session.warning?.includes('403') === true, again.session.warning)
  streamServer.close(again.session.id)

  console.log('\nWhen the player could not decode what it was given')
  const early = { code: 3, message: 'PIPELINE_ERROR_DECODE', afterMs: 700 }
  check('an early decode failure asks for a re-encode', needsReencode(early))
  check('a late one does not: that is one damaged moment', !needsReencode({ ...early, afterMs: 90_000 }))
  check('nor does a stall', !needsReencode({ code: null, message: 'the picture stopped moving', afterMs: 9_000 }))
  check('nor a stream that never arrived', !needsReencode({ ...early, code: 4 }))
  check('nor an ordinary first open', !needsReencode(undefined))

  const goodOne = catalog.queryChannels({ playlistId: backup.id, kind: 'live', limit: 50 })
    .find((c) => c.name === 'Lumen Channel')!
  const copied = played(await openStream({ source: { type: 'channel', id: goodOne.id }, owner: 'test' }))
  check('a stream that decodes is copied', copied.session.pipeline === 'direct copy', copied.session.pipeline)
  const redone = played(
    await openStream({ source: { type: 'channel', id: goodOne.id }, owner: 'test', playerError: early })
  )
  check('and re-encoded once the player has refused it', redone.session.pipeline.includes('h264 →') || redone.session.pipeline.includes('re-encoding'),
    redone.session.pipeline)
  streamServer.close(redone.session.id)

  console.log('\nA name that is close but not the same')

  // The backup's exact copy is struck off, so the only thing left is the
  // regional variant. Before this change it would simply have played.
  const backupChannels = catalog.queryChannels({ playlistId: backup.id, kind: 'live', limit: 50 })
  const exactBackup = backupChannels.find((c) => c.name === 'ALTO SPORTS 2')!
  const variant = catalog
    .queryChannels({ playlistId: regional.id, kind: 'live', limit: 50 })
    .find((c) => c.name === 'Alto Sports 2 Turkey')!

  const both = findAlternates(alto2.id)
  check('the exact copy is ranked ahead of the regional one',
    both[0]?.channelId === exactBackup.id, both.map((r) => r.name))
  check('the exact copy is marked exact',
    both.find((r) => r.channelId === exactBackup.id)?.confidence === 'exact', both)
  check('and the regional one only likely',
    both.find((r) => r.channelId === variant.id)?.confidence === 'likely', both)

  const onlyVariant = { type: 'channel', id: alto2.id } as const
  // Only the exact copy is struck off. The original is still tried — and still
  // fails — so the reason carried back is a real one.
  const skipExact = [exactBackup.id]

  const askedVariantBefore = asked.good.length
  const question = await openStream({ source: onlyVariant, owner: 'test', exclude: skipExact })
  check('it is not played', question.kind === 'choose', question.kind)
  check('nothing was asked of the provider holding it',
    asked.good.length === askedVariantBefore, asked.good.length)
  if (question.kind === 'choose') {
    check('it is offered instead', question.choice.offers.length === 1, question.choice.offers)
    check('under the name that other provider uses',
      question.choice.offers[0]?.channelName === 'Alto Sports 2 Turkey', question.choice.offers)
    check('naming the provider it is on',
      question.choice.offers[0]?.sourceName === 'Regional provider', question.choice.offers)
    check('and carrying why the original failed',
      question.choice.reason.includes('403'), question.choice.reason)
  }

  console.log('\nWhen the user says yes')

  const approved = played(
    await openStream({
      source: onlyVariant,
      owner: 'test',
      exclude: skipExact,
      allow: [variant.id]
    })
  )
  check('the approved alternate plays', approved.playingChannelId === variant.id, approved.playingChannelId)
  check('and the switch is reported', approved.switched !== null, approved.switched)
  check('carrying the ids the notice needs to undo it',
    approved.switched?.requestedChannelId === alto2.id &&
      approved.switched?.alternateChannelId === variant.id, approved.switched)
  streamServer.close(approved.session.id)

  console.log('\nWhen the user says it is the wrong channel')

  rejectAlternate(alto2.id, variant.id)
  check('it is no longer a candidate',
    findAlternates(alto2.id).every((a) => a.channelId !== variant.id), findAlternates(alto2.id))

  const afterReject = await openStream({ source: onlyVariant, owner: 'test', exclude: skipExact })
  check('and it is never offered again',
    afterReject.kind === 'playing' || afterReject.choice.offers.length === 0, afterReject)
  if (afterReject.kind === 'playing') streamServer.close(afterReject.outcome.session.id)

  check('the refusal holds in both directions',
    findAlternates(variant.id).every((a) => a.channelId !== alto2.id), findAlternates(variant.id))

  unrejectAlternate(alto2.id, variant.id)
  check('and can be taken back',
    findAlternates(alto2.id).some((a) => a.channelId === variant.id), findAlternates(alto2.id))

  console.log('\nWhen only certain matches are wanted')

  setSettings({ sourceFailover: 'confident' })
  const confident = await openStream({ source: onlyVariant, owner: 'test', exclude: skipExact })
  check('an uncertain name is not even offered',
    confident.kind === 'playing' && confident.outcome.switched === null, confident)
  if (confident.kind === 'playing') {
    check('the dead source is played through instead',
      confident.outcome.session.warning !== null, confident.outcome.session.warning)
    streamServer.close(confident.outcome.session.id)
  }

  const stillExact = played(await openStream({ source: onlyVariant, owner: 'test', exclude: [alto2.id] }))
  check('but an exact match still plays without asking',
    stillExact.playingChannelId === exactBackup.id, stillExact.playingChannelId)
  streamServer.close(stillExact.session.id)

  console.log('\nWith failover turned off')

  setSettings({ sourceFailover: 'off' })
  const askedBefore = asked.good.length
  const off = played(await openStream({ source: { type: 'channel', id: alto2.id }, owner: 'test' }))
  check('the other provider is never contacted', asked.good.length === askedBefore, asked.good.length)
  check('the dead source is played through, as it was before failover existed',
    off.switched === null && off.session.warning !== null, off)
  streamServer.close(off.session.id)

  streamServer.closeAll()
  dead.close()
  good.close()

  console.log(failures === 0 ? '\nfailover: all passed' : `\nfailover: ${failures} failed`)
  process.exit(failures === 0 ? 0 : 1)
}

void main().catch((error) => {
  console.error('\nTest run threw:', error)
  process.exit(1)
})

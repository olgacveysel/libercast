/**
 * What playing a channel teaches the application about it.
 *
 * Reading ffmpeg's description of a stream was written, tested against text
 * and released, and never worked: playback ran ffmpeg at a level at which it
 * does not print one. So this plays a stream through the real server and asks
 * afterwards, which is the only version of the question that counts.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getDb } from '@main/db'
import { needsReencode, rememberReencode } from '@main/db/repo/reencode'
import { buildStreamArgs, planRemux } from '@main/media/args'
import { binaries } from '@main/media/binaries'
import { clearProbeCache, knownProbe } from '@main/media/probe'
import { sortByLevel, StreamServer } from '@main/media/streamServer'

let failures = 0
function check(label: string, condition: boolean, detail?: unknown): void {
  if (condition) console.log(`  PASS  ${label}`)
  else {
    failures++
    console.log(`  FAIL  ${label}`, detail ?? '')
  }
}

async function main(): Promise<void> {
  console.log('\nTelling a problem from a remark')
  const sort = sortByLevel()
  const a = sort("[info] Input #0, mpegts, from 'x':\n[h264 @ 0x1] [error] no frame!\n[warn")
  const b = sort('ing] guessed something\n[fatal] Error opening input files: gone\n')
  check('a remark is a remark, without its label', a.notes === "Input #0, mpegts, from 'x':\n", a)
  check('a problem keeps who said it', a.problems === '[h264 @ 0x1] no frame!\n', a)
  check('a line split across two reads is one line', b.problems === 'Error opening input files: gone\n', b)
  check('and a warning is neither', b.notes === '' && !b.problems.includes('guessed'), b)

  console.log('\nJoining interlaced pictures')
  const reencoded = buildStreamArgs('http://p/1.ts', planRemux({ video: 'h264', audio: 'mp2', durationSecs: null }, true))
  const copied = buildStreamArgs('http://p/1.ts', planRemux({ video: 'h264', audio: 'aac', durationSecs: null }))
  check('when re-encoding, only where marked', reencoded.includes('yadif=deint=interlaced'), reencoded)
  check('and never when copying, which cannot be filtered', !copied.includes('-vf'), copied)

  const { ffmpeg } = binaries()
  if (!ffmpeg) {
    console.log('  FAIL  no usable ffmpeg here, so nothing below was checked')
    process.exit(1)
  }
  const clip = join(mkdtempSync(join(tmpdir(), 'libercast-learn-')), 'clip.ts')
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=d=3:s=320x240', '-f', 'lavfi', '-i', 'sine=d=3',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-c:a', 'mp2', '-y', clip])
  const bytes = readFileSync(clip)
  let asked = 0
  const provider = createServer((_request, response) => {
    asked++
    response.writeHead(200, { 'Content-Type': 'video/mp2t' }).end(bytes)
  })
  await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(provider.address() as AddressInfo).port}/live/someone/secret/1.ts`

  getDb()
  const play = async (server: StreamServer, reencode = false): Promise<string> => {
    const session = await server.open({ url, label: 'Vale News', isLive: true, frugal: true, reencode })
    await (await fetch(session.url)).arrayBuffer()
    server.close(session.id)
    // The last bytes arrive a moment before ffmpeg is gone.
    await new Promise((resolve) => setTimeout(resolve, 300))
    return session.pipeline
  }

  console.log('\nPlaying a channel that has not been seen before')
  const server = new StreamServer()
  check('it starts on a guess', (await play(server)) === 'direct copy')
  check('spending one connection', asked === 1, asked)
  const learned = knownProbe(url)
  check('and is known afterwards', learned?.audio === 'mp2' && learned.video === 'h264', learned)
  const second = await play(server)
  check('so the second play converts the sound and copies the picture', second === 'audio mp2 → aac', second)
  clearProbeCache()
  check('and it is still known after a restart', knownProbe(url)?.audio === 'mp2')

  const kept = JSON.stringify(getDb().prepare('SELECT * FROM stream_probes').all())
  check('and the password in its address is not written down with it', !kept.includes('secret'), kept)

  console.log('\nRemembering a channel the player refused')
  check('refused once, it is re-encoded', (await play(server, true)).includes('re-encoding'))
  check('and again after a restart, without failing first', (await play(new StreamServer())).includes('re-encoding'))
  rememberReencode('host/live/someone/secret/2.ts')
  const rows = JSON.stringify(getDb().prepare('SELECT * FROM stream_reencode').all())
  check('without writing the address down', !rows.includes('secret'), rows)
  check('but not for ever', !needsReencode('host/live/someone/secret/2.ts', Date.now() + 31 * 24 * 3600_000))

  provider.close()
  server.closeAll()
  console.log(failures === 0 ? '\nAll checks passed.\n' : `\n${failures} check(s) failed.\n`)
  process.exit(failures === 0 ? 0 : 1)
}
void main()

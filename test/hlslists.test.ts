/**
 * HLS lists as providers really write them.
 *
 * ffmpeg refuses a list whose segments do not end in `.ts` or the like unless
 * told otherwise, and naming that option for anything but a list is an error of
 * its own. So the option has to go to lists and only to lists, including where
 * the address lies about which it is.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ffmpegPath } from './browser/ffmpeg.cjs'
import { getDb } from '@main/db'
import { importCatalog } from '@main/db/repo/import'
import { createPlaylist } from '@main/db/repo/playlists'
import { queryChannels } from '@main/db/repo/catalog'
import { setSettings } from '@main/db/repo/settings'
import { httpFlags, learnFromRefusal } from '@main/media/args'
import { probeStream } from '@main/media/probe'
import { recorder } from '@main/media/recorder'

let failures = 0
function check(label: string, condition: boolean, detail?: unknown): void {
  if (condition) console.log(`  PASS  ${label}`)
  else {
    failures++
    console.log(`  FAIL  ${label}`, detail ?? '')
  }
}

const sends = (url: string): boolean => httpFlags(url, {}).includes('-extension_picky')

async function main(): Promise<void> {
  console.log('\nWho gets the option')
  check('a list does', sends('http://p.invalid/a.m3u8?token=1'))
  check('a broadcast stream does not', !sends('http://p.invalid/live/u/p/1.ts'))
  check('nor does an address that does not say', !sends('http://p.invalid/u/p/1'))

  const hidden = 'http://p.invalid/watch/1'
  check('a refusal over segments teaches it', learnFromRefusal(hidden, 'URL x is not in allowed_segment_extensions, consider') && sends(hidden))
  check('once', !learnFromRefusal(hidden, 'URL x is not in allowed_segment_extensions, consider'))
  const liar = 'http://p.invalid/b.m3u8'
  check('and so does the opposite', learnFromRefusal(liar, 'Option extension_picky not found.') && !sends(liar))
  check('another failure teaches nothing', !learnFromRefusal(liar, 'HTTP error 404 Not Found'))

  const work = mkdtempSync(join(tmpdir(), 'libercast-hls-'))
  const made = spawnSync(ffmpegPath(), [
    '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=d=6:s=160x120:r=25', '-f', 'lavfi', '-i', 'sine=d=6',
    '-c:v', 'libx264', '-g', '25', '-c:a', 'aac', '-f', 'hls', '-hls_time', '2', '-hls_list_size', '0',
    '-hls_segment_filename', join(work, 'seg%d.ts'), join(work, 'plain.m3u8')
  ])
  check('the fixtures were made', made.status === 0, made.stderr?.toString())
  const plain = readFileSync(join(work, 'plain.m3u8'), 'utf8')
  const count = plain.match(/seg\d\.ts/g)!.length
  writeFileSync(join(work, 'whole'), Buffer.concat(Array.from({ length: count }, (_, i) => readFileSync(join(work, `seg${i}.ts`)))))
  for (let i = 0; i < count; i++) renameSync(join(work, `seg${i}.ts`), join(work, `piece${i}`))
  writeFileSync(join(work, 'odd.m3u8'), plain.replace(/seg(\d)\.ts/g, 'piece$1?token=abc'))

  const files: Record<string, [string, string]> = {
    '/odd.m3u8': ['odd.m3u8', 'application/vnd.apple.mpegurl'],
    '/watch/7': ['odd.m3u8', 'application/vnd.apple.mpegurl'],
    '/rec/7': ['odd.m3u8', 'application/vnd.apple.mpegurl'],
    '/really-ts.m3u8': ['whole', 'video/mp2t'],
    '/really-ts-rec.m3u8': ['whole', 'video/mp2t']
  }
  const server = createServer((request, response) => {
    const path = (request.url ?? '').split('?')[0]!
    const file = files[path] ?? (/\/piece\d$/.test(path) ? [path.split('/').pop()!, 'application/octet-stream'] : null)
    if (!file) return void response.writeHead(404).end()
    const body = readFileSync(join(work, file[0]!))
    response.writeHead(200, { 'Content-Type': file[1]!, 'Content-Length': body.length }).end(body)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  console.log('\nIdentifying them')
  for (const [label, path] of [
    ['a list with segments that have no ending', '/odd.m3u8'],
    ['a list whose own address does not say so', '/watch/7'],
    ['a broadcast stream called a list', '/really-ts.m3u8']
  ] as const) {
    const result = await probeStream(base + path)
    check(label, result.ok && result.video === 'h264' && result.audio === 'aac', result.error)
  }

  console.log('\nRecording them, on an account with nothing to spare')
  getDb()
  setSettings({ singleConnection: true, recordingsPath: work })
  const { id } = createPlaylist({ name: 'P', kind: 'm3u', url: base })
  importCatalog(id, 'live', [{ externalId: 'c', name: 'c' }], [
    { externalId: 'a', name: 'Hidden List', categoryExternalId: 'c', streamUrl: `${base}/rec/7` },
    { externalId: 'b', name: 'False List', categoryExternalId: 'c', streamUrl: `${base}/really-ts-rec.m3u8` }
  ])
  for (const channel of queryChannels({ playlistId: id, limit: 10 })) {
    const done = new Promise<{ status: string; error: string | null }>((resolve) => {
      recorder.onChange((recording) => {
        if (recording.channelId === channel.id && ['completed', 'failed'].includes(recording.status)) resolve(recording)
      })
    })
    await recorder.startNow({ channelId: channel.id, title: channel.name, endsAt: Date.now() + 40_000 })
    const result = await done
    check(`"${channel.name}" is recorded`, result.status === 'completed', result.error)
  }
  server.close()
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

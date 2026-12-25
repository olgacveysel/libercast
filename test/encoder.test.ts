/**
 * Re-encoding on the graphics card.
 *
 * No card is here to try, so another encoder in the same ffmpeg stands in for
 * one that works, and the real names stand in for ones that do not. What a card
 * makes of a picture is for a person with one; which encoder is chosen, and
 * what happens when it fails, is checked here.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ffmpegPath, ffprobePath } from './browser/ffmpeg.cjs'
import { getDb } from '@main/db'
import { setSettings } from '@main/db/repo/settings'
import { buildStreamArgs, planRemux, PROCESSOR, type Encoder } from '@main/media/args'
import { currentEncoder, findEncoder, giveUpOnGraphics, looksLikeEncoderFailure, resetEncoder } from '@main/media/encoder'
import { StreamServer } from '@main/media/streamServer'

let failures = 0
function check(label: string, condition: boolean, detail?: unknown): void {
  if (condition) console.log(`  PASS  ${label}`)
  else {
    failures++
    console.log(`  FAIL  ${label}`, detail ?? '')
  }
}

const card: Encoder = { name: 'libopenh264', label: 'the graphics card (pretend)', args: ['-c:v', 'libopenh264', '-g', '50', '-pix_fmt', 'yuv420p'] }
const absent: Encoder = { name: 'h264_absent', label: 'no card', args: ['-c:v', 'h264_absent'] }

async function main(): Promise<void> {
  getDb()

  console.log('\nChoosing')
  check('the processor until something is found', currentEncoder() === PROCESSOR)
  check('one that does not work is passed over', (await findEncoder([absent, card])) === card)
  check('and the one that does is used', currentEncoder() === card)
  check('the question is asked once', (await findEncoder([absent])) === card)
  setSettings({ hardwareAcceleration: false })
  check('not with acceleration switched off', currentEncoder() === PROCESSOR)
  setSettings({ hardwareAcceleration: true })

  resetEncoder()
  check('with nothing there it stays the processor', (await findEncoder([absent])) === PROCESSOR && currentEncoder() === PROCESSOR)

  resetEncoder()
  const real = await findEncoder()
  console.log(`  this machine re-encodes on: ${real.label}`)

  console.log('\nReading a failure')
  check('a card that will not open', looksLikeEncoderFailure('[h264_nvenc @ 0x1] [error] OpenEncodeSessionEx failed: out of memory (10)'))
  check('an encoder that will not open', looksLikeEncoderFailure('[error] Error while opening encoder - maybe incorrect parameters'))
  check('a provider that hangs up is not one', !looksLikeEncoderFailure('[in#0] [error] Error opening input: Server returned 403 Forbidden'))

  console.log('\nThe command')
  const plan = planRemux({ video: 'mpeg2video', audio: 'aac', durationSecs: null })
  const args = (encoder?: Encoder): string => buildStreamArgs('http://p.invalid/1.ts', plan, { encoder }).join(' ')
  check('names the card', args(card).includes('-c:v libopenh264'))
  check('still joins interlaced halves', args(card).includes('yadif=deint=interlaced'))
  check('and is the processor by default', args().includes('-c:v libx264'))
  const copy = planRemux({ video: 'h264', audio: 'aac', durationSecs: null })
  check('a channel that can be copied is', buildStreamArgs('http://p.invalid/1.ts', copy, { encoder: card }).join(' ').includes('-c:v copy'))

  // Every option has to exist and take its value in the ffmpeg that ships, or
  // the card is never used and nobody learns why. Without a card the encoder
  // gets as far as looking for one; a wrong option stops before that.
  console.log('\nThe options for the real ones')
  for (const [name, options] of [
    ['h264_nvenc', '-preset p4 -rc vbr -cq 23 -b:v 0 -pix_fmt yuv420p -g 50 -bf 0 -profile:v high'],
    ['h264_amf', '-usage transcoding -quality speed -rc cqp -qp_i 22 -qp_p 24 -pix_fmt yuv420p -g 50 -bf 0 -profile:v high'],
    ['h264_qsv', '-preset veryfast -global_quality 23 -pix_fmt nv12 -g 50 -bf 0 -profile:v high']
  ] as const) {
    const run = spawnSync(ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:d=0.2', '-c:v', name, ...options.split(' '), '-f', 'null', '-'])
    const said = run.stderr.toString()
    check(name, !/option.*not found|unable to parse|undefined constant|error setting option|unrecognized option|invalid argument.*option/i.test(said), said)
  }

  console.log('\nPlaying through it')
  const work = mkdtempSync(join(tmpdir(), 'libercast-encoder-'))
  const clip = join(work, 'clip.ts')
  execFileSync(ffmpegPath(), ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=3', '-f', 'lavfi', '-i', 'sine=d=3', '-c:v', 'mpeg2video', '-c:a', 'aac', '-f', 'mpegts', clip])
  const server = new StreamServer()
  await server.start()

  const play = async (): Promise<{ codec: string; pipeline: string }> => {
    const session = await server.open({ url: clip, label: 'Clip' })
    const body = Buffer.from(await (await fetch(session.url)).arrayBuffer())
    server.close(session.id)
    const out = join(work, 'out.mp4')
    writeFileSync(out, body)
    const codec = spawnSync(ffprobePath(), ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', out]).stdout.toString().trim()
    return { codec, pipeline: session.pipeline }
  }

  resetEncoder()
  await findEncoder([card])
  const first = await play()
  check('the picture arrives as H.264', first.codec === 'h264', first)
  check('and the statistics say where it was made', first.pipeline.includes('graphics card (pretend)'), first.pipeline)

  // A card that passed its trial and then lets go: unplugged, or out of sessions.
  resetEncoder()
  const fickle: Encoder = { ...card }
  await findEncoder([fickle])
  // A card that is in no machine, so that this fails on one that has a card too.
  fickle.args = ['-c:v', 'h264_nvenc', '-gpu', '99']
  const lost = await play()
  // The last byte arrives a moment before ffmpeg has finished saying goodbye.
  await new Promise((resolve) => setTimeout(resolve, 200))
  check('a failure sends the next attempt to the processor', lost.codec !== 'h264' && currentEncoder() === PROCESSOR, lost)
  const recovered = await play()
  check('which plays', recovered.codec === 'h264' && !recovered.pipeline.includes('graphics'), recovered)
  check('giving up twice changes nothing', !giveUpOnGraphics('again'))
  server.closeAll()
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

import { execFile } from 'node:child_process'
import { getSettings } from '@main/db/repo/settings'
import { createLogger } from '@main/util/logger'
import { PROCESSOR, type Encoder } from './args'
import { binaries } from './binaries'

const log = createLogger('encoder')

/** A picture every player takes: H.264, 8-bit, a key frame every two seconds, nothing sent out of order. */
const COMMON = ['-g', '50', '-bf', '0', '-profile:v', 'high']

/** In the order they are tried. A machine with an NVIDIA card often has Intel graphics as well. */
const GRAPHICS: Encoder[] = [
  {
    name: 'h264_nvenc',
    label: 'the graphics card (NVIDIA)',
    args: ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', '23', '-b:v', '0', '-pix_fmt', 'yuv420p', ...COMMON]
  },
  {
    name: 'h264_amf',
    label: 'the graphics card (AMD)',
    args: ['-c:v', 'h264_amf', '-usage', 'transcoding', '-quality', 'speed', '-rc', 'cqp', '-qp_i', '22', '-qp_p', '24', '-pix_fmt', 'yuv420p', ...COMMON]
  },
  {
    name: 'h264_qsv',
    label: 'the graphics card (Intel)',
    args: ['-c:v', 'h264_qsv', '-preset', 'veryfast', '-global_quality', '23', '-pix_fmt', 'nv12', ...COMMON]
  }
]

/** Long enough for a driver that is waking up. */
const TRIAL_TIMEOUT_MS = 15_000

let found: Encoder | null = null
let looking: Promise<Encoder> | null = null

/**
 * Whether an encoder works on this machine, found out by using it.
 *
 * ffmpeg lists every encoder it was built with, whatever is in the machine, and
 * a card can be there with a driver too old for it. So a moment of video is
 * encoded the way a channel would be, and what comes out has to be readable.
 */
function works(ffmpeg: string, encoder: Encoder): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      ffmpeg,
      [
        '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=25:duration=1',
        ...encoder.args,
        '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', 'pipe:1'
      ],
      { timeout: TRIAL_TIMEOUT_MS, encoding: 'buffer', maxBuffer: 32 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const ok = !error && stdout.includes('moof') && stdout.includes('avcC')
        if (!ok) log.debug(`${encoder.name} is not available here`, stderr.toString().trim().split('\n').slice(-1)[0])
        resolve(ok)
      }
    )
  })
}

/** Looks for a graphics card that can do it. Once, however often it is asked for. */
export function findEncoder(candidates = GRAPHICS): Promise<Encoder> {
  looking ??= (async () => {
    const { ffmpeg } = binaries()
    if (!ffmpeg || !getSettings().hardwareAcceleration) return PROCESSOR
    for (const candidate of candidates) {
      if (await works(ffmpeg, candidate)) {
        found = candidate
        log.info(`re-encoding will use ${candidate.label}`)
        return candidate
      }
    }
    log.info('re-encoding will use the processor; no graphics card here can do it')
    return PROCESSOR
  })()
  return looking
}

/** What to use now. The processor until something better has been proven. */
export function currentEncoder(): Encoder {
  return found && getSettings().hardwareAcceleration ? found : PROCESSOR
}

/** Goes back to the processor until the next start. True when that is a change. */
export function giveUpOnGraphics(why: string): boolean {
  if (!found) return false
  log.warn(`${found.label} failed; re-encoding on the processor from now on`, why)
  found = null
  return true
}

/** An encoder that would not open, or stopped, as ffmpeg reports it. */
export function looksLikeEncoderFailure(stderr: string): boolean {
  return /h264_(?:nvenc|amf|qsv)|error while opening encoder|could not open encoder|opensession|no capable devices/i.test(stderr)
}

/** For tests: forgets what was found. */
export function resetEncoder(): void {
  found = null
  looking = null
}

import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { app } from 'electron'
import { createLogger } from '@main/util/logger'

const log = createLogger('media')

export type BinaryKind = 'ffmpeg' | 'ffprobe'

export interface BinaryResolution {
  ffmpeg: string | null
  ffprobe: string | null
  /** Where each one came from, for the Settings screen and bug reports. */
  source: Record<BinaryKind, string>
}

/**
 * The copy that ships with LiberCast. See tools/fetch-ffmpeg.mjs.
 *
 * Only an unpackaged run looks in the working directory: an installed program
 * must not start whatever is lying in the folder it was launched from.
 */
function bundledPath(kind: BinaryKind): string {
  const file = join('bin', process.platform === 'win32' ? `${kind}.exe` : kind)
  if (app.isPackaged) return join(process.resourcesPath, 'ffmpeg', file)
  return join(process.cwd(), 'vendor', 'ffmpeg', `${process.platform}-${process.arch}`, file)
}

function onPath(name: string): string | null {
  const executable = process.platform === 'win32' ? `${name}.exe` : name
  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
    if (!directory) continue
    const candidate = join(directory, executable)
    if (existsSync(candidate)) return candidate
  }
  return null
}

/**
 * Presence on disk is not enough. A binary can be the wrong architecture, be
 * quarantined by antivirus, or — as seen with a static build — crash on
 * startup. Running `-version` once costs a few milliseconds and turns a
 * mysterious failure at play time into a clear one at launch.
 */
function works(path: string | null, kind: BinaryKind): boolean {
  if (!path) return false
  try {
    execFileSync(path, ['-version'], { stdio: 'ignore', timeout: 8000 })
  } catch {
    return false
  }
  return process.platform !== 'linux' || survivesThisSystem(path, kind)
}

/** Signals that mean the program fell over, rather than reported a problem. */
const CRASHES = new Set(['SIGSEGV', 'SIGABRT', 'SIGBUS', 'SIGILL', 'SIGFPE'])

/** Runs a command and says only whether it crashed. Failing is allowed. */
export function crashes(path: string, args: string[], input?: Buffer): boolean {
  try {
    execFileSync(path, args, { stdio: [input ? 'pipe' : 'ignore', 'ignore', 'ignore'], input, timeout: 8000 })
    return false
  } catch (error) {
    return CRASHES.has((error as { signal?: string | null }).signal ?? '')
  }
}

/**
 * Whether a Linux build can do what a live channel needs on this machine.
 *
 * A static ffmpeg is not entirely static. To look up a hostname, or to read
 * the channel name out of a broadcast stream, it loads a library belonging to
 * the system it finds itself on, and when that system's C library is newer
 * than the one it was built with, it crashes. `-version` does neither, so a
 * build that could not open a single channel was chosen over a system ffmpeg
 * that could.
 *
 * Both are tried here. The lookup is of `localhost` on a port nothing listens
 * to: being refused is a pass.
 */
function survivesThisSystem(path: string, kind: BinaryKind): boolean {
  const lookup = ['-v', 'quiet', '-i', 'http://localhost:1/']
  if (crashes(path, lookup)) return false
  if (kind === 'ffprobe') return true

  let broadcast: Buffer
  try {
    broadcast = execFileSync(
      path,
      ['-v', 'quiet', '-f', 'lavfi', '-i', 'anullsrc=d=0.2', '-c:a', 'mp2', '-f', 'mpegts', 'pipe:1'],
      { stdio: ['ignore', 'pipe', 'ignore'], timeout: 8000 }
    )
  } catch {
    // A build without these pieces cannot be asked this question, which is not
    // a reason to refuse it.
    return true
  }
  return !crashes(path, ['-v', 'quiet', '-f', 'mpegts', '-i', 'pipe:0', '-f', 'null', '-'], broadcast)
}

interface Candidate {
  path: string | null
  source: string
}

let cached: BinaryResolution | null = null
let override: string | null = null

/** A path the user set in Settings, tried before anything else. */
export function setFfmpegOverride(directoryOrPath: string | null): void {
  override = directoryOrPath
  cached = null
}

function candidates(kind: BinaryKind): Candidate[] {
  const list: Candidate[] = []
  const executable = process.platform === 'win32' ? `${kind}.exe` : kind

  if (override) {
    // Accept either the directory holding both tools or a direct path to one.
    list.push({ path: join(override, executable), source: 'configured folder' })
    if (override.toLowerCase().includes(kind)) list.push({ path: override, source: 'configured path' })
  }

  /*
   * The bundled copy before the system's, on every platform: it is the version
   * this release was tested with, and a distribution's can be years old.
   */
  return [
    ...list,
    { path: bundledPath(kind), source: 'bundled' },
    { path: onPath(kind), source: 'system PATH' }
  ]
}

export function binaries(): BinaryResolution {
  if (cached) return cached

  const resolution: BinaryResolution = {
    ffmpeg: null,
    ffprobe: null,
    source: { ffmpeg: 'not found', ffprobe: 'not found' }
  }

  for (const kind of ['ffmpeg', 'ffprobe'] as BinaryKind[]) {
    for (const candidate of candidates(kind)) {
      if (!candidate.path || !existsSync(candidate.path)) continue

      if (!works(candidate.path, kind)) {
        log.warn(`${kind} at ${candidate.path} (${candidate.source}) failed to run; trying the next option`)
        continue
      }

      resolution[kind] = candidate.path
      resolution.source[kind] = candidate.source
      break
    }
  }

  if (!resolution.ffmpeg) {
    log.warn('no working ffmpeg found — MPEG-TS playback and recording are unavailable')
  } else {
    log.info(`using ffmpeg from ${resolution.source.ffmpeg}: ${resolution.ffmpeg}`)
  }

  cached = resolution
  return resolution
}

export function ffmpegPath(): string {
  const path = binaries().ffmpeg
  if (!path) {
    throw new Error(
      process.platform === 'linux'
        ? 'No ffmpeg that works on this system was found. Install it from your distribution ' +
          '(for example "sudo apt install ffmpeg"), then restart LiberCast.'
        : 'No working ffmpeg was found. Reinstall dependencies, or set a path to ffmpeg in Settings.'
    )
  }
  return path
}

export function hasFfmpeg(): boolean {
  return binaries().ffmpeg !== null
}

export function resetBinaryCache(): void {
  cached = null
}

/**
 * Choosing an ffmpeg that can do the job, not one that can say its version.
 *
 * The bundled static build crashes on Linux systems with a newer C library
 * than its own: on any hostname, and on a broadcast stream that names its
 * channel. It passed the old check, was chosen over a system ffmpeg that
 * worked, and no live channel could be opened. The tests that would have said
 * so printed SKIP.
 */
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { binaries, crashes, resetBinaryCache, setFfmpegOverride } from '@main/media/binaries'

let failures = 0
function check(label: string, condition: boolean, detail?: unknown): void {
  if (condition) console.log(`  PASS  ${label}`)
  else {
    failures++
    console.log(`  FAIL  ${label}`, detail ?? '')
  }
}

/** A stand-in for both tools that runs `body` for every command. */
function pretend(body: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'libercast-bin-'))
  for (const name of ['ffmpeg', 'ffprobe']) {
    writeFileSync(join(folder, name), `#!/bin/sh\n${body}\n`)
    chmodSync(join(folder, name), 0o755)
  }
  return folder
}

function chosenFrom(folder: string): string {
  setFfmpegOverride(folder)
  resetBinaryCache()
  return binaries().source.ffmpeg
}

console.log('\nTelling a crash from a refusal')
if (process.platform !== 'linux') {
  console.log('  SKIP  only Linux needs asking')
} else {
  check('a program that falls over has crashed', crashes('/bin/sh', ['-c', 'kill -SEGV $$']))
  check('one that reports an error has not', !crashes('/bin/sh', ['-c', 'exit 8']))
  check('nor has one that is not there', !crashes('/nowhere/ffmpeg', []))

  console.log('\nChoosing')
  check('one that refuses the lookup politely is used',
    chosenFrom(pretend('case "$*" in *localhost*) exit 8;; esac; exit 0')) === 'configured folder')
  check('one that crashes on a hostname is passed over',
    chosenFrom(pretend('case "$*" in *localhost*) kill -SEGV $$;; esac; exit 0')) !== 'configured folder')
  check('one that crashes reading a broadcast stream is passed over',
    chosenFrom(pretend('case "$*" in *pipe:0*) kill -SEGV $$;; esac; exit 0')) !== 'configured folder')

  /*
   * The bundled build must not even be tried when the system has one. Trying
   * it crashes it, and Ubuntu reports that to the user as LiberCast closing.
   */
  setFfmpegOverride(null)
  const path = process.env.PATH
  process.env.PATH = pretend('exit 0')
  resetBinaryCache()
  const preferred = binaries().source
  process.env.PATH = path
  check('the system ffmpeg is taken before the bundled one', preferred.ffmpeg === 'system PATH', preferred)
  check('and so is its ffprobe', preferred.ffprobe === 'system PATH', preferred)

  resetBinaryCache()
  const { ffmpeg, source } = binaries()
  console.log(`  this system uses: ${source.ffmpeg} (${ffmpeg ?? 'none'})`)
  check('whatever is used here survives a hostname',
    ffmpeg !== null && !crashes(ffmpeg, ['-v', 'quiet', '-i', 'http://localhost:1/']), ffmpeg)
}

console.log(failures === 0 ? '\nAll checks passed.\n' : `\n${failures} check(s) failed.\n`)
process.exit(failures === 0 ? 0 : 1)

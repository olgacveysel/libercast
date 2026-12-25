/**
 * Choosing an ffmpeg that can do the job, not one that can say its version.
 *
 * An earlier bundled build crashed on newer Linux systems, on any hostname and
 * on a broadcast stream that names its channel. It passed a check that only
 * asked for its version, was chosen over a system ffmpeg that worked, and no
 * live channel could be opened.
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

  setFfmpegOverride(null)
  resetBinaryCache()
  const { ffmpeg, source } = binaries()
  console.log(`  this system uses: ${source.ffmpeg} (${ffmpeg ?? 'none'})`)
  check('the bundled one is used, for both', source.ffmpeg === 'bundled' && source.ffprobe === 'bundled', source)
  check('whatever is used here survives a hostname',
    ffmpeg !== null && !crashes(ffmpeg, ['-v', 'quiet', '-i', 'http://localhost:1/']), ffmpeg)
}

console.log(failures === 0 ? '\nAll checks passed.\n' : `\n${failures} check(s) failed.\n`)
process.exit(failures === 0 ? 0 : 1)

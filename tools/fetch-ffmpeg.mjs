#!/usr/bin/env node
/**
 * Fetches the ffmpeg and ffprobe that ship with LiberCast.
 *
 * Both used to come from npm packages: an ffmpeg from 2023 and an ffprobe from
 * 2018, downloaded without checking what arrived. These two programs read
 * whatever a provider sends, so they have to be recent, and they have to be
 * the files that were chosen.
 *
 * So the build is named here together with its SHA-256, and anything that does
 * not match is refused. It is a month-end build from BtbN/FFmpeg-Builds, which
 * keeps those for two years. To update: pick a newer month-end tag, copy the
 * two checksums from its checksums.sha256, and run the test suite.
 *
 * The `shared` flavour, because ffmpeg and ffprobe then use one set of
 * libraries instead of carrying one each. On Linux it is also linked to the
 * system's C library in the ordinary way; the old static one crashed on newer
 * distributions.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const TAG = 'autobuild-2026-11-30-12-45'
const VERSION = 'n8.1.3-1018-g945159fc5b'
const BASE = `https://github.com/BtbN/FFmpeg-Builds/releases/download/${TAG}`

const BUILDS = {
  'win32-x64': {
    file: `ffmpeg-${VERSION}-win64-gpl-shared-8.1.zip`,
    sha256: 'c857d67074b27ebbe31f22aaffea840dbf471d199c141b7fa89f1f18c28c4022'
  },
  'linux-x64': {
    file: `ffmpeg-${VERSION}-linux64-gpl-shared-8.1.tar.xz`,
    sha256: 'e74164b65c9ea1487ace76af2c1ff7b3b1476bd4d62bd584b0fd986e0a8f3222'
  }
}

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const platform = process.argv[2] ?? `${process.platform}-${process.arch}`
const build = BUILDS[platform]

if (!build) {
  // Not a reason to fail an install: LiberCast also looks on the PATH.
  console.log(`No bundled ffmpeg for ${platform}; install one yourself.`)
  process.exit(0)
}

const target = join(root, 'vendor', 'ffmpeg', platform)
const stamp = join(target, 'BUILD.txt')

if (existsSync(stamp) && readFileSync(stamp, 'utf8').includes(build.sha256)) {
  console.log(`ffmpeg ${VERSION} is already here`)
  process.exit(0)
}

function run(command, args) {
  const result = spawnSync(command, args, { stdio: ['ignore', 'inherit', 'inherit'] })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${command} exited with ${result.status}`)
}

const digest = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')

function download() {
  const folder = join(root, 'node_modules', '.cache', 'libercast-ffmpeg')
  mkdirSync(folder, { recursive: true })
  const archive = join(folder, build.file)
  if (existsSync(archive) && digest(archive) === build.sha256) return archive

  console.log(`Downloading ${build.file}`)
  const partial = `${archive}.partial`
  // curl ships with Windows 10 and every runner, and honours proxy settings.
  run('curl', ['--fail', '--location', '--silent', '--show-error', '--retry', '3', '--proto', '=https', '--output', partial, `${BASE}/${build.file}`])

  const actual = digest(partial)
  if (actual !== build.sha256) {
    rmSync(partial, { force: true })
    throw new Error(`${build.file} is not the expected file.\n  expected ${build.sha256}\n  received ${actual}`)
  }
  renameSync(partial, archive)
  return archive
}

const archive = download()
mkdirSync(join(root, 'vendor', 'ffmpeg'), { recursive: true })
const work = mkdtempSync(join(root, 'vendor', 'ffmpeg', '.unpack-'))

try {
  // Windows' own tar reads zip files; one from Git, found first on the PATH, does not.
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
  if (build.file.endsWith('.zip') && process.platform !== 'win32') run('unzip', ['-q', archive, '-d', work])
  else run(tar, ['-xf', archive, '-C', work])
  const unpacked = join(work, readdirSync(work)[0])

  const ready = join(work, 'ready')
  mkdirSync(join(ready, 'bin'), { recursive: true })
  for (const name of readdirSync(join(unpacked, 'bin'))) {
    // The player that comes with it is not used here, and is 20 MB.
    if (name.startsWith('ffplay')) continue
    copyFileSync(join(unpacked, 'bin', name), join(ready, 'bin', name))
    chmodSync(join(ready, 'bin', name), 0o755)
  }
  if (platform.startsWith('linux')) {
    mkdirSync(join(ready, 'lib'))
    for (const name of readdirSync(join(unpacked, 'lib'))) {
      // Only the names programs ask for: libavcodec.so.62, not the links to it.
      if (/\.so\.\d+$/.test(name)) copyFileSync(realpathSync(join(unpacked, 'lib', name)), join(ready, 'lib', name))
    }
  }
  copyFileSync(join(unpacked, 'LICENSE.txt'), join(ready, 'LICENSE.txt'))
  writeFileSync(
    join(ready, 'BUILD.txt'),
    `ffmpeg ${VERSION}, GPL version 3 or later\n${BASE}/${build.file}\nsha256 ${build.sha256}\n\n` +
      `Source: https://github.com/FFmpeg/FFmpeg/tree/${VERSION.split('-g')[1]}\n` +
      `Build scripts: https://github.com/BtbN/FFmpeg-Builds/tree/${TAG}\n`
  )

  rmSync(target, { recursive: true, force: true })
  renameSync(ready, target)
  console.log(`ffmpeg ${VERSION} is ready in vendor/ffmpeg/${platform}`)
} finally {
  rmSync(work, { recursive: true, force: true })
}

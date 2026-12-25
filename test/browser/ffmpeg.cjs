/**
 * The ffmpeg the tests and harnesses make their fixtures with: the one that
 * ships, so nothing depends on what the machine happens to have on its PATH.
 */
const { existsSync } = require('node:fs')
const { join } = require('node:path')

function tool(name) {
  const file = process.platform === 'win32' ? `${name}.exe` : name
  const bundled = join(process.cwd(), 'vendor', 'ffmpeg', `${process.platform}-${process.arch}`, 'bin', file)
  return existsSync(bundled) ? bundled : name
}

module.exports = { ffmpegPath: () => tool('ffmpeg'), ffprobePath: () => tool('ffprobe') }

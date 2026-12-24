/**
 * A channel that every other application plays, and this one refused.
 *
 * Broadcast H.264 is commonly "open GOP": each group of pictures refers back
 * to the one before it. Tune in partway, which is the only way to tune in to
 * live television, and the first group refers to pictures that were never
 * received. ffmpeg copies that without a word and other players carry on past
 * it; Chromium ends playback with a decode error inside a second. The log
 * showed two clean opens and then "That stream could not be opened", which was
 * not even true: by the third attempt nothing was being opened at all.
 *
 * So: a real stream of that kind, a real provider socket, the real main
 * process and the real player. Every other fixture in this project starts at
 * the beginning of a file, which is why none of them ever met this.
 *
 * Not part of `npm test`: needs a display (`xvfb-run`).
 */
const { app, BrowserWindow } = require('electron')
const { createServer } = require('node:http')
const { execFileSync } = require('node:child_process')
const { mkdtempSync, readFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { ffmpegPath } = require('./ffmpeg.cjs')

let failures = 0
function check(label, condition, detail) {
  if (condition) console.log(`  PASS  ${label}`)
  else {
    failures++
    console.log(`  FAIL  ${label}`, detail === undefined ? '' : detail)
  }
}

const settle = (ms) => new Promise((r) => setTimeout(r, ms))
const PACKET = 188

/** Interlaced, open GOP, MP2 sound: an ordinary DVB channel. */
function broadcast(work) {
  const whole = join(work, 'broadcast.ts')
  execFileSync(ffmpegPath(), [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=d=40:s=720x576:r=50',
    '-f', 'lavfi', '-i', 'sine=d=40:r=48000',
    '-vf', 'tinterlace=interleave_top,fieldorder=tff', '-r', '25',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-flags', '+ilme+ildct',
    '-x264opts', 'tff=1:bframes=3:keyint=25:open-gop=1',
    '-c:a', 'mp2', '-b:a', '192k', '-f', 'mpegts', '-y', whole
  ])
  return readFileSync(whole)
}

async function main() {
  const work = mkdtempSync(join(tmpdir(), 'libercast-reopen-'))
  const bytes = broadcast(work)
  const joinAt = Math.floor((bytes.length * 3) / 120 / PACKET) * PACKET

  // Five seconds that any player accepts, then goodbye.
  const short = join(work, 'short.ts')
  execFileSync(ffmpegPath(), ['-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc=d=5:s=320x240', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    '-preset', 'ultrafast', '-g', '25', '-f', 'mpegts', '-y', short])
  const goodbye = readFileSync(short)

  const asked = { live: 0, refused: 0, ends: 0 }
  const provider = createServer((request, response) => {
    if (request.url.startsWith('/refused')) {
      asked.refused++
      response.writeHead(403).end()
      return
    }
    if (request.url.startsWith('/ends')) {
      asked.ends++
      response.writeHead(200, { 'Content-Type': 'video/mp2t' })
      response.end(goodbye)
      return
    }
    asked.live++
    response.writeHead(200, { 'Content-Type': 'video/mp2t' })
    // A burst and then roughly real time, the way a panel serves live.
    let at = joinAt + PACKET * 6000
    response.write(bytes.subarray(joinAt, at))
    const timer = setInterval(() => {
      if (at >= bytes.length) return clearInterval(timer)
      response.write(bytes.subarray(at, at + PACKET * 300))
      at += PACKET * 300
    }, 100)
    response.on('close', () => clearInterval(timer))
  })
  await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${provider.address().port}`

  const backend = require(join(__dirname, '..', '..', 'node_modules', '.cache', 'verify-reopen', 'backend.cjs'))
  backend.start(work, [
    { name: 'Vale News', url: `${base}/live.ts` },
    { name: 'Orion Closed', url: `${base}/refused.ts` },
    { name: 'Lumen Brief', url: `${base}/ends.ts` }
  ])

  const window = new BrowserWindow({
    width: 1400,
    height: 900,
    show: true,
    webPreferences: { preload: join(__dirname, '..', '..', 'out', 'preload', 'index.js'), sandbox: false }
  })

  // What the element says is the evidence that this stream really is one the
  // player refuses. Without it, a fixture that happened to play would pass
  // every check below and prove nothing.
  await window.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
  await settle(2000)
  const read = (script) => window.webContents.executeJavaScript(script)
  await read(`(() => {
    window.__errors = []
    document.addEventListener('error', (e) => {
      if (e.target instanceof HTMLVideoElement && e.target.error) window.__errors.push(e.target.error.code)
    }, true)
    const live = [...document.querySelectorAll('.navitem')].find((b) => b.textContent.trim() === 'Live TV')
    live?.click()
  })()`)
  await settle(1200)

  const choose = (name) =>
    read(`(() => {
      const row = [...document.querySelectorAll('.chanrow')].find((r) => r.textContent.includes('${name}'))
      row?.click()
      return Boolean(row)
    })()`)
  const look = () =>
    read(`(() => {
      const v = document.querySelector('.player__video')
      return { time: v ? v.currentTime : -1, errors: window.__errors.slice(), text: document.body.innerText }
    })()`)

  console.log('\nA broadcast joined partway through')
  check('the channel is there to choose', await choose('Vale News'))
  let now = await look()
  for (let i = 0; i < 24 && now.time < 4; i++) {
    await settle(1000)
    now = await look()
  }
  check('the player refuses it as sent, which is the point of the fixture', now.errors.includes(3), now.errors)
  check('and it plays anyway', now.time >= 4, { time: now.time, errors: now.errors })
  check('without a second refusal', now.errors.filter((code) => code === 3).length === 1, now.errors)
  check('and nothing says it could not be opened', !now.text.includes('could not be opened'))

  await settle(5000)
  const later = await look()
  check('and it keeps playing', later.time > now.time + 3, { before: now.time, after: later.time })

  console.log('\nA channel the provider really does refuse')
  await choose('Orion Closed')
  for (let i = 0; i < 20; i++) {
    await settle(1000)
    now = await look()
    if (/403|could not be opened/.test(now.text)) break
  }
  check('says what the provider said', now.text.includes('403'), now.text.slice(-300))
  check('and not that a stream could not be opened', !now.text.includes('That stream could not be opened'))

  console.log('\nA channel whose provider hangs up politely')
  await choose('Lumen Brief')
  await settle(4000)
  const before = asked.ends
  check('it opened', before > 0, asked)
  for (let i = 0; i < 12 && asked.ends === before; i++) await settle(1000)
  check('it is asked for again rather than left on its last frame', asked.ends > before, asked)

  provider.close()
  window.destroy()
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`)
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
app.whenReady().then(main).catch((error) => {
  console.error(error)
  app.exit(1)
})

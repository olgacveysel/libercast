import { join } from 'node:path'
import { createLogger } from '@main/util/logger'
import { app, BrowserWindow, shell } from 'electron'
import { is } from '@electron-toolkit/utils'

/**
 * A packaged Windows build gets the icon from the executable itself. A dev run
 * does not, and neither does Linux, where an executable has no icon to give.
 */
function windowIcon(): string | undefined {
  return app.isPackaged && process.platform === 'win32' ? undefined : join(__dirname, '../../resources/icon.png')
}

const log = createLogger('window')

/**
 * Shows a window once it has something in it, and shows it regardless.
 *
 * Windows are created hidden so that nobody sees an empty frame, and
 * `ready-to-show` is the cue. On Wayland the cue can depend on the window
 * being on screen, which is waiting for the cue: the application ran, the page
 * loaded, and there was no window. The page having loaded is the same news by
 * another route, a moment later, so whichever comes first is taken.
 */
export function showWhenDrawn(window: BrowserWindow): void {
  let shown = false
  const show = (): void => {
    if (shown || window.isDestroyed()) return
    shown = true
    window.show()
  }
  window.once('ready-to-show', show)
  window.webContents.once('did-finish-load', show)
  // A page that will not load still has to be seen not loading.
  window.webContents.once('did-fail-load', show)
}

let mainWindow: BrowserWindow | null = null

export function getMainWindow(): BrowserWindow | null {
  return mainWindow
}

export function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    icon: windowIcon(),
    backgroundColor: '#0b0d12',
    autoHideMenuBar: true,
    // Frameless with a custom title bar, so the chrome matches the app design.
    frame: false,
    titleBarStyle: 'hidden',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // The page decodes whatever a provider sends. Inside Chromium's sandbox a
      // flaw in a decoder is a crashed tab, not somebody else's program running.
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // Provider streams are plain HTTP far more often than HTTPS.
      webSecurity: true
    }
  })

  mainWindow = window

  showWhenDrawn(window)

  const notifyMaximized = (): void => {
    window.webContents.send('window:maximizedChanged', window.isMaximized())
  }
  window.on('maximize', notifyMaximized)
  window.on('unmaximize', notifyMaximized)
  window.on('closed', () => {
    mainWindow = null
  })

  guardWindow(window)

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    void window.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return window
}

/**
 * The shell rules every window in this application must have.
 *
 * Written once and exported because the pop-out player did not have them. The
 * main window was hardened and `windows/detached.ts` kept its own copy of the
 * original — `shell.openExternal` on any URL at all, and no navigation
 * handler — so the window with the smallest chrome had the weakest guards.
 * Two copies of a security rule is one copy too many.
 *
 * Both rules exist because the strings arriving here are not all ours. A
 * playlist, a guide and a subtitle file are somebody else's text.
 *
 * - `shell.openExternal` hands a string to the operating system, which acts on
 *   far more than http: a `file:` URL opens a file, and on Windows the scheme
 *   table reaches a good deal further. Only web links are passed on.
 * - A window loads the renderer once and stays there. Without the navigation
 *   block, anything that can set `location` — a bug in our own code included
 *   — replaces the application with a remote page that then inherits the
 *   preload bridge.
 */
export function guardWindow(window: BrowserWindow): void {
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isWebLink(url)) void shell.openExternal(url)
    else log.warn(`refused to open a non-web link: ${url.slice(0, 80)}`)
    return { action: 'deny' }
  })

  window.webContents.on('will-navigate', (event, url) => {
    const here = window.webContents.getURL()
    if (url === here) return
    event.preventDefault()
    log.warn(`blocked navigation to ${url.slice(0, 80)}`)
    if (isWebLink(url)) void shell.openExternal(url)
  })
}

/**
 * Whether a string is a plain web link.
 *
 * Parsed rather than pattern-matched: `javascript:` and `file:` are easy to
 * spot, and the point is to admit only what is known good rather than to
 * guess at a list of what is known bad.
 */
export function isWebLink(value: string): boolean {
  try {
    const { protocol } = new URL(value)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

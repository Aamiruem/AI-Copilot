// Autopilot — desktop shell (Electron).
// Serves the built web UI over a private app:// scheme, auto-starts the local backend if needed,
// and keeps the renderer sandboxed (no Node access, no new windows, no navigation away).
const { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, net, Notification, protocol, shell, Tray } =
  require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { pathToFileURL } = require('node:url')

// JARVIS greets out loud the moment it opens: the desktop app may play its own voice without a click first
// (a browser tab still needs one click or key press, which is the browser's rule)
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
])

const DIST = app.isPackaged ? path.join(process.resourcesPath, 'web') : path.join(__dirname, '..', 'frontend', 'dist')
const DEV_URL = process.env.COPILOT_WEB_URL // e.g. http://127.0.0.1:5173 while developing
const API_URL = process.env.COPILOT_API_URL || 'http://127.0.0.1:8000'
const BACKEND_DIR = path.join(__dirname, '..', 'backend')
let backend = null
let mainWin = null
let tray = null
let quitting = false
// started by Windows at sign-in: stay in the tray until summoned
const START_HIDDEN = process.argv.includes('--hidden')
const SUMMON_KEY = 'CommandOrControl+Shift+U'

async function healthy() {
  try {
    const res = await fetch(`${API_URL}/health`)
    return res.ok
  } catch {
    return false
  }
}

// Self-recovery: if the local backend crashes it is restarted with growing pauses (2 s, 4 s, 8 s …). After 5 crashes
// within 10 minutes it is left stopped (a broken install is not restarted forever) and the log is pointed out.
const crashes = []
let restartTimer = null

function backendLogFile() {
  const dir = app.getPath('logs')
  fs.mkdirSync(dir, { recursive: true })
  return path.join(dir, 'backend.log')
}

function startBackend(python, port) {
  const log = fs.openSync(backendLogFile(), 'a')
  fs.writeSync(log, `\n--- backend start ${new Date().toISOString()} ---\n`)
  // run.py installs any missing requirements first, then starts uvicorn (no reload for the desktop shell).
  backend = spawn(python, [path.join(BACKEND_DIR, 'run.py')], {
    cwd: BACKEND_DIR, stdio: ['ignore', log, log], windowsHide: true,
    env: { ...process.env, HOST: '127.0.0.1', PORT: port, RELOAD: '0' },
  })
  backend.once('exit', (code) => {
    fs.closeSync(log)
    backend = null
    if (quitting) return
    const now = Date.now()
    crashes.push(now)
    while (crashes.length && now - crashes[0] > 10 * 60 * 1000) crashes.shift()
    if (crashes.length > 5) {
      const msg = `The local server stopped ${crashes.length} times (last exit code ${code}). See ${backendLogFile()}`
      console.error(msg)
      if (Notification.isSupported()) new Notification({ title: 'Autopilot server stopped', body: msg }).show()
      return
    }
    const wait = Math.min(60000, 2000 * 2 ** (crashes.length - 1))
    clearTimeout(restartTimer)
    restartTimer = setTimeout(async () => {
      if (!quitting && !(await healthy())) startBackend(python, port)
    }, wait)
  })
}

async function ensureBackend() {
  if (process.env.COPILOT_START_BACKEND === '0' || (await healthy())) return
  const python = process.platform === 'win32'
    ? path.join(BACKEND_DIR, '.venv', 'Scripts', 'python.exe')
    : path.join(BACKEND_DIR, '.venv', 'bin', 'python')
  if (!fs.existsSync(python)) return // backend not installed locally; UI will show "offline"
  startBackend(python, new URL(API_URL).port || '8000')
  for (let i = 0; i < 60 && !(await healthy()); i++) await new Promise((r) => setTimeout(r, 250))
}

function serveDist() {
  protocol.handle('app', (request) => {
    const { pathname } = new URL(request.url)
    const rel = decodeURIComponent(pathname === '/' ? '/index.html' : pathname)
    const file = path.normalize(path.join(DIST, rel))
    if (!file.startsWith(DIST)) return new Response('Forbidden', { status: 403 })
    const target = fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(DIST, 'index.html')
    return net.fetch(pathToFileURL(target).toString())
  })
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1480, height: 940, minWidth: 960, minHeight: 640, show: !START_HIDDEN,
    backgroundColor: '#060a14', title: 'Autopilot', autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true,
    },
  })
  const hasDist = fs.existsSync(path.join(DIST, 'index.html'))
  const url = DEV_URL || (hasDist ? 'app://copilot/index.html' : 'http://127.0.0.1:5173')
  win.loadURL(url)

  // Open external links in the user's browser; never spawn in-app windows.
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//.test(target)) shell.openExternal(target)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, target) => {
    if (!target.startsWith('app://copilot') && !(DEV_URL && target.startsWith(DEV_URL))) event.preventDefault()
  })
  // Always on: closing the window hides it to the tray; the backend and ULTRON keep running until "Quit".
  win.on('close', (event) => {
    if (!quitting && tray) {
      event.preventDefault()
      win.hide()
    }
  })
  mainWin = win
  return win
}

// ---------------------------------------------------------------- always-on ULTRON (tray, hotkey, start with Windows)
function summonUltron() {
  if (!mainWin || mainWin.isDestroyed()) createWindow()
  const base = DEV_URL || 'app://copilot'
  const current = mainWin.webContents.getURL()
  if (!current.includes('/app/ultron')) mainWin.loadURL(`${base.replace(/\/$/, '')}/app/ultron`)
  if (mainWin.isMinimized()) mainWin.restore()
  mainWin.show()
  mainWin.focus()
}

function trayIcon() {
  const file = path.join(DIST, 'icon-192.png')
  const img = fs.existsSync(file) ? nativeImage.createFromPath(file) : nativeImage.createEmpty()
  return img.isEmpty() ? img : img.resize({ width: 16, height: 16 })
}

function startsWithWindows() {
  return app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin
}

function buildTray() {
  tray = new Tray(trayIcon())
  tray.setToolTip('Autopilot · ULTRON is running (Ctrl+Shift+U)')
  const menu = () =>
    Menu.buildFromTemplate([
      { label: 'Open ULTRON  (Ctrl+Shift+U)', click: summonUltron },
      { label: 'Open Autopilot', click: () => { if (!mainWin || mainWin.isDestroyed()) createWindow(); mainWin.show(); mainWin.focus() } },
      { type: 'separator' },
      {
        label: 'Start with Windows',
        type: 'checkbox',
        checked: startsWithWindows(),
        click: (item) => {
          app.setLoginItemSettings({ openAtLogin: item.checked, args: ['--hidden'] })
          tray.setContextMenu(menu())
        },
      },
      { type: 'separator' },
      { label: 'Quit (stops ULTRON)', click: () => { quitting = true; app.quit() } },
    ])
  tray.setContextMenu(menu())
  tray.on('click', summonUltron)
}

// JARVIS "open <app>": a fixed allowlist of app ids -> fixed OS commands. The renderer can only pass an id;
// no paths, arguments or shell strings ever reach the OS from the web page.
const LAUNCH = {
  win32: {
    calculator: ['calc.exe'], notepad: ['notepad.exe'], explorer: ['explorer.exe'], paint: ['mspaint.exe'],
    taskmgr: ['taskmgr.exe'], settings: 'ms-settings:', browser: 'https://www.google.com', vscode: 'vscode://',
    // ULTRON workspace modes
    terminal: ['wt.exe'], cmd: ['cmd.exe'], steam: 'steam://open/main', discord: 'discord://', notion: 'notion://',
    obsidian: 'obsidian://', spotify: 'spotify:',
  },
  darwin: {
    calculator: ['open', '-a', 'Calculator'], notepad: ['open', '-a', 'TextEdit'], explorer: ['open', '-a', 'Finder'],
    taskmgr: ['open', '-a', 'Activity Monitor'], settings: ['open', '-a', 'System Settings'],
    browser: 'https://www.google.com', vscode: 'vscode://',
  },
  linux: {
    calculator: ['gnome-calculator'], notepad: ['gedit'], explorer: ['xdg-open', process.env.HOME || '/'],
    taskmgr: ['gnome-system-monitor'], settings: ['gnome-control-center'], browser: 'https://www.google.com',
    vscode: 'vscode://',
  },
}

ipcMain.handle('jarvis:launch', async (_event, id) => {
  const entry = (LAUNCH[process.platform] || {})[id]
  if (!entry) return { ok: false, error: `“${id}” is not available on this computer.` }
  try {
    if (typeof entry === 'string') await shell.openExternal(entry)
    else {
      // a missing program (e.g. no Windows Terminal) reports an error instead of crashing the app
      await new Promise((resolve, reject) => {
        const child = spawn(entry[0], entry.slice(1), { detached: true, stdio: 'ignore', shell: false })
        child.once('error', reject)
        child.once('spawn', () => { child.unref(); resolve() })
      })
    }
    return { ok: true }
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) }
  }
})

// one instance only: a second launch brings the running one forward instead of starting another backend
if (!app.requestSingleInstanceLock()) app.quit()
app.on('second-instance', () => summonUltron())

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null)
  serveDist()
  await ensureBackend()
  createWindow()
  try {
    buildTray()
  } catch {
    tray = null // no tray (some Linux desktops): closing the window quits as before
  }
  if (!globalShortcut.register(SUMMON_KEY, summonUltron)) console.warn(`${SUMMON_KEY} is taken by another app`)
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
})

app.on('window-all-closed', () => { if (process.platform !== 'darwin' && !tray) app.quit() })
app.on('before-quit', () => { quitting = true; clearTimeout(restartTimer); if (backend) backend.kill() })
app.on('will-quit', () => globalShortcut.unregisterAll())

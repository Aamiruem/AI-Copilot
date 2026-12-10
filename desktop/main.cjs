// Autopilot — desktop shell (Electron).
// Serves the built web UI over a private app:// scheme, auto-starts the local backend if needed,
// and keeps the renderer sandboxed (no Node access, no new windows, no navigation away).
const { app, BrowserWindow, ipcMain, Menu, net, protocol, shell } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { pathToFileURL } = require('node:url')

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
])

const DIST = app.isPackaged ? path.join(process.resourcesPath, 'web') : path.join(__dirname, '..', 'frontend', 'dist')
const DEV_URL = process.env.COPILOT_WEB_URL // e.g. http://127.0.0.1:5173 while developing
const API_URL = process.env.COPILOT_API_URL || 'http://127.0.0.1:8000'
const BACKEND_DIR = path.join(__dirname, '..', 'backend')
let backend = null

async function healthy() {
  try {
    const res = await fetch(`${API_URL}/health`)
    return res.ok
  } catch {
    return false
  }
}

async function ensureBackend() {
  if (process.env.COPILOT_START_BACKEND === '0' || (await healthy())) return
  const python = process.platform === 'win32'
    ? path.join(BACKEND_DIR, '.venv', 'Scripts', 'python.exe')
    : path.join(BACKEND_DIR, '.venv', 'bin', 'python')
  if (!fs.existsSync(python)) return // backend not installed locally; UI will show "offline"
  const port = new URL(API_URL).port || '8000'
  // run.py installs any missing requirements first, then starts uvicorn (no reload for the desktop shell).
  backend = spawn(python, [path.join(BACKEND_DIR, 'run.py')], {
    cwd: BACKEND_DIR, stdio: 'ignore', windowsHide: true,
    env: { ...process.env, HOST: '127.0.0.1', PORT: port, RELOAD: '0' },
  })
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
    width: 1480, height: 940, minWidth: 960, minHeight: 640,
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

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null)
  serveDist()
  await ensureBackend()
  createWindow()
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
})

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
app.on('before-quit', () => { if (backend) backend.kill() })

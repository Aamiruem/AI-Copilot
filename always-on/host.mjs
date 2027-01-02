// Keeps Autopilot running on this PC: serves the built web app and starts, watches and restarts the backends.
// Nova is a page inside Autopilot; its old address (port 3000) forwards there.
// Installed to %LOCALAPPDATA%\Autopilot\host by install.ps1; only Node built-ins, loopback only.
//   Status: http://127.0.0.1:5173/_host/status (port 5183 while a development server uses 5173)      Logs: %LOCALAPPDATA%\Autopilot\logs
//
// The project lives on a USB drive that can stall or disconnect (Windows then kills Python with 0xC0000006,
// "in-page error"). So the backend and its Python environment run from a copy on C: (runtime\), and this host
// keeps that copy and the web build up to date by itself: it notices edits on the project drive, checks the new
// backend imports before switching to it, and rebuilds the web app in the background with no downtime.
import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const HOME = path.dirname(HERE)
const cfg = JSON.parse(fs.readFileSync(path.join(HERE, 'host.json'), 'utf8').replace(/^\uFEFF/, ''))
const LOGS = path.join(HOME, 'logs')
const RUNTIME = path.join(HOME, 'runtime')
const RUN_BACKEND = path.join(RUNTIME, 'backend')
const NEXT_BACKEND = path.join(RUNTIME, 'backend-next')
const RUN_PY = path.join(RUNTIME, 'venv', 'Scripts', 'python.exe')
const RUN_SKYDIVE = path.join(RUNTIME, 'skydive')
const NEXT_SKYDIVE = path.join(RUNTIME, 'skydive-next')
const SKYDIVE_DATA = path.join(HOME, 'skydive-data')
const STATE_FILE = path.join(RUNTIME, 'state.json')
const REBUILD_MARK = path.join(RUNTIME, 'rebuild-web')
const WEB_BUILD = path.join(HOME, 'web-build')
const WEB_PORT = 5173
const SPARE_PORT = 5183 // used while a development server (npm run dev) holds 5173
const OLD_NOVA_PORT = 3000
const CHECK_MS = 10_000
const SYNC_MS = 30_000
const RETRY_MS = 15 * 60_000
const KEEP_WARM_MS = 10 * 60_000 // Render's free plan sleeps after 15 idle minutes
const KEEP_WARM = cfg.keepWarm ?? '' // the server on Vercel needs no waking
const FROM_COPY = fs.existsSync(RUN_PY) // install.ps1 copies the Python environment; without it, run from the project
const START_GRACE_MS = FROM_COPY ? 120_000 : 240_000
const MAX_MISSES = 9 // about 90 s without an answer before a started process is considered stuck
const ROBO = ['/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/R:2', '/W:2']
const BACKEND_SKIP = ['.venv', 'data', '__pycache__', 'tests', '.pytest_cache', '.ruff_cache']

fs.mkdirSync(LOGS, { recursive: true })
fs.mkdirSync(RUNTIME, { recursive: true })

const log = (text) => {
  const line = `${new Date().toISOString()} ${text}\n`
  fs.appendFile(path.join(LOGS, 'host.log'), line, () => {})
}

let state = {}
try {
  state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
} catch {
  /* first run */
}

// Windows can give a USB drive another letter (H: became G:), so the project is looked for on every letter.
const jwtSecret = (dir) => {
  try {
    return /^\s*JWT_SECRET\s*=\s*(\S+)/m.exec(fs.readFileSync(path.join(dir, '.env'), 'utf8'))?.[1] || ''
  } catch {
    return ''
  }
}
const isProject = (dir) => ['backend/run.py', 'backend/app/main.py', 'frontend/package.json'].every((f) => fs.existsSync(path.join(dir, f)))
let project = cfg.project
/** Where the project is now. Only a folder with this installation's own secret counts: other drives are not trusted. */
function findProject() {
  if (isProject(project)) return project
  const mine = jwtSecret(RUN_BACKEND)
  const rest = cfg.project.slice(2)
  if (!mine || !/^[a-z]:/i.test(cfg.project)) return project
  for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
    const dir = `${letter}:${rest}`
    if (dir !== project && isProject(dir) && jwtSecret(path.join(dir, 'backend')) === mine) {
      log(`the project moved from ${project} to ${dir}`)
      project = dir
      break
    }
  }
  return project
}
const projectBackend = () => path.join(findProject(), 'backend')
const projectFrontend = () => path.join(findProject(), 'frontend')
const projectSkydive = () => path.join(findProject(), 'skydive')
const saveState = () => fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2))

const backendDir = FROM_COPY ? RUN_BACKEND : projectBackend()
const py = FROM_COPY ? RUN_PY : path.join(projectBackend(), '.venv', 'Scripts', 'python.exe')

const services = [
  {
    name: 'autopilot-api',
    health: 'http://127.0.0.1:8000/health',
    args: ['run.py'],
    env: { RELOAD: '0', HOST: '127.0.0.1', PORT: '8000' },
  },
  {
    name: 'pc-bridge',
    health: 'http://127.0.0.1:8765/bridge/health',
    args: ['-m', 'uvicorn', 'app.pcbridge:app', '--host', '127.0.0.1', '--port', '8765', '--log-level', 'warning'],
    env: {},
  },
  {
    name: 'skydive', // the app in skydive/, shown on the SkyDive page; Autopilot works without it
    optional: true,
    health: 'http://127.0.0.1:8010/api/health',
    cwd: FROM_COPY ? RUN_SKYDIVE : projectSkydive(),
    entry: 'main.py',
    args: ['-m', 'uvicorn', 'main:app', '--host', '127.0.0.1', '--port', '8010', '--log-level', 'warning'],
    env: { SKYDIVE_DATA_DIR: SKYDIVE_DATA, SKYDIVE_PORT: '8010' },
  },
].map((s) => ({
  cwd: backendDir,
  entry: 'run.py',
  ...s,
  child: null,
  up: false,
  held: false,
  misses: 0,
  fails: 0,
  restarts: 0,
  nextStart: 0,
  startedAt: 0,
}))

async function answers(url, ms = 8000) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(ms) })
    await res.arrayBuffer()
    return res.ok
  } catch {
    return false
  }
}

function start(s) {
  if (!fs.existsSync(py) || !fs.existsSync(path.join(s.cwd, s.entry))) {
    s.note = FROM_COPY ? 'waiting for its first copy' : 'waiting: files not found (is the project drive connected?)'
    return
  }
  const file = path.join(LOGS, `${s.name}.log`)
  try {
    if (fs.statSync(file).size > 5_000_000) fs.renameSync(file, `${file}.old`)
  } catch {
    /* no log yet */
  }
  const out = fs.openSync(file, 'a')
  const child = spawn(py, s.args, {
    cwd: s.cwd,
    env: {
      ...process.env,
      PYTHONUTF8: '1',
      PYTHONUNBUFFERED: '1',
      USE_VENV: FROM_COPY ? '0' : '1',
      ...s.env,
    },
    stdio: ['ignore', out, out],
    windowsHide: true,
  })
  fs.closeSync(out)
  s.child = child
  s.startedAt = Date.now()
  s.misses = 0
  s.note = 'starting'
  log(`${s.name}: started (pid ${child.pid})`)
  const ended = (why) => {
    if (s.child !== child) return
    s.child = null
    s.up = false
    if (s.held) {
      s.note = 'paused while it is updated'
      return
    }
    s.fails += 1
    s.restarts += 1
    const wait = Math.min(300, 5 * 2 ** Math.min(s.fails - 1, 6))
    s.nextStart = Date.now() + wait * 1000
    s.note = `stopped (${why}), restarting in ${wait} s`
    log(`${s.name}: ${s.note}`)
  }
  child.on('error', (e) => ended(e.message))
  child.on('exit', (code) => ended(`exit code ${code}`))
}

const killTree = (pid) =>
  spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
    windowsHide: true,
  })

async function check(s) {
  if (s.held) return
  s.up = await answers(s.health)
  if (s.up) {
    s.misses = 0
    s.note = s.child ? 'running' : 'running (started outside this host)'
    if (s.child && Date.now() - s.startedAt > 120_000) s.fails = 0
    return
  }
  if (!s.child) {
    if (Date.now() >= s.nextStart) start(s)
    return
  }
  s.misses += 1
  if (s.misses >= MAX_MISSES && Date.now() - s.startedAt > START_GRACE_MS) {
    log(`${s.name}: not answering, restarting it`)
    killTree(s.child.pid) // only ever a process this host started
  }
}

// ---------------------------------------------------------------- keeping the C: copies up to date

/** Runs a program; resolves with its exit code and the end of its output. low = below-normal CPU priority. */
function run(cmd, args, { cwd, env, timeoutMs = 10 * 60_000, low = false } = {}) {
  return new Promise((resolve) => {
    let out = ''
    const keep = (b) => {
      out = (out + b.toString()).slice(-6000)
    }
    const child = spawn(cmd, args, {
      cwd,
      env: { ...process.env, ...env },
      windowsHide: true,
    })
    if (low) {
      try {
        os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL)
      } catch {
        /* finished already */
      }
    }
    child.stdout.on('data', keep)
    child.stderr.on('data', keep)
    const timer = setTimeout(() => {
      out += `\n(stopped after ${Math.round(timeoutMs / 60_000)} min)`
      killTree(child.pid)
    }, timeoutMs)
    const done = (code) => {
      clearTimeout(timer)
      resolve({ code: code ?? -1, out })
    }
    child.on('error', (e) => {
      out += e.message
      done(-1)
    })
    child.on('close', done)
  })
}

const tail = (text, lines = 6) => text.trim().split(/\r?\n/).slice(-lines).join(' | ')

/** A hash of names, sizes and times of the files that matter, or null if the folder can't be read. */
function fingerprint(root, entries, skip) {
  const hash = crypto.createHash('sha1')
  let files = 0
  const walk = (rel) => {
    const abs = path.join(root, rel)
    const st = fs.statSync(abs, { throwIfNoEntry: false })
    if (!st) return
    if (st.isDirectory()) {
      if (skip.has(path.basename(abs))) return
      for (const name of fs.readdirSync(abs).sort()) walk(path.join(rel, name))
    } else if (!rel.endsWith('.pyc')) {
      hash.update(`${rel}|${st.size}|${Math.floor(st.mtimeMs)}\n`)
      files += 1
    }
  }
  try {
    entries.forEach(walk)
  } catch {
    return null // the drive went away mid-way
  }
  return files ? hash.digest('hex') : null
}

async function holdServices(list) {
  for (const s of list) {
    s.held = true
    if (s.child) killTree(s.child.pid)
  }
  for (let i = 0; i < 60 && list.some((s) => s.child); i += 1) await new Promise((r) => setTimeout(r, 250))
}

function releaseServices(list) {
  for (const s of list) {
    s.held = false
    s.fails = 0
    s.nextStart = 0
    check(s).catch(() => {})
  }
}

const CHECK_PY = 'import run; run.ensure_dependencies(); import app.main, app.pcbridge; print("import ok")'

async function updateBackend() {
  const first = !fs.existsSync(path.join(RUN_BACKEND, 'run.py'))
  let r = await run('robocopy', [projectBackend(), NEXT_BACKEND, '/MIR', ...ROBO, '/XD', ...BACKEND_SKIP, '/XF', '*.pyc'])
  if (r.code >= 8) throw new Error(`copying the backend failed (robocopy ${r.code}): ${tail(r.out)}`)
  if (!['run.py', 'app/main.py', 'requirements.txt'].every((f) => fs.existsSync(path.join(NEXT_BACKEND, f))))
    throw new Error('the copy is incomplete (did the project drive disconnect?), kept the running one')
  if (!first) {
    // Never switch to code that can't even import: the running copy stays until the edit is fixed.
    r = await run(RUN_PY, ['-c', CHECK_PY], {
      cwd: NEXT_BACKEND,
      env: { PYTHONUTF8: '1', USE_VENV: '0' },
      timeoutMs: 15 * 60_000,
      low: true,
    })
    if (r.code !== 0) throw new Error(`the new backend does not import, kept the running one: ${tail(r.out)}`)
  }
  const mine = services.filter((s) => s.cwd === backendDir)
  await holdServices(mine)
  try {
    r = await run('robocopy', [NEXT_BACKEND, RUN_BACKEND, '/MIR', ...ROBO, '/XD', 'data', '__pycache__', '/XF', '*.pyc'])
    if (r.code >= 8) throw new Error(`switching to the new backend failed (robocopy ${r.code}): ${tail(r.out)}`)
  } finally {
    releaseServices(mine)
  }
}

async function updateSkydive() {
  const from = projectSkydive()
  let r = await run('robocopy', [from, NEXT_SKYDIVE, '/MIR', ...ROBO, '/XD', 'node_modules', 'dist', 'data', '__pycache__', '/XF', '*.pyc'])
  if (r.code >= 8) throw new Error(`copying Skydive failed (robocopy ${r.code}): ${tail(r.out)}`)
  const dist = path.join(NEXT_SKYDIVE, 'dist')
  const vite = path.join(from, 'node_modules', 'vite', 'bin', 'vite.js')
  if (fs.existsSync(vite)) r = await run(process.execPath, [vite, 'build', '--outDir', dist, '--emptyOutDir'], { cwd: from, low: true })
  else r = await run('robocopy', [path.join(from, 'dist'), dist, '/MIR', ...ROBO]) // its packages are not installed
  if (!fs.existsSync(path.join(dist, 'index.html'))) throw new Error(`building Skydive's pages failed: ${tail(r.out)}`)
  const trial = path.join(RUNTIME, 'skydive-trial') // importing it opens a database: never the real one
  r = await run(RUN_PY, ['-c', 'import main; print("import ok")'], {
    cwd: NEXT_SKYDIVE,
    env: { PYTHONUTF8: '1', SKYDIVE_DATA_DIR: trial },
    low: true,
  })
  fs.rmSync(trial, { recursive: true, force: true })
  if (r.code !== 0) throw new Error(`the new Skydive does not start, kept the previous one: ${tail(r.out)}`)
  const mine = services.filter((s) => s.name === 'skydive')
  await holdServices(mine)
  try {
    r = await run('robocopy', [NEXT_SKYDIVE, RUN_SKYDIVE, '/MIR', ...ROBO, '/XD', '__pycache__', '/XF', '*.pyc'])
    if (r.code >= 8) throw new Error(`switching to the new Skydive failed (robocopy ${r.code}): ${tail(r.out)}`)
  } finally {
    releaseServices(mine)
  }
}

let webDir = null
for (const name of [state.webDir, 'web']) {
  if (name && fs.existsSync(path.join(HOME, name, 'index.html'))) {
    webDir = path.join(HOME, name)
    break
  }
}

function removeOldWebBuilds() {
  for (const name of fs.readdirSync(HOME)) {
    const dir = path.join(HOME, name)
    if (/^web(-\d+)?$/.test(name) && dir !== webDir) fs.rm(dir, { recursive: true, force: true }, () => {})
  }
}

async function updateWeb() {
  let r = await run('robocopy', [projectFrontend(), WEB_BUILD, '/MIR', ...ROBO, '/XD', 'node_modules', 'dist', '.vite', '/XF', '.env.production.local'])
  if (r.code >= 8) throw new Error(`copying the web app failed (robocopy ${r.code}): ${tail(r.out)}`)
  // Same mark as PowerShell's Get-FileHash, which earlier installers wrote.
  const lock = crypto
    .createHash('sha256')
    .update(fs.readFileSync(path.join(WEB_BUILD, 'package-lock.json')))
    .digest('hex')
    .toUpperCase()
  const lockMark = path.join(WEB_BUILD, 'node_modules', '.lock-hash')
  let installed = ''
  try {
    installed = fs.readFileSync(lockMark, 'utf8').trim()
  } catch {
    /* packages not installed yet */
  }
  if (installed !== lock) {
    // npm install only changes what differs (npm ci deletes everything first); the local cache saves downloads.
    const have = fs.existsSync(path.join(WEB_BUILD, 'node_modules', 'vite', 'bin', 'vite.js'))
    const npm = `npm ${have ? 'install' : 'ci'} --prefer-offline --no-audit --no-fund`
    r = await run('cmd', ['/d', '/c', npm], {
      cwd: WEB_BUILD,
      timeoutMs: 60 * 60_000,
    })
    if (r.code !== 0) throw new Error(`installing web packages failed: ${tail(r.out)}`)
    fs.writeFileSync(lockMark, lock)
  }
  // Built for this PC: it calls the backend on 127.0.0.1, not the cloud.
  fs.writeFileSync(path.join(WEB_BUILD, '.env.production.local'), 'VITE_API_BASE=http://127.0.0.1:8000\nVITE_SITE_URL=\n')
  const out = path.join(HOME, `web-${Date.now()}`)
  const vite = path.join(WEB_BUILD, 'node_modules', 'vite', 'bin', 'vite.js')
  r = await run(process.execPath, [vite, 'build', '--outDir', out, '--emptyOutDir'], { cwd: WEB_BUILD, timeoutMs: 20 * 60_000, low: true })
  if (r.code !== 0 || !fs.existsSync(path.join(out, 'index.html'))) {
    fs.rm(out, { recursive: true, force: true }, () => {})
    throw new Error(`building the web app failed, kept the current one: ${tail(r.out)}`)
  }
  webDir = out
  state.webDir = path.basename(out)
  saveState()
  setTimeout(removeOldWebBuilds, 60_000) // let pages that are loading finish first
}

const watchers = [
  {
    name: 'backend',
    root: projectBackend,
    entries: ['app', 'migrations', 'alexa', 'run.py', 'alembic.ini', 'requirements.txt', '.env'],
    skip: new Set(['__pycache__']),
    quietChecks: 2, // the files must be unchanged for one check (30 s) before switching
    key: 'backendFp',
    ready: () => fs.existsSync(path.join(RUN_BACKEND, 'run.py')),
    update: updateBackend,
    enabled: FROM_COPY,
  },
  {
    name: 'web app',
    root: projectFrontend,
    entries: ['src', 'public', 'index.html', 'package.json', 'package-lock.json', 'vite.config.js', '.env', '.env.production'],
    skip: new Set(['node_modules', 'dist']),
    quietChecks: 3,
    key: 'webFp',
    ready: () => Boolean(webDir) && !fs.existsSync(REBUILD_MARK),
    update: updateWeb,
    enabled: true,
  },
  {
    name: 'skydive',
    root: projectSkydive,
    entries: ['.'],
    skip: new Set(['node_modules', 'dist', 'data', '__pycache__', '.git']),
    quietChecks: 2,
    key: 'skydiveFp',
    ready: () => fs.existsSync(path.join(RUN_SKYDIVE, 'main.py')),
    update: updateSkydive,
    enabled: FROM_COPY,
  },
].map((w) => ({
  ...w,
  seen: null,
  count: 0,
  failed: null,
  busy: false,
  note: 'not checked yet',
  at: state[`${w.key}At`] ?? null,
  error: null,
}))

async function syncOnce(w) {
  if (!w.enabled) {
    w.note = 'runs straight from the project drive (run install.ps1 to use a copy on C:)'
    return
  }
  const root = w.root()
  if (!fs.existsSync(root)) {
    w.note = 'project drive not connected: running the last copy'
    return
  }
  const fp = fingerprint(root, w.entries, w.skip)
  const ready = w.ready()
  if (!fp || (ready && fp === state[w.key])) {
    if (fp) w.note = 'up to date'
    return
  }
  // that version already failed: wait for the next edit, or try again later in case the drive was the problem
  if (fp === w.failed && Date.now() < w.retryAt) return
  if (fp !== w.seen) {
    w.seen = fp
    w.count = 1
  } else w.count += 1
  if (ready && w.count < w.quietChecks) {
    w.note = 'changes seen, waiting for the edits to settle'
    return
  }
  w.busy = true
  w.note = w.name === 'web app' ? 'rebuilding in the background (about 2 min)' : 'updating (copy, check, restart)'
  const t = Date.now()
  log(`${w.name}: updating`)
  try {
    await w.update()
    state[w.key] = fp
    state[`${w.key}At`] = w.at = new Date().toISOString()
    saveState()
    if (w.name === 'web app') fs.rmSync(REBUILD_MARK, { force: true })
    w.error = null
    w.note = 'up to date'
    log(`${w.name}: updated in ${Math.round((Date.now() - t) / 1000)} s`)
  } catch (e) {
    w.failed = fp
    w.retryAt = Date.now() + RETRY_MS
    w.error = e.message
    w.note = 'last update failed: running the previous copy'
    log(`${w.name}: ${e.message}`)
  } finally {
    w.busy = false
  }
}

// Each watcher has its own loop, so a long web build never delays a backend update.
const syncLoop = (w) =>
  syncOnce(w)
    .catch((e) => log(`${w.name}: ${e.message}`))
    .finally(() => setTimeout(syncLoop, SYNC_MS, w))

// ---------------------------------------------------------------- keep the online API awake

const cloud = { url: KEEP_WARM || null, up: null, seconds: null, at: null }
async function keepWarm() {
  const t = Date.now()
  cloud.up = await answers(KEEP_WARM, 90_000)
  cloud.seconds = Math.round((Date.now() - t) / 100) / 10
  cloud.at = new Date().toISOString()
}

// ---------------------------------------------------------------- web server

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
}

const GETTING_READY = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="10">
<title>Autopilot</title></head><body style="margin:0;height:100vh;display:grid;place-items:center;
font-family:system-ui,sans-serif;background:#0b0f17;color:#e6e9ef"><div style="max-width:30rem;padding:2rem">
<h1 style="font-weight:600">Autopilot is getting ready</h1><p>The app is being built on this PC. The first time
takes about 2 minutes. This page reloads by itself.</p></div></body></html>`

const serve = (req, res) => {
  let pathname
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname)
  } catch {
    res.writeHead(400).end()
    return
  }
  if (pathname === '/_host/status') {
    const list = services.map(({ name, up, note, restarts }) => ({
      name,
      up,
      note,
      restarts,
    }))
    const sync = Object.fromEntries(watchers.map(({ name, note, at, error }) => [name, { note, updated: at, error }]))
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    })
    res.end(
      JSON.stringify({
        host: 'autopilot',
        pid: process.pid,
        ok: services.every((s) => s.up || s.optional) && Boolean(webDir),
        runsFrom: FROM_COPY ? 'copy on C:' : 'project drive',
        services: list,
        sync,
        cloud,
      }),
    )
    return
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end()
    return
  }
  const web = webDir
  if (!web) {
    res
      .writeHead(503, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      })
      .end(GETTING_READY)
    return
  }
  let file = path.join(web, pathname)
  const inside = file === web || file.startsWith(web + path.sep)
  const isFile = (f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile()
  if (!inside || !isFile(file)) {
    if (path.extname(pathname)) {
      res.writeHead(404).end()
      return
    }
    file = path.join(web, 'index.html') // client-side routes
  }
  const hashed = pathname.startsWith('/assets/')
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': fs.statSync(file).size,
    'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  })
  if (req.method === 'HEAD') res.end()
  else
    fs.createReadStream(file)
      .on('error', () => res.destroy())
      .pipe(res)
}
const server = http.createServer(serve)
const spare = http.createServer(serve)

/** Is another copy of this host answering on that port? A development server also answers 200, with its own page. */
async function hostOn(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/_host/status`, {
      signal: AbortSignal.timeout(5000),
    })
    return (await res.json())?.host === 'autopilot'
  } catch {
    return false
  }
}

let portBusy = false
server.on('error', (e) => {
  if (e.code !== 'EADDRINUSE') throw e
  if (!portBusy) {
    portBusy = true
    log(`port ${WEB_PORT} is in use (a development server?): using ${SPARE_PORT} until it is free`)
    spare.listen(SPARE_PORT, '127.0.0.1')
  }
  setTimeout(() => server.listen(WEB_PORT, '127.0.0.1'), 30_000)
})
spare.on('error', (e) => {
  log(`port ${SPARE_PORT} is not available (${e.code})`)
  begin() // the API and the PC bridge do not need the web port
})

// Bookmarks of the separate Nova site keep working.
const oldNova = http.createServer((_req, res) => {
  res
    .writeHead(302, {
      Location: `http://127.0.0.1:${WEB_PORT}/app/nova-ai`,
      'Cache-Control': 'no-store',
    })
    .end()
})
oldNova.on('error', (e) => log(`port ${OLD_NOVA_PORT} not forwarded to Nova (${e.code})`)) // used by another program

let begun = false
function begin() {
  if (begun) return
  begun = true
  oldNova.listen(OLD_NOVA_PORT, '127.0.0.1')
  const loop = (s) =>
    check(s)
      .catch((e) => log(`${s.name}: ${e.message}`))
      .finally(() => setTimeout(loop, CHECK_MS, s))
  services.forEach(loop)
  watchers.forEach(syncLoop)
  removeOldWebBuilds()
  if (KEEP_WARM) {
    keepWarm()
    setInterval(keepWarm, KEEP_WARM_MS)
  }
  if (process.argv.includes('--open') && cfg.openAtSignIn) {
    const timer = setInterval(() => {
      if (!services[0].up || !webDir) return
      clearInterval(timer)
      spawn('cmd', ['/c', 'start', '', `http://127.0.0.1:${WEB_PORT}/app`], {
        windowsHide: true,
      })
    }, 2000)
  }
}
const onListening = (port) => () => {
  log(`web app on http://127.0.0.1:${port} (backend runs from the ${FROM_COPY ? 'copy on C:' : 'project drive'})`)
  begin()
}
server.on('listening', onListening(WEB_PORT))
spare.on('listening', onListening(SPARE_PORT))
if ((await hostOn(WEB_PORT)) || (await hostOn(SPARE_PORT))) process.exit(0) // already running
server.listen(WEB_PORT, '127.0.0.1')
process.on('uncaughtException', (e) => {
  log(`fatal: ${e.stack}`)
  process.exit(1)
})

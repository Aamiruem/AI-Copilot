// Keeps Autopilot and Nova AI running on this PC: serves the built web app and starts, watches and restarts the
// backends. Installed to %LOCALAPPDATA%\Autopilot\host by install.ps1; only Node built-ins, loopback only.
//   Status: http://127.0.0.1:5173/_host/status      Logs: %LOCALAPPDATA%\Autopilot\logs
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const HOME = path.dirname(HERE)
const cfg = JSON.parse(fs.readFileSync(path.join(HERE, 'host.json'), 'utf8').replace(/^\uFEFF/, ''))
const LOGS = path.join(HOME, 'logs')
const WEB = path.join(HOME, 'web')
const WEB_PORT = 5173
const CHECK_MS = 10_000
const START_GRACE_MS = 240_000 // the project is on a slow USB drive: a cold start can take minutes
const MAX_MISSES = 9 // about 90 s without an answer before a started process is considered stuck

fs.mkdirSync(LOGS, { recursive: true })

const log = (text) => {
  const line = `${new Date().toISOString()} ${text}\n`
  fs.appendFile(path.join(LOGS, 'host.log'), line, () => {})
}

function readEnv(file) {
  const out = {}
  try {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
      if (m) out[m[1]] = m[2].trim()
    }
  } catch {
    /* missing file: no values */
  }
  return out
}

const backend = path.join(cfg.project, 'backend')
const nova = path.join(cfg.project, 'nova-ai', 'backend')
const py = path.join(backend, '.venv', 'Scripts', 'python.exe')
const novaPy = path.join(HOME, 'nova-venv', 'Scripts', 'python.exe')
const novaWeb = path.join(HOME, 'nova-web')

const services = [
  {
    name: 'autopilot-api',
    health: 'http://127.0.0.1:8000/health',
    cmd: py,
    args: ['run.py'],
    cwd: backend,
    env: () => ({ RELOAD: '0', HOST: '127.0.0.1', PORT: '8000' }),
  },
  {
    name: 'pc-bridge',
    health: 'http://127.0.0.1:8765/bridge/health',
    cmd: py,
    args: ['-m', 'uvicorn', 'app.pcbridge:app', '--host', '127.0.0.1', '--port', '8765', '--log-level', 'warning'],
    cwd: backend,
    env: () => ({}),
  },
  {
    name: 'nova-api',
    health: 'http://127.0.0.1:8010/api/health/ready',
    cmd: novaPy,
    args: ['-m', 'uvicorn', 'main:app', '--host', '127.0.0.1', '--port', '8010', '--log-level', 'warning'],
    cwd: nova,
    // Nova uses the same AI account as Autopilot unless nova-ai/backend/.env sets its own LLM_API_KEY.
    env: () => {
      const own = readEnv(path.join(nova, '.env'))
      return own.LLM_API_KEY ? {} : { LLM_API_KEY: readEnv(path.join(backend, '.env')).LLM_API_KEY || '' }
    },
  },
  {
    name: 'nova-web',
    health: 'http://127.0.0.1:3000/',
    cmd: process.execPath,
    args: ['server.js'],
    cwd: novaWeb,
    env: () => ({ PORT: '3000', HOSTNAME: '127.0.0.1', NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1' }),
  },
].map((s) => ({ ...s, child: null, up: false, misses: 0, fails: 0, restarts: 0, nextStart: 0, startedAt: 0 }))

async function answers(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) })
    await res.arrayBuffer()
    return res.ok
  } catch {
    return false
  }
}

function start(s) {
  if (!fs.existsSync(s.cmd) || !fs.existsSync(path.join(s.cwd, s.args[0] === '-m' ? '.' : s.args[0]))) {
    s.note = 'waiting: files not found (is the project drive connected?)'
    return
  }
  const file = path.join(LOGS, `${s.name}.log`)
  try {
    if (fs.statSync(file).size > 5_000_000) fs.renameSync(file, `${file}.old`)
  } catch {
    /* no log yet */
  }
  const out = fs.openSync(file, 'a')
  const child = spawn(s.cmd, s.args, {
    cwd: s.cwd,
    env: { ...process.env, PYTHONUTF8: '1', PYTHONUNBUFFERED: '1', ...s.env() },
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

const killTree = (pid) => spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true })

async function check(s) {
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

const server = http.createServer((req, res) => {
  let pathname
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname)
  } catch {
    res.writeHead(400).end()
    return
  }
  if (pathname === '/_host/status') {
    const list = services.map(({ name, up, note, restarts }) => ({ name, up, note, restarts }))
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify({ host: 'autopilot', pid: process.pid, ok: list.every((s) => s.up), services: list }))
    return
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end()
    return
  }
  let file = path.join(WEB, pathname)
  const inside = file === WEB || file.startsWith(WEB + path.sep)
  const isFile = (f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile()
  if (!inside || !isFile(file)) {
    if (path.extname(pathname)) {
      res.writeHead(404).end()
      return
    }
    file = path.join(WEB, 'index.html') // client-side routes
  }
  const hashed = pathname.startsWith('/assets/')
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': fs.statSync(file).size,
    'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  })
  if (req.method === 'HEAD') res.end()
  else fs.createReadStream(file).on('error', () => res.destroy()).pipe(res)
})

server.on('error', async (e) => {
  if (e.code !== 'EADDRINUSE') throw e
  if (await answers(`http://127.0.0.1:${WEB_PORT}/_host/status`)) process.exit(0) // already running
  log(`port ${WEB_PORT} is in use (a development server?), trying again in 30 s`)
  setTimeout(() => server.listen(WEB_PORT, '127.0.0.1'), 30_000)
})

let begun = false
server.on('listening', () => {
  log(`web app on http://127.0.0.1:${WEB_PORT}`)
  if (begun) return
  begun = true
  const loop = (s) => check(s).catch((e) => log(`${s.name}: ${e.message}`)).finally(() => setTimeout(loop, CHECK_MS, s))
  services.forEach(loop)
  if (process.argv.includes('--open') && cfg.openAtSignIn) {
    const timer = setInterval(() => {
      if (!services[0].up) return
      clearInterval(timer)
      spawn('cmd', ['/c', 'start', '', `http://127.0.0.1:${WEB_PORT}/app`], { windowsHide: true })
    }, 2000)
  }
})
server.listen(WEB_PORT, '127.0.0.1')
process.on('uncaughtException', (e) => {
  log(`fatal: ${e.stack}`)
  process.exit(1)
})

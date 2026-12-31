// Jiwa and Freefall desktop agents. Three ways to reach them, chosen by deskStatus():
// - 'api': Autopilot's backend runs on this PC (/api/desktop-agents/*).
// - 'bridge': the page talks to a hosted server, which cannot touch your PC, so it uses the Autopilot PC bridge on
//   this computer (127.0.0.1:8765, /bridge/desk/*). The bridge checks the sign-in with the server the page uses.
// - 'relay': any other device (a phone, a laptop). The PC you linked keeps a connection open to the online server,
//   which passes each command to it (/api/pc-relay/call, backend app/pc_relay.py).
// The last answer is kept on this device, so the pages draw at once and then refresh.
// The servers enforce every rule (computer control on, this machine only, the desktop.agents permission, fixed
// programs, the Gemini key handed only to the agent); these helpers just call them.
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, freshAccessToken, getApiBase } from './api'
import { BRIDGE } from './pcSource'

const CACHE_KEY = 'copilot.desk.last'
const CACHE_DAYS = 7

function readCache() {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null')
    return c && Date.now() - c.at < CACHE_DAYS * 864e5 ? c : null
  } catch {
    return null
  }
}
function writeCache(value) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ ...readCache(), ...value, at: Date.now() }))
  } catch {
    /* storage unavailable */
  }
}

let via = readCache()?.via || 'api'
export const deskVia = () => via
/** The last status seen on this device, to draw the page at once (marked stale until the first refresh). */
export function cachedDeskStatus() {
  const c = readCache()
  return c?.status ? { ...c.status, stale: true } : null
}

class BridgeDown extends Error {}

/** Call the PC bridge's signed-in routes (/bridge/desk/*); the bridge checks the sign-in with this page's server. */
export async function bridge(path, { method = 'GET', json, timeout = 15000 } = {}, retry = true) {
  const token = await freshAccessToken()
  let res
  try {
    res = await fetch(`${BRIDGE}/bridge/desk${path}`, {
      method,
      headers: {
        ...(json ? { 'Content-Type': 'application/json' } : {}),
        Authorization: `Bearer ${token || ''}`,
        'X-Autopilot-Api': getApiBase(),
      },
      body: json ? JSON.stringify(json) : undefined,
      signal: AbortSignal.timeout(timeout),
      cache: 'no-store',
    })
  } catch {
    throw new BridgeDown('The Autopilot PC bridge on this computer is not answering.')
  }
  if (res.status === 401 && retry) {
    await api('/api/auth/me').catch(() => {}) // renews the access token
    return bridge(path, { method, json, timeout }, false)
  }
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    const err = new Error(data?.detail || `PC bridge error ${res.status}`)
    err.status = res.status
    throw err
  }
  return data
}

/** A desk command for the linked PC, through the online server (any device). Answers like the bridge does. */
export async function relay(path, { method = 'GET', json, timeout = 20000 } = {}) {
  const seconds = Math.min(95, Math.max(1, Math.ceil(timeout / 1000)))
  const r = await api('/api/pc-relay/call', {
    method: 'POST',
    json: { method, path, body: json ?? null, timeout: seconds },
    timeout: seconds * 1000 + 8000,
  })
  if (r.status >= 400) {
    const err = new Error(r.body?.detail || `Your PC answered ${r.status}.`)
    err.status = r.status
    throw err
  }
  return r.body
}

const call = (path, opts) =>
  via === 'bridge' ? bridge(path, opts) : via === 'relay' ? relay(path, opts) : api(`/api/desktop-agents${path}`, opts)

/**
 * Status of both agents. The server, the PC bridge and your linked PCs are asked at the same time. On the online
 * site the bridge wins when this is the PC; on any other device the linked PC is used through the relay. When none
 * can be used, access carries `bridge: 'down' | 'old' | 'error'`, `bridgeError` and `links` so the page can say what
 * to do.
 */
export async function deskStatus() {
  const cached = readCache()
  // a device that last reached the PC through the relay does not knock on 127.0.0.1 every time (phones may ask the
  // person for local network access); it tries the bridge again every ten minutes
  const skipBridge = cached?.via === 'relay' && Date.now() - (cached.bridgeTried || 0) < 10 * 60e3
  const [server, local, links] = await Promise.allSettled([
    api('/api/desktop-agents/status'),
    skipBridge ? Promise.reject(new BridgeDown('skipped')) : bridge('/status', { timeout: 2500 }),
    api('/api/pc-relay/links', { timeout: 10000 }),
  ])
  if (server.status === 'rejected') throw server.reason
  const s = server.value
  // A backend on this PC answers for itself (its reason is then about its own settings or your role).
  if (s.access?.enabled || (s.access?.local && !s.access?.hosted)) {
    via = 'api'
    writeCache({ via, status: s })
    return s
  }
  if (!skipBridge) writeCache({ bridgeTried: Date.now() })
  if (local.status === 'fulfilled') {
    via = 'bridge'
    writeCache({ via, status: local.value })
    return local.value
  }
  const mine = links.status === 'fulfilled' ? links.value.links || [] : []
  const online = mine.find((l) => l.online)
  if (online) {
    try {
      const r = await relay('/status', { timeout: 15000 })
      via = 'relay'
      const out = { ...r, remote: { name: online.name } }
      writeCache({ via, status: out })
      return out
    } catch {
      /* the PC dropped off between the two calls: report it as offline below */
    }
  }
  via = 'api'
  const err = local.reason
  const bridgeState = err instanceof BridgeDown ? 'down' : err?.status === 404 ? 'old' : 'error'
  return {
    access: {
      ...s.access,
      bridge: bridgeState,
      bridgeError: err?.message,
      links: mine.map((l) => ({ name: l.name, online: l.online, last_seen: l.last_seen })),
    },
  }
}

// ------------------------------------------------------------------ link this PC for use from other devices
/** This PC's own link, as the bridge on this PC sees it (only on the online site, opened on the PC). */
export const thisPcLink = () => bridge('/relay')
/** Link this PC to your account: the server makes a token, the bridge on this PC keeps it and connects out. */
export async function linkThisPc(name) {
  autoLinkState({ off: false })
  const made = await api('/api/pc-relay/links', { method: 'POST', json: { name } })
  try {
    return await bridge('/relay/link', { method: 'POST', json: { token: made.token }, timeout: 20000 })
  } catch (err) {
    await api(`/api/pc-relay/links/${made.id}/delete`, { method: 'POST' }).catch(() => {})
    throw err
  }
}
export async function unlinkThisPc(linkId) {
  autoLinkState({ off: true }) // you chose to unlink: never link this PC again by itself
  if (linkId) await api(`/api/pc-relay/links/${linkId}/delete`, { method: 'POST' }).catch(() => {})
  return bridge('/relay/unlink', { method: 'POST' })
}

const AUTO_KEY = 'copilot.desk.autolink'
function autoLinkState(patch) {
  let cur = {}
  try {
    cur = JSON.parse(localStorage.getItem(AUTO_KEY) || '{}') || {}
    if (patch) localStorage.setItem(AUTO_KEY, JSON.stringify({ ...cur, ...patch }))
  } catch {
    /* storage unavailable */
  }
  return { ...cur, ...patch }
}

/**
 * Link this PC by itself, so Freefall and Jiwa work from your phone and other computers with no setup step.
 * Runs when the online site is opened on a Windows PC whose Autopilot bridge answers and is not linked yet: the bridge
 * checks the sign-in and that the link belongs to the same account. At most once a day per browser, and never again
 * after you unlink this PC. Returns the bridge's link info when it linked, else null.
 */
export async function autoLinkThisPc({ nav = globalThis.navigator, host = globalThis.location?.hostname } = {}) {
  if (!host || /^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(host)) return null // this PC's own app needs no link
  const ua = nav?.userAgent || ''
  if (!/Windows/.test(ua) || /Mobi|Android/.test(ua)) return null
  const st = autoLinkState()
  if (st.off || Date.now() - (st.tried || 0) < 864e5) return null
  let info
  try {
    info = await thisPcLink()
  } catch {
    return null // no bridge on this computer yet (or not allowed): try again as soon as it answers
  }
  autoLinkState({ tried: Date.now() })
  if (info?.linked && !/unlinked/i.test(info.error || '')) return null
  return linkThisPc('My PC')
}

/**
 * Desktop work through the PC bridge, for the online site (the hosted server cannot reach this PC). Returns the
 * outcome when Jiwa can do every step instantly, or null: then the page asks the AI. On this PC's own backend the
 * SkyDive API already does this itself, so it is null there too.
 */
export async function jiwaInstant(text) {
  if (via === 'api') return null
  try {
    const r = await call('/jiwa/instant', { method: 'POST', json: { text }, timeout: 12000 })
    return r?.instant ? r : null
  } catch {
    return null // bridge down or older: the AI answers instead
  }
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const ENDED = { done: 'ok', answered: 'ok', failed: 'failed', stopped: 'failed' }
/**
 * One command for the PC, the fastest way that can do it: at once when every step is understood there, else Jiwa works
 * on the screen and is followed until it ends. Null when `isQuestion`: that is for the AI. Errors are thrown, never
 * retried here, so nothing is done twice.
 */
export async function pcDo(text, { isQuestion = false, signal, every, limit = 240e3 } = {}) {
  const json = { text }
  const quick = await call('/jiwa/instant', { method: 'POST', json, timeout: 30000 }).catch((e) => {
    if (e.status === 404 || e.status === 405) return null // an older Autopilot on the PC
    if (isQuestion) return null
    throw e
  })
  if (quick?.instant) return quick
  if (isQuestion || signal?.aborted) return null
  const sent = await call('/jiwa/command', { method: 'POST', json, timeout: 30000 })
  let task = sent.task
  const began = Date.now()
  const until = began + limit
  // this PC answers in milliseconds, so a short task is seen to end at once; the online relay is asked less often
  const gap = () => every ?? (via === 'relay' ? 1200 : Date.now() - began < 10e3 ? 250 : 1000)
  while (task?.state === 'running' && task.id && Date.now() < until) {
    await pause(gap())
    if (signal?.aborted) return null
    const now = (await call('/status', { timeout: 15000 }).catch(() => null))?.jiwa?.task
    if (now && now.id !== task.id)
      return { status: 'pending', reply: 'Jiwa started a newer task, so I stopped following this one.' }
    if (now) task = now
  }
  if (!task || !ENDED[task.state]) return { status: 'pending', reply: sent.message }
  const plain = { done: 'Done on your PC.', failed: 'That did not work on your PC.', stopped: 'Stopped.' }
  return { status: ENDED[task.state], reply: task.text || plain[task.state] || sent.message, ms: task.ms }
}

/** Names of the apps installed on the PC; the command "open <name>" opens one. */
export const pcApps = () => call('/apps', { timeout: 45000 }).then((r) => r.apps || [])

export const jiwaAction = (action, json) =>
  call(`/jiwa/${action}`, { method: 'POST', json, timeout: action === 'close' || action === 'wake' ? 20000 : 15000 })
const flowPost = (path, json = {}) => call(`/jiwa${path}`, { method: 'POST', json })
/** Jiwa workflows (backend app/jiwa_flows.py): saved steps Jiwa carries out one after another. */
export const jiwaFlows = {
  list: () => call('/jiwa/flows'),
  save: ({ id, name, steps, inputs, trigger, interval_minutes, daily_time, weekdays, enabled }) =>
    flowPost(id ? `/flows/${id}` : '/flows', {
      name,
      steps,
      inputs,
      trigger,
      interval_minutes,
      daily_time,
      weekdays,
      enabled,
    }),
  remove: (id) => flowPost(`/flows/${id}/delete`),
  run: (id, inputs) => flowPost(`/flows/${id}/run`, { inputs }),
  stop: (runId) => flowPost(`/flow-runs/${runId}/stop`),
  answer: (runId, yes) => flowPost(`/flow-runs/${runId}/answer`, { yes }),
}
export const freefallRun = (json) => call('/freefall/run', { method: 'POST', json, timeout: 90000 })
export const freefallView = (since = 0) => call(`/freefall/run?since=${since}`)
export const freefallAnswer = (yes) => call('/freefall/answer', { method: 'POST', json: { yes } })
export const freefallStop = () => call('/freefall/stop', { method: 'POST', timeout: 20000 })
export const freefallModels = () => call('/freefall/models', { method: 'POST', timeout: 90000 })

/** Polls the desktop-agents status every `every` ms while the page is open. */
export function useDeskStatus(every = 6000) {
  const [status, setStatus] = useState(cachedDeskStatus)
  const [error, setError] = useState('')
  const alive = useRef(true)

  const refresh = useCallback(async () => {
    try {
      const s = await deskStatus()
      if (alive.current) {
        setStatus(s)
        setError('')
      }
      return s
    } catch (err) {
      if (alive.current) setError(err.message || 'Could not reach the backend.')
      return null
    }
  }, [])

  useEffect(() => {
    alive.current = true
    void refresh()
    const id = setInterval(() => {
      if (!document.hidden) void refresh()
    }, every)
    return () => {
      alive.current = false
      clearInterval(id)
    }
  }, [refresh, every])

  return { status, error, refresh }
}

const KEYS = { return: 'Enter', enter: 'Enter', win: 'Windows key', cmd: 'Ctrl', esc: 'Esc', escape: 'Esc' }
const keyName = (k) =>
  k
    .split('+')
    .map((p) => KEYS[p.toLowerCase()] || (p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1)))
    .join(' + ')

/** One Freefall command line ("cmd 1.3  type \"hi\"") as a step a person reads, or null for plumbing (wait, done). */
export function stepText(line) {
  const m = /^cmd\s+\S+\s+(\w+)\s*(.*)$/.exec(line)
  if (!m) return line
  const [, verb, rest] = m
  const quoted = /^"(.*)"$/.exec(rest.trim())?.[1]
  switch (verb) {
    case 'press':
      return `Press ${keyName(rest.trim())}`
    case 'type':
      return `Type "${(quoted ?? rest).replace(/\\n$/, '').replaceAll('\\n', ' ⏎ ')}"${/\\n"?$/.test(rest) ? ' and press Enter' : ''}`
    case 'box': {
      const label = /"(.*)"\s*$/.exec(rest)?.[1]
      return label ? `Found "${label}"` : null
    }
    case 'click':
      return 'Click'
    case 'double_click':
    case 'doubleclick':
      return 'Double-click'
    case 'right_click':
    case 'rightclick':
      return 'Right-click'
    case 'move':
      return 'Move the pointer'
    case 'drag':
      return 'Drag'
    case 'scroll':
      return 'Scroll'
    case 'wait':
    case 'done':
    case 'say':
      return null
    default:
      return `${verb[0].toUpperCase()}${verb.slice(1)} ${rest}`.trim()
  }
}

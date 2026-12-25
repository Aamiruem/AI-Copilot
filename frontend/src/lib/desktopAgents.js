// Jiwa and Freefall desktop agents. Two ways to reach them, chosen by deskStatus():
// - 'api': Autopilot's backend runs on this PC (/api/desktop-agents/*).
// - 'bridge': the page talks to a hosted server, which cannot touch your PC, so it uses the Autopilot PC bridge on
//   this computer (127.0.0.1:8765, /bridge/desk/*). The bridge checks the sign-in with the server the page uses.
// The servers enforce every rule (computer control on, this machine only, the desktop.agents permission, fixed
// programs, the Gemini key handed only to the agent); these helpers just call them.
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, freshAccessToken, getApiBase } from './api'
import { BRIDGE } from './pcSource'

let via = 'api'
export const deskVia = () => via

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

const call = (path, opts) => (via === 'bridge' ? bridge(path, opts) : api(`/api/desktop-agents${path}`, opts))

/**
 * Status of both agents. On the online site it switches to the PC bridge; when the bridge cannot be used, access
 * carries `bridge: 'down' | 'old' | 'error'` and `bridgeError` so the page can say what to do.
 */
export async function deskStatus() {
  const s = await api('/api/desktop-agents/status')
  // A backend on this PC answers for itself (its reason is then about its own settings or your role). Any other
  // backend, such as the online one, cannot reach this PC, so the PC bridge is tried instead.
  if (s.access?.enabled || (s.access?.local && !s.access?.hosted)) {
    via = 'api'
    return s
  }
  try {
    const b = await bridge('/status', { timeout: 6000 })
    via = 'bridge'
    return b
  } catch (err) {
    via = 'api'
    const bridgeState = err instanceof BridgeDown ? 'down' : err.status === 404 ? 'old' : 'error'
    return { access: { ...s.access, bridge: bridgeState, bridgeError: err.message } }
  }
}

/**
 * Desktop work through the PC bridge, for the online site (the hosted server cannot reach this PC). Returns the
 * outcome when Jiwa can do every step instantly, or null: then the page asks the AI. On this PC's own backend the
 * SkyDive API already does this itself, so it is null there too.
 */
export async function jiwaInstant(text) {
  if (via !== 'bridge') return null
  try {
    const r = await bridge('/jiwa/instant', { method: 'POST', json: { text }, timeout: 12000 })
    return r?.instant ? r : null
  } catch {
    return null // bridge down or older: the AI answers instead
  }
}

export const jiwaAction = (action, json) =>
  call(`/jiwa/${action}`, { method: 'POST', json, timeout: action === 'close' ? 20000 : 15000 })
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
  const [status, setStatus] = useState(null)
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

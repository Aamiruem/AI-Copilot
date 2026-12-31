// Where PC Intelligence reads from. On a backend running on this PC it is the normal API (/api/jarvis/pc/*). When the
// app talks to a hosted server, which cannot see your PC, it reads from the Autopilot PC bridge on this computer
// (backend/app/pcbridge.py, 127.0.0.1:8765, read-only), if it is installed and running.
import { api } from './api'
import { bridge } from './desktopAgents'

export const BRIDGE = 'http://127.0.0.1:8765'
let viaBridge = false

export function setPcBridge(on) {
  viaBridge = Boolean(on)
}
export const pcViaBridge = () => viaBridge

export async function bridgeGet(path, timeout = 20000) {
  let res
  try {
    res = await fetch(BRIDGE + path, { signal: AbortSignal.timeout(timeout), cache: 'no-store' })
  } catch {
    throw new Error('The PC bridge on this computer is not answering. Is it running?')
  }
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(data?.detail || `PC bridge error ${res.status}`)
  return data
}

/** GET a PC Intelligence path given in its server form, e.g. '/api/jarvis/pc/specs?refresh=1'. */
export function pcGet(path) {
  return viaBridge ? bridgeGet(path.replace('/api/jarvis/pc/', '/bridge/pc/')) : api(path)
}

/** Is the bridge running here? Resolves to its status, or null (quickly) when it is not. */
export async function probeBridge() {
  try {
    const s = await bridgeGet('/bridge/pc/status', 2500)
    return s?.bridge ? s : null
  } catch {
    return null
  }
}

/** A measured answer to a PC question ({reply}), with reply null when the readings do not answer it directly. */
export const pcAnswer = (text) => pcGet(`/api/jarvis/pc/answer?q=${encodeURIComponent(text.slice(0, 500))}`)

/** Why and what-should-I-do questions: the AI model answers from the readings this page already has. */
export const pcExplain = (question, readings) =>
  api('/api/jarvis/pc/explain', { method: 'POST', json: { question: question.slice(0, 500), readings } })

/** Switch one auto-watch rule. Through the bridge this needs the signed-in route. */
export async function pcWatchSwitch(rule, on) {
  const json = { rule, on }
  if (!viaBridge) return api('/api/jarvis/pc/watch', { method: 'POST', json })
  return bridge('/computer/watch', { method: 'POST', json })
}

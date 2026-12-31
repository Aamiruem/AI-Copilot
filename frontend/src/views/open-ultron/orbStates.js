// States and looks of the neural orb from Open Ultron (https://github.com/codeWithNitish01/OpenUltron), Copyright 2026
// Nitish, Apache License 2.0 (docs/licenses/OpenUltron-LICENSE.txt). Changed here: types, stream frames and tour removed.
export const PARAM_NAMES = [
  'morph',
  'ring',
  'spin',
  'flow',
  'fire',
  'pulse',
  'heat',
  'ember',
  'ripple',
  'glitch',
  'bright',
  'core',
  'effort',
  'energy',
  'flush',
  'scatter',
]
export const PARAM_INDEX = Object.fromEntries(PARAM_NAMES.map((n, i) => [n, i]))
export const ORB_PARAMS = {
  idle: [0, 0, 0.35, 0.1, 0.1, 0.5, 0, 0, 0, 0, 0.85, 0.15, 0, 0.05, 0, 0],
  wake: [0.04, 0, 0.7, 0.2, 0.35, 1, 0.15, 0, 0.3, 0, 1.15, 0.45, 0, 0.6, 1, 0],
  listen: [0.08, 0, 0.45, 0.2, 0.2, 0.8, 0.05, 0, 1, 0, 1, 0.3, 0, 0.2, 0, 0.12],
  easy: [0.4, 0, 0.6, 0.35, 0.25, 1, 0.12, 0, 0, 0, 1, 0.35, 1, 0.3, 0, 0],
  normal: [0.7, 0, 1, 0.6, 0.5, 1.6, 0.35, 0.15, 0, 0, 1.1, 0.5, 2, 0.55, 0, 0],
  hard: [1, 0, 2, 1.1, 0.97, 2.8, 0.95, 1, 0, 0, 1.3, 1, 3, 0.8, 0, 0],
  tool: [0.35, 0.9, 1.2, 0.8, 0.45, 2, 0.35, 0, 0, 0, 1.1, 0.55, 0, 0.45, 0, 0],
  speak: [0.62, 0, 0.8, 0.5, 0.6, 1.6, 0.3, 0.1, 0, 0, 1.15, 0.6, 0, 0.6, 0, 0],
  success: [0.04, 0, 0.6, 0.3, 0.3, 1, 0.2, 0, 0, 0, 1.3, 0.7, 0, 0.8, 0.6, 0],
  error: [0.2, 0, 0.2, 0.1, 0.05, 0.3, 0, 0, 0, 1, 0.7, 0.1, 0, 0, 0, 1],
}
export const WAKE_MS = 700
export const DONE_MS = 1800
export const ERROR_MS = 2600
export function resolveOrbState(i) {
  if (i.now - i.errorAt < ERROR_MS) return 'error'
  if (i.now - i.wakeAt < WAKE_MS) return 'wake'
  if (i.phase === 'thinking') return i.tools > 0 ? 'tool' : i.effort
  if (i.phase === 'speaking') return 'speak'
  if (i.now - i.doneAt < DONE_MS) return 'success'
  return i.phase === 'listening' ? 'listen' : 'idle'
}
export class OrbParams {
  constructor(tau = 0.32) {
    this.tau = tau
  }
  v = Float32Array.from(ORB_PARAMS.idle)
  step(state, dt) {
    const target = ORB_PARAMS[state]
    const k = 1 - Math.exp(-Math.max(0, Math.min(dt, 0.25)) / this.tau)
    for (let j = 0; j < this.v.length; j++) this.v[j] += (target[j] - this.v[j]) * k
    return this.v
  }
  get(name) {
    return this.v[PARAM_INDEX[name]]
  }
}

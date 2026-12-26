// ULTRON's own sound effects, synthesised live with Web Audio (no recordings, nothing downloaded): a power-up when a
// job is engaged, a metallic chime when it is done, a low buzz when it fails and an alarm for the emergency stop.
let ctx = null
const KEY = 'ultron.sound'

export const soundOn = () => localStorage.getItem(KEY) !== 'off'
export const setSound = (on) => localStorage.setItem(KEY, on ? 'on' : 'off')

function audio() {
  if (!soundOn()) return null
  const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext)
  if (!AC) return null
  ctx ||= new AC()
  if (ctx.state === 'suspended') ctx.resume().catch(() => {})
  return ctx
}

/** One shaped tone: oscillator type, start/end frequency, length (s), peak gain, start offset (s). */
function tone(a, out, { type = 'sine', f0, f1 = f0, len, peak = 0.2, at = 0 }) {
  const t = a.currentTime + at
  const o = Object.assign(a.createOscillator(), { type })
  const g = a.createGain()
  o.frequency.setValueAtTime(f0, t)
  o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + len)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(peak, t + Math.min(0.03, len / 4))
  g.gain.exponentialRampToValueAtTime(0.0001, t + len)
  o.connect(g).connect(out)
  o.start(t)
  o.stop(t + len + 0.05)
}

function bus(a, gain = 0.6) {
  const g = a.createGain()
  g.gain.value = gain
  const comp = a.createDynamicsCompressor()
  g.connect(comp).connect(a.destination)
  return g
}

export const sfx = {
  /** Rising sweep over a low thump: the reactor spinning up. */
  engage() {
    const a = audio()
    if (!a) return
    const out = bus(a)
    tone(a, out, { type: 'sine', f0: 55, f1: 38, len: 0.5, peak: 0.5 })
    tone(a, out, { type: 'sawtooth', f0: 120, f1: 880, len: 0.55, peak: 0.07 })
    tone(a, out, { type: 'triangle', f0: 440, f1: 1320, len: 0.4, peak: 0.08, at: 0.18 })
  },
  /** Two metallic notes going down: done. */
  complete() {
    const a = audio()
    if (!a) return
    const out = bus(a, 0.5)
    tone(a, out, { type: 'triangle', f0: 988, len: 0.35, peak: 0.16 })
    tone(a, out, { type: 'sine', f0: 1976, len: 0.25, peak: 0.05 })
    tone(a, out, { type: 'triangle', f0: 659, len: 0.6, peak: 0.16, at: 0.16 })
  },
  /** A low falling buzz: something failed. */
  fail() {
    const a = audio()
    if (!a) return
    const out = bus(a, 0.45)
    tone(a, out, { type: 'square', f0: 220, f1: 110, len: 0.45, peak: 0.08 })
  },
  /** Three short alarm pulses: emergency stop. */
  alarm() {
    const a = audio()
    if (!a) return
    const out = bus(a, 0.45)
    for (let i = 0; i < 3; i++)
      tone(a, out, { type: 'sawtooth', f0: 760, f1: 420, len: 0.18, peak: 0.12, at: i * 0.22 })
  },
  /** A tiny tick for chips and toggles. */
  tick() {
    const a = audio()
    if (!a) return
    tone(a, bus(a, 0.3), { type: 'square', f0: 1800, f1: 1200, len: 0.04, peak: 0.05 })
  },
}

// Pilot: look at the names on the screen, ask the AI for the next steps, do them, look again. The PC's server checks
// every step (backend app/jarvis/pilot.py and hands.py); a step that needs a yes waits for `confirm`.
import { api } from '../../lib/api'
import { onPc } from '../../lib/computer'
import { handsReady, handsStep, stepLabel } from '../../lib/hands'

const ROUNDS = 20
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const STOPPED = 'Stopped.'

/**
 * Carry out `request`. `confirm(question)` resolves with true or false; `onStep({ text, state })` shows progress;
 * `say(text)` is something Pilot tells you on the way. Resolves with { ok, text }: what came of it, never more.
 */
export async function runPilot({ request, confirm, onStep, say, signal }) {
  const done = []
  const tries = new Map()
  let before = ''
  let hint = false
  const gone = () => signal?.aborted
  const end = (ok, text) => ({ ok, text })
  await handsReady()
  await onPc('/pilot/begin', { method: 'POST' })
  try {
    for (let round = 0; round < ROUNDS; round++) {
      if (gone()) return end(false, STOPPED)
      onStep({ text: 'Reading the screen', state: 'look' })
      let seen
      try {
        seen = await onPc('/pilot/look', { timeout: 20000 })
      } catch (e) {
        if (round || !/no other window/i.test(e.message)) throw e
        seen = { window: '(no window is open)', items: [] }
      }
      if (gone()) return end(false, STOPPED)
      const now = JSON.stringify(seen)
      if (now !== before) tries.clear()
      before = now
      onStep({ text: 'Thinking', state: 'think' })
      const r = await api('/api/jarvis/pilot/next', {
        method: 'POST',
        timeout: 60000,
        json: { request, ...seen, done, hint },
      })
      if (!r.steps.length) {
        if (hint) return end(false, 'I could not work out what to do next, so I stopped.')
        hint = true
        continue
      }
      hint = false
      let acted = false
      for (const s of r.steps) {
        if (gone()) return end(false, STOPPED)
        if (s.say) {
          say(s.say)
          done.push(`said: ${s.say}`)
          if (r.steps.length === 1) return end(false, s.say) // a question for the person, nothing else to do
          continue
        }
        if (s.wait) {
          await wait(s.wait)
          continue
        }
        if (s.done) {
          if (acted) break // only believed once the new screen was read
          return end(true, s.done)
        }
        const label = stepLabel(s.step)
        const key = `${s.step.kind} ${s.step.name || ''}`
        if (s.step.kind === 'find') {
          if ((tries.get(key) || 0) >= 2) {
            done.push(`${label} -> skipped: tried twice and nothing changed, try another way`)
            continue
          }
          tries.set(key, (tries.get(key) || 0) + 1)
        }
        onStep({ text: label, state: 'act' })
        const step = { ...s.step, pilot: true }
        try {
          let out = await handsStep(step)
          if (!out.done) {
            onStep({ text: out.ask, state: 'ask' })
            if (!(await confirm(out.ask)))
              return end(false, gone() ? STOPPED : 'Okay, I did not do that. I stopped here.')
            if (gone()) return end(false, STOPPED)
            out = await handsStep(step, true)
          }
          done.push(`${label} -> ${out.say}`.slice(0, 390))
          acted = true
        } catch (e) {
          if (e.status !== 404) throw e // stopped, refused or not possible: say why
          done.push(`${label} -> ${e.message}`.slice(0, 390))
          acted = true
          break
        }
      }
      await wait(250) // let the window draw what changed
    }
    return end(false, 'I looked at 20 screens and I am not finished. Tell me to continue.')
  } finally {
    await onPc('/pilot/end', { method: 'POST' }).catch(() => {})
  }
}

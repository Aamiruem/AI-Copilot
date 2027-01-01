// Runs spoken steps one after another and keeps what the live panel shows. A step that needs a yes pauses the list;
// after the yes it goes on from there. Stop ends the step on the PC as well.
import { useCallback, useEffect, useRef, useState } from 'react'
import { deskStatus, freefallAnswer, freefallRun, freefallStop, freefallView, stepText } from '../../lib/desktopAgents'
import { handsReady, handsStep, handsStop, isSmall, stepLabel } from '../../lib/hands'

const ACTIVE_MS = 30000
const EMPTY = { open: false, title: '', steps: [], running: false }
const POWER_MS = 32000 // the PC waits 30 seconds before it turns off
const MAX_SHOWN = 8 // steps of the screen agent kept in view
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/** `onEnd({ ok, said, at, status })`: a list of steps ended by itself; `at` is the step that failed. */
export function useHands({ askConfirm, pending, every = 900, onEnd }) {
  const [view, setView] = useState(EMPTY)
  const run = useRef(0) // each list of steps has its number; Stop and a new list end the older one
  const busy = useRef('') // '' | 'steps' | 'agent'
  const lastAt = useRef(0)
  const offAt = useRef(0) // a shutdown or restart is waiting until then, and any stop calls it off
  const ended = useRef(onEnd)
  ended.current = onEnd
  const answered = useRef(false) // the screen agent's question got its yes
  const mark = (i, patch) =>
    setView((v) => ({ ...v, steps: v.steps.map((s, k) => (k === i ? { ...s, ...patch } : s)) }))
  const end = useCallback((id) => {
    if (id !== run.current) return
    busy.current = ''
    setView((v) => ({ ...v, running: false }))
  }, [])

  const go = useCallback(
    async (steps, from, sure, id) => {
      busy.current = 'steps'
      setView((v) => ({ ...v, running: true }))
      let said = ''
      let i = from
      try {
        for (; i < steps.length; i++) {
          mark(i, { state: 'now', note: '' })
          const r = await handsStep(steps[i], sure && i === from)
          if (id !== run.current) return 'Stopped.'
          if (!r.done) {
            mark(i, { state: 'ask', note: r.ask })
            const at = i
            askConfirm(r.ask, () => (id === run.current ? go(steps, at, true, id) : 'That was stopped.'))
            return `${r.ask}? Say yes to go ahead.`
          }
          said = r.say
          if (steps[i].kind === 'power')
            offAt.current = ['shutdown', 'restart'].includes(steps[i].power) ? Date.now() + POWER_MS : 0
          mark(i, { state: 'done', note: r.say })
        }
        lastAt.current = Date.now()
        ended.current?.({ ok: true, said })
        return steps.length > 1 ? `Done: all ${steps.length} steps.` : said
      } catch (e) {
        if (id !== run.current) return 'Stopped.'
        setView((v) => ({
          ...v,
          steps: v.steps.map((s) => (s.state === 'now' ? { ...s, state: 'failed', note: e.message } : s)),
        }))
        ended.current?.({ ok: false, said: e.message, at: i, status: e.status })
        return e.message
      } finally {
        end(id)
      }
    },
    [askConfirm, end],
  )

  const stop = useCallback(() => {
    const was = busy.current
    run.current += 1
    busy.current = ''
    setView((v) => ({
      ...v,
      running: false,
      steps: v.steps.map((s) => (['now', 'next', 'ask'].includes(s.state) ? { ...s, state: 'stopped' } : s)),
    }))
    const waiting = Date.now() < offAt.current
    offAt.current = 0
    if (was === 'steps' || waiting) handsStop().catch(() => {})
    if (was === 'agent') freefallStop().catch(() => {})
    return Boolean(was) || waiting
  }, [])

  const start = useCallback(
    async (steps, title) => {
      if (busy.current) stop()
      const id = ++run.current
      try {
        await handsReady()
      } catch (e) {
        ended.current?.({ ok: false, said: e.message, at: 0, status: 0 })
        return e.message
      }
      if (id !== run.current) return 'Stopped.'
      setView({
        open: !steps.every(isSmall),
        title,
        running: true,
        steps: steps.map((s) => ({ label: stepLabel(s), state: 'next' })),
      })
      return go(steps, 0, false, id)
    },
    [go, stop],
  )

  // after the page is closed nobody sees the steps, so stop asking the screen agent for them
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
    }
  }, [])

  /** A bigger task: Freefall looks at the screen and works out the steps itself. It asks before risky ones. */
  const agent = useCallback(
    async (task) => {
      if (busy.current) stop()
      const id = ++run.current
      setView({
        open: true,
        title: task,
        running: true,
        steps: [{ label: 'Look at the screen and plan', state: 'now' }],
      })
      busy.current = 'agent'
      try {
        const s = await deskStatus()
        if (!s.freefall) throw new Error(s.access?.reason || 'The screen agent is not available on this PC.')
        let r = await freefallRun({ task, live: true, voice: false })
        let asked = 0
        const steps = []
        for (let since = 0; ; ) {
          if (id !== run.current) return 'Stopped.'
          for (const line of r.lines || []) {
            const label = line.text.startsWith('cmd ') ? stepText(line.text) : null
            if (label) steps.push({ label, state: 'done' })
          }
          since = r.last ?? since
          const over = r.state !== 'running'
          const shown = steps.slice(-MAX_SHOWN)
          setView((v) => ({
            ...v,
            steps: r.confirm
              ? [...shown, { label: r.confirm.text, state: 'ask' }]
              : over
                ? shown
                : [...shown, { label: 'Working…', state: 'now' }],
          }))
          if (over)
            return r.state === 'done' ? r.result || 'Done.' : r.result || 'I could not finish that on your screen.'
          if (r.confirm && r.confirm.at !== asked) {
            asked = r.confirm.at
            answered.current = false
            askConfirm(r.confirm.text, async () => {
              answered.current = true
              await freefallAnswer(true)
              return 'Going on.'
            })
          }
          await wait(every)
          if (gone.current) return 'Stopped.'
          r = (await freefallView(since)).run
          if (!r) throw new Error('The screen agent stopped.')
        }
      } catch (e) {
        if (gone.current) return e.message
        setView((v) => ({
          ...v,
          steps: v.steps.map((x) => (x.state === 'now' ? { ...x, state: 'failed', note: e.message } : x)),
        }))
        return e.message
      } finally {
        if (!gone.current) end(id)
      }
    },
    [askConfirm, end, every, stop],
  )

  // the question was answered with no, or it ran out: the rest of the list is not done
  const before = useRef(null)
  useEffect(() => {
    if (before.current && !pending) {
      setView((v) =>
        v.running || !v.steps.some((s) => s.state === 'ask')
          ? v
          : { ...v, steps: v.steps.map((s) => (['ask', 'next'].includes(s.state) ? { ...s, state: 'stopped' } : s)) },
      )
      if (busy.current === 'agent' && !answered.current) freefallAnswer(false).catch(() => {})
    }
    before.current = pending
  }, [pending])

  return {
    view,
    start,
    agent,
    stop,
    busy,
    working: () => Boolean(busy.current) || Date.now() < offAt.current,
    show: (open) => setView((v) => ({ ...v, open })),
    active: () => Date.now() - lastAt.current < ACTIVE_MS,
  }
}

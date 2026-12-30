// SkyDive's work engine. Each request can hold several independent tasks; they run at the same time, and a new request
// never waits for, or cancels, one that is still running.
// - PC work goes to Jiwa one command after another (it has one keyboard and mouse); up to three AI answers run beside it.
// - Only one voice at a time: the first answer is spoken while it is being written, the others when it is finished.
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, apiStream } from '../../lib/api'
import { deskVia, jiwaInstant } from '../../lib/desktopAgents'
import { pcFirst } from '../ultron/ultronTasks'
import { openClient, openingOf, spokenForm, withPointer } from '../ultron/ultronTalk'
import { asksAi, splitTasks, stripWake } from './skydiveBrain'

const ENDPOINT = '/api/skydive/command'
export const AI_AT_ONCE = 3
const KEEP = 30

/** One mouth for many answers: `say` waits its turn, `stream` speaks while an answer is written (null when busy). */
export function useSpeaker(jv) {
  const voice = useRef(jv)
  voice.current = jv
  const line = useRef(Promise.resolve())
  const gen = useRef(0)
  const waiting = useRef(0)
  const book = useCallback((job) => {
    const mine = gen.current
    waiting.current += 1
    line.current = line.current
      .then(() => (mine === gen.current ? job() : null))
      .catch(() => {})
      .finally(() => {
        if (mine === gen.current) waiting.current -= 1
      })
    return line.current
  }, [])
  const say = useCallback((text, opts) => (text ? book(() => voice.current.speak(text, opts)) : line.current), [book])
  const stream = useCallback(() => {
    if (waiting.current) return null
    const s = voice.current.speakStream()
    void book(() => s.finished)
    return s
  }, [book])
  /** Stop talking and forget what was still waiting to be said. */
  const hush = useCallback(() => {
    gen.current += 1
    waiting.current = 0
    line.current = Promise.resolve()
    voice.current.stop()
  }, [])
  return { say, stream, hush }
}

/** How a request with one or more tasks is doing as a whole. */
export function turnStatus(turn) {
  const all = turn.parts.map((p) => p.r?.status || 'wait')
  return all.includes('wait')
    ? 'wait'
    : all.every((s) => s === 'ok')
      ? 'ok'
      : all.includes('failed')
        ? 'failed'
        : 'pending'
}

/**
 * `endpoint` is who answers: SkyDive, or JIWA on its own page. `pc(text, signal)`, when given, does the PC work of this
 * page (null: the AI should answer); without it Jiwa's instant engine is asked, as SkyDive does.
 */
export function useSkydive({ endpoint = ENDPOINT, focus, setFocus, speaker, aloud, halted, go, onDone, pc }) {
  const [turns, setTurns] = useState([])
  const opts = useRef({})
  opts.current = { endpoint, focus, setFocus, speaker, aloud, halted, go, onDone, pc }
  const seq = useRef(0)
  const history = useRef([])
  const pcLine = useRef(Promise.resolve())
  const slots = useRef({ used: 0, queue: [] })
  const running = useRef(new Map())
  useEffect(() => {
    const all = running.current
    return () => all.forEach((ctl) => ctl.abort())
  }, [])

  const patch = useCallback((turn, part, p) => {
    setTurns((ts) =>
      ts.map((t) => (t.id === turn ? { ...t, parts: t.parts.map((x, i) => (i === part ? { ...x, ...p } : x)) } : t)),
    )
  }, [])

  const slot = useCallback(async (job) => {
    const s = slots.current
    if (s.used >= AI_AT_ONCE) await new Promise((r) => s.queue.push(r))
    else s.used += 1
    try {
      return await job()
    } finally {
      if (s.queue.length)
        s.queue.shift()() // hand the place over
      else s.used -= 1
    }
  }, [])

  const askAi = useCallback(
    (turn, part, text, source, signal) =>
      slot(async () => {
        if (signal.aborted) return null
        const { endpoint, speaker, aloud, focus } = opts.current
        const body = { text, source, focus, history: history.current.slice(-10) }
        let shown = ''
        let written = false
        let voice = null
        let opened = false
        const onEvent = (e) => {
          if (signal.aborted) return
          if (e.type === 'topic') written = Boolean(e.written)
          else if (e.type === 'reset') {
            shown = ''
            opened = false
            voice?.cancel()
            voice = null
          } else if (e.type === 'delta') {
            const first = !shown
            shown += e.text
            patch(turn, part, { live: shown })
            if (!aloud) return
            if (!written) {
              if (first) voice = speaker.stream()
              voice?.push(e.text)
            } else if (!opened) {
              const opening = openingOf(shown, false)
              if (opening) {
                opened = true
                void speaker.say(withPointer(opening))
              }
            }
          }
        }
        const r = await apiStream(`${endpoint}/stream`, body, {
          signal,
          onEvent,
          fallback: () => api(endpoint, { method: 'POST', json: body }), // an older server
        })
        if (signal.aborted) return null
        if (aloud && r.reply) {
          if (voice) voice.end()
          else if (!opened) void speaker.say(spokenForm(r.reply, written), { lang: r.lang })
        }
        return r
      }),
    [patch, slot],
  )

  /** One task: the PC first when it is PC work, else (or when Jiwa cannot do every step of it) the AI. */
  const doPart = useCallback(
    async (turn, part, text, source, signal) => {
      const started = performance.now()
      const { halted, aloud, speaker, pc } = opts.current
      const via = deskVia()
      const forPc = !halted && (pc ? true : via === 'bridge' ? !asksAi(text) : pcFirst(text, via))
      let r = null
      try {
        if (forPc) {
          const work = () => (signal.aborted ? null : (pc || jiwaInstant)(text, signal))
          // a question does not wait behind work on the screen
          const job = pc && asksAi(text) ? work() : pcLine.current.then(work)
          if (!pc || !asksAi(text)) pcLine.current = job.catch(() => {})
          const done = await job
          if (done) {
            r = { kind: 'chat', hud: 'GHOST', desktop: true, ...done }
            if (aloud && !signal.aborted) void speaker.say(done.reply.split('\n')[0])
          }
        }
        if (!r && !signal.aborted) r = await askAi(turn, part, text, source, signal)
      } catch (e) {
        if (!signal.aborted) r = { kind: 'chat', status: 'failed', reply: e.message || 'That did not work. Try again.' }
      }
      if (signal.aborted) r = { kind: 'chat', status: 'failed', stopped: true, reply: 'Stopped.' }
      r ||= { kind: 'chat', status: 'failed', reply: 'No answer came back. Try again.' }
      patch(turn, part, { r, live: '', ms: Math.round(performance.now() - started) })
      if (!r.stopped)
        history.current.push({ role: 'user', content: text }, { role: 'assistant', content: r.reply || '' })
      return r
    },
    [askAi, patch],
  )

  const run = useCallback(
    async (raw, source = 'text') => {
      const q = String(raw || '').trim()
      if (!q) return null
      const id = ++seq.current
      const parts = splitTasks(stripWake(q))
      const ctl = new AbortController()
      running.current.set(id, ctl)
      setTurns((ts) => [
        ...ts.slice(-KEEP),
        { id, q, at: Date.now(), parts: parts.map((p) => ({ q: p, r: null, live: '' })) },
      ])
      const views = []
      const out = await Promise.all(
        parts.map(async (p, i) => {
          const r = await doPart(id, i, p, source, ctl.signal)
          const { onDone, setFocus, go } = opts.current
          const steps = r.client || []
          openClient(
            steps.filter((s) => s.kind !== 'view'),
            go,
          )
          views.push(...steps.filter((s) => s.kind === 'view'))
          if (r.focus) setFocus(r.focus)
          onDone?.(r)
          return r
        }),
      )
      running.current.delete(id)
      // leaving for another page ends this one, so that waits until nothing else is running
      if (views.length && !running.current.size && !ctl.signal.aborted) openClient(views.slice(-1), opts.current.go)
      return out
    },
    [doPart],
  )

  /** Stop one request, or all of them. */
  const stop = useCallback((id) => {
    if (id != null) return running.current.get(id)?.abort()
    running.current.forEach((ctl) => ctl.abort())
  }, [])
  /** A line from SkyDive itself (an answer to a page command), with no server involved. */
  const note = useCallback((q, reply, ms = 0) => {
    const id = ++seq.current
    setTurns((ts) => [
      ...ts.slice(-KEEP),
      { id, q, at: Date.now(), parts: [{ q, ms, r: { kind: 'chat', status: 'ok', reply, page: true } }] },
    ])
  }, [])
  const clear = useCallback(() => {
    history.current = []
    setTurns((ts) => ts.filter((t) => turnStatus(t) === 'wait'))
  }, [])
  const active = turns.filter((t) => turnStatus(t) === 'wait').length
  return { turns, run, stop, note, clear, active }
}

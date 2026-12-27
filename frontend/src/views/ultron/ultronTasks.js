// ULTRON's task queue for the main dashboard. Every order, spoken or typed, becomes a task. Up to three run at the
// same time and the rest wait their turn, so a new order never cancels one that is still running.
// - Only one answer at a time streams: it is shown and spoken while it is being written. Answers that finish
//   alongside it are spoken one after another once ULTRON is quiet, so voices never talk over each other.
// - PC orders from another device go to Jiwa on your linked PC (the PC bridge on this computer, or the PC relay
//   from a phone or another laptop). Jiwa only takes an order when it understands every step of it; anything else
//   stays with ULTRON. Nothing is sent to the PC while the emergency stop is on.
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { deskStatus, deskVia, jiwaInstant } from '../../lib/desktopAgents'
import { openClient } from './ultronTalk'

export const MAX_AT_ONCE = 3
const KEEP = 12 // finished tasks kept on screen

// Words that mean "do this on the computer". They only decide whether to ask Jiwa first, which saves a round trip;
// Jiwa's own planner still decides whether it can really do the order.
const PC_WORDS =
  /\b(volume|mute|unmute|brightness|minimi[sz]e|maximi[sz]e|show (?:the )?desktop|screenshot|wi-?fi|bluetooth|lock|kholo|band karo|awaaz|pc|computer|laptop)\b|^(?:please\s+)?(?:type|press|close)\b/i
const OPEN = /^(?:please\s+)?(?:open|launch|start)\b/i

/**
 * True when Jiwa should get the order before ULTRON. `via` is how this page reaches the PC: 'api' (the server is
 * on this PC and does it itself), 'bridge' (this is the PC) or 'relay' (another device). "open YouTube" on a phone
 * stays on the phone; on the PC itself Jiwa opens it there.
 */
export function pcFirst(text, via) {
  if (via !== 'bridge' && via !== 'relay') return false
  return PC_WORDS.test(text) || (via === 'bridge' && OPEN.test(text))
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const firstLine = (text) => String(text || '').split('\n')[0]
const active = (t) => t.state === 'queued' || t.state === 'running'
const stateOf = (r) => (r.status === 'ok' ? 'done' : r.status === 'pending' ? 'attention' : 'failed')

/**
 * `talk` is useUltronTalk's result (used for the streaming answer), `jv` ULTRON's voice. `onReply(task, result)` is
 * called when a task finishes. Returns the tasks, `add(text, source)`, `stopAll()`, how PC orders reach the PC
 * (`pc`), and `busy` while anything is running or waiting.
 */
export function useUltronTasks({ talk, jv, go, halted = false, speak = true, onReply }) {
  const [tasks, setTasks] = useState([])
  const [pc, setPc] = useState(null)
  const queue = useRef([])
  const running = useRef(0)
  const streaming = useRef(false)
  const seq = useRef(0)
  const dropped = useRef(new Set())
  const voiceLine = useRef(Promise.resolve())
  const voiceGen = useRef(0)
  const opts = useRef({})
  opts.current = { talk, jv, go, halted, speak, onReply }

  useEffect(() => {
    let live = true
    deskStatus()
      .then((s) => {
        if (!live) return
        const via = deskVia()
        setPc({ via, name: s?.remote?.name || '', ok: via !== 'api' || Boolean(s?.access?.enabled) })
      })
      .catch(() => live && setPc({ via: 'api', name: '', ok: false }))
    return () => {
      live = false
    }
  }, [])

  const patch = useCallback((id, p) => setTasks((ts) => ts.map((t) => (t.id === id ? { ...t, ...p } : t))), [])

  // answers that finish while ULTRON is talking wait until he is quiet, then are said in order
  const say = useCallback((text) => {
    if (!text || !opts.current.speak) return
    const gen = voiceGen.current
    voiceLine.current = voiceLine.current
      .then(async () => {
        for (let waited = 0; opts.current.jv?.speaking && waited < 60000; waited += 250) await sleep(250)
        if (gen === voiceGen.current) await opts.current.jv?.speak(text)
      })
      .catch(() => {})
  }, [])

  const exec = useCallback(
    async (t) => {
      const started = performance.now()
      patch(t.id, { state: 'running' })
      const { talk, halted } = opts.current
      const via = deskVia()
      let r = null
      let how = 'ultron'
      let spoken = false
      const tryPc = async () => {
        const d = await jiwaInstant(t.text)
        if (d) {
          r = { kind: 'desktop', ...d }
          how = 'pc'
          spoken = false
        }
        return Boolean(d)
      }
      let triedPc = false
      if (!halted && pcFirst(t.text, via)) {
        triedPc = true
        await tryPc()
      }
      if (!r && !dropped.current.has(t.id)) {
        if (!streaming.current) {
          streaming.current = true
          try {
            r = await talk.ask(t.text, t.source) // streams, and speaks as it writes
            spoken = Boolean(r)
          } finally {
            streaming.current = false
          }
        } else {
          r = await api('/api/ultron/command', {
            method: 'POST',
            json: { text: t.text, source: t.source, focus: 'assistant' },
          }).catch((e) => ({ reply: e.message, status: 'failed' }))
        }
      }
      // ULTRON could not reach the computer from here: Jiwa on the linked PC may be able to
      if (r?.status === 'blocked' && !triedPc && !opts.current.halted && (via === 'bridge' || via === 'relay'))
        await tryPc()
      if (dropped.current.has(t.id)) return
      const ms = Math.round(performance.now() - started)
      if (!r) {
        patch(t.id, { state: 'failed', reply: 'Stopped.', ms })
        return
      }
      if (r.client?.length) openClient(r.client, opts.current.go)
      if (!spoken) say(firstLine(r.reply))
      patch(t.id, { state: stateOf(r), reply: r.reply || '', how, ms })
      opts.current.onReply?.(t, r)
    },
    [patch, say],
  )

  const pump = useCallback(() => {
    while (running.current < MAX_AT_ONCE && queue.current.length) {
      const t = queue.current.shift()
      running.current += 1
      void exec(t).finally(() => {
        running.current -= 1
        pump()
      })
    }
  }, [exec])

  const add = useCallback(
    (raw, source = 'text') => {
      const text = String(raw || '').trim()
      if (!text) return null
      const t = { id: ++seq.current, text, source, state: 'queued', reply: '', how: '', ms: null }
      setTasks((ts) => {
        const finished = ts.filter((x) => !active(x))
        const old = new Set(finished.slice(0, Math.max(0, finished.length - KEEP)).map((x) => x.id))
        return [...ts.filter((x) => !old.has(x.id)), t]
      })
      queue.current.push(t)
      pump()
      return t.id
    },
    [pump],
  )

  /** Stop everything: waiting tasks are dropped, the streaming answer is cancelled and ULTRON stops talking. */
  const stopAll = useCallback(() => {
    for (const t of queue.current) dropped.current.add(t.id)
    queue.current = []
    setTasks((ts) =>
      ts.map((t) => {
        if (!active(t)) return t
        dropped.current.add(t.id)
        return { ...t, state: 'failed', reply: 'Stopped.' }
      }),
    )
    voiceGen.current += 1 // answers still waiting to be said are dropped
    opts.current.talk?.stop()
    opts.current.jv?.stop()
  }, [])

  const clear = useCallback(() => setTasks((ts) => ts.filter(active)), [])
  const busy = tasks.some(active)
  return { tasks, add, stopAll, clear, pc, busy }
}

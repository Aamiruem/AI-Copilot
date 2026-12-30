// ULTRON's conversation engine, shared by the Core page and the Command deck: his voice settings, and asking a question
// whose answer is shown and spoken while it is still being written.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, apiStream } from '../../lib/api'
import { isHinglish, speakable, useJarvisVoice } from '../../lib/jarvisVoice'
import { toast } from '../../lib/toast'

const JARVIS_DEFAULT = { engine: 'neural', persona: 'human', lang: 'auto', volume: 100, boost: 'loud' }
const VOICE_KEY = 'ultron.voice3'
// ULTRON's own original voice: a deep, slow neural voice through the metallic warp (bass, saturation, combs, ring
// modulator). Clarity stays on so the words are clear under the effect.
export const ULTRON_VOICE = { persona: 'ultron', warp: 0.6, pitch: 0, rate: 0, clarity: true }

function loadOwn(key, defaults) {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(key) || '{}') }
  } catch {
    return defaults
  }
}

/** JARVIS's saved volume and language with ULTRON's own voice, pace, pitch and effect on top. Another assistant
 *  (Alexa) passes its own storage key and default voice. */
export function useUltronVoice(key = VOICE_KEY, defaults = ULTRON_VOICE) {
  const [base, setBase] = useState(JARVIS_DEFAULT)
  const [own, setOwn] = useState(() => loadOwn(key, defaults))
  const [catalog, setCatalog] = useState(null)
  useEffect(() => {
    api('/api/jarvis/settings')
      .then((s) => s?.voice && setBase((p) => ({ ...p, ...s.voice })))
      .catch(() => {})
    api('/api/jarvis/voices')
      .then((v) => v?.personas && setCatalog(v))
      .catch(() => {})
  }, [])
  const setVoice = useCallback(
    (patch) => {
      setOwn((o) => {
        const next = { ...o, ...patch }
        localStorage.setItem(key, JSON.stringify(next))
        return next
      })
    },
    [key],
  )
  const prefs = useMemo(() => {
    const merged = { ...base, ...own }
    // a server that has not been updated yet does not know the newer voices
    if (catalog && !catalog.personas.some((p) => p.id === merged.persona)) merged.persona = 'natural'
    return merged
  }, [base, own, catalog])
  return { jv: useJarvisVoice(prefs), prefs, setVoice, catalog }
}

/** The part of a long written answer worth saying: its first real paragraph. "" while that is still being written. */
export function openingOf(markdown, done = true) {
  const parts = markdown.split(/\n\s*\n/)
  const closed = done ? parts : parts.slice(0, -1)
  const first = closed.find((p) => !/^\s*(#|```|\||[-*] |\d+\. )/.test(p) && speakable(p).length >= 20)
  if (!first) return ''
  const sentences = speakable(first).match(/[^.!?।]+[.!?।]*\s*/g) || []
  return sentences.slice(0, 3).join('').trim().slice(0, 420)
}

export const withPointer = (opening) =>
  `${opening} ${isHinglish(opening) ? 'Poora jawab aapki screen par hai.' : 'The full answer is on your screen.'}`

export function spokenForm(markdown, written) {
  const all = speakable(markdown)
  if (!written || all.length <= 420) return all
  return withPointer(openingOf(markdown) || all.slice(0, 300))
}

/**
 * `ask(text, source)` sends a request and resolves with the final result. `answer` grows while ULTRON writes.
 * With `aloud`, short answers are spoken sentence by sentence as they arrive; long written ones get a spoken summary.
 * `endpoint` picks who answers: ULTRON (default) or JIWA ('/api/jiwa/command'), on the same engine.
 */
export function useUltronTalk({ focus, setFocus, jv, aloud, onDone, endpoint = '/api/ultron/command' }) {
  const [answer, setAnswer] = useState(null)
  const [busy, setBusy] = useState(false)
  const history = useRef([])
  const active = useRef(null)
  const turn = useRef(0)
  const opts = useRef({})
  opts.current = { focus, setFocus, jv, aloud, onDone, endpoint }
  useEffect(() => () => active.current?.abort(), [])

  const ask = useCallback(async (raw, source = 'text') => {
    const text = raw?.trim()
    if (!text) return null
    active.current?.abort() // a new request replaces the one still being answered
    const ctl = new AbortController()
    active.current = ctl
    const id = ++turn.current
    const { jv, focus } = opts.current
    const speaks = opts.current.aloud || source === 'voice' || focus === 'voice'
    let written = false
    let shown = ''
    let speech = null
    let opened = false // the spoken summary of a long answer has started
    const body = { text, source, focus, history: history.current.slice(-10) }
    const onEvent = (e) => {
      if (ctl.signal.aborted) return
      if (e.type === 'topic') written = Boolean(e.written)
      else if (e.type === 'reset') {
        shown = ''
        opened = false
        speech?.cancel()
        speech = null
      } else if (e.type === 'delta') {
        shown += e.text
        setAnswer({ id, q: text, kind: 'chat', status: 'ok', reply: shown, streaming: true })
        if (!speaks) return
        if (!written) {
          speech ??= jv.speakStream()
          speech.push(e.text)
        } else if (!opened) {
          const opening = openingOf(shown, false)
          if (opening) {
            opened = true
            void jv.speak(withPointer(opening))
          }
        }
      }
    }
    setBusy(true)
    try {
      const { endpoint } = opts.current
      const r = await apiStream(`${endpoint}/stream`, body, {
        signal: ctl.signal,
        onEvent,
        fallback: () => api(endpoint, { method: 'POST', json: body }), // an older server
      })
      if (ctl.signal.aborted) return null
      history.current.push({ role: 'user', content: text }, { role: 'assistant', content: r.reply })
      setAnswer({ ...r, id, q: text })
      if (r.focus) opts.current.setFocus(r.focus)
      if (speaks && r.reply) {
        if (speech) speech.end()
        else if (!opened) void jv.speak(spokenForm(r.reply, written), { lang: r.lang })
      }
      opts.current.onDone?.(r)
      return r
    } catch (e) {
      if (!ctl.signal.aborted) {
        speech?.cancel()
        toast.err(e.message)
      }
      return null
    } finally {
      if (active.current === ctl) setBusy(false)
    }
  }, [])
  /** Cancel the request being answered (its ask() resolves with null) and stop speaking. */
  const stop = useCallback(() => {
    active.current?.abort()
    active.current = null
    setBusy(false)
    setAnswer(null)
    opts.current.jv?.stop()
  }, [])
  return { ask, busy, answer, setAnswer, stop }
}

/** Open what the server asked the page to open: web pages in new tabs, app views through the router. */
export function openClient(steps, go) {
  let blocked = 0
  for (const s of steps || []) {
    if (s.kind === 'url' && s.url) {
      const w = window.open(s.url, '_blank', 'noopener,noreferrer')
      if (!w) blocked += 1
    } else if (s.kind === 'view' && s.view) go(s.view)
  }
  if (blocked) toast.err('Your browser blocked some tabs. Use the open links in the results.')
}

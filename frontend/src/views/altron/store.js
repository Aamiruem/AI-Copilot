// ALTRON's own memory of itself on the server: settings, saved conversations and the execution log (/api/altron/*).
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { DEFAULT_VOICE } from '../jarvis/VoiceCenter'

const A = '/api/altron'
const post = async (path, json) => api(`${A}${path}`, { method: 'POST', json })
const OPEN = 'altron.chat'

/** One line in the execution log. A log that cannot be written must never stop the work itself. */
export const note = (kind, title, { detail = '', ok = true, ms = 0 } = {}) =>
  post('/log', {
    kind,
    title: String(title).slice(0, 300),
    detail: String(detail).slice(0, 2000),
    ok,
    ms: Math.round(ms),
  }).catch(() => {})

export function useSettings(onError) {
  const [s, setS] = useState({ voice: { ...DEFAULT_VOICE, wake_word: 'altron' }, paused: false, keep_history: true })
  const [ready, setReady] = useState(false)
  const timer = useRef(0)
  const fail = useRef(onError)
  fail.current = onError
  useEffect(() => {
    api(`${A}/settings`)
      .then((r) => r?.voice && setS((cur) => ({ ...cur, ...r, voice: { ...cur.voice, ...r.voice } })))
      .catch(() => {})
      .finally(() => setReady(true))
  }, [])
  const put = (json) => api(`${A}/settings`, { method: 'PUT', json })
  const updateVoice = useCallback((patch) => {
    setS((cur) => {
      const voice = { ...cur.voice, ...patch }
      clearTimeout(timer.current)
      timer.current = setTimeout(() => put({ voice }).catch((e) => fail.current(e)), 600) // a slider moves many times
      return { ...cur, voice }
    })
  }, [])
  /** paused, keep_history: shown as changed only after the server has it. */
  const change = async (patch) => {
    try {
      const r = await put(patch)
      setS((cur) => ({ ...cur, paused: r.paused, keep_history: r.keep_history }))
      return true
    } catch (e) {
      fail.current(e)
      return false
    }
  }
  return { ...s, ready, updateVoice, change }
}

/** A saved turn as the page shows it. */
const shown = (t) => ({
  id: t.id,
  q: t.question,
  reply: t.reply,
  topic: t.data.topic || 'general',
  quick: t.data.quick ?? undefined,
  bad: t.data.bad || false,
  results: t.data.results || [],
  sources: t.data.sources || [],
  investigated: t.data.investigated || [],
  doc: t.data.doc || '',
  reading: t.data.reading,
  model: t.data.model || '',
  allowed: t.data.allowed,
  done: true,
})
const kept = ({ topic, quick, bad, results, sources, investigated, doc, reading, model, allowed }) => ({
  topic,
  quick,
  bad,
  results: results?.map(({ action, ok, text }) => ({ action, ok, text })),
  sources: sources?.map(({ n, title, url }) => ({ n, title, url })),
  investigated,
  doc,
  reading,
  model,
  allowed,
})

/** Keeps every finished turn of `log` in the open conversation, and writes what was done into the execution log. */
export function useChats({ log, setLog, keep }) {
  const [chats, setChats] = useState(null)
  const [id, setId] = useState(() => sessionStorage.getItem(OPEN) || '')
  const [error, setError] = useState('')
  const cur = useRef(id)
  const seen = useRef(new Map()) // turn on the page -> its id on the server ('' while it is being saved)
  const chain = useRef(Promise.resolve()) // one after the other, so a new conversation is made once
  const asked = useRef('')

  const pick = useCallback((v) => {
    cur.current = v
    setId(v)
    if (v) sessionStorage.setItem(OPEN, v)
    else sessionStorage.removeItem(OPEN)
  }, [])
  const load = useCallback((q = asked.current) => {
    asked.current = q
    return api(`${A}/chats${q ? `?q=${encodeURIComponent(q)}` : ''}`).then(
      (r) => asked.current === q && Array.isArray(r) && (setChats(r), setError('')),
      (e) => setError(e.message),
    )
  }, [])

  const open = useCallback(
    async (cid) => {
      const c = await api(`${A}/chats/${cid}`)
      c.turns.forEach((t) => seen.current.set(t.id, t.id))
      pick(cid)
      setLog(c.turns.map(shown))
    },
    [pick, setLog],
  )
  // the conversation of this tab comes back after a reload
  const first = useRef(id)
  useEffect(() => {
    if (!first.current) return
    const cid = first.current
    first.current = ''
    api(`${A}/chats/${cid}`).then(
      (c) => {
        c.turns.forEach((t) => seen.current.set(t.id, t.id))
        setLog((l) => [...c.turns.map(shown), ...l])
      },
      () => cur.current === cid && pick(''),
    )
  }, [pick, setLog])

  useEffect(() => {
    for (const x of log) {
      if (!x.done || seen.current.has(x.id)) continue
      seen.current.set(x.id, '')
      const acted = x.results?.length
      void note(x.quick !== undefined || acted ? 'action' : 'answer', x.q, {
        detail: acted ? x.results.map((r) => `${r.action}: ${r.text}`).join('\n') : x.reply,
        ok: !x.bad && !x.results?.some((r) => !r.ok),
        ms: x.ms || x.quick || 0,
      })
      if (!keep) continue
      chain.current = chain.current.then(async () => {
        try {
          if (!cur.current) pick((await post('/chats', {})).id)
          const t = await post(`/chats/${cur.current}/turns`, { question: x.q, reply: x.reply, data: kept(x) })
          seen.current.set(x.id, t.id)
          void load()
        } catch (e) {
          if (e.status === 404) pick('') // deleted in another window: the next turn starts a new one
          setError(`This conversation is not being saved: ${e.message}`)
        }
      })
    }
  }, [log, keep, load, pick])

  const fresh = () => {
    pick('')
    setLog([])
  }
  const rename = async (cid, title) => {
    await api(`${A}/chats/${cid}`, { method: 'PATCH', json: { title } })
    await load()
  }
  const remove = async (cid) => {
    await api(`${A}/chats/${cid}`, { method: 'DELETE' })
    if (cur.current === cid) fresh()
    await load()
  }
  /** Take one question and its answer out of the page and of the saved conversation. */
  const removeTurn = async (x) => {
    await chain.current
    const tid = seen.current.get(x.id)
    if (tid && cur.current) await api(`${A}/chats/${cur.current}/turns/${tid}`, { method: 'DELETE' })
    setLog((l) => l.filter((y) => y.id !== x.id))
  }
  return { chats, id, error, load, open, fresh, rename, remove, removeTurn }
}

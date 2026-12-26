import { Bot, Headphones, Loader2, Mic, MicOff, PhoneOff, Send, UserRound, Volume2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { timeAgo } from '../../lib/agents'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import { CALL_LABEL, CALL_TONE, Chip, duration } from './shared'
import { PageHeader } from '../../components/PageHeader'
import { LiveControls } from '../assistant/LiveControls'

const ACTIVE = ['initiating', 'ringing', 'connected', 'in_conversation', 'on_hold']
// browser speech recognition / synthesis language per call language (same set as the phone agent)
const SPEECH = {
  en: 'en-IN',
  hi: 'hi-IN',
  ta: 'ta-IN',
  te: 'te-IN',
  mr: 'mr-IN',
  bn: 'bn-IN',
  gu: 'gu-IN',
  kn: 'kn-IN',
  ml: 'ml-IN',
  pa: 'pa-IN',
  ur: 'ur-IN',
  es: 'es-ES',
  fr: 'fr-FR',
  de: 'de-DE',
  ar: 'ar-SA',
  pt: 'pt-BR',
}
const LANG_NAME = {
  en: 'English',
  hi: 'Hindi',
  ta: 'Tamil',
  te: 'Telugu',
  mr: 'Marathi',
  bn: 'Bengali',
  gu: 'Gujarati',
  kn: 'Kannada',
  ml: 'Malayalam',
  pa: 'Punjabi',
  ur: 'Urdu',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  ar: 'Arabic',
  pt: 'Portuguese',
}
const PURPOSE = {
  support: 'Support',
  sales: 'Enquiry',
  booking: 'Booking',
  follow_up: 'Follow-up',
  reminder: 'Reminder',
  survey: 'Survey',
}
const HINT = {
  support: 'Answer as the customer (try “call me later”, “I want a human”, “Hindi mein baat karo”)',
  sales:
    'Answer as the caller (try “what is the price?”, “3 BHK in Whitefield, budget 1 crore”, “visit Saturday 11 am”)',
  booking: 'Answer as the caller (try “tomorrow at 4 pm”, “yes”, “send it by SMS”)',
  follow_up: 'Answer as the lead (try “any new offers?”, “book a visit Sunday morning”, “not interested”)',
  reminder: 'Answer as the customer (try “yes I will come” or “can we do Monday 5 pm instead?”)',
  survey: 'Answer as the customer (try “4”, then a comment)',
}

/** Live voice call center: active calls, history, transcripts, and browser test calls. */
export function CallCenter({ callId, setCallId }) {
  const [calls, setCalls] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    api('/api/support/calls')
      .then((c) => {
        setCalls(c)
        setError('')
      })
      .catch((e) => setError(e.message))
  }, [])
  useEffect(() => {
    load()
    const off = live.on('support_call', load)
    const t = setInterval(() => !document.hidden && load(), 5000) // durations tick while calls are live
    return () => {
      off()
      clearInterval(t)
    }
  }, [load])

  const active = (calls || []).filter((c) => ACTIVE.includes(c.status) || ['waiting', 'scheduled'].includes(c.status))
  const history = (calls || []).filter((c) => !active.includes(c))
  return (
    <div className="page">
      <PageHeader id="support-calls" />
      {error && <div className="alert">{error}</div>}
      <div className="grid-2 case-grid">
        <section className="panel stack">
          <h3>Active and scheduled ({active.length})</h3>
          <CallList calls={active} selected={callId} onSelect={setCallId} empty="No active or scheduled calls." />
          <h3>History</h3>
          <CallList calls={history} selected={callId} onSelect={setCallId} empty="No calls yet." />
        </section>
        <section className="panel stack">
          {callId ? (
            <CallDetail id={callId} onChanged={load} />
          ) : (
            <div className="empty-state">
              <Headphones size={28} />
              <p>Select a call to see its live transcript, or open a case and choose “Test call in browser”.</p>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

function CallList({ calls, selected, onSelect, empty }) {
  if (calls === null) return <div className="skeleton" style={{ height: 60 }} />
  if (calls.length === 0) return <p className="muted small">{empty}</p>
  return (
    <ul className="case-list">
      {calls.map((c) => (
        <li key={c.id}>
          <button className={selected === c.id ? 'on' : ''} onClick={() => onSelect(c.id)}>
            <Chip tone={CALL_TONE[c.status]}>{CALL_LABEL[c.status]}</Chip>
            <span>
              <b>{c.customer?.name || c.customer?.phone || 'Unknown caller'}</b>
              <small className="muted">
                {PURPOSE[c.purpose] || 'Support'} · {c.mode === 'browser' ? 'browser test' : c.direction} ·{' '}
                {LANG_NAME[c.language] || c.language} · {duration(c.duration_seconds)} · {timeAgo(c.created_at)}
              </small>
            </span>
            {c.outcome && <Chip>{c.outcome.replace('_', ' ')}</Chip>}
          </button>
        </li>
      ))}
    </ul>
  )
}

function CallDetail({ id, onChanged }) {
  const [call, setCall] = useState(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [listening, setListening] = useState(false)
  const [voice, setVoice] = useState(true)
  const spokenRef = useRef(0)
  const recRef = useRef(null)
  const endRef = useRef(null)
  const Recognition = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)

  const load = useCallback(() => {
    api(`/api/support/calls/${id}`)
      .then(setCall)
      .catch((e) => toast.err(e))
  }, [id])
  useEffect(() => {
    spokenRef.current = 0
    load()
    return live.on('support_call', (e) => e.data?.id === id && setCall(e.data))
  }, [load, id])

  const lang = call?.language || 'en'
  const isTest = call?.mode === 'browser'
  // read new agent lines aloud in a browser test call
  useEffect(() => {
    if (!call || !isTest || !voice || !('speechSynthesis' in window)) return
    const agentLines = call.transcript.filter((t) => t.role === 'agent')
    if (spokenRef.current === 0 && agentLines.length > 1) spokenRef.current = agentLines.length - 1
    const fresh = agentLines.slice(spokenRef.current)
    spokenRef.current = agentLines.length
    fresh.forEach((t) => {
      const u = new SpeechSynthesisUtterance(t.text)
      u.lang = SPEECH[lang] || 'en-IN'
      window.speechSynthesis.speak(u)
    })
  }, [call, isTest, voice, lang])
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' })
  }, [call?.transcript.length])
  useEffect(() => () => window.speechSynthesis?.cancel(), [id])

  async function say(value) {
    const words = value.trim()
    if (busy) return
    setBusy(true)
    setText('')
    try {
      const r = await api(`/api/support/calls/${id}/turn`, { method: 'POST', json: { text: words } })
      setCall(r.call)
      if (r.end) onChanged()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }

  function listen() {
    if (!Recognition) return
    window.speechSynthesis?.cancel()
    const rec = new Recognition()
    rec.lang = SPEECH[lang] || 'en-IN'
    rec.interimResults = false
    rec.onresult = (e) => void say(e.results[0][0].transcript)
    rec.onend = () => setListening(false)
    rec.onerror = () => setListening(false)
    recRef.current = rec
    setListening(true)
    rec.start()
  }

  async function end() {
    setBusy(true)
    try {
      setCall(await api(`/api/support/calls/${id}/end`, { method: 'POST' }))
      window.speechSynthesis?.cancel()
      onChanged()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }

  if (!call) return <div className="skeleton" style={{ height: 200 }} />
  const live_ = call.status === 'in_conversation' && isTest
  return (
    <div className="stack">
      <div className="panel-head">
        <div>
          <h3>{call.customer?.name || call.customer?.phone || 'Call'}</h3>
          <p className="muted small" style={{ margin: 0 }}>
            {call.customer?.phone} · {isTest ? 'browser test call (not a phone call)' : `${call.direction} phone call`}{' '}
            · {LANG_NAME[lang] || lang} · {PURPOSE[call.purpose] || 'Support'} call · attempt {call.attempt}
            {call.customer?.opted_out && ' · opted out of calls'}
          </p>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <Chip tone={CALL_TONE[call.status]}>{CALL_LABEL[call.status]}</Chip>
          <span className="mono small">{duration(call.duration_seconds)}</span>
        </div>
      </div>
      {call.error && <div className="alert">{call.error}</div>}
      {ACTIVE.includes(call.status) && <LiveControls call={call} onCall={setCall} />}
      <ol className="transcript" aria-live="polite">
        {call.transcript.map((t, k) => (
          <li key={k} className={t.role}>
            {t.role === 'agent' ? <Bot size={14} /> : <UserRound size={14} />}
            <p>{t.text}</p>
          </li>
        ))}
        {busy && (
          <li className="agent">
            <Loader2 size={14} className="spin" />
            <p className="muted">…</p>
          </li>
        )}
        <span ref={endRef} />
      </ol>
      {live_ && (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault()
            void say(text)
          }}
        >
          <button
            type="button"
            className={`icon-btn ${listening ? 'rec' : ''}`}
            aria-label={listening ? 'Stop listening' : 'Answer by voice'}
            onClick={() => (listening ? recRef.current?.stop() : listen())}
            disabled={!Recognition || busy}
            title={Recognition ? 'Answer by voice' : 'Voice input needs Chrome or Edge'}
          >
            {listening ? <MicOff size={17} /> : <Mic size={17} />}
          </button>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={HINT[call.purpose] || HINT.support}
            aria-label="Customer reply"
            style={{ flex: 1 }}
          />
          <button className="btn primary sm" disabled={busy}>
            <Send size={14} /> Say
          </button>
          <button
            type="button"
            className={`icon-btn ${voice ? 'on' : ''}`}
            aria-pressed={voice}
            aria-label="Read the agent aloud"
            onClick={() => {
              window.speechSynthesis?.cancel()
              setVoice(!voice)
            }}
          >
            <Volume2 size={16} />
          </button>
        </form>
      )}
      {['waiting', 'scheduled', ...ACTIVE].includes(call.status) && (
        <div>
          <button className="btn danger sm" onClick={() => void end()} disabled={busy}>
            <PhoneOff size={14} /> {['waiting', 'scheduled'].includes(call.status) ? 'Cancel call' : 'End call'}
          </button>
        </div>
      )}
      {call.summary && (
        <div className="review pass">
          <b>Call summary · outcome: {call.outcome.replace('_', ' ')}</b>
          <p className="small pre" style={{ margin: '6px 0 0' }}>
            {call.summary}
          </p>
        </div>
      )}
    </div>
  )
}

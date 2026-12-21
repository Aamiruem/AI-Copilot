// Floating JARVIS button and Alexa top-bar quick panel. Talk or type, tap a quick command, or open the full console.
import { ExternalLink, Loader2, Maximize2, Mic, MicOff, Send, Volume2, VolumeX, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, apiStream } from '../lib/api'
import { JARVIS_DOCK_BUTTONS, runJarvisActions } from '../lib/jarvisCommands'
import { toast } from '../lib/toast'
import { useVoiceCommand } from '../lib/useVoiceCommand'
import './jarvis-dock.css'

function MiniCore({ state }) {
  return (
    <svg viewBox="0 0 64 64" width="100%" height="100%" aria-hidden="true" className={`jvd-orb ${state}`}>
      <defs>
        <radialGradient id="jvd-g" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#fff" stopOpacity=".95" />
          <stop offset="45%" stopColor="#3fd0ff" stopOpacity=".9" />
          <stop offset="100%" stopColor="#3fd0ff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle
        className="ring"
        cx="32"
        cy="32"
        r="28"
        fill="none"
        stroke="#3fd0ff"
        strokeWidth="3"
        strokeDasharray="30 12 8 12"
      />
      <circle
        className="ring2"
        cx="32"
        cy="32"
        r="20"
        fill="none"
        stroke="#3fd0ff"
        strokeOpacity=".7"
        strokeWidth="1.5"
        strokeDasharray="4 5"
      />
      <circle className="core" cx="32" cy="32" r="12" fill="url(#jvd-g)" />
    </svg>
  )
}

export function JarvisDock({ go, hidden, noButton = false, alexaOpen = false, onAlexaClose }) {
  const [open, setOpen] = useState(false)
  const [assistant, setAssistant] = useState('jarvis')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [log, setLog] = useState([]) // [{q, reply, trace, blocked}]
  const [voiceOut, setVoiceOut] = useState(true)
  const inputRef = useRef(null)
  const sendRef = useRef(null)
  const assistantName = assistant === 'alexa' ? 'Alexa' : 'JARVIS'
  const voice = useVoiceCommand({
    onCommand: (cmd) => cmd && sendRef.current?.(cmd),
    wakeWord: assistant,
  })

  useEffect(() => {
    if (!alexaOpen) return
    setAssistant('alexa')
    setOpen(true)
  }, [alexaOpen])

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault()
        setAssistant('jarvis')
        onAlexaClose?.(false)
        setOpen((o) => !o)
      } else if (e.key === 'Escape') {
        setOpen(false)
        onAlexaClose?.(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onAlexaClose])
  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 50)
  }, [open])

  const send = async (value = text) => {
    const q = value.trim()
    if (!q || busy) return
    const requestText = assistant === 'alexa' ? q.replace(/^(?:hey\s+)?alexa[\s,!?]*/i, '').trim() || 'Alexa' : q
    setText('')
    setBusy(true)
    try {
      const history = log
        .filter((l) => l.assistant === assistant)
        .slice(-3)
        .flatMap((l) => [
          { role: 'user', content: l.q },
          { role: 'assistant', content: l.reply },
        ])
      const body = { text: requestText, history, assistant_name: assistant }
      let partial = '' // the reply streams into the panel as it is written
      const r = await apiStream('/api/jarvis/ask/stream', body, {
        fallback: () => api('/api/jarvis/ask', { method: 'POST', json: body }),
        onEvent: (ev) => {
          partial = ev.type === 'reset' ? '' : partial + ev.text
          setLog((l) => [...l.filter((x) => !x.live), { q, reply: partial, assistant, live: true }].slice(-6))
        },
      })
      const navigate = (...args) => {
        if (assistant === 'alexa') {
          setOpen(false)
          onAlexaClose?.(false)
        }
        go(...args)
      }
      const blocked = runJarvisActions(r.actions, { go: navigate, speak: voice.speak, toast })
      setLog((l) =>
        [
          ...l.filter((x) => !x.live),
          {
            q,
            reply: r.reply,
            assistant,
            trace: r.trace,
            blocked,
            links: r.actions?.filter((a) => a.type === 'link'),
          },
        ].slice(-6),
      )
      if (voiceOut) voice.speak(r.reply)
    } catch (e) {
      setLog((l) => [...l.filter((x) => !x.live), { q, reply: `⚠ ${e.message}`, assistant }].slice(-6))
    } finally {
      setBusy(false)
    }
  }
  sendRef.current = send

  const press = (item) => {
    if (item.special === 'briefing') {
      setOpen(false)
      onAlexaClose?.(false)
      return go('jarvis')
    }
    if (item.fill) {
      setText(item.fill)
      return inputRef.current?.focus()
    }
    void send(item.send)
  }

  if (hidden && !alexaOpen) return null
  const state = busy ? 'thinking' : voice.speaking ? 'speaking' : voice.listening ? 'listening' : 'idle'
  const last = log[log.length - 1]
  return (
    <>
      {open && (
        <section className={`jvd-panel ${assistant}`} role="dialog" aria-label={`${assistantName} quick panel`}>
          <header className="jvd-head">
            <span className="jvd-mini">
              <MiniCore state={state} />
            </span>
            <div style={{ flex: 1 }}>
              <b>{assistant === 'alexa' ? 'ALEXA' : 'J.A.R.V.I.S'}</b>
              <small>
                {state === 'idle'
                  ? assistant === 'alexa'
                    ? 'Autopilot assistant · mic on demand'
                    : 'online · Ctrl+J'
                  : state}
              </small>
            </div>
            <button
              className="jvd-icon"
              title={voiceOut ? 'Mute voice replies' : 'Speak replies'}
              onClick={() => (voiceOut ? (voice.silence(), setVoiceOut(false)) : setVoiceOut(true))}
            >
              {voiceOut ? <Volume2 size={15} /> : <VolumeX size={15} />}
            </button>
            <button
              className="jvd-icon"
              title={assistant === 'alexa' ? 'Open the full Alexa page' : 'Open the full JARVIS console'}
              onClick={() => {
                setOpen(false)
                onAlexaClose?.(false)
                go(assistant === 'alexa' ? 'alexa' : 'jarvis')
              }}
            >
              <Maximize2 size={15} />
            </button>
            <button
              className="jvd-icon"
              title="Close (Esc)"
              onClick={() => {
                setOpen(false)
                onAlexaClose?.(false)
              }}
            >
              <X size={15} />
            </button>
          </header>
          <div className="jvd-log" aria-live="polite">
            {log.length === 0 && <div className="jvd-hint">Ask {assistantName} anything, or tap a button below.</div>}
            {log.map((l, i) => (
              <div key={i} className="jvd-turn">
                <div className="jvd-q">{l.q}</div>
                <div className="jvd-a">
                  {l.reply}
                  {l.blocked?.map((u) => (
                    <a key={u} href={u} target="_blank" rel="noreferrer">
                      <ExternalLink size={11} /> Open {u}
                    </a>
                  ))}
                  {l.links?.map((a) => (
                    <a key={a.url} href={a.url} target="_blank" rel="noreferrer">
                      <ExternalLink size={11} /> {a.label}
                    </a>
                  ))}
                  {l.trace && (
                    <span className="jvd-tag">
                      {l.trace.engine === 'builtin' ? 'instant' : `${l.trace.engine} · ${l.trace.model}`} ·{' '}
                      {l.trace.latency_ms} ms
                    </span>
                  )}
                </div>
              </div>
            ))}
            {busy && (
              <div className="jvd-a">
                <Loader2 size={13} className="spin" /> thinking…
              </div>
            )}
          </div>
          <div className="jvd-buttons">
            {JARVIS_DOCK_BUTTONS.map((item) => {
              const Icon = item.icon
              return (
                <button key={item.label} className="jvd-cmd" onClick={() => press(item)} disabled={busy && !item.fill}>
                  <Icon size={14} /> {item.label}
                </button>
              )
            })}
          </div>
          <form
            className="jvd-ask"
            onSubmit={(e) => {
              e.preventDefault()
              void send()
            }}
          >
            {voice.sttSupported && (
              <button
                type="button"
                className={`jvd-icon ${voice.listening ? 'on' : ''}`}
                onClick={() => (voice.listening ? voice.stopListening() : voice.listenOnce())}
                title={voice.listening ? 'Stop listening' : 'Speak'}
                aria-label={voice.listening ? 'Stop listening' : `Speak to ${assistantName}`}
              >
                {voice.listening ? <MicOff size={16} /> : <Mic size={16} />}
              </button>
            )}
            <input
              ref={inputRef}
              value={voice.interim || text}
              onChange={(e) => setText(e.target.value)}
              placeholder={`Ask ${assistantName}…`}
              aria-label={`Ask ${assistantName}`}
            />
            <button className="jvd-icon send" disabled={busy || !text.trim()} aria-label="Send">
              {busy ? <Loader2 size={16} className="spin" /> : <Send size={16} />}
            </button>
          </form>
          {last?.trace?.engine === 'none' && (
            <div className="jvd-hint">
              No AI model is running — instant buttons still work. Start Ollama for full answers.
            </div>
          )}
        </section>
      )}
      {!hidden && !noButton && (
        <button
          className={`jvd-fab ${open ? 'open' : ''} ${state}`}
          onClick={() => {
            setAssistant('jarvis')
            onAlexaClose?.(false)
            setOpen((o) => !o)
          }}
          aria-label={open ? 'Close JARVIS' : 'Open JARVIS (Ctrl+J)'}
          title="JARVIS (Ctrl+J)"
        >
          <MiniCore state={state} />
        </button>
      )}
    </>
  )
}

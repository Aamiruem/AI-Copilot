// JARVIS Voice Interface: a full-screen, voice-first HUD. Tap the orb to talk, read the live transcript, mute or
// interrupt. The orb and the level bars follow the real audio of the neural voice (Web Audio analyser); CPU and
// memory come from /api/jarvis/hud. Commands go through the same Console as typed ones (bridge.send / listen).
import { Mic, Send, Settings2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { LiveWave } from './LiveWave'
import { api } from '../../lib/api'
import './voiceInterface.css'

const BARS = 48

/** One word for what JARVIS is doing right now, in the order that matters to the user. */
export function voiceState({ speaking, listening, busy, phase }) {
  if (speaking) return 'speaking'
  if (listening) return 'listening'
  if (busy || phase === 'processing' || phase === 'executing' || phase === 'thinking') return 'thinking'
  return 'standby'
}
const STATE_TEXT = {
  speaking: 'Speaking…',
  listening: 'Listening…',
  thinking: 'Thinking…',
  standby: 'Standby — tap the core to talk',
}

export function VoiceInterface({ jv, prefs, updatePrefs, status, phase, transcript, bridge, onSettings }) {
  const [host, setHost] = useState(null)
  const [text, setText] = useState('')
  const orbRef = useRef(null)
  const barsRef = useRef([])
  const logRef = useRef(null)
  const state = voiceState({ speaking: jv.speaking, listening: status.listening, busy: status.busy, phase })
  const speakingRef = useRef(false)
  speakingRef.current = jv.speaking

  useEffect(() => {
    let live = true
    const pull = () =>
      api('/api/jarvis/hud')
        .then((h) => live && setHost(h.host))
        .catch(() => {})
    pull()
    const t = setInterval(() => !document.hidden && pull(), 5000)
    return () => {
      live = false
      clearInterval(t)
    }
  }, [])

  // audio-reactive orb and level bars, driven without re-rendering React
  useEffect(() => {
    let raf = 0
    let t = 0
    const buf = new Uint8Array(512)
    const tick = () => {
      t += 0.06
      const an = jv.analyser()
      const speaking = speakingRef.current
      let level = 0
      const levels = []
      if (an && speaking) {
        an.getByteFrequencyData(buf)
        const step = Math.floor(buf.length / 2 / BARS) || 1
        for (let i = 0; i < BARS; i++) levels.push(buf[i * step] / 255)
        level = levels.reduce((s, v) => s + v, 0) / BARS
      } else {
        // browser voice (no audio access) or silence: a gentle activity pattern, flat when idle
        const amp = speaking ? 0.55 : 0.06
        for (let i = 0; i < BARS; i++) levels.push(amp * (0.5 + 0.5 * Math.sin(t * 3 + i * 0.45)))
        level = speaking ? 0.35 + 0.15 * Math.sin(t * 4) : 0
      }
      if (orbRef.current) orbRef.current.style.setProperty('--lvl', level.toFixed(3))
      barsRef.current.forEach((el, i) => {
        if (el) el.style.transform = `scaleY(${(0.12 + levels[i] * 0.88).toFixed(3)})`
      })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [jv])

  useEffect(() => {
    logRef.current?.scrollTo?.({ top: logRef.current.scrollHeight, behavior: 'smooth' })
  }, [transcript.length])

  const talk = () => {
    if (jv.speaking) jv.stop()
    bridge.current.listen?.()
  }
  const send = (e) => {
    e.preventDefault()
    const q = text.trim()
    if (!q) return
    bridge.current.send?.(q)
    setText('')
  }
  const toggleMute = () => {
    if (!prefs.muted) jv.stop()
    updatePrefs({ muted: !prefs.muted })
  }

  return (
    <div className={`vi vi-${state}`}>
      <div className="vi-stage">
        <div className="vi-title">
          <h2>JARVIS</h2>
          <span>Voice interface</span>
        </div>
        <Gauge label="CPU" value={host?.cpu} className="vi-g1" />
        <Gauge label="MEM" value={host?.mem?.percent} className="vi-g2" />
        <span className="vi-gear-ring r1" aria-hidden />
        <span className="vi-gear-ring r2" aria-hidden />
        <button
          ref={orbRef}
          className="vi-orb"
          onClick={talk}
          aria-label={status.listening ? 'Listening' : 'Tap to talk'}
          title={jv.speaking ? 'Tap to interrupt and talk' : 'Tap to talk'}
        >
          <svg viewBox="-200 -200 400 400" aria-hidden>
            <circle r="190" className="vi-dot" />
            <g className="vi-spin">
              {Array.from({ length: 10 }, (_, i) => (
                <path
                  key={i}
                  d="M0 -170A170 170 0 0 1 80 -150"
                  transform={`rotate(${i * 36})`}
                  className={i % 4 === 1 ? 'vi-arc red' : 'vi-arc'}
                />
              ))}
            </g>
            <g className="vi-spin-rev">
              {Array.from({ length: 90 }, (_, i) => (
                <line key={i} y1="-150" y2={i % 5 ? -142 : -136} transform={`rotate(${i * 4})`} className="vi-tick" />
              ))}
            </g>
            <circle r="118" className="vi-dash" />
            <circle r="96" className="vi-line" />
            <circle r="84" className="vi-line faint" />
          </svg>
          <span className="vi-core">{status.listening && <Mic size={34} />}</span>
        </button>
        <div className="vi-state" role="status" aria-live="polite">
          <i /> {STATE_TEXT[state]}
          {prefs.muted && <em> · voice muted</em>}
        </div>
        <div className="vi-bars" aria-hidden>
          {Array.from({ length: BARS }, (_, i) => (
            <i key={i} ref={(el) => (barsRef.current[i] = el)} />
          ))}
        </div>
      </div>

      <aside className="vi-side">
        <button className="vi-gear" onClick={onSettings} aria-label="Voice settings">
          <Settings2 size={16} />
        </button>
        <LiveWave jv={jv} listening={status.listening} interim={status.interim} transcript={transcript} />
        <div className="vi-log" ref={logRef}>
          <h3>
            <i /> Transcript
          </h3>
          {transcript.length === 0 ? (
            <p className="vi-hint">Tap the core and speak, or type below. Your conversation appears here.</p>
          ) : (
            transcript.map((x) => (
              <div key={x.at} className="vi-turn">
                <p>
                  <b className="usr">USR</b> {x.q}
                </p>
                <p className={x.error ? 'err' : ''}>
                  <b className="ai">JRV</b> {x.error ? `⚠ ${x.error}` : x.r?.reply}
                </p>
              </div>
            ))
          )}
        </div>
        <form className="vi-type" onSubmit={send}>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Type a command…"
            aria-label="Type a command to JARVIS"
          />
          <button type="submit" aria-label="Send" disabled={!text.trim()}>
            <Send size={15} />
          </button>
        </form>
        <div className="vi-actions">
          <button className={prefs.muted ? 'on' : ''} aria-pressed={prefs.muted} onClick={toggleMute}>
            {prefs.muted ? 'Unmute' : 'Mute'}
          </button>
          <button className={jv.speaking ? 'on' : ''} disabled={!jv.speaking} onClick={jv.stop}>
            {jv.speaking ? 'Interrupt' : 'Interrupt off'}
          </button>
        </div>
      </aside>
    </div>
  )
}

function Gauge({ label, value, className }) {
  const r = 46
  const c = 2 * Math.PI * r
  const v = Math.min(100, Math.max(0, Number(value) || 0))
  return (
    <div
      className={`vi-gauge ${className}`}
      role="img"
      aria-label={`${label} ${value == null ? 'unknown' : `${Math.round(v)}%`}`}
    >
      <svg viewBox="0 0 110 110">
        <circle cx="55" cy="55" r={r} className="bg" />
        <circle
          cx="55"
          cy="55"
          r={r}
          className="fg"
          strokeDasharray={`${(c * v) / 100} ${c}`}
          transform="rotate(-90 55 55)"
        />
      </svg>
      <span>
        {label}
        <b>{value == null ? '—' : `${Math.round(v)}%`}</b>
      </span>
    </div>
  )
}

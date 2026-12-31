// JARVIS Voice HUD: talk and see only what matters. What JARVIS hears (live words and your real microphone level), what
// it answers, what it asks you, what it heard but left alone, and a few things worth saying next. Everything here can
// be done by voice as well; commands go through the same Console as on every other tab.
import {
  AudioLines,
  Check,
  Ear,
  EarOff,
  HelpCircle,
  Maximize2,
  Mic,
  MicOff,
  Moon,
  OctagonX,
  Send,
  Settings2,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useMicSignal } from './LiveWave'
import { sensitivityOf, vadStep } from './listenSettings'
import { nextIdeas } from './understand'
import './voiceInterface.css'

const BARS = 32
const NOISY = [14, 9] // background level that counts as a loud room, and the one that ends it

/** One word for what JARVIS is doing right now, in the order that matters to the user. */
export function voiceState({ speaking, pushing, listening, busy, phase }) {
  if (speaking) return 'speaking'
  if (pushing) return 'listening'
  // the open microphone keeps listening while JARVIS works, so working comes first
  if (busy || phase === 'processing' || phase === 'executing' || phase === 'thinking') return 'thinking'
  return listening ? 'listening' : 'standby'
}

const LANGS = [
  ['auto', 'English (automatic)'],
  ['en-IN', 'English (India)'],
  ['en-US', 'English (US)'],
  ['en-GB', 'English (UK)'],
  ['hi-IN', 'हिन्दी'],
]

function stateText(state, s, prefs) {
  if (state === 'speaking') return prefs.interrupt === false ? 'Speaking' : 'Speaking. Just talk to interrupt'
  if (state === 'thinking') return s.queued ? `Working, ${s.queued} waiting` : 'Working on it'
  if (s.blocked) return 'I cannot hear you'
  if (s.supported === false) return 'This browser cannot listen'
  if (state === 'standby') return 'Microphone off'
  if (s.pushing) return 'Go ahead, I am listening'
  return s.wakeNeeded ? `Asleep. Say “${s.wakeWord || 'Hey Jarvis'}”` : 'Listening. Just speak'
}

export function VoiceInterface({
  jv,
  prefs,
  updatePrefs,
  status,
  phase,
  transcript,
  bridge,
  greeting,
  pending,
  onYes,
  onNo,
  onStop,
  onClear,
  onHelp,
  onSettings,
}) {
  const [text, setText] = useState('')
  const [noisy, setNoisy] = useState(false)
  const rootRef = useRef(null)
  const orbRef = useRef(null)
  const barsRef = useRef([])
  const logRef = useRef(null)
  const state = voiceState({ ...status, speaking: jv.speaking, phase })
  const { micRef } = useMicSignal(status.listening && !status.blocked)
  const speakingRef = useRef(false)
  speakingRef.current = jv.speaking
  const factor = useRef(2.6)
  factor.current = sensitivityOf(prefs).vad

  // the core and the bars follow real sound: your voice while you talk, the reply while JARVIS talks, else flat
  useEffect(() => {
    let raf = 0
    let vad = { floor: null, speech: false }
    let loud = false
    let hearing = false
    const freq = new Uint8Array(512)
    const wave = new Uint8Array(1024)
    const tick = () => {
      const speaking = speakingRef.current
      const an = speaking ? jv.analyser?.() : micRef.current?.an
      let level = 0
      if (an) {
        an.getByteFrequencyData(freq)
        an.getByteTimeDomainData(wave)
        let sum = 0
        for (const v of wave) sum += (v - 128) ** 2
        const lvl = Math.min(100, (Math.sqrt(sum / wave.length) / 128) * 400)
        level = Math.min(1, lvl / 45)
        if (!speaking) {
          vad = vadStep(vad, lvl, factor.current)
          const now = loud ? vad.floor > NOISY[1] : vad.floor > NOISY[0]
          if (now !== loud) {
            loud = now
            setNoisy(now)
          }
        }
      }
      const speech = Boolean(an) && !speaking && vad.speech
      if (speech !== hearing) {
        hearing = speech
        rootRef.current?.classList.toggle('hearing', speech)
      }
      orbRef.current?.style.setProperty('--lvl', level.toFixed(3))
      barsRef.current.forEach((el, i) => {
        if (el) el.style.transform = `scaleY(${an ? (0.06 + (freq[2 + i * 3] / 255) * 0.94).toFixed(3) : 0.06})`
      })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [jv, micRef])

  // in a loud room JARVIS acts only on clear orders, questions and its name
  useEffect(() => {
    const b = bridge.current
    b.setNoisy?.(noisy)
    return () => b.setNoisy?.(false)
  }, [noisy, bridge])

  useEffect(() => {
    logRef.current?.scrollTo?.({ top: logRef.current.scrollHeight, behavior: 'smooth' })
  }, [transcript.length])

  const say = (q) => bridge.current.send?.(q)
  const talk = () => {
    if (jv.speaking) jv.stop()
    bridge.current.listen?.()
  }
  const send = (e) => {
    e.preventDefault()
    const q = text.trim()
    if (!q) return
    say(q)
    setText('')
  }
  const toggleMute = () => {
    if (!prefs.muted) jv.stop()
    updatePrefs({ muted: !prefs.muted })
  }
  const fullScreen = () =>
    document.fullscreenElement ? document.exitFullscreen() : rootRef.current?.requestFullscreen?.().catch(() => {})

  const last = transcript.at(-1)
  const lastSaid = last && (last.error ? `That did not work: ${last.error}` : last.r?.reply)
  const micOn = status.handsFree && !status.blocked
  return (
    <div className={`vi vi-${state} ${micOn ? '' : 'mic-off'} ${status.wakeNeeded ? 'asleep' : ''}`} ref={rootRef}>
      <section className="vi-stage" aria-label="Voice HUD">
        <header className="vi-top">
          <h2>Voice HUD</h2>
          <button type="button" className="vi-icon" onClick={fullScreen} aria-label="Full screen">
            <Maximize2 size={16} />
          </button>
        </header>

        <button
          ref={orbRef}
          className="vi-orb"
          onClick={talk}
          aria-label={status.pushing ? 'Listening' : 'Tap to talk'}
          title={jv.speaking ? 'Tap to interrupt and talk' : 'Tap to talk'}
        >
          <svg viewBox="-200 -200 400 400" aria-hidden>
            <circle r="190" className="vi-dot" />
            <g className="vi-spin">
              {Array.from({ length: 6 }, (_, i) => (
                <path key={i} d="M0 -172A172 172 0 0 1 120 -123" transform={`rotate(${i * 60})`} className="vi-arc" />
              ))}
            </g>
            <circle r="146" className="vi-line" />
          </svg>
          <span className="vi-core">{micOn ? <Mic size={34} /> : <MicOff size={34} />}</span>
        </button>
        <div className="vi-bars" aria-hidden>
          {Array.from({ length: BARS }, (_, i) => (
            <i key={i} ref={(el) => (barsRef.current[i] = el)} />
          ))}
        </div>
        <div className="vi-state" role="status">
          <i /> {stateText(state, status, prefs)}
        </div>

        <div className="vi-caption" aria-live="polite">
          {status.interim ? (
            <p className="live">{status.interim}</p>
          ) : status.waitingFor ? (
            <p className="live">
              {status.waitingFor} <em>… go on</em>
            </p>
          ) : last ? (
            <>
              <small>{last.q}</small>
              <p>{lastSaid}</p>
            </>
          ) : greeting ? (
            <p>{greeting.text}</p>
          ) : (
            <p>What would you like me to do?</p>
          )}
        </div>
        {greeting?.waitingForSound && !prefs.muted && (
          <p className="vi-note">
            <Volume2 size={14} aria-hidden="true" /> The browser keeps a new page silent. Click anywhere to hear me.
          </p>
        )}
        {status.blocked && (
          <p className="vi-note bad" role="alert">
            {status.blocked}
            <button type="button" onClick={talk}>
              Try again
            </button>
          </p>
        )}
        {noisy && micOn && (
          <p className="vi-note">
            <AudioLines size={14} aria-hidden="true" /> It is loud here. Start with “Jarvis” and I will catch it.
          </p>
        )}
        {pending && (
          <div className="vi-ask" role="alertdialog" aria-label="JARVIS asks">
            <p>{pending.label}</p>
            <button type="button" className="yes" onClick={onYes}>
              <Check size={15} aria-hidden="true" /> Yes
            </button>
            <button type="button" onClick={onNo}>
              <X size={15} aria-hidden="true" /> No
            </button>
          </div>
        )}
        {status.ignored && !pending && (
          <div className="vi-ask soft">
            <p>
              I heard “{status.ignored}”.{' '}
              {status.wakeNeeded ? 'I am asleep, so I left it.' : 'I was not sure it was for me.'}
            </p>
            <button type="button" className="yes" onClick={() => bridge.current.sendIgnored?.()}>
              Do it
            </button>
            <button type="button" onClick={() => bridge.current.dropIgnored?.()} aria-label="Leave it">
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="vi-ideas" role="group" aria-label="You can say">
          {nextIdeas(last).map((q) => (
            <button key={q} type="button" onClick={() => say(q)}>
              {q}
            </button>
          ))}
        </div>

        <div className="vi-bar" role="toolbar" aria-label="Voice controls">
          <button
            type="button"
            className={micOn ? 'on' : ''}
            aria-pressed={micOn}
            onClick={() => (status.blocked ? talk() : bridge.current.setHandsFree?.(!status.handsFree))}
          >
            {micOn ? <Ear size={16} aria-hidden="true" /> : <EarOff size={16} aria-hidden="true" />}
            {micOn ? 'Mic on' : 'Mic off'}
          </button>
          <button
            type="button"
            className={status.wakeNeeded ? 'on' : ''}
            aria-pressed={Boolean(status.wakeNeeded)}
            onClick={() => bridge.current.setWakeNeeded?.(!status.wakeNeeded)}
            title="Asleep, JARVIS acts only on sentences that start with its name"
          >
            <Moon size={16} aria-hidden="true" /> {status.wakeNeeded ? 'Asleep' : 'Sleep'}
          </button>
          <button type="button" className={prefs.muted ? '' : 'on'} aria-pressed={!prefs.muted} onClick={toggleMute}>
            {prefs.muted ? <VolumeX size={16} aria-hidden="true" /> : <Volume2 size={16} aria-hidden="true" />}
            {prefs.muted ? 'Voice off' : 'Voice on'}
          </button>
          {(jv.speaking || state === 'thinking') && (
            <button type="button" className="stop" onClick={jv.speaking ? jv.stop : onStop}>
              <OctagonX size={16} aria-hidden="true" /> {jv.speaking ? 'Interrupt' : 'Stop'}
            </button>
          )}
          <select
            value={prefs.lang || 'auto'}
            onChange={(e) => updatePrefs({ lang: e.target.value })}
            aria-label="Language I listen in"
          >
            {LANGS.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          <button type="button" onClick={onHelp}>
            <HelpCircle size={16} aria-hidden="true" /> Commands
          </button>
          <button type="button" className="vi-icon" onClick={onSettings} aria-label="Voice settings">
            <Settings2 size={16} />
          </button>
        </div>
      </section>

      <aside className="vi-side">
        <div className="vi-log">
          <h3>
            Conversation
            {transcript.length > 0 && (
              <button type="button" className="vi-icon" onClick={onClear} aria-label="Clear the conversation">
                <Trash2 size={15} />
              </button>
            )}
          </h3>
          <div className="vi-turns" ref={logRef}>
            {transcript.length === 0 ? (
              <p className="vi-hint">Speak, or type below. What you say and what I answer appears here.</p>
            ) : (
              transcript.map((x, i) => <Turn key={`${x.at}-${i}`} x={x} />)
            )}
          </div>
        </div>
        <form className="vi-type" onSubmit={send}>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Type instead…"
            aria-label="Type a command to JARVIS"
          />
          <button type="submit" aria-label="Send" disabled={!text.trim()}>
            <Send size={15} />
          </button>
        </form>
      </aside>
    </div>
  )
}

/** One question and its answer, with the files, tasks or sources that came with it. */
function Turn({ x }) {
  const sources = (x.r?.sources || []).filter((s) => /^https?:/.test(s.url || '')).slice(0, 4)
  return (
    <div className="vi-turn">
      {x.q && <p className="you">{x.q}</p>}
      <div className={`me ${x.error ? 'err' : ''}`}>
        <p>{x.error || x.r?.reply}</p>
        {x.r?.tasks?.length > 0 && (
          <ul>
            {x.r.tasks.map((t, i) => (
              <li key={i}>
                <b>{t.text}</b> {t.reply}
              </li>
            ))}
          </ul>
        )}
        {x.r?.files?.length > 0 && (
          <ul className="files">
            {x.r.files.map((f, i) => (
              <li key={i}>
                <span>{f.name}</span> <em>{f.meta}</em>
              </li>
            ))}
          </ul>
        )}
        {sources.length > 0 && (
          <p className="src">
            {sources.map((s) => (
              <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer">
                {s.title || new URL(s.url).hostname}
              </a>
            ))}
          </p>
        )}
      </div>
    </div>
  )
}

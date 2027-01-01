// The left side of ALTRON: the owner's photo exactly as given, the live line (voice, state, microphone), what the
// camera sees, the steps running on this PC and the state of every system.
import { Check, ChevronDown, CircleAlert, Loader2, Mic, MicOff, RefreshCw, Square, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { friendly, joinList, peopleCount, phrase } from '../../lib/vision/scene'
import { EyesCanvas } from '../jarvis/Eyes'

const MOOD = {
  smiling: 'smiling',
  surprised: 'surprised',
  sad: 'a little sad',
  tense: 'focused or tense',
  neutral: 'calm',
}

/** The owner's picture, whole and unchanged; on the red page the live voice runs inside the pictured monitor. */
export function Portrait({ red, state, activity, booted, jv }) {
  return red ? (
    <div className="al-pc">
      <img
        src="/images/altron-desk.webp"
        srcSet="/images/altron-desk-480.webp 480w, /images/altron-desk.webp 800w"
        sizes="(max-width: 1000px) 92vw, 600px"
        alt="A person at a desk working with ALTRON on the computer"
        width="800"
        height="800"
      />
      {/* the live ALTRON screen, placed inside the pictured monitor */}
      <div className="al-monitor" aria-hidden />
      <div className="al-pc-screen" aria-hidden>
        <Wave jv={jv} active={state !== 'online'} />
        <div>
          <b>ALTRON</b>
          <span>{activity || (state === 'online' ? (booted ? 'ONLINE' : 'BOOTING') : state.toUpperCase())}</span>
        </div>
      </div>
    </div>
  ) : (
    <img
      className="al-photo"
      src="/images/altron-owner.webp"
      srcSet="/images/altron-owner-800.webp 800w, /images/altron-owner.webp 1402w"
      sizes="(max-width: 1000px) 96vw, 640px"
      alt="The owner of ALTRON at a desk with three monitors, a robot and a Happy New Year 2027 wall"
      width="1402"
      height="1122"
    />
  )
}

/** The live line on every page: talk or stop, what ALTRON is doing, the sound of its voice, and hands-free. */
export function TalkBar({ state, phase, activity, ended, booted, jv, voice, always, setAlways, onStop }) {
  const word = activity || (phase[0] !== 'idle' && ended) || (booted ? 'Ready for command' : 'Starting')
  return (
    <div className={`al-screen al-is-${phase[0]}`} aria-live="polite">
      <button
        className={`al-talk ${voice.listening ? 'on' : ''}`}
        onClick={() => (state === 'speaking' ? onStop() : voice.listening ? voice.stopListening() : voice.listenOnce())}
        disabled={!voice.sttSupported && state !== 'speaking'}
        aria-label={state === 'speaking' ? 'Stop speaking' : voice.listening ? 'Stop the microphone' : 'Talk to ALTRON'}
      >
        {state === 'speaking' ? <Square size={18} /> : voice.listening ? <MicOff size={20} /> : <Mic size={20} />}
      </button>
      <div className="al-screen-text">
        <b>{phase[1]}</b>
        <span title={word}>{word}</span>
      </div>
      <Wave jv={jv} active={state !== 'online'} />
      <button
        className="al-always"
        role="switch"
        aria-checked={always}
        disabled={!voice.sttSupported}
        onClick={() => setAlways(!always)}
        title={voice.sttSupported ? 'Say “Altron” and your request, any time' : 'Voice input needs Chrome or Edge'}
      >
        Always listen
      </button>
    </div>
  )
}

/** The camera, small, while another tab is open. */
export function Sight({ eyes, onOpen }) {
  const { ui } = eyes
  if (!['live', 'paused'].includes(ui.status)) return null
  const people = peopleCount({ objects: ui.objects || [], poses: ui.poses })
  const things = [...new Set((ui.objects || []).filter((o) => o.label !== 'person').map((o) => friendly(o.label)))]
  const mood = ui.faces?.length === 1 ? MOOD[ui.faces[0].expression] : ''
  return (
    <div className="al-sight">
      <button onClick={onOpen} aria-label="Open the eyes">
        <EyesCanvas eyes={eyes} height="100%" />
      </button>
      <div>
        <b>I see {people ? phrase('person', people) : 'nobody'}</b>
        {mood && <span>You look {mood}</span>}
        <span>{things.length ? joinList(things.slice(0, 4)) : 'No objects I know yet'}</span>
        <button onClick={eyes.stop}>
          <X size={14} /> Close
        </button>
      </div>
    </div>
  )
}

/** Steps on this PC: Pilot's, or those of a plain order. */
export function Doing({ title, steps, running, onClose }) {
  if (!steps?.length) return null
  return (
    <div className="al-doing">
      <header>
        <b>{title}</b>
        {!running && (
          <button onClick={onClose} aria-label="Close the steps">
            <X size={16} />
          </button>
        )}
      </header>
      <ol aria-live="polite">
        {steps.slice(-6).map((s, i) => (
          <li key={`${i}${s.text}`} className={s.was ? 'done' : s.state}>
            {s.was || s.state === 'done' ? (
              <Check size={15} />
            ) : ['look', 'think', 'act', 'now'].includes(s.state) ? (
              <Loader2 size={15} className="al-spin" />
            ) : (
              <CircleAlert size={15} />
            )}
            <span>{s.text}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

/** What still needs you comes first, with its button; everything that works is one short line. */
export function Systems({ checks, booted, fixes, onAgain, red }) {
  const [open, setOpen] = useState(false)
  const ready = checks.filter((c) => c.state === 'ok')
  const rest = red ? checks : checks.filter((c) => c.state !== 'ok') // the red page shows every system as a card
  return (
    <div className="al-systems">
      <header>
        <b>{booted ? `${ready.length} of ${checks.length} systems ready` : 'Checking the systems…'}</b>
        <button onClick={onAgain} disabled={!booted}>
          <RefreshCw size={14} /> Check again
        </button>
      </header>
      {rest.length > 0 && (
        <ul className="al-checks" aria-label={red ? 'System checks' : 'Needs attention'}>
          {rest.map((c) => (
            <li key={c.id} className={c.state}>
              {c.state === 'run' ? (
                <Loader2 size={18} className="al-spin" />
              ) : c.state === 'ok' ? (
                <Check size={18} />
              ) : (
                <CircleAlert size={18} />
              )}
              <b>{c.label}</b>
              <span>{c.detail || 'checking'}</span>
              {c.state !== 'run' && c.state !== 'ok' && fixes[c.id]}
            </li>
          ))}
        </ul>
      )}
      {!red && ready.length > 0 && (
        <button className="al-ready" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Check size={16} />
          <span>{joinList(ready.map((c) => c.label))}</span>
          <ChevronDown size={16} />
        </button>
      )}
      {!red && open && (
        <dl>
          {ready.map((c) => (
            <div key={c.id}>
              <dt>{c.label}</dt>
              <dd>{c.detail}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

/** Bars that follow the real sound of the voice; flat and calm when idle. */
function Wave({ jv, active }) {
  const bars = useRef([])
  const activeRef = useRef(active)
  activeRef.current = active
  useEffect(() => {
    let raf = 0
    let t = 0
    let idle = false
    const buf = new Uint8Array(256)
    const tick = () => {
      raf = requestAnimationFrame(tick)
      if (!activeRef.current && idle) return // nothing moves: no work
      idle = !activeRef.current
      t += 0.05
      const an = jv.speaking ? jv.analyser() : null
      if (an) an.getByteFrequencyData(buf)
      const n = bars.current.length
      bars.current.forEach((el, i) => {
        if (!el) return
        const v = an ? buf[Math.floor((i / n) * 96)] / 255 : idle ? 0.05 : 0.4 * (0.5 + 0.5 * Math.sin(t * 3 + i * 0.5))
        el.style.transform = `scaleY(${(0.08 + v * 0.92).toFixed(3)})`
      })
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [jv])
  return (
    <div className="al-wave" aria-hidden>
      {Array.from({ length: 28 }, (_, i) => (
        <i key={i} ref={(el) => (bars.current[i] = el)} />
      ))}
    </div>
  )
}

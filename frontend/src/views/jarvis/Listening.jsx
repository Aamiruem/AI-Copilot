// JARVIS listening controls: sensitivity (incl. pin-drop mode), noise cancellation, interruption, wake-word matching,
// and a microphone check with a live speech detector (adaptive noise floor), so you can see what JARVIS would hear.
import { Ear, Mic } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { SENSITIVITY, micConstraints, sensitivityOf, vadStep } from './listenSettings'

export function MicCheck({ prefs }) {
  const [level, setLevel] = useState(0)
  const [speech, setSpeech] = useState(false)
  const [state, setState] = useState('')
  const stop = useRef(null)
  useEffect(() => () => stop.current?.(), [])
  const run = async () => {
    stop.current?.()
    try {
      const stream = await navigator.mediaDevices.getUserMedia(micConstraints(prefs))
      const ctx = new (window.AudioContext || window.webkitAudioContext)()
      const an = ctx.createAnalyser()
      an.fftSize = 512
      ctx.createMediaStreamSource(stream).connect(an)
      const buf = new Uint8Array(an.fftSize)
      const track = stream.getAudioTracks()[0]
      const factor = sensitivityOf(prefs).vad
      setState(
        `Listening on “${track.label || 'microphone'}”${prefs?.noise_cancel === false ? '' : ' with noise suppression'}, ${sensitivityOf(prefs).label} sensitivity — speak softly to test…`,
      )
      let raf = 0
      let vad = { floor: null, speech: false }
      let heard = 0
      const tick = () => {
        an.getByteTimeDomainData(buf)
        let sum = 0
        for (const v of buf) sum += (v - 128) ** 2
        const rms = Math.sqrt(sum / buf.length) // 0..128
        const lvl = Math.min(100, Math.round((rms / 128) * 400))
        vad = vadStep(vad, lvl, factor)
        if (vad.speech) heard++
        setLevel(lvl)
        setSpeech(vad.speech)
        raf = requestAnimationFrame(tick)
      }
      tick()
      const end = () => {
        cancelAnimationFrame(raf)
        stream.getTracks().forEach((x) => x.stop())
        ctx.close().catch(() => {})
        setLevel(0)
        setSpeech(false)
        stop.current = null
        return heard
      }
      stop.current = end
      setTimeout(() => {
        if (stop.current === end) {
          const n = end()
          setState(
            n > 20
              ? 'Microphone check finished: speech was detected.'
              : 'Microphone check finished: no speech detected. Try High or Pin-drop sensitivity, or raise the system microphone level.',
          )
        }
      }, 10000)
    } catch (e) {
      setState(
        e?.name === 'NotAllowedError'
          ? 'Microphone permission was denied — allow it in the browser’s site settings.'
          : `No microphone available (${e?.name || e}).`,
      )
    }
  }
  return (
    <div className="jv-miccheck">
      <button className="jv-btn sm" onClick={run}>
        <Mic size={14} /> Microphone check
      </button>
      <div className="jv-meter" aria-label={`Microphone level ${level}%`}>
        <span style={{ width: `${level}%` }} />
      </div>
      <span className={`jv-vad ${speech ? 'on' : ''}`} role="status">
        {speech ? 'Speech detected' : 'Quiet'}
      </span>
      {state && <div className="jv-small jv-dim">{state}</div>}
    </div>
  )
}

export function ListeningPanel({ prefs, updatePrefs, name = 'JARVIS' }) {
  const sens = prefs.sensitivity || 'normal'
  const seg = (label, key, options, value) => (
    <div className="f">
      {label}
      <div className="jv-seg" role="radiogroup" aria-label={label}>
        {options.map(([id, text]) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={value === id}
            className={value === id ? 'on' : ''}
            onClick={() => updatePrefs({ [key]: id })}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  )
  return (
    <div className="jv-listen">
      <h4>
        <Ear size={14} /> Listening
      </h4>
      {seg(
        'Microphone sensitivity',
        'sensitivity',
        Object.entries(SENSITIVITY).map(([id, s]) => [id, s.label]),
        sens,
      )}
      <p className="jv-small jv-dim">{SENSITIVITY[sens]?.about}</p>
      {seg(
        'Wake-word sensitivity',
        'wake_match',
        [
          ['similar', 'Forgiving'],
          ['exact', 'Exact name only'],
        ],
        prefs.wake_match || 'similar',
      )}
      <label className="jv-row jv-small">
        <input
          type="checkbox"
          checked={prefs.noise_cancel !== false}
          onChange={(e) => updatePrefs({ noise_cancel: e.target.checked })}
          style={{ width: 'auto' }}
        />{' '}
        Noise cancellation and echo cancellation on the microphone
      </label>
      <label className="jv-row jv-small">
        <input
          type="checkbox"
          checked={prefs.interrupt !== false}
          onChange={(e) => updatePrefs({ interrupt: e.target.checked })}
          style={{ width: 'auto' }}
        />{' '}
        Interrupt {name} when I start speaking
      </label>
      <MicCheck prefs={prefs} />
      <p className="jv-small jv-dim">
        When the recogniser is unsure what it heard, {name} asks “Did you say …?” instead of guessing. Speech
        recognition runs in the browser with its own audio processing, so for very quiet rooms also raise the system
        microphone level. Nothing is recorded unless you turn listening on.
      </p>
    </div>
  )
}

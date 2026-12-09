// JARVIS Voice Command Center: live status, waveform, volume / boost / clarity, five voice personalities,
// language, speed, pitch, wake word, speaker selection, microphone check, test, interrupt and mute.
// Every control changes the real audio chain in lib/jarvisVoice.js and is saved to the server.
import { AlertTriangle, AudioLines, Mic, Play, Speaker, Square, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'

export const DEFAULT_VOICE = {
  engine: 'neural',
  persona: 'professional',
  lang: 'auto',
  volume: 100,
  boost: 'loud',
  clarity: true,
  rate: 0,
  pitch: 0,
  wake_word: 'jarvis',
  muted: false,
}
const FALLBACK_PERSONAS = [
  { id: 'professional', label: 'JARVIS Professional', about: 'Sophisticated British delivery, measured and precise.' },
  { id: 'deep', label: 'JARVIS Deep', about: 'Deep, powerful male voice with weight in every word.' },
  { id: 'natural', label: 'JARVIS Natural', about: 'Friendly Indian-English voice, reads Hinglish naturally.' },
  { id: 'command', label: 'JARVIS Command', about: 'Authoritative and confident — briefings and alerts.' },
  { id: 'calm', label: 'JARVIS Calm', about: 'Relaxed and reassuring, a slower pace.' },
  { id: 'friendly', label: 'Friendly assistant', about: 'Warm, conversational Indian-English female voice.' },
  { id: 'energetic', label: 'Energetic creator', about: 'Upbeat and punchy, made for Shorts and Reels.' },
  { id: 'executive', label: 'Corporate executive', about: 'Poised British female voice for reports and briefings.' },
  { id: 'instructor', label: 'Educational instructor', about: 'Clear and patient, paced for learning.' },
  { id: 'news', label: 'News presenter', about: 'Crisp, confident headline delivery.' },
]
const SAMPLES = {
  professional: 'Good evening, sir. All systems are online and running at full capacity. How may I assist you?',
  deep: 'JARVIS online. Every system is armed and ready. Tell me what you need.',
  natural: "Hey! I'm here and ready to help. Aaj kya plan hai? Let's get it done together.",
  command: 'Attention. Three tasks are pending and one needs your approval. Shall I proceed?',
  calm: "Take your time. I've organised everything for you, and nothing needs your attention right now.",
  friendly: 'Hi! Your content is coming along nicely. Want me to start the next video while you grab a chai?',
  energetic: "Let's go! Research is done, the script is ready, and your Short is rendering right now.",
  executive: 'Here is your summary: two packages are ready for approval, and publishing is on schedule.',
  instructor: "Let's take this step by step. First we research the topic, then we write a clear script.",
  news: 'Good evening. Today in AI: new open models, faster agents, and what it means for creators.',
}
const HINDI_SAMPLE = 'नमस्ते सर। सभी सिस्टम ऑनलाइन हैं। मैं आपकी क्या सहायता कर सकता हूँ?'

/** Live waveform of what JARVIS is saying (real analyser data for the neural voice). */
export function Waveform({ jv, height = 70 }) {
  const ref = useRef(null)
  const speakingRef = useRef(jv.speaking)
  speakingRef.current = jv.speaking
  useEffect(() => {
    const cv = ref.current
    if (!cv) return undefined
    const g = cv.getContext('2d')
    let raf = 0
    let t = 0
    const buf = new Uint8Array(1024)
    const draw = () => {
      const w = (cv.width = cv.clientWidth * devicePixelRatio)
      const h = (cv.height = height * devicePixelRatio)
      g.clearRect(0, 0, w, h)
      const an = jv.analyser()
      const live = speakingRef.current
      g.lineWidth = 2 * devicePixelRatio
      g.strokeStyle = live ? '#3fd0ff' : 'rgba(63,208,255,.35)'
      g.shadowColor = '#3fd0ff'
      g.shadowBlur = live ? 12 : 0
      g.beginPath()
      if (an && live) {
        an.getByteTimeDomainData(buf)
        const n = an.fftSize
        for (let i = 0; i < n; i++) {
          const x = (i / (n - 1)) * w
          const y = h / 2 + ((buf[i] - 128) / 128) * (h / 2) * 0.95
          i ? g.lineTo(x, y) : g.moveTo(x, y)
        }
      } else {
        t += live ? 0.18 : 0.03
        const amp = live ? h * 0.28 : h * 0.04 // browser voice: audio is not observable, show activity only
        for (let x = 0; x <= w; x += 4) {
          const y = h / 2 + Math.sin(x / (22 * devicePixelRatio) + t) * amp * Math.sin((x / w) * Math.PI)
          x ? g.lineTo(x, y) : g.moveTo(x, y)
        }
      }
      g.stroke()
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [jv, height])
  return <canvas ref={ref} className="jv-wave" style={{ height }} aria-hidden="true" />
}

function Stat({ label, on, text, warn }) {
  return (
    <div className={`jv-stat ${on ? 'on' : ''} ${warn ? 'warn' : ''}`}>
      <i />
      <div>
        <small>{label}</small>
        <b>{text}</b>
      </div>
    </div>
  )
}

function MicCheck() {
  const [level, setLevel] = useState(0)
  const [state, setState] = useState('')
  const stop = useRef(null)
  useEffect(() => () => stop.current?.(), [])
  const run = async () => {
    stop.current?.()
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { noiseSuppression: true, echoCancellation: true, autoGainControl: true },
      })
      const ctx = new (window.AudioContext || window.webkitAudioContext)()
      const an = ctx.createAnalyser()
      an.fftSize = 512
      ctx.createMediaStreamSource(stream).connect(an)
      const buf = new Uint8Array(an.fftSize)
      const track = stream.getAudioTracks()[0]
      setState(`Listening on “${track.label || 'microphone'}” with noise suppression — speak now…`)
      let raf = 0
      const tick = () => {
        an.getByteTimeDomainData(buf)
        let peak = 0
        for (const v of buf) peak = Math.max(peak, Math.abs(v - 128))
        setLevel(Math.min(100, Math.round((peak / 128) * 140)))
        raf = requestAnimationFrame(tick)
      }
      tick()
      const end = () => {
        cancelAnimationFrame(raf)
        stream.getTracks().forEach((x) => x.stop())
        void ctx.close()
        setLevel(0)
        stop.current = null
      }
      stop.current = end
      setTimeout(() => {
        if (stop.current === end) {
          end()
          setState('Microphone check finished.')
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
      {state && <div className="jv-small jv-dim">{state}</div>}
    </div>
  )
}

export function VoiceCenter({ jv, prefs, updatePrefs, status }) {
  const [meta, setMeta] = useState(null)
  const [mic, setMic] = useState('unknown')
  const [speakers, setSpeakers] = useState([])
  useEffect(() => {
    api('/api/jarvis/voices')
      .then(setMeta)
      .catch(() => setMeta({ neural_available: false, personas: FALLBACK_PERSONAS, languages: [] }))
    navigator.permissions
      ?.query({ name: 'microphone' })
      .then((p) => {
        setMic(p.state)
        p.onchange = () => setMic(p.state)
      })
      .catch(() => {})
  }, [])
  const loadSpeakers = () =>
    navigator.mediaDevices
      ?.enumerateDevices()
      .then((d) => setSpeakers(d.filter((x) => x.kind === 'audiooutput')))
      .catch(() => {})
  useEffect(() => {
    if (jv.canPickSpeaker) void loadSpeakers()
  }, [jv.canPickSpeaker])

  const personas = meta?.personas?.length ? meta.personas : FALLBACK_PERSONAS
  const languages = meta?.languages?.length
    ? meta.languages
    : [
        { id: 'auto', label: 'Auto' },
        { id: 'en-IN', label: 'English — Indian accent' },
        { id: 'hi-IN', label: 'Hindi' },
      ]
  const sample = (persona = prefs.persona) => (prefs.lang === 'hi-IN' ? HINDI_SAMPLE : SAMPLES[persona])
  const test = (persona) => {
    jv.unlock()
    void jv.speak(sample(persona))
  }
  const neuralOff = meta && !meta.neural_available
  return (
    <div className="jv-vc">
      <section className="jv-panel">
        <div className="jv-ph">
          <AudioLines size={15} className="jv-dim" />
          <h3>Voice command center</h3>
          <span className="sp" />
          <button className="jv-btn primary" onClick={() => test()}>
            <Play size={14} /> Test voice
          </button>
          <button className="jv-btn" onClick={jv.stop} disabled={!jv.speaking}>
            <Square size={14} /> Interrupt
          </button>
          <button
            className={`jv-btn ${prefs.muted ? 'on' : ''}`}
            onClick={() => (prefs.muted ? updatePrefs({ muted: false }) : (jv.stop(), updatePrefs({ muted: true })))}
          >
            {prefs.muted ? <VolumeX size={14} /> : <Volume2 size={14} />} {prefs.muted ? 'Muted' : 'Mute'}
          </button>
        </div>
        <div className="jv-stats">
          <Stat
            label="Microphone"
            on={mic === 'granted'}
            warn={mic === 'denied'}
            text={{ granted: 'allowed', denied: 'blocked', prompt: 'will ask' }[mic] || 'unknown'}
          />
          <Stat
            label="Listening"
            on={status.listening}
            text={status.listening ? (status.handsFree ? 'hands-free' : 'yes') : 'no'}
          />
          <Stat label="Processing" on={status.busy} text={status.busy ? 'thinking…' : 'idle'} />
          <Stat label="Speaking" on={jv.speaking} text={jv.speaking ? 'speaking' : prefs.muted ? 'muted' : 'ready'} />
          <Stat
            label="Voice engine"
            on={!neuralOff}
            warn={neuralOff && prefs.engine === 'neural'}
            text={
              prefs.engine === 'browser'
                ? 'browser (on-device)'
                : neuralOff
                  ? 'neural unavailable → browser'
                  : `neural${jv.engineUsed === 'browser' ? ' (fallback active)' : ''}`
            }
          />
        </div>
        <Waveform jv={jv} height={84} />
        {jv.notice && (
          <div className="jv-small" style={{ color: 'var(--jv-amber)' }}>
            {jv.notice}
          </div>
        )}
      </section>

      <div className="jv-grid">
        <section className="jv-panel">
          <div className="jv-ph">
            <Volume2 size={15} className="jv-dim" />
            <h3>Loudness &amp; clarity</h3>
          </div>
          <div className="jv-form">
            <label className="f">
              Master volume — {prefs.volume}%
              <input
                type="range"
                min="0"
                max="100"
                value={prefs.volume}
                onChange={(e) => updatePrefs({ volume: Number(e.target.value) })}
              />
            </label>
            <div className="f">
              Loudness boost
              <div className="jv-seg" role="radiogroup" aria-label="Loudness boost">
                {[
                  ['normal', 'Normal', '1×'],
                  ['loud', 'Loud', '1.8×'],
                  ['max', 'Max', '2.8×'],
                ].map(([id, label, x]) => (
                  <button
                    key={id}
                    role="radio"
                    aria-checked={prefs.boost === id}
                    className={prefs.boost === id ? 'on' : ''}
                    onClick={() => updatePrefs({ boost: id })}
                  >
                    {label} <small>{x}</small>
                  </button>
                ))}
              </div>
            </div>
            {prefs.boost === 'max' && (
              <div className="jv-small" style={{ color: 'var(--jv-amber)' }}>
                <AlertTriangle size={12} /> Max is very loud. With headphones, lower the device volume first — a limiter
                prevents distortion, not hearing damage.
              </div>
            )}
            <label className="jv-row jv-small">
              <input
                type="checkbox"
                checked={prefs.clarity}
                onChange={(e) => updatePrefs({ clarity: e.target.checked })}
                style={{ width: 'auto' }}
              />{' '}
              Speech clarity enhancement (cuts rumble, lifts consonants)
            </label>
            <p className="jv-small jv-dim">
              Every sentence is loudness-normalised, compressed and passed through a limiter, so the voice is loud, even
              and never clips. Boost and clarity apply to the neural voice; the browser voice is capped at 100% by the
              browser.
            </p>
            {jv.canPickSpeaker && (
              <label className="f">
                <span>
                  <Speaker size={12} /> Output device (headphones, speakers, Bluetooth)
                </span>
                <select value={jv.sinkId} onChange={(e) => jv.setSinkId(e.target.value)} onFocus={loadSpeakers}>
                  <option value="">System default</option>
                  {speakers
                    .filter((d) => d.deviceId && d.deviceId !== 'default')
                    .map((d, i) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || `Speaker ${i + 1}`}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <MicCheck />
            <p className="jv-small jv-dim">
              Speech recognition uses the browser’s built-in engine with its own noise suppression; its microphone
              sensitivity cannot be changed from a web page — use the system microphone level.
            </p>
          </div>
        </section>

        <section className="jv-panel">
          <div className="jv-ph">
            <AudioLines size={15} className="jv-dim" />
            <h3>Voice &amp; personality</h3>
          </div>
          <div className="jv-personas">
            {personas.map((p) => (
              <button
                key={p.id}
                className={`jv-persona ${prefs.persona === p.id ? 'on' : ''}`}
                onClick={() => {
                  updatePrefs({ persona: p.id })
                  jv.unlock()
                  setTimeout(() => void jv.speak(sample(p.id)), 50)
                }}
              >
                <b>{p.label}</b>
                <small>{p.about}</small>
              </button>
            ))}
          </div>
          <div className="jv-form" style={{ marginTop: 12 }}>
            <div className="jv-row">
              <label className="f" style={{ flex: 1 }}>
                Language
                <select value={prefs.lang} onChange={(e) => updatePrefs({ lang: e.target.value })}>
                  {languages.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="f" style={{ flex: 1 }}>
                Voice engine
                <select value={prefs.engine} onChange={(e) => updatePrefs({ engine: e.target.value })}>
                  <option value="neural">Neural — natural, loud (online)</option>
                  <option value="browser">Browser — on-device</option>
                </select>
              </label>
            </div>
            {prefs.engine === 'neural' && (
              <p className="jv-small jv-dim">
                The neural voice sends the text being spoken to Microsoft’s online speech service. Pick “Browser” to
                keep speech on this device.
              </p>
            )}
            <label className="f">
              Speed — {prefs.rate > 0 ? '+' : ''}
              {prefs.rate}%
              <input
                type="range"
                min="-50"
                max="50"
                step="5"
                value={prefs.rate}
                onChange={(e) => updatePrefs({ rate: Number(e.target.value) })}
              />
            </label>
            <label className="f">
              Pitch — {prefs.pitch > 0 ? '+' : ''}
              {prefs.pitch} Hz
              <input
                type="range"
                min="-20"
                max="20"
                value={prefs.pitch}
                onChange={(e) => updatePrefs({ pitch: Number(e.target.value) })}
              />
            </label>
            <label className="f">
              Wake words (comma-separated, e.g. jarvis, altron)
              <input
                key={prefs.wake_word}
                defaultValue={prefs.wake_word}
                maxLength={60}
                onBlur={(e) => {
                  const v = e.target.value
                    .replace(/[^A-Za-z ,]/g, '')
                    .replace(/\s*,\s*/g, ', ')
                    .replace(/^[ ,]+|[ ,]+$/g, '')
                    .trim()
                    .toLowerCase()
                  if (v.length >= 2 && v !== prefs.wake_word) updatePrefs({ wake_word: v })
                  else e.target.value = prefs.wake_word
                }}
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                aria-label="Wake words"
              />
            </label>
            <button
              className="jv-btn sm ghost"
              style={{ justifySelf: 'start' }}
              onClick={() => updatePrefs({ rate: 0, pitch: 0 })}
            >
              Reset speed &amp; pitch
            </button>
          </div>
        </section>
      </div>
    </div>
  )
}

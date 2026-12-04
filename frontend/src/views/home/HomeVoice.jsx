// Smart voice assistant: browser speech recognition in, JARVIS's neural male voice out (backend edge-tts with a
// browser fallback), real microphone level for voice-activity detection and the waveform, wake word, continuous
// conversation, interrupt, language, volume and speed. The microphone opens only after the user presses a button.
import { AudioLines, Hand, Mic, MicOff, Repeat, Send, Square, Volume2, Waves } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { useJarvisVoice } from '../../lib/jarvisVoice'
import { toast } from '../../lib/toast'
import { DEFAULT_VOICE } from '../jarvis/VoiceCenter'
import { Card, Pill } from './kit'
import { Orb, Waveform } from './Visual'

export const VOICE_LANGS = [
  ['auto', 'Automatic'],
  ['en-IN', 'English (India)'],
  ['en-GB', 'English (UK)'],
  ['en-US', 'English (US)'],
  ['hi-IN', 'Hindi'],
]
const PERSONAS = [
  ['professional', 'Professional (British)'],
  ['deep', 'Deep'],
  ['command', 'Command'],
  ['calm', 'Calm'],
  ['natural', 'Natural (Indian English)'],
]
const STOP_WORDS = /^(stop|cancel|be quiet|quiet|silence|shut up)\b/i
const Recognition = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null
const flag = (key, fallback) => {
  try {
    const v = localStorage.getItem(key)
    return v == null ? fallback : v === '1'
  } catch {
    return fallback
  }
}

/** Everything the voice assistant needs; the hero and the voice section share one instance. */
export function useHomeVoice() {
  const [prefs, setPrefs] = useState(DEFAULT_VOICE)
  const [neural, setNeural] = useState(null)
  const [phase, setPhase] = useState('idle') // idle | listening | thinking
  const [log, setLog] = useState([])
  const [interim, setInterim] = useState('')
  const [error, setError] = useState('')
  const [mic, setMic] = useState('off') // off | on | blocked
  const [vad, setVad] = useState(false)
  const [continuous, setContinuousState] = useState(() => flag('jh.voice.continuous', false))
  const [wake, setWakeState] = useState(() => flag('jh.voice.wake', false))
  const jv = useJarvisVoice(prefs)
  const refs = useRef({ rec: null, want: false, mic: null, prefs, wake, continuous, log: [] })
  refs.current.prefs = prefs
  refs.current.wake = wake
  refs.current.continuous = continuous
  refs.current.log = log

  useEffect(() => {
    api('/api/jarvis/settings')
      .then((s) => s?.voice && setPrefs((p) => ({ ...p, ...s.voice })))
      .catch(() => {})
    api('/api/jarvis/voices')
      .then((v) => setNeural(Boolean(v.neural_available)))
      .catch(() => setNeural(false))
  }, [])

  const saveTimer = useRef(0)
  const updatePrefs = useCallback((patch) => {
    setPrefs((p) => {
      const next = { ...p, ...patch }
      clearTimeout(saveTimer.current)
      saveTimer.current = window.setTimeout(
        () => api('/api/jarvis/settings', { method: 'PUT', json: { voice: next } }).catch((e) => toast.err(e)),
        500,
      )
      return next
    })
  }, [])

  // ------------------------------------------------------------ microphone level (VAD + waveform)
  const openMic = useCallback(async () => {
    if (refs.current.mic) return true
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      })
      const ctx = new (window.AudioContext || window.webkitAudioContext)()
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 1024
      ctx.createMediaStreamSource(stream).connect(analyser)
      const buf = new Uint8Array(analyser.fftSize)
      const m = { stream, ctx, analyser, timer: 0, speaking: false }
      m.timer = window.setInterval(() => {
        analyser.getByteTimeDomainData(buf)
        let sum = 0
        for (let i = 0; i < buf.length; i += 2) {
          const x = (buf[i] - 128) / 128
          sum += x * x
        }
        const on = Math.sqrt(sum / (buf.length / 2)) > 0.045
        if (on !== m.speaking) {
          m.speaking = on
          setVad(on)
        }
      }, 120)
      refs.current.mic = m
      setMic('on')
      return true
    } catch (e) {
      setMic(e?.name === 'NotAllowedError' ? 'blocked' : 'off')
      setError(
        e?.name === 'NotAllowedError'
          ? 'Microphone permission was refused. Allow the microphone for this site in the browser, then try again.'
          : `No microphone is available (${e?.name || 'error'}).`,
      )
      return false
    }
  }, [])
  const closeMic = useCallback(() => {
    const m = refs.current.mic
    if (!m) return
    clearInterval(m.timer)
    m.stream.getTracks().forEach((t) => t.stop())
    void m.ctx.close()
    refs.current.mic = null
    setMic('off')
    setVad(false)
  }, [])

  // ------------------------------------------------------------ ask JARVIS and speak the reply
  const listenRef = useRef(null)
  const ask = useCallback(
    async (question) => {
      const q = question.trim()
      if (!q) return
      const history = refs.current.log.slice(-8).map((m) => ({ role: m.role, content: m.text }))
      setLog((l) => [...l, { role: 'user', text: q, at: Date.now() }])
      setPhase('thinking')
      try {
        const r = await api('/api/jarvis/ask', { method: 'POST', json: { text: q, history } })
        setLog((l) => [...l, { role: 'assistant', text: r.reply, at: Date.now(), engine: r.engine }])
        setPhase('idle')
        if (!refs.current.prefs.muted) await jv.speak(r.reply, { lang: r.lang })
        if (refs.current.continuous && !refs.current.wake && refs.current.want !== 'stopped') listenRef.current?.()
      } catch (e) {
        setPhase('idle')
        setError(e.message || String(e))
      }
    },
    [jv],
  )

  const handleFinal = useCallback(
    (text) => {
      setInterim('')
      let q = text.trim()
      if (refs.current.wake) {
        const word = (refs.current.prefs.wake_word || 'jarvis').toLowerCase()
        const at = q.toLowerCase().indexOf(word)
        if (at < 0) return // not addressed to JARVIS
        q = q.slice(at + word.length).replace(/^[\s,.:;!?-]+/, '')
        if (!q) {
          void jv.speak('Yes?')
          return
        }
      }
      if (STOP_WORDS.test(q)) {
        jv.stop()
        return
      }
      if (!refs.current.wake) {
        refs.current.want = false
        refs.current.rec?.stop()
      }
      void ask(q)
    },
    [ask, jv],
  )

  const listen = useCallback(async () => {
    setError('')
    if (!Recognition) {
      setError('Speech recognition is not available in this browser. Use Chrome or Edge, or type to JARVIS below.')
      return
    }
    jv.stop() // barge in: stop speaking the moment the user wants to talk
    refs.current.rec?.abort()
    if (!(await openMic())) return
    const lang = refs.current.prefs.lang
    const r = new Recognition()
    r.lang = lang && lang !== 'auto' ? lang : navigator.language || 'en-US'
    r.interimResults = true
    r.continuous = refs.current.wake
    r.onresult = (e) => {
      let text = ''
      let final = false
      for (let i = e.resultIndex; i < e.results.length; i++) {
        text += e.results[i][0].transcript
        final = final || e.results[i].isFinal
      }
      setInterim(text)
      if (final) handleFinal(text)
    }
    r.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        refs.current.want = false
        setMic('blocked')
        setError('Speech recognition was blocked. Allow the microphone for this site, then try again.')
      } else if (!['no-speech', 'aborted'].includes(e.error)) setError(`Speech recognition stopped (${e.error}).`)
    }
    r.onend = () => {
      if (refs.current.rec !== r) return
      refs.current.rec = null
      if (refs.current.want === true) {
        try {
          refs.current.rec = r
          r.start() // the browser ends recognition after silence: keep going while the user asked us to
          return
        } catch {
          refs.current.rec = null
        }
      }
      setInterim('')
      setPhase((p) => (p === 'listening' ? 'idle' : p))
      if (!refs.current.wake) closeMic()
    }
    refs.current.rec = r
    refs.current.want = refs.current.wake ? true : 'once'
    r.start()
    setPhase('listening')
  }, [closeMic, handleFinal, jv, openMic])
  listenRef.current = listen

  const stop = useCallback(() => {
    refs.current.want = 'stopped'
    refs.current.rec?.abort()
    refs.current.rec = null
    jv.stop()
    closeMic()
    setInterim('')
    setPhase('idle')
  }, [closeMic, jv])

  const setContinuous = (v) => {
    setContinuousState(v)
    localStorage.setItem('jh.voice.continuous', v ? '1' : '0')
  }
  const setWake = (v) => {
    setWakeState(v)
    localStorage.setItem('jh.voice.wake', v ? '1' : '0')
    refs.current.wake = v
    if (v) void listen()
    else stop()
  }

  useEffect(
    () => () => {
      refs.current.want = 'stopped'
      refs.current.rec?.abort()
      closeMic()
    },
    [closeMic],
  )

  const state = jv.speaking ? 'speaking' : phase
  const getAnalyser = useCallback(() => (jv.speaking ? jv.analyser() : refs.current.mic?.analyser || null), [jv])
  return {
    state,
    supported: Boolean(Recognition),
    prefs,
    updatePrefs,
    neural,
    engineUsed: jv.engineUsed,
    log,
    clearLog: () => setLog([]),
    interim,
    error,
    mic,
    vad,
    continuous,
    setContinuous,
    wake,
    setWake,
    listen,
    stop,
    interrupt: () => jv.stop(),
    ask,
    getAnalyser,
    toggle: () => (state === 'idle' ? void listen() : stop()),
  }
}

const STATE_TEXT = {
  idle: 'Ready',
  listening: 'Listening…',
  thinking: 'Thinking…',
  speaking: 'Speaking…',
}

export function VoiceSection({ voice, go }) {
  const [typed, setTyped] = useState('')
  const logRef = useRef(null)
  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight })
  }, [voice.log.length])
  const p = voice.prefs
  const busy = voice.state !== 'idle'
  return (
    <Card
      id="jh-voice"
      title="Smart voice assistant"
      icon={AudioLines}
      sub="Talk naturally. JARVIS answers in a human-like male voice; the microphone is used only while it listens."
      actions={
        <button
          className="jh-btn ghost"
          onClick={() => {
            sessionStorage.setItem('jarvis.tab', 'voice')
            go('jarvis')
          }}
        >
          Full voice center
        </button>
      }
    >
      <div className="jh-voice">
        <div className="jh-voice-stage">
          <Orb state={voice.state} size={150} />
          <button
            className={`jh-mic ${voice.state}`}
            onClick={voice.toggle}
            aria-pressed={busy}
            aria-label={busy ? 'Stop the voice assistant' : 'Start talking to JARVIS'}
          >
            {voice.state === 'listening' ? <Mic size={26} /> : busy ? <Square size={22} /> : <Mic size={26} />}
          </button>
          <p className="jh-voice-state" aria-live="polite">
            {STATE_TEXT[voice.state]}
            {voice.wake && voice.state === 'listening' && ` Say “${p.wake_word}” first.`}
          </p>
          <div className="jh-pills">
            <Pill tone={voice.mic === 'on' ? 'ok' : voice.mic === 'blocked' ? 'bad' : 'off'}>
              {voice.mic === 'on' ? 'Microphone on' : voice.mic === 'blocked' ? 'Microphone blocked' : 'Microphone off'}
            </Pill>
            {voice.mic === 'on' && (
              <Pill tone={voice.vad ? 'info' : 'off'}>{voice.vad ? 'Voice detected' : 'Silence'}</Pill>
            )}
            <Pill tone={voice.neural ? 'ok' : voice.neural === false ? 'warn' : 'off'}>
              {voice.neural ? 'Neural voice' : voice.neural === false ? 'Browser voice' : 'Voice…'}
            </Pill>
          </div>
          <Waveform
            getAnalyser={voice.getAnalyser}
            active={voice.state === 'listening' || voice.state === 'speaking'}
          />
          {voice.interim && <p className="jh-interim">“{voice.interim}”</p>}
          {voice.error && (
            <p className="jh-error-text" role="alert">
              {voice.error}
            </p>
          )}
          <div className="jh-row wrap center">
            <button className="jh-btn" onClick={voice.interrupt} disabled={voice.state !== 'speaking'}>
              <Hand size={15} aria-hidden="true" /> Interrupt
            </button>
            <button className="jh-btn" onClick={voice.stop} disabled={!busy && !voice.wake}>
              <MicOff size={15} aria-hidden="true" /> Stop
            </button>
          </div>
        </div>
        <div className="jh-voice-side">
          <div className="jh-voice-log" ref={logRef} aria-live="polite" aria-label="Conversation with JARVIS">
            {voice.log.length === 0 ? (
              <p className="jh-muted">
                {voice.supported
                  ? 'Press the microphone and speak, or type below. Say “stop” to interrupt.'
                  : 'This browser has no speech recognition — type to JARVIS below; replies are still spoken.'}
              </p>
            ) : (
              voice.log.map((m, i) => (
                <div key={i} className={`jh-say ${m.role}`}>
                  <b>{m.role === 'user' ? 'You' : 'JARVIS'}</b>
                  <span>{m.text}</span>
                </div>
              ))
            )}
          </div>
          <form
            className="jh-inline"
            onSubmit={(e) => {
              e.preventDefault()
              if (!typed.trim()) return
              void voice.ask(typed)
              setTyped('')
            }}
          >
            <input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="Type to JARVIS"
              aria-label="Type a message to JARVIS"
            />
            <button className="jh-btn primary" disabled={!typed.trim() || voice.state === 'thinking'}>
              <Send size={15} aria-hidden="true" /> Ask
            </button>
          </form>
          <div className="jh-voice-controls">
            <label className="jh-switch">
              <input
                type="checkbox"
                checked={voice.continuous}
                onChange={(e) => voice.setContinuous(e.target.checked)}
              />
              <span>
                <Repeat size={14} aria-hidden="true" /> Continuous conversation
                <small>Listen again after every answer</small>
              </span>
            </label>
            <label className="jh-switch">
              <input
                type="checkbox"
                checked={voice.wake}
                disabled={!voice.supported}
                onChange={(e) => voice.setWake(e.target.checked)}
              />
              <span>
                <Waves size={14} aria-hidden="true" /> Wake word “{p.wake_word}”
                <small>Keeps listening and acts only when you say it</small>
              </span>
            </label>
            <label className="jh-field">
              Voice
              <select value={p.persona} onChange={(e) => voice.updatePrefs({ persona: e.target.value })}>
                {PERSONAS.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="jh-field">
              Language
              <select value={p.lang} onChange={(e) => voice.updatePrefs({ lang: e.target.value })}>
                {VOICE_LANGS.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="jh-field">
              <span>
                <Volume2 size={14} aria-hidden="true" /> Volume <b>{p.muted ? 'muted' : `${p.volume}%`}</b>
              </span>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={p.volume}
                onChange={(e) => voice.updatePrefs({ volume: Number(e.target.value), muted: false })}
              />
            </label>
            <label className="jh-field">
              <span>
                Speed <b>{p.rate > 0 ? `+${p.rate}%` : `${p.rate}%`}</b>
              </span>
              <input
                type="range"
                min={-50}
                max={50}
                step={5}
                value={p.rate}
                onChange={(e) => voice.updatePrefs({ rate: Number(e.target.value) })}
              />
            </label>
          </div>
        </div>
      </div>
    </Card>
  )
}

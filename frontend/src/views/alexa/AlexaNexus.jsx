// Alexa (Nexus): the personal AI assistant page. Alexa runs on the same engine as ULTRON and JIWA (command router,
// execution modes, memory, knowledge base, multitasking) with her own identity. Three screens: the assistant (glass
// orb, live microphone waveform, conversation), a dashboard counted from the user's own records, and memory with
// reminders. Every number shown comes from the server; nothing here is sample data.
import {
  Activity,
  AlarmClock,
  BellRing,
  BookOpen,
  Brain,
  CheckCircle2,
  Code2,
  FileText,
  Gauge,
  LayoutDashboard,
  Loader2,
  MessageCircle,
  Mic,
  MicOff,
  MonitorCog,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings2,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  Workflow,
  X,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Markdown } from '../../components/Markdown'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { useVoiceCommand } from '../../lib/useVoiceCommand'
import { openClient, Result } from '../ultron/UltronDeck'
import { useUltronTalk, useUltronVoice } from '../ultron/ultronTalk'
import '../ultron/deck.css'
import './alexa-nexus.css'

const ENDPOINT = '/api/nexus/command'
const KEY = {
  tab: 'alexa.tab',
  listen: 'alexa.listen',
  speak: 'alexa.speak',
  mode: 'alexa.mode',
  lang: 'alexa.lang',
  alerted: 'alexa.alerted',
}
const ALEXA_VOICE = { persona: 'gemini_female', warp: 0, pitch: 0, rate: 0, clarity: false }
const VOICES = [
  ['gemini_female', 'Aria · natural (female)'],
  ['friendly', 'Neerja · Indian English (female)'],
  ['executive', 'Sonia · British (female)'],
  ['gemini', 'Brian · natural (male)'],
]
// The brief's modes, each on one of the engine's execution modes. Chat picks the right one from the request.
const MODES = [
  {
    id: 'chat',
    focus: 'assistant',
    label: 'Chat',
    Icon: MessageCircle,
    hint: 'Normal chat: Alexa picks the right way to answer.',
  },
  { id: 'voice', focus: 'voice', label: 'Voice', Icon: Mic, hint: 'Short spoken answers, ideal hands-free.' },
  {
    id: 'research',
    focus: 'research',
    label: 'Research',
    Icon: Search,
    hint: 'Compares sources and names them. Never invents a source.',
  },
  {
    id: 'developer',
    focus: 'developer',
    label: 'Developer',
    Icon: Code2,
    hint: 'Code, debugging, APIs, SQL and architecture.',
  },
  {
    id: 'computer',
    focus: 'command',
    label: 'Computer',
    Icon: MonitorCog,
    hint: 'Direct orders: open apps and sites, volume, media, lock.',
  },
  {
    id: 'productivity',
    focus: 'autonomous',
    label: 'Productivity',
    Icon: Workflow,
    hint: 'Plans multi-step goals in order and says what needs approval.',
  },
  {
    id: 'learning',
    focus: 'learning',
    label: 'Learning',
    Icon: BookOpen,
    hint: 'Lessons step by step, with examples and practice.',
  },
  {
    id: 'documents',
    focus: 'analytics',
    label: 'Documents',
    Icon: FileText,
    hint: 'Answers from your uploaded documents and data, with citations.',
  },
]
const modeOf = (id) => MODES.find((m) => m.id === id) || MODES[0]
const SUGGESTIONS = [
  'Open Chrome',
  'Remind me tomorrow at 9 AM to prepare for my interview',
  'Research the latest AI technologies',
  'Plan my day around my open tasks',
  'Write a FastAPI endpoint for user signup',
  'Teach me RAG in simple steps',
]
const ACCEPT = '.pdf,.docx,.xlsx,.pptx,.csv,.tsv,.txt,.md,.json,.html,.xml,.rtf,.log'
const BARS = 40
const store = (k, v) => {
  try {
    localStorage.setItem(k, v)
  } catch {
    /* storage blocked: lasts for this visit */
  }
}
const read = (k, d) => {
  try {
    return localStorage.getItem(k) || d
  } catch {
    return d
  }
}
const when = (iso) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const today = new Date()
  const tomorrow = new Date(Date.now() + 86400000)
  const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (d.toDateString() === today.toDateString()) return `Today ${t}`
  if (d.toDateString() === tomorrow.toDateString()) return `Tomorrow ${t}`
  return `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} ${t}`
}

/** Live microphone loudness while Alexa listens, newest first, measured from the real input (never simulated). */
function useMicLevels(on) {
  const [levels, setLevels] = useState(() => Array(BARS).fill(0))
  useEffect(() => {
    if (!on || !navigator.mediaDevices?.getUserMedia || typeof AudioContext === 'undefined') {
      setLevels(Array(BARS).fill(0))
      return undefined
    }
    let alive = true
    let stream
    let ctx
    let raf = 0
    let last = 0
    navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      .then((s) => {
        if (!alive) return s.getTracks().forEach((t) => t.stop())
        stream = s
        ctx = new AudioContext()
        const an = ctx.createAnalyser()
        an.fftSize = 512
        ctx.createMediaStreamSource(s).connect(an)
        const buf = new Uint8Array(an.fftSize)
        const tick = (t) => {
          raf = requestAnimationFrame(tick)
          if (t - last < 70) return
          last = t
          an.getByteTimeDomainData(buf)
          let sum = 0
          for (const v of buf) sum += ((v - 128) / 128) ** 2
          const level = Math.min(1, Math.sqrt(sum / buf.length) * 5)
          setLevels((l) => [level, ...l.slice(0, BARS - 1)])
        }
        raf = requestAnimationFrame(tick)
        return undefined
      })
      .catch(() => {})
    return () => {
      alive = false
      cancelAnimationFrame(raf)
      stream?.getTracks().forEach((t) => t.stop())
      ctx?.close().catch(() => {})
    }
  }, [on])
  return levels
}

/** While this page is open, a reminder that comes due is announced once: on screen, aloud and as a notification. */
function useReminderAlerts(jv, speakOn) {
  const opts = useRef({ jv, speakOn })
  opts.current = { jv, speakOn }
  useEffect(() => {
    let alive = true
    const seen = new Set(JSON.parse(sessionStorage.getItem(KEY.alerted) || '[]'))
    const opened = Date.now() - 5 * 60000 // also what came due in the five minutes before the page opened
    const check = async () => {
      if (!alive || document.hidden) return
      let tasks = []
      try {
        tasks = await api('/api/tasks')
      } catch {
        return
      }
      const now = Date.now()
      for (const t of tasks || []) {
        const due = t.due ? new Date(t.due).getTime() : NaN
        if (t.status === 'done' || Number.isNaN(due) || due > now || due < opened || seen.has(t.id)) continue
        seen.add(t.id)
        sessionStorage.setItem(KEY.alerted, JSON.stringify([...seen]))
        toast.ok(`Reminder: ${t.title}`)
        if (opts.current.speakOn) void opts.current.jv.speak(`Reminder: ${t.title}.`)
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          try {
            new Notification('Alexa reminder', { body: t.title })
          } catch {
            /* some browsers only allow notifications from a service worker */
          }
        }
      }
    }
    void check()
    const id = setInterval(check, 30000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [])
}

export function AlexaNexus({ go }) {
  const [tab, setTabState] = useState(() => sessionStorage.getItem(KEY.tab) || 'assistant')
  const setTab = (t) => {
    sessionStorage.setItem(KEY.tab, t)
    setTabState(t)
  }
  const [boot, setBoot] = useState(null)
  const [mode, setModeState] = useState(() => modeOf(read(KEY.mode, 'chat')).id)
  const setMode = (id) => {
    store(KEY.mode, id)
    setModeState(id)
  }
  const [speakOn, setSpeakOn] = useState(() => read(KEY.speak, 'on') !== 'off')
  // The microphone is never on by itself: the wake word and the open microphone are switched on by the user.
  const [listen, setListen] = useState(() => read(KEY.listen, 'push'))
  const [lang, setLang] = useState(() => read(KEY.lang, 'en-IN'))
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [turns, setTurns] = useState([])
  const [text, setText] = useState('')
  const [uploading, setUploading] = useState(false)
  const { jv, prefs, setVoice } = useUltronVoice('alexa.voice', ALEXA_VOICE)
  const runRef = useRef(null)
  const listRef = useRef(null)
  const fileRef = useRef(null)
  const inputRef = useRef(null)

  useEffect(() => store(KEY.speak, speakOn ? 'on' : 'off'), [speakOn])
  useEffect(() => store(KEY.listen, listen), [listen])
  useEffect(() => store(KEY.lang, lang), [lang])
  useEffect(() => {
    api('/api/nexus/boot')
      .then(setBoot)
      .catch(() => {})
  }, [])
  useReminderAlerts(jv, speakOn)

  const m = modeOf(mode)
  const { ask, busy, answer, stop } = useUltronTalk({
    focus: m.focus,
    setFocus: () => {}, // Alexa keeps the mode the user picked; Chat already lets the engine choose per request
    jv,
    aloud: speakOn,
    endpoint: ENDPOINT,
    onDone: (r) => {
      if (r.client?.length) openClient(r.client, go)
    },
  })

  const voice = useVoiceCommand({
    onCommand: (c) => {
      if (c) void runRef.current?.(c, 'voice')
      else if (speakOn) void jv.speak("Yes? I'm listening.") // the wake word alone
    },
    wakeWord: listen === 'wake' ? 'alexa, nexus' : '',
    lang,
    handsFree: listen !== 'push',
    paused: jv.speaking, // never obey her own voice coming back through the microphone
    minWords: listen === 'always' ? 2 : 1,
    onBargeIn: () => jv.stop(),
    name: 'alexa',
    isUser: jv.isUser,
    isEcho: jv.isEcho,
  })

  const run = useCallback(
    async (raw, source = 'text') => {
      const q = raw?.trim()
      if (!q) return
      const id = `${Date.now()}`
      setTurns((t) => [...t.slice(-30), { id, q, r: null }])
      const r = await ask(q, source)
      setTurns((t) =>
        t.map((x) => (x.id === id ? { ...x, r: r || { kind: 'chat', status: 'stopped', reply: '' } } : x)),
      )
    },
    [ask],
  )
  runRef.current = run

  useEffect(() => {
    listRef.current?.scrollTo?.({ top: listRef.current.scrollHeight, behavior: 'smooth' })
  }, [turns, answer])

  // Greet once per visit, as soon as the browser allows sound.
  const greeted = useRef(sessionStorage.getItem('alexa.greeted') === '1')
  const greeting = boot?.greeting
  useEffect(() => {
    if (!greeting || greeted.current || !speakOn) return undefined
    const say = () => {
      if (greeted.current) return
      greeted.current = true
      sessionStorage.setItem('alexa.greeted', '1')
      jv.unlock()
      void jv.speak(greeting)
    }
    if (navigator.userActivation?.hasBeenActive) {
      say()
      return undefined
    }
    const o = { once: true, capture: true }
    window.addEventListener('pointerdown', say, o)
    window.addEventListener('keydown', say, o)
    return () => {
      window.removeEventListener('pointerdown', say, o)
      window.removeEventListener('keydown', say, o)
    }
  }, [greeting, jv, speakOn])

  const submit = (e) => {
    e?.preventDefault()
    if (!text.trim()) return
    void run(text)
    setText('')
  }
  const hearing = voice.listening || voice.pushing
  const state = busy ? 'think' : jv.speaking ? 'speak' : hearing ? 'listen' : 'idle'
  const toggleMic = () => {
    if (!voice.sttSupported) return toast.err('Voice input needs Chrome or Edge. You can still type.')
    jv.unlock()
    if (jv.speaking) jv.stop()
    return voice.listening ? voice.stopListening() : voice.listenOnce()
  }
  const interrupt = () => {
    stop()
    if (voice.listening && listen === 'push') voice.stopListening()
  }

  const upload = async (file) => {
    if (!file) return
    setUploading(true)
    const form = new FormData()
    form.append('file', file)
    try {
      const doc = await api('/api/knowledge/upload', { method: 'POST', form, timeout: 180000 })
      setMode('documents')
      setTurns((t) => [
        ...t,
        {
          id: `${Date.now()}`,
          q: `Uploaded ${file.name}`,
          r: {
            kind: 'chat',
            status: 'done',
            reply: `I added **${doc.title}** to your knowledge base (${doc.chunks} passage${doc.chunks === 1 ? '' : 's'}). Ask me anything about it, for example "Summarize ${doc.title}".`,
          },
        },
      ])
    } catch (e) {
      toast.err(e.message)
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const status =
    state === 'think'
      ? 'Thinking…'
      : state === 'speak'
        ? 'Speaking'
        : state === 'listen'
          ? voice.interim || 'Listening…'
          : listen === 'wake'
            ? 'Say “Alexa”, “Hey Nexus” or “Hello Nexus”'
            : listen === 'always'
              ? 'Listening for your request'
              : 'Tap the orb and speak, or type below'

  return (
    <div className={`ax ax-${tab}`}>
      <header className="ax-top">
        <div className="ax-brand">
          <span className="ax-mini" aria-hidden="true" />
          <div>
            <h1>Alexa</h1>
            <p>Nexus · your personal AI assistant</p>
          </div>
        </div>
        <nav className="ax-tabs" aria-label="Alexa screens">
          {[
            ['assistant', 'Assistant', Sparkles],
            ['dashboard', 'Dashboard', LayoutDashboard],
            ['memory', 'Memory & reminders', Brain, 'Memory'],
          ].map(([id, label, Icon, short]) => (
            <button
              key={id}
              type="button"
              className={tab === id ? 'on' : ''}
              aria-current={tab === id ? 'page' : undefined}
              onClick={() => setTab(id)}
            >
              <Icon size={15} aria-hidden="true" /> <span className={short ? 'full' : ''}>{label}</span>
              {short && <span className="short">{short}</span>}
            </button>
          ))}
        </nav>
        <div className="ax-tools">
          <span className={`ax-chip ${boot ? (boot.model ? 'ok' : 'warn') : ''}`} title="The model Alexa answers with">
            {boot ? boot.model || 'No language model' : 'Connecting…'}
          </span>
          <button
            type="button"
            className="ax-round"
            onClick={() => {
              if (speakOn) jv.stop()
              setSpeakOn(!speakOn)
            }}
            aria-pressed={speakOn}
            aria-label={speakOn ? 'Spoken replies on' : 'Spoken replies off'}
            title={speakOn ? 'Spoken replies on' : 'Spoken replies off'}
          >
            {speakOn ? <Volume2 size={17} /> : <VolumeX size={17} />}
          </button>
          <button
            type="button"
            className={`ax-round ${settingsOpen ? 'on' : ''}`}
            onClick={() => setSettingsOpen((o) => !o)}
            aria-expanded={settingsOpen}
            aria-label="Voice settings"
            title="Voice settings"
          >
            <Settings2 size={17} />
          </button>
        </div>
        {settingsOpen && (
          <VoiceSettings
            {...{ listen, setListen, lang, setLang, prefs, setVoice, jv }}
            onClose={() => setSettingsOpen(false)}
          />
        )}
      </header>

      {tab === 'assistant' && (
        <section className={`ax-stage ${turns.length ? 'has-thread' : ''}`} aria-label="Talk to Alexa">
          <div className="ax-center">
            <Orb state={state} onClick={toggleMic} hearing={hearing} disabled={voice.blocked} />
            <p className="ax-status" aria-live="polite">
              {status}
            </p>
            <Wave state={state} on={hearing} />
            <form className="ax-pill" onSubmit={submit}>
              <button
                type="button"
                className="ax-attach"
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
                aria-label="Add a document"
                title="Add a document (PDF, Word, Excel, PowerPoint, CSV, text) to ask about"
              >
                {uploading ? <Loader2 size={18} className="ax-spin" /> : <Paperclip size={18} />}
              </button>
              <input
                ref={fileRef}
                type="file"
                accept={ACCEPT}
                hidden
                onChange={(e) => void upload(e.target.files?.[0])}
              />
              <input
                ref={inputRef}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Ask Alexa anything…"
                aria-label="Ask Alexa"
                maxLength={2000}
              />
              {(busy || jv.speaking) && (
                <button type="button" className="ax-pill-btn stop" onClick={interrupt} aria-label="Stop" title="Stop">
                  <Square size={15} />
                </button>
              )}
              {text.trim() ? (
                <button type="submit" className="ax-pill-btn send" aria-label="Send">
                  <Send size={18} />
                </button>
              ) : (
                <button
                  type="button"
                  className={`ax-pill-btn mic ${hearing ? 'on' : ''}`}
                  onClick={toggleMic}
                  aria-label={hearing ? 'Stop listening' : 'Speak'}
                >
                  {hearing ? <MicOff size={19} /> : <Mic size={19} />}
                </button>
              )}
            </form>
            <div className="ax-modes" role="radiogroup" aria-label="Mode">
              {MODES.map(({ id, label, Icon, hint }) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={mode === id}
                  className={mode === id ? 'on' : ''}
                  title={hint}
                  onClick={() => setMode(id)}
                >
                  <Icon size={13} aria-hidden="true" /> {label}
                </button>
              ))}
            </div>
            <p className="ax-hint">{m.hint}</p>
            {voice.error && <p className="ax-hint warn">{voice.error}</p>}
            {!turns.length && (
              <div className="ax-suggest" aria-label="Suggestions">
                {SUGGESTIONS.map((s) => (
                  <button key={s} type="button" onClick={() => void run(s)}>
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>

          {turns.length > 0 && (
            <div className="ax-thread">
              <div className="ax-thread-head">
                <h2>Conversation</h2>
                <button type="button" className="ax-text-btn" onClick={() => setTurns([])}>
                  Clear
                </button>
              </div>
              <div className="ax-turns" ref={listRef} aria-live="polite">
                {turns.map((t, i) => {
                  const live = !t.r && i === turns.length - 1 && answer?.q === t.q ? answer : null
                  const r = t.r || live
                  return (
                    <div key={t.id} className="ax-turn">
                      <p className="ax-q">{t.q}</p>
                      <div className={`ax-a s-${r?.status || 'wait'}`}>
                        {!r && (
                          <p className="ax-wait">
                            <Loader2 size={14} className="ax-spin" /> Working on it…
                          </p>
                        )}
                        {r?.status === 'stopped' && <p className="ax-wait">Stopped.</p>}
                        {r &&
                          r.status !== 'stopped' &&
                          (r.kind === 'chat' || r.kind === 'wake' || !r.kind || r.streaming) && (
                            <Markdown
                              text={r.reply || (r.status === 'failed' ? 'That did not work. Try again.' : '')}
                              streaming={Boolean(r.streaming)}
                            />
                          )}
                        {r && r.kind && !['chat', 'wake'].includes(r.kind) && !r.streaming && (
                          <Result r={r} go={go} onClose={() => {}} setHud={() => {}} onChange={() => {}} />
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
          {listen !== 'push' && (
            <p className="ax-foot">
              Voice input uses your browser’s speech recognition, which may process audio on the browser maker’s
              servers. Switch to push to talk in voice settings to keep the microphone off between requests.
            </p>
          )}
        </section>
      )}

      {tab === 'dashboard' && <Dashboard go={go} />}
      {tab === 'memory' && <MemoryTab />}
    </div>
  )
}

function Orb({ state, onClick, hearing, disabled }) {
  return (
    <button
      type="button"
      className={`ax-orb s-${state}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={hearing ? 'Stop listening' : 'Speak to Alexa'}
      aria-pressed={hearing}
    >
      <span className="ax-orb-rim" aria-hidden="true" />
      <span className="ax-orb-glass" aria-hidden="true" />
      {hearing ? (
        <MicOff className="ax-orb-icon" aria-hidden="true" />
      ) : (
        <Mic className="ax-orb-icon" aria-hidden="true" />
      )}
    </button>
  )
}

function Wave({ state, on }) {
  const levels = useMicLevels(on)
  return (
    <div className={`ax-wave s-${state}`} aria-hidden="true">
      {levels.map((l, i) => (
        <span key={i} style={on ? { height: `${Math.max(6, Math.round(6 + l * 40))}px` } : { '--i': i }} />
      ))}
    </div>
  )
}

function VoiceSettings({ listen, setListen, lang, setLang, prefs, setVoice, jv, onClose }) {
  const [perm, setPerm] = useState(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission)
  return (
    <div className="ax-pop" role="dialog" aria-label="Voice settings">
      <div className="ax-pop-head">
        <h2>Voice settings</h2>
        <button type="button" className="ax-round sm" onClick={onClose} aria-label="Close voice settings">
          <X size={15} />
        </button>
      </div>
      <fieldset>
        <legend>Listening</legend>
        {[
          ['push', 'Push to talk', 'The microphone is on only after you tap the orb.'],
          ['wake', 'Wake words', 'Listens for “Alexa”, “Hey Nexus” or “Hello Nexus”.'],
          ['always', 'Always listening', 'Every phrase of two words or more is a request.'],
        ].map(([id, label, hint]) => (
          <label key={id} className="ax-radio">
            <input type="radio" name="ax-listen" checked={listen === id} onChange={() => setListen(id)} />
            <span>
              <b>{label}</b>
              <small>{hint}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <label className="ax-field">
        <span>Language you speak</span>
        <select value={lang} onChange={(e) => setLang(e.target.value)}>
          <option value="en-IN">English (India)</option>
          <option value="en-US">English (US)</option>
          <option value="en-GB">English (UK)</option>
          <option value="hi-IN">Hindi</option>
        </select>
      </label>
      <label className="ax-field">
        <span>Alexa’s voice</span>
        <select value={prefs.persona} onChange={(e) => setVoice({ persona: e.target.value })}>
          {VOICES.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="ax-field">
        <span>
          Speaking speed <output>{prefs.rate > 0 ? `+${prefs.rate}` : prefs.rate}%</output>
        </span>
        <input
          type="range"
          min={-30}
          max={30}
          step={5}
          value={prefs.rate || 0}
          onChange={(e) => setVoice({ rate: Number(e.target.value) })}
        />
      </label>
      <div className="ax-pop-row">
        <button
          type="button"
          className="ax-text-btn"
          onClick={() => {
            jv.unlock()
            void jv.speak('Hi, I am Alexa. This is how I sound.')
          }}
        >
          <Volume2 size={14} /> Test voice
        </button>
        {perm !== 'granted' && perm !== 'unsupported' && (
          <button
            type="button"
            className="ax-text-btn"
            onClick={() => Notification.requestPermission().then(setPerm)}
            title="Lets Alexa show reminders as notifications while Autopilot is open"
          >
            <BellRing size={14} /> Allow reminder notifications
          </button>
        )}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ dashboard */

function useWidth() {
  const ref = useRef(null)
  const [w, setW] = useState(600)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

const nice = (v) => {
  if (v <= 4) return 4
  const p = 10 ** Math.floor(Math.log10(v))
  return [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= v)
}
const dayLabel = (iso, opts = { weekday: 'short' }) => new Date(`${iso}T12:00:00`).toLocaleDateString([], opts)
const SERIES = [
  { key: 'requests', label: 'Requests', cls: 's1' },
  { key: 'finished', label: 'Work finished', cls: 's2' },
]

function TrendChart({ series }) {
  const [ref, w] = useWidth()
  const [hover, setHover] = useState(null)
  const [table, setTable] = useState(false)
  const h = 230
  const pad = { l: 34, r: 92, t: 12, b: 26 }
  const max = nice(Math.max(1, ...series.flatMap((d) => [d.requests, d.finished])))
  const x = (i) => pad.l + (i * (w - pad.l - pad.r)) / Math.max(1, series.length - 1)
  const y = (v) => pad.t + (1 - v / max) * (h - pad.t - pad.b)
  const path = (k) => series.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d[k]).toFixed(1)}`).join(' ')
  const area = (k) => `${path(k)} L${x(series.length - 1)},${y(0)} L${x(0)},${y(0)} Z`
  const ticks = [0, max / 2, max]
  const every = Math.ceil(series.length / Math.max(2, Math.floor((w - pad.l - pad.r) / 56)))
  const last = series[series.length - 1] || { requests: 0, finished: 0 }
  // end labels: keep them apart when the two last values are close
  let ly1 = y(last.requests)
  let ly2 = y(last.finished)
  if (Math.abs(ly1 - ly2) < 16) {
    const mid = (ly1 + ly2) / 2
    ;[ly1, ly2] = ly1 <= ly2 ? [mid - 8, mid + 8] : [mid + 8, mid - 8]
  }
  const move = (e) => {
    const r = e.currentTarget.getBoundingClientRect()
    const px = e.clientX - r.left
    const i = Math.round(((px - pad.l) / (w - pad.l - pad.r)) * (series.length - 1))
    setHover(Math.max(0, Math.min(series.length - 1, i)))
  }
  const hd = hover != null ? series[hover] : null
  return (
    <div className="ax-card ax-trend">
      <div className="ax-card-head">
        <h3>Activity over time</h3>
        <div className="ax-legend" aria-hidden="true">
          {SERIES.map((s) => (
            <span key={s.key}>
              <i className={s.cls} /> {s.label}
            </span>
          ))}
        </div>
        <button type="button" className="ax-text-btn" onClick={() => setTable((t) => !t)} aria-pressed={table}>
          {table ? 'Show chart' : 'Show table'}
        </button>
      </div>
      {table ? (
        <div className="ax-table-wrap">
          <table className="ax-table">
            <thead>
              <tr>
                <th>Day</th>
                <th>Requests</th>
                <th>Work finished</th>
              </tr>
            </thead>
            <tbody>
              {series.map((d) => (
                <tr key={d.day}>
                  <td>{dayLabel(d.day, { weekday: 'short', day: 'numeric', month: 'short' })}</td>
                  <td>{d.requests}</td>
                  <td>{d.finished}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="ax-plot" ref={ref}>
          <svg
            width={w}
            height={h}
            role="img"
            aria-label={`Requests and work finished per day, last ${series.length} days`}
            onPointerMove={move}
            onPointerLeave={() => setHover(null)}
          >
            <defs>
              <linearGradient id="ax-fill-1" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor="#338ced" stopOpacity="0.28" />
                <stop offset="1" stopColor="#338ced" stopOpacity="0" />
              </linearGradient>
            </defs>
            {ticks.map((t) => (
              <g key={t}>
                <line className="ax-grid" x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} />
                <text className="ax-tick" x={pad.l - 8} y={y(t) + 4} textAnchor="end">
                  {Math.round(t)}
                </text>
              </g>
            ))}
            {series.map((d, i) =>
              i % every === 0 || i === series.length - 1 ? (
                <text key={d.day} className="ax-tick" x={x(i)} y={h - 6} textAnchor="middle">
                  {dayLabel(d.day, series.length > 14 ? { day: 'numeric', month: 'short' } : { weekday: 'short' })}
                </text>
              ) : null,
            )}
            <path d={area('requests')} fill="url(#ax-fill-1)" />
            <path d={path('requests')} className="ax-line s1" />
            <path d={path('finished')} className="ax-line s2" />
            <text className="ax-end" x={w - pad.r + 8} y={ly1 + 4}>
              Requests
            </text>
            <text className="ax-end" x={w - pad.r + 8} y={ly2 + 4}>
              Finished
            </text>
            {hd && (
              <g>
                <line className="ax-cross" x1={x(hover)} x2={x(hover)} y1={pad.t} y2={h - pad.b} />
                <circle className="ax-dot s1" cx={x(hover)} cy={y(hd.requests)} r="5" />
                <circle className="ax-dot s2" cx={x(hover)} cy={y(hd.finished)} r="5" />
              </g>
            )}
          </svg>
          {hd && (
            <div className="ax-tip" style={{ left: Math.min(x(hover) + 12, w - 170), top: 8 }} role="status">
              <b>{dayLabel(hd.day, { weekday: 'long', day: 'numeric', month: 'short' })}</b>
              <span>
                <i className="s1" /> Requests <em>{hd.requests}</em>
              </span>
              <span>
                <i className="s2" /> Work finished <em>{hd.finished}</em>
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function Spark({ values }) {
  const w = 96
  const h = 30
  const max = Math.max(1, ...values)
  const d = values
    .map(
      (v, i) =>
        `${i ? 'L' : 'M'}${((i * w) / Math.max(1, values.length - 1)).toFixed(1)},${(h - 3 - (v / max) * (h - 6)).toFixed(1)}`,
    )
    .join(' ')
  return (
    <svg className="ax-spark" width={w} height={h} aria-hidden="true">
      <path d={d} />
    </svg>
  )
}

function Kpi({ icon: Icon, label, value, delta, spark, onClick, note }) {
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag className="ax-kpi" {...(onClick ? { type: 'button', onClick } : {})}>
      <span className="ax-kpi-label">
        {label} <Icon size={15} aria-hidden="true" />
      </span>
      <span className="ax-kpi-row">
        <b>{value}</b>
        {delta != null && (
          <em className={delta > 0 ? 'up' : delta < 0 ? 'down' : ''}>{delta > 0 ? `+${delta}` : delta} vs before</em>
        )}
        {spark && <Spark values={spark} />}
      </span>
      {note && <small>{note}</small>}
    </Tag>
  )
}

function BarList({ title, rows, empty }) {
  const max = Math.max(1, ...rows.map((r) => r.count))
  return (
    <div className="ax-card">
      <div className="ax-card-head">
        <h3>{title}</h3>
      </div>
      {rows.length === 0 ? (
        <p className="ax-empty">{empty}</p>
      ) : (
        <ul className="ax-bars">
          {rows.map((r) => (
            <li key={r.label} title={`${r.label}: ${r.count}`}>
              <span className="ax-bar-label">{r.label}</span>
              <span className="ax-bar-track">
                <span className="ax-bar" style={{ width: `${(100 * r.count) / max}%` }} />
              </span>
              <span className="ax-bar-val">{r.count}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const KIND_LABEL = {
  chat: 'Questions',
  wake: 'Wake word',
  reminder: 'Reminders',
  control: 'PC controls',
  open: 'Open apps and sites',
  multi: 'Multi-step tasks',
  memory: 'Memory',
  mode: 'Workspace modes',
  email: 'Email',
  status: 'Status reports',
  other: 'Other',
}
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s)

function Health() {
  const [p, setP] = useState(null)
  useEffect(() => {
    let alive = true
    const load = () =>
      !document.hidden &&
      api('/api/jiwa/pulse')
        .then((x) => alive && setP(x))
        .catch(() => {})
    load()
    const id = setInterval(() => !document.hidden && load(), 5000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [])
  const rows = [
    ['Processor', p?.cpu, p && `${p.cores} threads`],
    ['Memory', p?.memory.percent, p && `${p.memory.used_gb} of ${p.memory.total_gb} GB`],
    ['Storage', p?.disk?.percent, p?.disk && `${p.disk.free_gb} GB free`],
  ]
  return (
    <div className="ax-card">
      <div className="ax-card-head">
        <h3>System health{p ? ` · ${p.where}` : ''}</h3>
        <Gauge size={15} aria-hidden="true" />
      </div>
      <div className="ax-meters">
        {rows.map(([label, v, detail]) => (
          <div key={label} className="ax-meter">
            <span>{label}</span>
            <b>{v == null ? '—' : `${Math.round(v)}%`}</b>
            <span
              className={`ax-meter-bar ${v >= 90 ? 'hot' : v >= 75 ? 'warm' : ''}`}
              role="meter"
              aria-label={label}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={v == null ? undefined : Math.round(v)}
            >
              <i style={{ width: `${v || 0}%` }} />
            </span>
            <small>{detail || 'measuring…'}</small>
          </div>
        ))}
      </div>
      <p className="ax-muted">Updates every 5 seconds while this screen is open.</p>
    </div>
  )
}

function Dashboard({ go }) {
  const [days, setDays] = useState(14)
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(false)
  const load = useCallback(async () => {
    setLoading(true)
    setErr('')
    try {
      setD(await api(`/api/nexus/dashboard?days=${days}`))
    } catch (e) {
      setErr(e.message)
    } finally {
      setLoading(false)
    }
  }, [days])
  useEffect(() => {
    void load()
  }, [load])
  const [clock, setClock] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setClock(new Date()), 30000)
    return () => clearInterval(id)
  }, [])

  if (!d)
    return (
      <section className="ax-dash" aria-label="Alexa dashboard">
        {err ? (
          <div className="ax-card ax-error">
            <p>{err}</p>
            <button type="button" className="ax-text-btn" onClick={load}>
              <RefreshCw size={14} /> Try again
            </button>
          </div>
        ) : (
          <p className="ax-muted">
            <Loader2 size={15} className="ax-spin" /> Counting your activity…
          </p>
        )}
      </section>
    )

  const c = d.counts
  const kinds = d.by_kind.map((k) => ({ label: KIND_LABEL[k.kind] || cap(k.kind), count: k.count }))
  const jobs = d.jobs.map((j) => ({ label: cap(j.status), count: j.count }))
  return (
    <section className="ax-dash" aria-label="Alexa dashboard">
      <div className="ax-dash-bar">
        <div>
          <h2>Insights</h2>
          <p className="ax-muted">
            {clock.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })} ·{' '}
            {clock.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          </p>
        </div>
        <div className="ax-dash-filters">
          <label>
            Range
            <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
              <option value={7}>7 days</option>
              <option value={14}>14 days</option>
              <option value={30}>30 days</option>
            </select>
          </label>
          <button type="button" className="ax-round" onClick={load} aria-label="Refresh" title="Refresh">
            <RefreshCw size={16} className={loading ? 'ax-spin' : ''} />
          </button>
        </div>
      </div>

      <div className="ax-kpis">
        <Kpi
          icon={MessageCircle}
          label="Requests"
          value={d.totals.requests}
          delta={d.totals.requests - d.previous.requests}
          spark={d.series.map((s) => s.requests)}
        />
        <Kpi
          icon={CheckCircle2}
          label="Work finished"
          value={d.totals.finished}
          delta={d.totals.finished - d.previous.finished}
          spark={d.series.map((s) => s.finished)}
        />
        <Kpi
          icon={AlarmClock}
          label="Reminders"
          value={c.reminders}
          note={`${c.open_tasks} open task${c.open_tasks === 1 ? '' : 's'}`}
        />
        <Kpi icon={Brain} label="Memories" value={c.memories} note="saved by you" />
        <Kpi
          icon={FileText}
          label="Documents"
          value={c.documents}
          note="in your knowledge base"
          onClick={() => go('knowledge')}
        />
        <Kpi
          icon={Activity}
          label="Waiting on you"
          value={c.approvals}
          note={`${c.running} task${c.running === 1 ? '' : 's'} running or queued`}
          onClick={() => go('approvals')}
        />
      </div>

      <div className="ax-dash-grid">
        <TrendChart series={d.series} />
        <BarList title="What you asked" rows={kinds} empty="Nothing asked in this range yet." />
        <BarList title="Background tasks" rows={jobs} empty="No background tasks yet." />
      </div>

      <div className="ax-dash-grid three">
        <div className="ax-card ax-feed">
          <div className="ax-card-head">
            <h3>Live activity</h3>
          </div>
          {d.recent.length === 0 ? (
            <p className="ax-empty">Ask Alexa something and it appears here.</p>
          ) : (
            <div className="ax-table-wrap">
              <table className="ax-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Request</th>
                    <th className="ax-wide">Type</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {d.recent.map((r) => (
                    <tr key={r.id}>
                      <td>{when(r.at)}</td>
                      <td className="ax-cut">{r.text}</td>
                      <td className="ax-wide">{KIND_LABEL[r.kind] || cap(r.kind)}</td>
                      <td>
                        <span className={`ax-state ${r.status}`}>
                          {r.status === 'ok' ? <CheckCircle2 size={13} /> : <XCircle size={13} />}{' '}
                          {r.status === 'ok' ? 'Done' : cap(r.status)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <Health />
        <div className="ax-card">
          <div className="ax-card-head">
            <h3>Upcoming reminders</h3>
            <AlarmClock size={15} aria-hidden="true" />
          </div>
          {d.reminders.length === 0 ? (
            <p className="ax-empty">No reminders. Say “Remind me tomorrow at 9 AM to …”.</p>
          ) : (
            <ul className="ax-list">
              {d.reminders.slice(0, 5).map((r) => (
                <li key={r.id} className={r.overdue ? 'late' : ''}>
                  <span>{r.title}</span>
                  <small>{r.overdue ? `Overdue · ${when(r.due)}` : when(r.due)}</small>
                </li>
              ))}
            </ul>
          )}
          <div className="ax-card-head sub">
            <h3>Connected services</h3>
          </div>
          <ul className="ax-services">
            {d.services.map((s) => (
              <li key={s.name}>
                <span className={`ax-state ${s.ok ? 'ok' : 'warn'}`}>
                  {s.ok ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                </span>
                <b>{s.name}</b>
                <small>{s.detail}</small>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ memory and reminders */

function MemoryTab() {
  const [mems, setMems] = useState(null)
  const [tasks, setTasks] = useState(null)
  const [voicePrefs, setVoicePrefs] = useState(null)
  const [newMem, setNewMem] = useState('')
  const [kind, setKind] = useState('preference')
  const [edit, setEdit] = useState(null)
  const [rTitle, setRTitle] = useState('')
  const [rDue, setRDue] = useState('')

  const load = useCallback(() => {
    api('/api/memories')
      .then(setMems)
      .catch((e) => toast.err(e.message))
    api('/api/tasks')
      .then(setTasks)
      .catch((e) => toast.err(e.message))
    api('/api/jarvis/settings')
      .then((s) => setVoicePrefs(s.voice))
      .catch(() => {})
  }, [])
  useEffect(load, [load])

  const reminders = useMemo(
    () => (tasks || []).filter((t) => t.status !== 'done' && t.due).sort((a, b) => new Date(a.due) - new Date(b.due)),
    [tasks],
  )

  const addMem = async (e) => {
    e.preventDefault()
    if (!newMem.trim()) return
    try {
      const m = await api('/api/memories', { method: 'POST', json: { content: newMem.trim(), kind } })
      setMems((x) => [...(x || []), m])
      setNewMem('')
    } catch (err) {
      toast.err(err.message)
    }
  }
  const saveEdit = async () => {
    try {
      const m = await api(`/api/memories/${edit.id}`, { method: 'PATCH', json: { content: edit.content } })
      setMems((x) => x.map((y) => (y.id === m.id ? m : y)))
      setEdit(null)
    } catch (err) {
      toast.err(err.message)
    }
  }
  const delMem = async (id) => {
    try {
      await api(`/api/memories/${id}`, { method: 'DELETE' })
      setMems((x) => x.filter((y) => y.id !== id))
    } catch (err) {
      toast.err(err.message)
    }
  }
  const togglePersonal = async () => {
    const next = { ...voicePrefs, personalize: !voicePrefs.personalize }
    try {
      const s = await api('/api/jarvis/settings', { method: 'PUT', json: { voice: next } })
      setVoicePrefs(s.voice || next)
    } catch (err) {
      toast.err(err.message)
    }
  }
  const addReminder = async (e) => {
    e.preventDefault()
    if (!rTitle.trim() || !rDue) return
    try {
      const t = await api('/api/tasks', {
        method: 'POST',
        json: { title: rTitle.trim(), due: new Date(rDue).toISOString(), notes: 'Added on the Alexa page' },
      })
      setTasks((x) => [t, ...(x || [])])
      setRTitle('')
      setRDue('')
      toast.ok('Reminder saved')
    } catch (err) {
      toast.err(err.message)
    }
  }
  const finish = async (t) => {
    try {
      const u = await api(`/api/tasks/${t.id}`, { method: 'PATCH', json: { status: 'done' } })
      setTasks((x) => x.map((y) => (y.id === t.id ? u : y)))
    } catch (err) {
      toast.err(err.message)
    }
  }
  const delTask = async (t) => {
    try {
      await api(`/api/tasks/${t.id}`, { method: 'DELETE' })
      setTasks((x) => x.filter((y) => y.id !== t.id))
    } catch (err) {
      toast.err(err.message)
    }
  }

  return (
    <section className="ax-dash ax-mem" aria-label="Memory and reminders">
      <div className="ax-card">
        <div className="ax-card-head">
          <h3>What Alexa remembers</h3>
          {voicePrefs && (
            <label className="ax-switch">
              <input type="checkbox" checked={voicePrefs.personalize !== false} onChange={togglePersonal} />
              <span>Use memories in answers</span>
            </label>
          )}
        </div>
        <p className="ax-muted">
          Only what you save here or say as “Remember that …”. Passwords and keys are always refused. Shared with your
          other assistants.
        </p>
        <form className="ax-inline" onSubmit={addMem}>
          <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Kind of memory">
            <option value="preference">Preference</option>
            <option value="instruction">Instruction</option>
            <option value="fact">Fact</option>
          </select>
          <input
            value={newMem}
            onChange={(e) => setNewMem(e.target.value)}
            placeholder="e.g. I prefer short answers in Hinglish"
            aria-label="New memory"
            maxLength={2000}
          />
          <button type="submit" className="ax-btn" disabled={!newMem.trim()}>
            <Plus size={15} /> Remember
          </button>
        </form>
        {mems === null ? (
          <p className="ax-muted">Loading…</p>
        ) : mems.length === 0 ? (
          <p className="ax-empty">No memories yet.</p>
        ) : (
          <ul className="ax-mems">
            {mems.map((x) => (
              <li key={x.id}>
                <span className="ax-tag">{cap(x.kind)}</span>
                {edit?.id === x.id ? (
                  <input
                    value={edit.content}
                    onChange={(e) => setEdit({ ...edit, content: e.target.value })}
                    aria-label="Edit memory"
                    autoFocus
                    onKeyDown={(e) => e.key === 'Enter' && saveEdit()}
                  />
                ) : (
                  <p>{x.content}</p>
                )}
                {edit?.id === x.id ? (
                  <>
                    <button type="button" className="ax-text-btn" onClick={saveEdit}>
                      Save
                    </button>
                    <button type="button" className="ax-text-btn" onClick={() => setEdit(null)}>
                      Cancel
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="ax-round sm"
                      onClick={() => setEdit({ id: x.id, content: x.content })}
                      aria-label="Edit memory"
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      className="ax-round sm"
                      onClick={() => delMem(x.id)}
                      aria-label="Delete memory"
                    >
                      <Trash2 size={14} />
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="ax-card">
        <div className="ax-card-head">
          <h3>Reminders</h3>
          <AlarmClock size={15} aria-hidden="true" />
        </div>
        <p className="ax-muted">
          Say “Remind me tomorrow at 9 AM to …” or add one here. Alexa announces reminders while Autopilot is open on
          this device.
        </p>
        <form className="ax-inline" onSubmit={addReminder}>
          <input
            value={rTitle}
            onChange={(e) => setRTitle(e.target.value)}
            placeholder="What to remind you about"
            aria-label="Reminder"
            maxLength={300}
          />
          <input type="datetime-local" value={rDue} onChange={(e) => setRDue(e.target.value)} aria-label="When" />
          <button type="submit" className="ax-btn" disabled={!rTitle.trim() || !rDue}>
            <Plus size={15} /> Add
          </button>
        </form>
        {tasks === null ? (
          <p className="ax-muted">Loading…</p>
        ) : reminders.length === 0 ? (
          <p className="ax-empty">No reminders set.</p>
        ) : (
          <ul className="ax-mems">
            {reminders.map((t) => {
              const late = new Date(t.due) < new Date()
              return (
                <li key={t.id} className={late ? 'late' : ''}>
                  <span className="ax-tag">{late ? 'Overdue' : when(t.due)}</span>
                  <p>
                    {t.title}
                    {late && <small> · {when(t.due)}</small>}
                  </p>
                  <button type="button" className="ax-text-btn" onClick={() => finish(t)}>
                    <CheckCircle2 size={14} /> Done
                  </button>
                  <button type="button" className="ax-round sm" onClick={() => delTask(t)} aria-label="Delete reminder">
                    <Trash2 size={14} />
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </section>
  )
}

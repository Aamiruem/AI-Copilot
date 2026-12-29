// SkyDive AI: "one AI, one interface" inside Autopilot. SkyDive answers on the ULTRON engine (command router,
// execution modes, memory, multitasking) as its own persona, and this page gathers the brief around it: measured
// status lights, a live system monitor, the dashboard counts, every module (each opens the Autopilot page that does
// the work), the three permission levels, desktop control through Jiwa, recent activity, an on-demand setup report
// and one global STOP. Every status shown is measured by the backend; nothing is assumed.
import {
  Activity,
  AlertTriangle,
  BrainCircuit,
  CheckCircle2,
  ChevronDown,
  Cpu,
  Gauge,
  HardDrive,
  LayoutGrid,
  ListChecks,
  Loader2,
  Lock,
  MemoryStick,
  Mic,
  MicOff,
  MonitorSmartphone,
  OctagonX,
  Play,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Markdown } from '../../components/Markdown'
import { api } from '../../lib/api'
import { jiwaAction, jiwaInstant, useDeskStatus } from '../../lib/desktopAgents'
import { toast } from '../../lib/toast'
import { useVoiceCommand } from '../../lib/useVoiceCommand'
import { openClient, Result } from '../ultron/UltronDeck'
import { MODES, modeOf } from '../ultron/UltronModes'
import { useUltronTalk, useUltronVoice } from '../ultron/ultronTalk'
import '../ultron/deck.css'
import { PcTools } from './PcTools'
import { SkydiveOS } from './SkydiveOS'
import './skydive.css'

const ENDPOINT = '/api/skydive/command'
const LISTEN_KEY = 'skydive.listen'
const SPEAK_KEY = 'skydive.speak'
const FOCUS_KEY = 'skydive.focus'
const LANG_KEY = 'skydive.lang'
const TAB_KEY = 'skydive.tab'
const WAKE = /^\s*(?:(?:hey|hi|ok|okay)\s+)?(?:sky ?dive|sky ?drive|skydiving)\b[\s,.:!-]*/i
const LANGS = [
  ['en-IN', 'English (India)'],
  ['hi-IN', 'हिन्दी / Hinglish'],
  ['en-US', 'English (US)'],
]
const ICON = { ok: CheckCircle2, warn: AlertTriangle, fail: XCircle }
const SUGGESTIONS = [
  'Plan my day: tasks, meetings and a focus block',
  'Research the best open-source vector databases and compare them',
  'Explain this error and how to fix it: ModuleNotFoundError',
  'Write a professional reply declining a meeting politely',
  'Mere aaj ke tasks summarize karo',
  'Open Chrome and search the weather in Delhi',
]
// dashboard tiles: count key, label, page it opens
const TILES = [
  ['conversations', 'Conversations', 'workspace'],
  ['open_tasks', 'Open tasks', 'tasks'],
  ['running', 'Running jobs', 'jobs'],
  ['approvals', 'Waiting approval', 'approvals'],
  ['documents', 'Documents', 'knowledge'],
  ['memories', 'Memories', 'memory'],
  ['unread', 'Notifications', 'notifications'],
]
const uptime = (s) => {
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  return d ? `${d} d ${h} h` : `${h} h ${Math.floor((s % 3600) / 60)} m`
}

function useStored(key, initial) {
  const [v, set] = useState(() => localStorage.getItem(key) ?? initial)
  useEffect(() => localStorage.setItem(key, v), [key, v])
  return [v, set]
}

export function SkyDive({ go }) {
  const [boot, setBoot] = useState(null)
  const [health, setHealth] = useState(null)
  const [mods, setMods] = useState(null)
  const [perms, setPerms] = useState(null)
  const [focusRaw, setFocusRaw] = useStored(FOCUS_KEY, 'assistant')
  const focus = modeOf(focusRaw).id
  const setFocus = useCallback((id) => setFocusRaw(modeOf(id).id), [setFocusRaw])
  const [speak, setSpeak] = useStored(SPEAK_KEY, 'on')
  const speakOn = speak !== 'off'
  // Listening is never on by itself: the wake word and the open microphone are switched on by the user here.
  const [listen, setListen] = useStored(LISTEN_KEY, 'push')
  const [lang, setLang] = useStored(LANG_KEY, localStorage.getItem('life.sttLang') || 'en-IN')
  const [tab, setTab] = useStored(TAB_KEY, 'assistant')
  const [turns, setTurns] = useState([])
  const [text, setText] = useState('')
  const [hud, setHud] = useState('COGNITION')
  const [tick, setTick] = useState(0)
  const [stopping, setStopping] = useState(false)
  const { jv } = useUltronVoice()
  const runRef = useRef(null)
  const listRef = useRef(null)

  // 'ok' | 'updating' (the server does not have SkyDive yet, e.g. while a new version deploys) | 'down'
  const [server, setServer] = useState('ok')
  const loadHealth = useCallback(
    () =>
      api('/api/skydive/health')
        .then((h) => {
          setHealth(h)
          setServer('ok')
        })
        .catch((e) => setServer(e.status === 404 ? 'updating' : 'down')),
    [],
  )
  // Everything the page needs once; what failed is fetched again every 10 s, so a page opened during a deploy
  // or a restart fills itself in as soon as the server answers.
  const need = useRef({ boot: true, mods: true, perms: true })
  useEffect(() => {
    let alive = true
    const load = () => {
      const n = need.current
      const get = (key, url, set) =>
        n[key] &&
        api(url)
          .then((r) => {
            if (!alive) return
            n[key] = false
            set(r)
          })
          .catch(() => {})
      get('boot', '/api/skydive/boot?check=false', setBoot)
      get('mods', '/api/skydive/modules', (r) => setMods(r.modules))
      get('perms', '/api/skydive/permissions', setPerms)
    }
    load()
    const id = setInterval(() => {
      const n = need.current
      if (n.boot || n.mods || n.perms) load()
      else clearInterval(id)
    }, 10000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [])
  useEffect(() => {
    void loadHealth()
    const id = setInterval(() => !document.hidden && loadHealth(), 15000)
    return () => clearInterval(id)
  }, [loadHealth, tick])

  const voice = useVoiceCommand({
    onCommand: (c) => {
      if (c) void runRef.current?.(c, 'voice')
      else if (speakOn) void jv.speak('Yes? I am listening.') // the wake word alone
    },
    wakeWord: listen === 'wake' ? 'skydive' : '',
    lang,
    // after "Hey SkyDive" and an answer, keep talking for 10 s without the wake word
    followUpMs: listen === 'wake' ? 10000 : 0,
    handsFree: listen !== 'push',
    paused: jv.speaking, // never obey its own voice coming back through the microphone
    minWords: listen === 'always' ? 2 : 1,
    onBargeIn: () => jv.stop(),
    name: 'skydive',
    isUser: jv.isUser,
    isEcho: jv.isEcho,
  })

  const {
    ask: talk,
    busy,
    answer,
  } = useUltronTalk({
    focus,
    setFocus,
    jv,
    aloud: speakOn,
    endpoint: ENDPOINT,
    onDone: (r) => {
      if (r.hud) setHud(r.hud)
      if (r.client?.length) openClient(r.client, go)
      setTick((t) => t + 1)
    },
  })

  // On the online site the server cannot reach this PC: desktop work Jiwa can do instantly goes through the PC
  // bridge first, and only the rest goes to the AI. (This PC's own backend does the same thing itself.)
  const ask = useCallback(
    async (q, source) => {
      if (!health?.halted) {
        const desk = await jiwaInstant(q.replace(WAKE, '').trim() || q)
        if (desk) {
          const r = { kind: 'chat', hud: 'GHOST', desktop: true, ...desk }
          setHud('GHOST')
          if (speakOn || source === 'voice') void jv.speak(desk.reply.split('\n')[0])
          setTick((t) => t + 1)
          return r
        }
      }
      return talk(q, source)
    },
    [health?.halted, jv, speakOn, talk],
  )

  const run = useCallback(
    async (raw, source = 'text') => {
      const q = raw?.trim()
      if (!q) return
      const id = `${Date.now()}`
      const started = performance.now()
      setTurns((t) => [...t.slice(-30), { id, q, r: null, at: new Date() }])
      const r = await ask(q, source)
      const ms = Math.round(performance.now() - started)
      setTurns((t) =>
        t.map((x) => (x.id === id ? { ...x, ms, r: r || { kind: 'chat', status: 'failed', reply: '' } } : x)),
      )
    },
    [ask],
  )
  runRef.current = run

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
  }, [turns, answer])

  const submit = (e) => {
    e?.preventDefault()
    if (!text.trim() || busy) return
    void run(text)
    setText('')
  }

  const stopAll = async () => {
    setStopping(true)
    jv.stop()
    voice.stopListening?.()
    try {
      const r = await api('/api/skydive/stop', { method: 'POST', json: {} })
      toast.ok(r.message)
    } catch (err) {
      toast.err(err.message)
    } finally {
      setStopping(false)
      setTick((t) => t + 1)
    }
  }
  const resume = async () => {
    try {
      await api('/api/skydive/resume', { method: 'POST' })
      toast.ok('Resumed. Background work can start again.')
    } catch (err) {
      toast.err(err.message)
    } finally {
      setTick((t) => t + 1)
    }
  }

  const state = busy ? 'thinking' : jv.speaking ? 'speaking' : voice.listening || voice.pushing ? 'listening' : 'idle'
  const mode = modeOf(focus)
  const halted = health?.halted

  return (
    <div className="sd">
      <header className="sd-top">
        <Sky />
        <div className="sd-brand">
          <Orb state={state} />
          <div>
            <p className="sd-eyebrow">Intelligent AI operating assistant</p>
            <h1>SkyDive AI</h1>
            <p className="sd-greet">{boot?.greeting || 'Starting SkyDive…'}</p>
          </div>
        </div>
        <div className="sd-top-side">
          <div className="sd-chips">
            <Chip tone={health ? (health.ok === health.total ? 'ok' : 'warn') : 'wait'}>
              {health ? `${health.ok}/${health.total} systems online` : 'Checking systems…'}
            </Chip>
            <Chip tone={health ? (health.model ? 'ok' : 'fail') : 'wait'}>
              {health ? (health.model ? health.model : 'No AI model') : 'Model…'}
            </Chip>
            {health && <Chip tone="info">{health.where}</Chip>}
            {halted && <Chip tone="fail">STOP is on: actions blocked</Chip>}
          </div>
          <div className="sd-stop-row">
            {halted && perms?.can_stop_all && (
              <button type="button" className="sd-resume" onClick={resume}>
                <Play size={15} /> Resume
              </button>
            )}
            <button
              type="button"
              className="sd-stop"
              onClick={stopAll}
              disabled={stopping}
              title={
                perms?.can_stop_all
                  ? 'Stops all background work, Jiwa and Freefall on this PC, and SkyDive’s voice'
                  : 'Stops Jiwa and Freefall on this PC and SkyDive’s voice'
              }
            >
              {stopping ? <Loader2 size={17} className="sd-spin" /> : <OctagonX size={17} />} STOP
            </button>
          </div>
        </div>
      </header>

      {server !== 'ok' && (
        <p className={`sd-banner b-${server}`} role="status">
          <RefreshCw size={15} className="sd-spin" aria-hidden="true" />
          {server === 'updating'
            ? 'The server is updating to the version with SkyDive. This page fills itself in as soon as it is ready.'
            : 'The server is not answering right now (it may be restarting). Retrying every 15 seconds.'}
        </p>
      )}

      <div className="sd-tabs" role="tablist" aria-label="SkyDive">
        {[
          ['assistant', 'Assistant'],
          ['os', 'Skydive OS'],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'on' : ''}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'os' ? (
        <SkydiveOS go={go} />
      ) : (
        <>
          <div className="sd-grid">
            <section className="sd-panel sd-chat" aria-label="Talk to SkyDive">
              <div className="sd-chat-head">
                <div>
                  <h2>Conversation</h2>
                  <p>
                    {state === 'thinking'
                      ? 'Thinking…'
                      : state === 'speaking'
                        ? 'Speaking'
                        : state === 'listening'
                          ? voice.interim || 'Listening…'
                          : listen === 'wake'
                            ? 'Say “Hey SkyDive” and your request, then keep talking: no wake word for 10 s'
                            : listen === 'always'
                              ? 'Listening for your request'
                              : 'Type, or press the mic and speak'}
                  </p>
                </div>
                <div className="sd-tools">
                  <select
                    value={listen}
                    onChange={(e) => setListen(e.target.value)}
                    aria-label="How SkyDive listens"
                    title="Voice input uses your browser's speech recognition"
                  >
                    <option value="push">Push to talk</option>
                    <option value="wake">Wake word: Hey SkyDive</option>
                    <option value="always">Always listening</option>
                  </select>
                  <select
                    value={lang}
                    onChange={(e) => setLang(e.target.value)}
                    aria-label="Language you speak"
                    title="Language for voice input"
                  >
                    {LANGS.map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="sd-icon"
                    onClick={() => {
                      if (speakOn) jv.stop()
                      setSpeak(speakOn ? 'off' : 'on')
                    }}
                    aria-pressed={speakOn}
                    title={speakOn ? 'Spoken replies on' : 'Spoken replies off'}
                  >
                    {speakOn ? <Volume2 size={16} /> : <VolumeX size={16} />}
                  </button>
                </div>
              </div>

              <div className="sd-modes" role="radiogroup" aria-label="Execution mode">
                {MODES.map(({ id, label, Icon, hue, hint }) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={focus === id}
                    className={focus === id ? 'on' : ''}
                    style={{ '--h': hue }}
                    title={hint}
                    disabled={busy}
                    onClick={() => setFocus(id)}
                  >
                    <Icon size={13} aria-hidden="true" /> {label}
                  </button>
                ))}
              </div>
              <p className="sd-hint">{mode.hint.replaceAll('ULTRON', 'SkyDive')}</p>

              <div className="sd-turns" ref={listRef} aria-live="polite">
                {turns.length === 0 && (
                  <div className="sd-empty">
                    <BrainCircuit size={28} aria-hidden="true" />
                    <p>Ask in English, Hindi or Hinglish. Several tasks in one sentence run in order.</p>
                    <div className="sd-suggest">
                      {SUGGESTIONS.map((s) => (
                        <button key={s} type="button" onClick={() => void run(s)} disabled={busy}>
                          {s}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {turns.map((t, i) => {
                  const live = !t.r && i === turns.length - 1 && answer?.q === t.q ? answer : null
                  const r = t.r || live
                  return (
                    <div key={t.id} className="sd-turn">
                      <p className="sd-q">{t.q}</p>
                      <div className={`sd-a s-${r?.status || 'wait'}`}>
                        <span className="sd-who">SkyDive</span>
                        {!r && (
                          <p className="sd-wait">
                            <Loader2 size={14} className="sd-spin" /> Working on it…
                          </p>
                        )}
                        {r && (r.kind === 'chat' || !r.kind || r.streaming) && (
                          <Markdown
                            text={r.reply || (r.status === 'failed' ? 'That did not work. Try again.' : '')}
                            streaming={Boolean(r.streaming)}
                          />
                        )}
                        {r && r.kind && r.kind !== 'chat' && !r.streaming && (
                          <Result
                            r={r}
                            go={go}
                            onClose={() => {}}
                            setHud={setHud}
                            onChange={() => setTick((x) => x + 1)}
                          />
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>

              <form className="sd-composer" onSubmit={submit}>
                <button
                  type="button"
                  className={`sd-mic ${voice.listening || voice.pushing ? 'on' : ''}`}
                  onClick={() => (voice.listening ? voice.stopListening() : voice.listenOnce())}
                  disabled={!voice.sttSupported || voice.blocked}
                  title={voice.sttSupported ? 'Speak a request' : 'Voice input needs Chrome or Edge'}
                  aria-label="Speak a request"
                >
                  {voice.listening || voice.pushing ? <MicOff size={18} /> : <Mic size={18} />}
                </button>
                <input
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Ask SkyDive anything, or tell it what to get done…"
                  aria-label="Your request"
                  maxLength={2000}
                />
                {jv.speaking && (
                  <button type="button" className="sd-icon" onClick={() => jv.stop()} title="Stop speaking">
                    <Square size={15} />
                  </button>
                )}
                <button type="submit" className="sd-send" disabled={busy || !text.trim()} aria-label="Send">
                  {busy ? <Loader2 size={17} className="sd-spin" /> : <Send size={17} />}
                </button>
              </form>
              {voice.error && <p className="sd-note">{voice.error}</p>}
              {listen !== 'push' && (
                <p className="sd-note">
                  Voice input uses your browser’s speech recognition, which may process audio on the browser maker’s
                  servers. Push to talk keeps the microphone off between requests.
                </p>
              )}
            </section>

            <div className="sd-side">
              <StatusPanel health={health} refresh={loadHealth} hud={hud} />
              <TrailPanel turns={turns} busy={busy} />
              <PulsePanel />
            </div>
          </div>

          <section className="sd-tiles" aria-label="Dashboard">
            {TILES.map(([key, label, view]) => (
              <button key={key} type="button" className="sd-tile" onClick={() => go(view)} title={`Open ${label}`}>
                <b>{health ? (health.counts[key] ?? 0) : '—'}</b>
                <span>{label}</span>
              </button>
            ))}
          </section>

          {perms?.pc_tools && <PcTools />}

          <Panel icon={LayoutGrid} title="Modules" note="Each one opens the Autopilot page that does the work">
            {!mods && <p className="sd-muted">Loading modules…</p>}
            <div className="sd-mods">
              {mods?.map((m) => (
                <button key={m.id} type="button" className={`sd-mod st-${m.state}`} onClick={() => go(m.view)}>
                  <span className="sd-mod-top">
                    <b>{m.title}</b>
                    <em>{m.state === 'ready' ? 'Ready' : m.state === 'setup' ? 'Set up' : 'Limited'}</em>
                  </span>
                  <span>{m.what}</span>
                  {m.note && <small>{m.note}</small>}
                </button>
              ))}
            </div>
          </Panel>

          <div className="sd-grid sd-grid-2">
            <PermissionsPanel perms={perms} halted={halted} />
            <div className="sd-side">
              <DesktopPanel go={go} />
              <ActivityPanel tick={tick} />
            </div>
          </div>

          <SetupPanel />
        </>
      )}
    </div>
  )
}

/** The header's sky: horizon glow and three cloud layers drifting at different speeds (still when motion is off). */
function Sky() {
  return (
    <div className="sd-sky" aria-hidden="true">
      <span className="sd-sun" />
      <span className="sd-clouds c1" />
      <span className="sd-clouds c2" />
      <span className="sd-clouds c3" />
      <span className="sd-horizon" />
    </div>
  )
}

const STATUS_LABEL = { ok: 'Done', pending: 'Needs you', failed: 'Failed', wait: 'Working' }
const took = (ms) => (ms == null ? '' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`)

/** Every request this visit, how it ended and how long it took; multi-part requests list their parts. */
function TrailPanel({ turns, busy }) {
  const items = turns.slice(-8).reverse()
  const done = turns.filter((t) => t.r?.status === 'ok').length
  return (
    <Panel
      icon={ListChecks}
      title="Task trail"
      note={turns.length ? `${done}/${turns.length} done${busy ? ' · working' : ''}` : 'This visit'}
    >
      {!items.length && <p className="sd-muted">Each request you give appears here with its outcome and time.</p>}
      <ol className="sd-trail">
        {items.map((t) => {
          const st = t.r?.status || 'wait'
          const parts = t.r?.parts || []
          const steps = t.r?.steps || []
          return (
            <li key={t.id} className={`st-${st}`}>
              <div className="sd-trail-top">
                <span className="sd-trail-dot" />
                <b title={t.q}>{t.q}</b>
                <em>
                  {STATUS_LABEL[st] || st}
                  {t.ms != null && ` · ${took(t.ms)}`}
                  {t.r?.desktop && ' · PC'}
                </em>
              </div>
              {parts.length > 0 && (
                <ul>
                  {parts.map((p, i) => (
                    <li key={i} className={`st-${p.status}`}>
                      {p.q}
                    </li>
                  ))}
                </ul>
              )}
              {!parts.length && steps.length > 1 && (
                <ul>
                  {steps.map((x, i) => (
                    <li key={i} className={`st-${st}`}>
                      {x}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          )
        })}
      </ol>
    </Panel>
  )
}

function Chip({ tone, children }) {
  return <span className={`sd-chip t-${tone}`}>{children}</span>
}

/** The animated orb: idle glow, listening ripple, thinking spin, speaking pulse. */
function Orb({ state }) {
  return (
    <div className={`sd-orb is-${state}`} role="img" aria-label={`SkyDive is ${state}`}>
      <span className="sd-ring r1" />
      <span className="sd-ring r2" />
      <span className="sd-core" />
    </div>
  )
}

function Panel({ icon: Icon, title, note, action, children, className = '' }) {
  return (
    <section className={`sd-panel ${className}`}>
      <div className="sd-panel-head">
        <h2>
          <Icon size={16} aria-hidden="true" /> {title}
        </h2>
        {action || (note && <span className="sd-muted">{note}</span>)}
      </div>
      {children}
    </section>
  )
}

function StatusPanel({ health, refresh, hud }) {
  return (
    <Panel
      icon={Gauge}
      title="System status"
      action={
        <span className="sd-row">
          <span className="sd-hud">{hud}</span>
          <button type="button" className="sd-icon" onClick={refresh} title="Check again">
            <RefreshCw size={14} />
          </button>
        </span>
      }
    >
      {!health && <p className="sd-muted">Measuring every service…</p>}
      <ul className="sd-lights">
        {health?.services.map((s) => (
          <li key={s.id} className={s.ok ? 't-ok' : 't-warn'}>
            <i aria-label={s.ok ? 'ok' : 'needs attention'} />
            <b>{s.name}</b>
            <span>{s.detail}</span>
          </li>
        ))}
      </ul>
      {health && <p className="sd-muted">Measured now · Autopilot {health.version} · refreshes every 15 s</p>}
    </Panel>
  )
}

function Meter({ icon: Icon, label, value, detail }) {
  const v = Math.max(0, Math.min(100, Number(value) || 0))
  return (
    <div className="sd-meter">
      <div>
        <span>
          <Icon size={14} aria-hidden="true" /> {label}
        </span>
        <b>{value == null ? '—' : `${Math.round(v)}%`}</b>
      </div>
      <i className={v > 85 ? 'hot' : v > 65 ? 'warm' : ''} style={{ '--v': `${v}%` }} />
      {detail && <small>{detail}</small>}
    </div>
  )
}

function PulsePanel() {
  const [p, setP] = useState(null)
  useEffect(() => {
    let alive = true
    const load = () =>
      !document.hidden &&
      api('/api/skydive/pulse')
        .then((x) => alive && setP(x))
        .catch(() => {})
    load()
    const id = setInterval(() => !document.hidden && load(), 5000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [])
  return (
    <Panel icon={Activity} title={`System monitor${p ? ` · ${p.where}` : ''}`}>
      <Meter icon={Cpu} label="Processor" value={p?.cpu} detail={p && `${p.cores} threads`} />
      <Meter
        icon={MemoryStick}
        label="Memory"
        value={p?.memory.percent}
        detail={p && `${p.memory.used_gb} of ${p.memory.total_gb} GB`}
      />
      <Meter
        icon={HardDrive}
        label="Storage"
        value={p?.disk?.percent}
        detail={p?.disk && `${p.disk.free_gb} GB free`}
      />
      {p && (
        <p className="sd-muted">
          {p.processes} processes · up {uptime(p.uptime_s)} · every 5 s
        </p>
      )}
    </Panel>
  )
}

function PermissionsPanel({ perms, halted }) {
  return (
    <Panel icon={Lock} title="Permissions" note="How SkyDive decides what may run">
      {!perms && <p className="sd-muted">Loading…</p>}
      <div className="sd-levels">
        {perms?.levels.map((lv) => (
          <div key={lv.id} className={`sd-level lv-${lv.id}`}>
            <b>{lv.name}</b>
            <p>{lv.rule}</p>
            <ul>
              {lv.examples.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      {perms && (
        <p className="sd-muted">
          Now: STOP is {halted ? 'ON' : 'off'} · PC control:{' '}
          {perms.computer ? 'on for this PC' : `off. ${perms.computer_reason}`}
          {perms.can_stop_all ? ' · you can stop and resume all background work' : ''}
        </p>
      )}
    </Panel>
  )
}

function DesktopPanel({ go }) {
  const { status, error, refresh } = useDeskStatus(8000)
  const [cmd, setCmd] = useState('')
  const [sending, setSending] = useState(false)
  const access = status?.access
  const jiwa = status?.jiwa
  const send = async (action, json) => {
    setSending(true)
    try {
      const r = await jiwaAction(action, json)
      toast.ok(r?.message || 'Sent to Jiwa')
      if (action === 'command') setCmd('')
      void refresh()
    } catch (err) {
      toast.err(err.message)
    } finally {
      setSending(false)
    }
  }
  const ready = access?.enabled !== false && jiwa?.installed
  return (
    <Panel
      icon={MonitorSmartphone}
      title="Desktop control"
      action={
        <button type="button" className="sd-btn" onClick={() => go('jiwa')}>
          Jiwa page
        </button>
      }
    >
      {!status && !error && <p className="sd-muted">Checking the Jiwa desktop app…</p>}
      {error && <p className="sd-muted">{error}</p>}
      {status && !ready && (
        <p className="sd-muted">
          {access && !access.enabled
            ? access.bridgeError || access.reason || 'Desktop control is off for this computer.'
            : 'The Jiwa desktop app is not installed on this PC.'}
        </p>
      )}
      {ready && (
        <>
          <div className="sd-tally">
            <span className={jiwa.running ? 't-ok' : 't-warn'}>
              {jiwa.running ? 'Jiwa running' : 'Jiwa not running'}
            </span>
            {jiwa.running && jiwa.instant && <span className="t-ok">Instant commands</span>}
          </div>
          <form
            className="sd-inline"
            onSubmit={(e) => {
              e.preventDefault()
              if (cmd.trim()) void send('command', { text: cmd.trim() })
            }}
          >
            <input
              value={cmd}
              onChange={(e) => setCmd(e.target.value)}
              placeholder="e.g. wifi settings kholo, brightness 60"
              aria-label="Command for the Jiwa desktop app"
              maxLength={2000}
            />
            <button type="submit" className="sd-btn" disabled={sending || !cmd.trim()}>
              {sending ? <Loader2 size={14} className="sd-spin" /> : <Sparkles size={14} />} Do it
            </button>
          </form>
          <div className="sd-row">
            <button type="button" className="sd-btn" onClick={() => send('open')} disabled={sending}>
              Open Jiwa
            </button>
            <button type="button" className="sd-btn" onClick={() => send('stop')} disabled={sending || !jiwa.running}>
              <Square size={13} /> Stop task
            </button>
          </div>
          <p className="sd-muted">Jiwa asks first before anything that sends, deletes, buys or moves.</p>
        </>
      )}
    </Panel>
  )
}

function ActivityPanel({ tick }) {
  const [items, setItems] = useState(null)
  useEffect(() => {
    api('/api/ultron/log')
      .then((r) => setItems(r.items.slice(0, 6)))
      .catch(() => {})
  }, [tick])
  return (
    <Panel icon={Activity} title="Recent activity">
      {!items && <p className="sd-muted">Loading…</p>}
      {items && items.length === 0 && <p className="sd-muted">Nothing yet. Your requests will appear here.</p>}
      <ul className="sd-log">
        {items?.map((x) => (
          <li key={x.id} className={`t-${x.status === 'ok' ? 'ok' : x.status === 'failed' ? 'fail' : 'warn'}`}>
            <time>{new Date(x.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
            <span>{x.text}</span>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

/** The full verified setup report, run only when asked (it takes a few seconds). */
function SetupPanel() {
  const [report, setReport] = useState(null)
  const [checking, setChecking] = useState(false)
  const check = async () => {
    setChecking(true)
    try {
      setReport((await api('/api/skydive/boot?check=true')).report)
    } catch (e) {
      toast.err(e.message)
    } finally {
      setChecking(false)
    }
  }
  return (
    <Panel
      icon={ShieldCheck}
      title="Setup report"
      action={
        <button type="button" className="sd-btn" onClick={check} disabled={checking}>
          {checking ? <Loader2 size={14} className="sd-spin" /> : <RefreshCw size={14} />}{' '}
          {report ? 'Check again' : 'Run setup check'}
        </button>
      }
    >
      {!report && (
        <p className="sd-muted">
          Checks hardware, software, developer tools, network, AI, voice, desktop control, connected services and
          safety. Read-only: nothing is installed or changed.
        </p>
      )}
      {report && (
        <>
          <div className="sd-tally">
            <span className="t-ok">{report.ok} ready</span>
            <span className="t-warn">{report.warn} optional</span>
            <span className="t-fail">{report.fail} need attention</span>
            <small>
              {report.where} · {new Date(report.checked_at).toLocaleTimeString()}
            </small>
          </div>
          {report.actions.length > 0 && (
            <ol className="sd-actions">
              {report.actions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ol>
          )}
          <div className="sd-sections">
            {report.sections.map((s) => {
              const bad = s.checks.filter((c) => c.status !== 'ok').length
              return (
                <details key={s.title} open={s.checks.some((c) => c.status === 'fail')}>
                  <summary>
                    <ChevronDown size={14} aria-hidden="true" /> {s.title}
                    <em className={bad ? 't-warn' : 't-ok'}>{bad ? `${bad} to review` : 'all ready'}</em>
                  </summary>
                  <ul>
                    {s.checks.map((c) => {
                      const I = ICON[c.status] || AlertTriangle
                      return (
                        <li key={c.check} className={`t-${c.status}`}>
                          <I size={14} aria-label={c.status} />
                          <b>{c.check}</b>
                          <span>{c.detail}</span>
                          {c.fix && <small>{c.fix}</small>}
                        </li>
                      )
                    })}
                  </ul>
                </details>
              )
            })}
          </div>
        </>
      )}
    </Panel>
  )
}

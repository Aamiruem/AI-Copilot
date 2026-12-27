// JIWA (Just Intelligent Workflow Assistant): the personal AI operating system page. JIWA runs on the same engine
// as ULTRON (command router, execution modes, memory, multitasking) with its own identity, and this page gathers
// what the JIWA brief asks for: a verified setup report, voice and chat, the twelve agents, a live task monitor, the
// machine's load, Jiwa desktop control and recent activity. Every status shown here is measured, never assumed.
import {
  Activity,
  AlertTriangle,
  Bot,
  BrainCircuit,
  CheckCircle2,
  ChevronDown,
  Cpu,
  HardDrive,
  ListChecks,
  Loader2,
  MemoryStick,
  Mic,
  MicOff,
  MonitorSmartphone,
  Plus,
  RefreshCw,
  RotateCcw,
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
import { jiwaAction, useDeskStatus } from '../../lib/desktopAgents'
import { toast } from '../../lib/toast'
import { useVoiceCommand } from '../../lib/useVoiceCommand'
import { openClient, Result } from '../ultron/UltronDeck'
import { MODES, modeOf } from '../ultron/UltronModes'
import { useUltronTalk, useUltronVoice } from '../ultron/ultronTalk'
import '../ultron/deck.css'
import './jiwa-ai.css'

const ENDPOINT = '/api/jiwa/command'
const LISTEN_KEY = 'jiwa.listen'
const SPEAK_KEY = 'jiwa.speak'
const FOCUS_KEY = 'jiwa.focus'
const ICON = { ok: CheckCircle2, warn: AlertTriangle, fail: XCircle }
const SUGGESTIONS = [
  'Analyze my PC and tell me what is slowing it down',
  'Research the latest AI agent frameworks and compare them',
  'Plan my day: tasks, meetings and a learning block',
  'Design a RAG chatbot: architecture and first steps',
  'Mere development tasks organize karo',
  'Prepare me for a Python interview with a mock question',
]
const short = (id) => (id || '').slice(0, 8)
const seconds = (j) => {
  if (!j.started_at) return null
  const end = j.finished_at ? new Date(j.finished_at) : new Date()
  return Math.max(0, (end - new Date(j.started_at)) / 1000)
}
const duration = (s) =>
  s == null ? '—' : s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)} m ${Math.round(s % 60)} s`
const uptime = (s) => {
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  return d ? `${d} d ${h} h` : `${h} h ${Math.floor((s % 3600) / 60)} m`
}

/** What only the browser can check: microphone, speakers, camera, speech recognition, notifications, internet. */
async function deviceChecks(voice) {
  const rows = []
  const add = (check, ok, detail, fix = '') =>
    rows.push({ check, status: ok ? 'ok' : ok === null ? 'warn' : 'fail', detail, fix: ok ? '' : fix })
  let devices = []
  try {
    devices = (await navigator.mediaDevices?.enumerateDevices?.()) || []
  } catch {
    devices = []
  }
  const count = (kind) => devices.filter((d) => d.kind === kind).length
  const mics = count('audioinput')
  const outs = count('audiooutput')
  const cams = count('videoinput')
  add('Microphone', mics > 0, mics ? `${mics} found` : 'none found', 'Plug in or enable a microphone.')
  add('Speakers', outs > 0 ? true : null, outs ? `${outs} found` : 'not reported by this browser')
  add('Camera', cams > 0 ? true : null, cams ? `${cams} found` : 'none found (optional, for vision)')
  add(
    'Speech recognition',
    voice.sttSupported,
    voice.sttSupported ? 'available in this browser' : 'not supported here',
    'Use Chrome or Edge for voice input.',
  )
  const n = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
  add('Notifications', n === 'granted' ? true : null, n)
  add('Internet (this device)', navigator.onLine, navigator.onLine ? 'online' : 'offline', 'Check your connection.')
  return { title: 'This device · browser', checks: rows }
}

function useFocusJiwa() {
  const [focus, set] = useState(() => modeOf(localStorage.getItem(FOCUS_KEY)).id)
  const setFocus = useCallback((id) => {
    const next = modeOf(id).id
    localStorage.setItem(FOCUS_KEY, next)
    set(next)
  }, [])
  return [focus, setFocus]
}

export function JiwaAI({ go }) {
  const [boot, setBoot] = useState(null)
  const [device, setDevice] = useState(null)
  const [checking, setChecking] = useState(false)
  const [agents, setAgents] = useState(null)
  const [focus, setFocus] = useFocusJiwa()
  const [speakOn, setSpeakOn] = useState(() => localStorage.getItem(SPEAK_KEY) !== 'off')
  // Listening is never on by itself: "Hey JIWA" and the open microphone are switched on by the user here.
  const [listen, setListen] = useState(() => localStorage.getItem(LISTEN_KEY) || 'push')
  const [turns, setTurns] = useState([])
  const [text, setText] = useState('')
  const [hud, setHud] = useState('COGNITION')
  const [refreshTick, setRefreshTick] = useState(0)
  const { jv } = useUltronVoice()
  const runRef = useRef(null)
  const listRef = useRef(null)

  useEffect(() => localStorage.setItem(SPEAK_KEY, speakOn ? 'on' : 'off'), [speakOn])
  useEffect(() => localStorage.setItem(LISTEN_KEY, listen), [listen])

  const voice = useVoiceCommand({
    onCommand: (c) => {
      if (c) void runRef.current?.(c, 'voice')
      else if (speakOn) void jv.speak('Yes? I am listening.') // the wake word alone
    },
    wakeWord: listen === 'wake' ? 'jiwa' : '',
    lang: localStorage.getItem('life.sttLang') || 'en-IN',
    handsFree: listen !== 'push',
    paused: jv.speaking, // never obey its own voice coming back through the microphone
    minWords: listen === 'always' ? 2 : 1,
    onBargeIn: () => jv.stop(),
    name: 'jiwa',
    isUser: jv.isUser,
    isEcho: jv.isEcho,
  })

  const check = useCallback(async () => {
    setChecking(true)
    try {
      const [b, d] = await Promise.all([api('/api/jiwa/boot?check=true'), deviceChecks(voice)])
      setBoot(b)
      setDevice(d)
    } catch (e) {
      toast.err(e.message)
    } finally {
      setChecking(false)
    }
  }, [voice])

  useEffect(() => {
    api('/api/jiwa/boot?check=false')
      .then((b) => setBoot((old) => old || b))
      .catch(() => {})
    void check()
    api('/api/jiwa/agents')
      .then(setAgents)
      .catch(() => {})
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Greet once per visit, as soon as the browser allows sound (after the first click or key press).
  const greeted = useRef(sessionStorage.getItem('jiwa.greeted') === '1')
  // the server's greeting also reports the setup check ("I verified 31 systems…"); people only hear and see the hello
  const greeting = friendlyGreeting(boot?.greeting)
  useEffect(() => {
    if (!greeting || greeted.current || !speakOn) return undefined
    const say = () => {
      if (greeted.current) return
      greeted.current = true
      sessionStorage.setItem('jiwa.greeted', '1')
      jv.unlock()
      void jv.speak(greeting)
    }
    if (navigator.userActivation?.hasBeenActive) {
      say()
      return undefined
    }
    const opts = { once: true, capture: true }
    window.addEventListener('pointerdown', say, opts)
    window.addEventListener('keydown', say, opts)
    return () => {
      window.removeEventListener('pointerdown', say, opts)
      window.removeEventListener('keydown', say, opts)
    }
  }, [greeting, jv, speakOn])

  const { ask, busy, answer } = useUltronTalk({
    focus,
    setFocus,
    jv,
    aloud: speakOn,
    endpoint: ENDPOINT,
    onDone: (r) => {
      if (r.hud) setHud(r.hud)
      if (r.client?.length) openClient(r.client, go)
      setRefreshTick((t) => t + 1)
    },
  })

  const run = useCallback(
    async (raw, source = 'text') => {
      const q = raw?.trim()
      if (!q) return
      const id = `${Date.now()}`
      setTurns((t) => [...t.slice(-30), { id, q, r: null }])
      const r = await ask(q, source)
      setTurns((t) => t.map((x) => (x.id === id ? { ...x, r: r || { kind: 'chat', status: 'failed', reply: '' } } : x)))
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

  const state = busy ? 'thinking' : jv.speaking ? 'speaking' : voice.listening || voice.pushing ? 'listening' : 'idle'
  const report = boot?.report
  const sections = report ? [device, ...report.sections].filter(Boolean) : []
  const all = sections.flatMap((s) => s.checks)
  const tally = (st) => all.filter((c) => c.status === st).length
  const mode = modeOf(focus)

  return (
    <div className="jx">
      <header className="jx-hero">
        <picture className="jx-hero-art" aria-hidden="true">
          <source media="(max-width: 700px)" srcSet="/images/jiwa-core-800.webp" />
          <img src="/images/jiwa-core.webp" alt="" />
        </picture>
        <div className="jx-hero-text">
          <p className="jx-eyebrow">Personal AI operating system</p>
          <h1>
            JIWA <span>Just Intelligent Workflow Assistant</span>
          </h1>
          <p className="jx-greet">{greeting || 'Initializing JIWA…'}</p>
          <div className="jx-chips">
            <Chip tone={agents ? (agents.model ? 'ok' : 'fail') : 'wait'}>
              {agents ? (agents.model ? 'AI online' : 'AI not connected') : 'Starting…'}
            </Chip>
            <Chip tone={agents ? (agents.ready === agents.total ? 'ok' : 'warn') : 'wait'}>
              {agents ? `${agents.ready} agents ready` : 'Agents…'}
            </Chip>
            {report && tally('fail') > 0 && <Chip tone="fail">{tally('fail')} need attention</Chip>}
            {agents?.halted && <Chip tone="fail">Emergency stop on</Chip>}
          </div>
        </div>
      </header>

      <div className="jx-grid">
        <section className="jx-panel jx-chat" aria-label="Talk to JIWA">
          <div className="jx-chat-head">
            <Core state={state} />
            <div className="jx-chat-title">
              <h2>JIWA conversation</h2>
              <p>
                {state === 'thinking'
                  ? 'Thinking…'
                  : state === 'speaking'
                    ? 'Speaking'
                    : state === 'listening'
                      ? voice.interim || 'Listening…'
                      : listen === 'wake'
                        ? 'Say “Hey JIWA” and your request'
                        : listen === 'always'
                          ? 'Listening for your request'
                          : 'Type, or press the mic and speak'}
              </p>
            </div>
            <div className="jx-chat-tools">
              <select
                value={listen}
                onChange={(e) => setListen(e.target.value)}
                aria-label="How JIWA listens"
                title="Voice input uses your browser's speech recognition"
              >
                <option value="push">Push to talk</option>
                <option value="wake">Wake word: Hey JIWA</option>
                <option value="always">Always listening</option>
              </select>
              <button
                type="button"
                className="jx-icon"
                onClick={() => {
                  if (speakOn) jv.stop()
                  setSpeakOn(!speakOn)
                }}
                aria-pressed={speakOn}
                title={speakOn ? 'Spoken replies on' : 'Spoken replies off'}
              >
                {speakOn ? <Volume2 size={16} /> : <VolumeX size={16} />}
              </button>
            </div>
          </div>

          <div className="jx-modes" role="radiogroup" aria-label="Execution mode">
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
          <p className="jx-mode-hint">{mode.hint.replaceAll('ULTRON', 'JIWA')}</p>

          <div className="jx-turns" ref={listRef} aria-live="polite">
            {turns.length === 0 && (
              <div className="jx-empty">
                <BrainCircuit size={28} aria-hidden="true" />
                <p>Ask in English, Hindi or Hinglish. Several tasks in one sentence are run in order.</p>
                <div className="jx-suggest">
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
                <div key={t.id} className="jx-turn">
                  <p className="jx-q">{t.q}</p>
                  <div className={`jx-a s-${r?.status || 'wait'}`}>
                    <span className="jx-who">JIWA</span>
                    {!r && (
                      <p className="jx-wait">
                        <Loader2 size={14} className="jx-spin" /> Working on it…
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
                        onChange={() => setRefreshTick((x) => x + 1)}
                      />
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          <form className="jx-composer" onSubmit={submit}>
            <button
              type="button"
              className={`jx-mic ${voice.listening || voice.pushing ? 'on' : ''}`}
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
              placeholder="Tell JIWA what you want to accomplish…"
              aria-label="Your request"
              maxLength={2000}
            />
            {jv.speaking && (
              <button type="button" className="jx-icon" onClick={() => jv.stop()} title="Stop speaking">
                <Square size={15} />
              </button>
            )}
            <button type="submit" className="jx-send" disabled={busy || !text.trim()} aria-label="Send">
              {busy ? <Loader2 size={17} className="jx-spin" /> : <Send size={17} />}
            </button>
          </form>
          {voice.error && <p className="jx-note">{voice.error}</p>}
          {listen !== 'push' && (
            <p className="jx-note">
              Voice input uses your browser’s speech recognition, which may process audio on the browser maker’s
              servers. Switch to push to talk to keep the microphone off between requests.
            </p>
          )}
        </section>

        <div className="jx-side">
          <SetupPanel {...{ report, sections, all, tally, check, checking }} />
          <PulsePanel />
        </div>
      </div>

      <AgentsPanel agents={agents} go={go} />

      <div className="jx-grid jx-grid-2">
        <TasksPanel go={go} tick={refreshTick} />
        <div className="jx-side">
          <DesktopPanel go={go} />
          <ActivityPanel tick={refreshTick} hud={hud} />
        </div>
      </div>
    </div>
  )
}

const CHECK_TALK = /\b(verified|systems?|optional|checks?|set up yet|not set up|setup)\b/i
/** Keep the hello and the question; drop the sentences that read out the setup check. */
export function friendlyGreeting(text) {
  if (!text) return ''
  const parts = String(text).split(/(?<=[.!?])\s+/)
  const kept = parts.filter((p) => !CHECK_TALK.test(p))
  return (kept.length ? kept : parts).join(' ')
}

function Chip({ tone, children }) {
  return <span className={`jx-chip t-${tone}`}>{children}</span>
}

/** The animated core: idle glow, listening ripple, thinking spin, speaking pulse. */
function Core({ state }) {
  return (
    <div className={`jx-core is-${state}`} aria-label={`JIWA is ${state}`} role="img">
      <span className="jx-ring r1" />
      <span className="jx-ring r2" />
      <span className="jx-ring r3" />
      <span className="jx-heart" />
    </div>
  )
}

function Panel({ icon: Icon, title, action, children, className = '' }) {
  return (
    <section className={`jx-panel ${className}`}>
      <div className="jx-panel-head">
        <h2>
          <Icon size={16} aria-hidden="true" /> {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  )
}

function SetupPanel({ report, sections, all, tally, check, checking }) {
  const [open, setOpen] = useState(false)
  const fails = report ? tally('fail') : 0
  return (
    <Panel
      icon={ShieldCheck}
      title="System health"
      action={
        report && (
          <button type="button" className="jx-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            <ChevronDown size={14} className={open ? 'jx-rot' : ''} /> {open ? 'Hide details' : 'Details'}
          </button>
        )
      }
    >
      {!report && <p className="jx-muted">Getting everything ready…</p>}
      {report && (
        <p className={`jx-health ${fails ? 't-fail' : 't-ok'}`}>
          {fails
            ? `${fails} item${fails === 1 ? '' : 's'} need${fails === 1 ? 's' : ''} your attention`
            : 'Everything JIWA needs is ready'}
        </p>
      )}
      {report && open && (
        <>
          <button type="button" className="jx-btn" onClick={check} disabled={checking}>
            {checking ? <Loader2 size={14} className="jx-spin" /> : <RefreshCw size={14} />} Check again
          </button>
          <div className="jx-tally">
            <span className="t-ok">{tally('ok')} ready</span>
            <span className="t-warn">{tally('warn')} optional</span>
            <span className="t-fail">{tally('fail')} need attention</span>
            <small>
              {report.where} · checked {new Date(report.checked_at).toLocaleTimeString()}
            </small>
          </div>
          {report.actions.length > 0 && (
            <ol className="jx-actions">
              {report.actions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ol>
          )}
          <div className="jx-sections">
            {sections.map((s) => {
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
          <p className="jx-muted">{all.length} checks, each measured now. Nothing was installed or changed.</p>
        </>
      )}
    </Panel>
  )
}

function Meter({ icon: Icon, label, value, detail }) {
  const v = Math.max(0, Math.min(100, Number(value) || 0))
  return (
    <div className="jx-meter">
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
        <p className="jx-muted">
          {p.processes} processes · up {uptime(p.uptime_s)} · updates every 5 s
        </p>
      )}
    </Panel>
  )
}

const STATE_LABEL = { online: 'Online', limited: 'Limited', offline: 'Offline', halted: 'Halted' }

function AgentsPanel({ agents, go }) {
  return (
    <Panel
      icon={Bot}
      title="Agent network"
      className="jx-agents"
      action={agents && <span className="jx-muted">{agents.greeting}</span>}
    >
      {!agents && <p className="jx-muted">Measuring every agent…</p>}
      <div className="jx-agent-grid">
        {agents?.agents.map((a) => (
          <button
            key={a.id}
            type="button"
            className={`jx-agent st-${a.state}`}
            onClick={() => go(a.view)}
            title={`Open ${a.name}`}
          >
            <span className="jx-agent-top">
              <b>{a.name}</b>
              <em>
                {STATE_LABEL[a.state] || a.state}
                {a.running > 0 && ` · ${a.running} running`}
              </em>
            </span>
            <span className="jx-agent-duty">{a.duty}</span>
            <small>{a.detail}</small>
          </button>
        ))}
      </div>
    </Panel>
  )
}

function TasksPanel({ go, tick }) {
  const [jobs, setJobs] = useState(null)
  const [stats, setStats] = useState(null)
  const [title, setTitle] = useState('')
  const [priority, setPriority] = useState(5)
  const [saving, setSaving] = useState(false)
  const load = useCallback(() => {
    Promise.all([api('/api/jobs?limit=8'), api('/api/jobs-stats')])
      .then(([j, s]) => {
        setJobs(j)
        setStats(s)
      })
      .catch(() => {})
  }, [])
  useEffect(() => {
    load()
    const id = setInterval(() => !document.hidden && load(), 6000)
    return () => clearInterval(id)
  }, [load, tick])
  const add = async (e) => {
    e.preventDefault()
    const t = title.trim()
    if (!t) return
    setSaving(true)
    try {
      await api('/api/jobs', { method: 'POST', json: { title: t.slice(0, 200), prompt: t, agent: 'auto', priority } })
      setTitle('')
      load()
      toast.ok('Task queued. The agents will pick it up.')
    } catch (err) {
      toast.err(err.message)
    } finally {
      setSaving(false)
    }
  }
  const act = async (id, action) => {
    try {
      await api(`/api/jobs/${id}/action`, { method: 'POST', json: { action } })
      load()
    } catch (err) {
      toast.err(err.message)
    }
  }
  const by = stats?.by_status || {}
  return (
    <Panel
      icon={ListChecks}
      title="Multitasking monitor"
      action={
        <button type="button" className="jx-btn" onClick={() => go('jobs')}>
          All tasks
        </button>
      }
    >
      <div className="jx-tally">
        <span className="t-run">{stats ? stats.running_now : '—'} running</span>
        <span>{by.queued || 0} queued</span>
        <span className="t-ok">{by.completed || 0} done</span>
        <span className="t-fail">{by.failed || 0} failed</span>
        {stats && <small>up to {stats.concurrency} at once, independent tasks run in parallel</small>}
      </div>
      <form className="jx-task-add" onSubmit={add}>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="New task for the agents…"
          aria-label="New task"
          maxLength={200}
        />
        <select value={priority} onChange={(e) => setPriority(Number(e.target.value))} aria-label="Priority">
          <option value={1}>P1 urgent</option>
          <option value={3}>P3 high</option>
          <option value={5}>P5 normal</option>
          <option value={8}>P8 low</option>
        </select>
        <button type="submit" className="jx-btn" disabled={saving || !title.trim()}>
          {saving ? <Loader2 size={14} className="jx-spin" /> : <Plus size={14} />} Add
        </button>
      </form>
      {jobs && jobs.length === 0 && (
        <p className="jx-muted">No tasks yet. Add one above, or ask JIWA for an objective.</p>
      )}
      {jobs && jobs.length > 0 && (
        <div className="jx-table-wrap">
          <table className="jx-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Task</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Time</th>
                <th>Needs</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {jobs.map((j) => (
                <tr key={j.id}>
                  <td>
                    <code>{short(j.id)}</code>
                  </td>
                  <td title={j.error || j.result || j.prompt}>
                    {j.title}
                    {j.error && <small className="t-fail">{j.error.slice(0, 90)}</small>}
                  </td>
                  <td>P{j.priority}</td>
                  <td>
                    <span className={`jx-pill p-${j.status}`}>{j.status}</span>
                  </td>
                  <td>{duration(seconds(j))}</td>
                  <td>{j.depends_on.length ? j.depends_on.map(short).join(', ') : '—'}</td>
                  <td>
                    {j.status === 'failed' && (
                      <button type="button" className="jx-icon" onClick={() => act(j.id, 'retry')} title="Retry">
                        <RotateCcw size={14} />
                      </button>
                    )}
                    {['queued', 'running', 'paused'].includes(j.status) && (
                      <button type="button" className="jx-icon" onClick={() => act(j.id, 'cancel')} title="Cancel">
                        <XCircle size={14} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
      title="Desktop control · Jiwa app"
      action={
        <button type="button" className="jx-btn" onClick={() => go('jiwa')}>
          Open Jiwa page
        </button>
      }
    >
      {!status && !error && <p className="jx-muted">Checking the Jiwa desktop app…</p>}
      {error && <p className="jx-muted">{error}</p>}
      {status && !ready && (
        <p className="jx-muted">
          {access && !access.enabled
            ? access.bridgeError || access.reason || 'Desktop control is off for this computer.'
            : 'The Jiwa desktop app is not installed on this PC.'}
        </p>
      )}
      {ready && (
        <>
          <div className="jx-tally">
            <span className={jiwa.running ? 't-ok' : 't-warn'}>{jiwa.running ? 'Running' : 'Not running'}</span>
            {jiwa.running && (
              <span className={jiwa.instant ? 't-ok' : 't-warn'}>
                {jiwa.instant ? 'Instant commands' : 'Slow hand-off'}
              </span>
            )}
            <span className={jiwa.key ? 't-ok' : 't-warn'}>{jiwa.key ? 'Gemini key shared' : 'No Gemini key'}</span>
          </div>
          <form
            className="jx-task-add"
            onSubmit={(e) => {
              e.preventDefault()
              if (cmd.trim()) void send('command', { text: cmd.trim() })
            }}
          >
            <input
              value={cmd}
              onChange={(e) => setCmd(e.target.value)}
              placeholder="e.g. Notepad kholo aur likho hello"
              aria-label="Command for the Jiwa desktop app"
              maxLength={2000}
            />
            <button type="submit" className="jx-btn" disabled={sending || !cmd.trim()}>
              {sending ? <Loader2 size={14} className="jx-spin" /> : <Sparkles size={14} />} Do it
            </button>
          </form>
          <div className="jx-row">
            <button type="button" className="jx-btn" onClick={() => send('open')} disabled={sending}>
              Open
            </button>
            <button type="button" className="jx-btn" onClick={() => send('listen')} disabled={sending || !jiwa.running}>
              <Mic size={14} /> Listen
            </button>
            <button type="button" className="jx-btn" onClick={() => send('stop')} disabled={sending || !jiwa.running}>
              <Square size={13} /> Stop
            </button>
          </div>
          <p className="jx-muted">
            Jiwa clicks and types in your apps. It asks first before anything that sends, deletes, buys or moves.
          </p>
        </>
      )}
    </Panel>
  )
}

function ActivityPanel({ tick, hud }) {
  const [items, setItems] = useState(null)
  useEffect(() => {
    api('/api/ultron/log')
      .then((r) => setItems(r.items.slice(0, 6)))
      .catch(() => {})
  }, [tick])
  return (
    <Panel icon={Activity} title="Recent activity" action={<span className="jx-hud">{hud}</span>}>
      {!items && <p className="jx-muted">Loading…</p>}
      {items && items.length === 0 && <p className="jx-muted">Nothing yet. Your requests will appear here.</p>}
      <ul className="jx-log">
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

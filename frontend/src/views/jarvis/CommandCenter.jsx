// JARVIS Command Center — the holographic workshop HUD.
// Everything on it is live: host telemetry, engines, background tasks (with pause / resume / cancel / retry),
// JARVIS activity, alerts and the emergency stop come from /api/jarvis/hud every few seconds; the command bar and
// mic drive the same JARVIS console (instant skills, multi-task commands, local-first model).
import {
  Activity,
  AlertTriangle,
  BadgeCheck,
  Bell,
  CheckCircle2,
  Cloud,
  Cpu,
  ListChecks,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  Mic,
  OctagonX,
  Pause,
  Play,
  RotateCcw,
  Send,
  Server,
  Sparkles,
  Stethoscope,
  Timer,
  XCircle,
  Zap,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { TaskList } from './TaskList'
import {
  ActiveAgents,
  CoreGlobe,
  CoreOverview,
  LiveFeed,
  LlmStatus,
  MemoryInsights,
  MissionTimeline,
  QuickCommands,
  SystemMonitor,
  VoiceBar,
  feedItems,
  llmProviders,
  missionItems,
} from './CoreDeck'
import './coreDeck.css'
import { Mainframe } from './Mainframe'
import { CommandDeck } from './CommandDeck'
import { Dashboard } from './Dashboard'
import { BrainTrace } from './BrainTrace'
import { api, can, currentUser } from '../../lib/api'
import { toast } from '../../lib/toast'

const POLL_MS = 2500
const CHIPS = [
  { label: 'System status', send: 'System status' },
  { label: 'Weather', send: 'Weather' },
  { label: 'Headlines', send: 'Latest news' },
  { label: 'Multi-task', fill: 'Open YouTube, weather in Delhi and research ' },
  { label: 'Presentation', fill: 'Make a presentation about ' },
  { label: 'Remind me', fill: 'Remind me to ' },
]

function bytes(n) {
  if (!Number.isFinite(n)) return '—'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024
    i++
  }
  return `${n.toFixed(n >= 100 || i === 0 ? 0 : 1)} ${u[i]}`
}
function ago(iso) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  return s < 60 ? `${Math.round(s)}s` : s < 3600 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`
}
function Panel({ title, icon: Icon, children, right, className = '' }) {
  return (
    <section className={`jv-hud-panel ${className}`}>
      <header>
        <Icon size={14} />
        <h3>{title}</h3>
        <span className="sp" />
        {right}
      </header>
      {children}
    </section>
  )
}

const JOB_ACTIONS = {
  running: ['pause', 'cancel'],
  queued: ['pause', 'cancel'],
  paused: ['resume', 'cancel'],
  failed: ['retry'],
  cancelled: ['retry'],
}
const ACTION_ICON = { pause: Pause, resume: Play, cancel: XCircle, retry: RotateCcw }
// which engine answered a request, shown as a small badge in the activity feed
const ENGINE = {
  builtin: { icon: Zap, label: 'skill' },
  local: { icon: Cpu, label: 'local' },
  cloud: { icon: Cloud, label: 'cloud' },
  none: { icon: AlertTriangle, label: 'none' },
}
const STATE_LABEL = {
  idle: 'Standing by',
  listening: 'Listening',
  thinking: 'Thinking',
  processing: 'Working',
  speaking: 'Speaking',
}

function greetingFor(d) {
  const h = d.getHours()
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

/** The headline numbers for today, each with its own icon and tone. */
export function hudStats(hud, alerts) {
  const t = hud?.today
  const c = hud?.tasks?.counts || {}
  const n = (v) => (hud ? v : '—')
  const cloud = t ? Math.max(0, t.requests - t.local - t.instant) : 0
  const active = (c.running || 0) + (c.queued || 0)
  return [
    { id: 'requests', icon: MessageSquare, label: 'Requests today', value: n(t?.requests ?? 0), tone: 'blue' },
    {
      id: 'device',
      icon: Cpu,
      label: 'On-device',
      value: t?.requests ? `${Math.round((t.local / t.requests) * 100)}%` : '—',
      tone: 'green',
    },
    { id: 'instant', icon: Zap, label: 'Instant skills', value: n(t?.instant ?? 0), tone: 'amber' },
    { id: 'cloud', icon: Cloud, label: 'Cloud answers', value: n(cloud), tone: 'violet' },
    { id: 'latency', icon: Timer, label: 'Avg latency', value: t ? `${t.avg_ms} ms` : '—', tone: 'cyan' },
    { id: 'tasks', icon: ListChecks, label: 'Active tasks', value: n(active), tone: active ? 'blue' : 'slate' },
    { id: 'alerts', icon: Bell, label: 'Alerts', value: n(alerts), tone: alerts ? 'red' : 'green' },
  ]
}

const LAYOUTS = [
  ['dash', 'Dashboard'],
  ['command', 'Command Center'],
  ['mainframe', 'Mainframe'],
  ['core', 'AI Core'],
]

export function CommandCenter({
  jv,
  status,
  lastExchange,
  send,
  listen,
  go,
  openTab,
  onConnect,
  setWakeNeeded,
  onMic,
  prefs,
  updatePrefs,
  onHelp,
  held,
  takeControl,
  tabs = [],
  pending,
  greeting,
  onYes,
  onNo,
  stopAll,
  layoutAsk, // { view, n }: a layout asked for by voice
}) {
  // four layouts of the same live data: the dashboard (default), the command center, the starship mainframe and the AI core deck
  const [view, setViewState] = useState(() => {
    try {
      const saved = localStorage.getItem('jarvis.view')
      return LAYOUTS.some(([id]) => id === saved) ? saved : 'dash'
    } catch {
      return 'dash'
    }
  })
  const setView = (v) => {
    setViewState(v)
    try {
      localStorage.setItem('jarvis.view', v)
    } catch {
      /* storage unavailable */
    }
  }
  useEffect(() => {
    if (layoutAsk?.view) setView(layoutAsk.view)
  }, [layoutAsk])
  // full screen: the dashboard fills the whole display (browser full screen when allowed), Esc leaves
  const rootRef = useRef(null)
  const [full, setFull] = useState(false)
  const toggleFull = () => {
    const el = rootRef.current
    if (full) {
      setFull(false)
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {})
      return
    }
    setFull(true)
    el?.requestFullscreen?.().catch(() => {}) // refused (e.g. in a frame): the fixed overlay still covers the app
  }
  useEffect(() => {
    if (!full) return undefined
    const onKey = (e) => e.key === 'Escape' && setFull(false)
    const onFs = () => !document.fullscreenElement && setFull(false)
    window.addEventListener('keydown', onKey)
    document.addEventListener('fullscreenchange', onFs)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('fullscreenchange', onFs)
    }
  }, [full])
  const [hud, setHud] = useState(null)
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const [acting, setActing] = useState('')
  const prevNet = useRef(null)
  const inputRef = useRef(null)
  const user = currentUser()

  const load = useCallback(async () => {
    try {
      const h = await api('/api/jarvis/hud')
      const t = Date.now()
      let rate = 0
      let down = null // bits a second, once there are two readings
      let up = null
      if (prevNet.current) {
        const dt = (t - prevNet.current.t) / 1000
        const d = h.host.net.sent + h.host.net.recv - prevNet.current.total
        rate = dt > 0 && d >= 0 ? d / dt : 0
        if (dt > 0) {
          down = Math.max(0, (h.host.net.recv - prevNet.current.recv) / dt) * 8
          up = Math.max(0, (h.host.net.sent - prevNet.current.sent) / dt) * 8
        }
      }
      prevNet.current = { t, total: h.host.net.sent + h.host.net.recv, ...h.host.net }
      Object.assign(h.host, { netRate: rate, down, up })
      setHud(h)
      setError('')
    } catch (e) {
      setError(e.message)
    }
  }, [])
  useEffect(() => {
    void load()
    const id = setInterval(() => document.visibilityState === 'visible' && load(), POLL_MS)
    return () => clearInterval(id)
  }, [load])
  // slower sources: agents + memory (insights), the owner's tasks with times, the configured models, the version
  const [insights, setInsights] = useState(null)
  const [tasks, setTasks] = useState(null)
  const [models, setModels] = useState(null)
  const [version, setVersion] = useState('')
  const [clock, setClock] = useState(() => new Date())
  const loadSlow = useCallback(() => {
    api('/api/jarvis/insights')
      .then((x) => setInsights(x && x.memory ? x : null))
      .catch(() => {})
    api('/api/tasks')
      .then((x) => setTasks(Array.isArray(x) ? x : []))
      .catch(() => setTasks([]))
  }, [])
  useEffect(() => {
    loadSlow()
    api('/api/chat/models')
      .then((x) => setModels(x && Array.isArray(x.models) ? x : null))
      .catch(() => {})
    api('/health')
      .then((x) => setVersion(typeof x?.version === 'string' ? x.version : ''))
      .catch(() => {})
    const slow = setInterval(() => document.visibilityState === 'visible' && loadSlow(), 30000)
    const tick = setInterval(() => setClock(new Date()), 1000)
    return () => {
      clearInterval(slow)
      clearInterval(tick)
    }
  }, [loadSlow])
  useEffect(() => {
    if (!lastExchange) return
    void load() // a command may have created tasks or traces
    loadSlow()
  }, [lastExchange, load, loadSlow])

  const state =
    status.state && status.state !== 'idle'
      ? status.state
      : status.busy
        ? 'thinking'
        : jv.speaking
          ? 'speaking'
          : status.listening
            ? 'listening'
            : 'idle'
  const submit = (e) => {
    e?.preventDefault()
    const q = text.trim()
    if (!q) return
    setText('')
    send(q) // while JARVIS is busy the console queues it
  }
  const chip = (c) => {
    if (c.send) return send(c.send)
    setText(c.fill)
    inputRef.current?.focus()
  }
  const jobAction = async (job, action) => {
    setActing(`${job.id}:${action}`)
    try {
      await api(`/api/jobs/${job.id}/action`, { method: 'POST', json: { action } })
      toast.ok(`${action[0].toUpperCase()}${action.slice(1)}: ${job.title}`)
      await load()
    } catch (e) {
      toast.err(e)
    } finally {
      setActing('')
    }
  }
  const halt = async (on) => {
    setActing('halt')
    try {
      if (on)
        await api('/api/control/emergency-stop', { method: 'POST', json: { reason: 'Emergency stop from JARVIS' } })
      else await api('/api/control/resume', { method: 'POST' })
      toast.ok(on ? 'Emergency stop: all background work halted' : 'Operations resumed')
      jv.speak(on ? 'Emergency stop engaged. All background work is halted.' : 'Operations resumed.')
      await load()
    } catch (e) {
      toast.err(e)
    } finally {
      setActing('')
    }
  }

  const h = hud?.host
  const counts = hud?.tasks.counts || {}
  const r = lastExchange?.r
  const halted = hud?.halt?.on
  const degraded = (hud?.workers || []).filter((w) => w.state === 'stalled')
  const alerts = (halted ? 1 : 0) + (hud?.approvals || 0) + (hud?.monitors.alerts.length || 0) + degraded.length
  const now = new Date()
  const first = (user?.name || '').trim().split(/\s+/)[0]
  const actions = [
    { id: 'talk', icon: Mic, label: status.pushing ? 'Listening…' : 'Talk to JARVIS', run: listen, primary: true },
    { id: 'doctor', icon: Stethoscope, label: 'Run diagnostics', run: () => openTab?.('doctor') },
    { id: 'jobs', icon: ListChecks, label: 'All tasks', run: () => go?.('jobs') },
    {
      id: 'approvals',
      icon: BadgeCheck,
      label: 'Approvals',
      count: hud?.approvals || 0,
      run: () => go?.('approvals'),
    },
  ]

  const providers = llmProviders(models, hud?.engines)
  if (view === 'dash')
    return (
      <Dashboard
        {...{
          hud,
          error,
          state,
          status,
          jv,
          lastExchange,
          insights,
          clock,
          user,
          tabs,
          pending,
          greeting,
          onYes,
          onNo,
        }}
        {...{ send, listen, go, openTab, onConnect, onMic, halt, acting, stopAll, held, takeControl }}
        setView={setView}
        canControl={can(user, 'system.control')}
      />
    )
  const fill = (t) => {
    setText(t)
    inputRef.current?.focus()
  }
  return (
    <div
      ref={rootRef}
      className={`jv-hud jv-cd jv-cd-${state} ${view === 'mainframe' ? 'jv-hud-mf' : ''} ${full ? 'jv-hud-full' : ''}`}
    >
      <div className="jv-hud-scan" aria-hidden="true" />

      <header className={`jv-hud-head jv-cd-head ${view === 'mainframe' ? 'slim' : ''}`}>
        <span className={`jv-cd-sys-pill ${halted ? 'crit' : degraded.length ? 'warn' : 'ok'}`}>
          System status <b>{halted ? 'EMERGENCY STOP' : degraded.length ? 'DEGRADED' : 'OPTIMAL'}</b>
        </span>
        {view !== 'mainframe' && (
          <>
            <div className="jv-hud-title">
              <h2>J.A.R.V.I.S</h2>
              <p>
                {greetingFor(now)}
                {first ? `, ${first}` : ''} · <b className={`st ${state}`}>{STATE_LABEL[state] || state}</b>
              </p>
            </div>
            <div className="jv-cd-clock" aria-live="off">
              <small>
                {clock.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
              </small>
              <b>{clock.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</b>
            </div>
          </>
        )}
        <div className="jv-cd-view" role="tablist" aria-label="Dashboard layout">
          {LAYOUTS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={view === id}
              className={view === id ? 'on' : ''}
              onClick={() => setView(id)}
            >
              {label}
            </button>
          ))}
        </div>
        {view !== 'core' && (
          <button
            type="button"
            className="jv-cd-full"
            aria-pressed={full}
            onClick={toggleFull}
            title={full ? 'Leave full screen (Esc)' : 'Show the dashboard on the whole screen'}
          >
            {full ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            {full ? 'Exit full screen' : 'Full screen'}
          </button>
        )}
        {view === 'core' && (
          <nav className="jv-hud-actions" aria-label="Quick actions">
            {actions.map((a) => (
              <button key={a.id} type="button" className={a.primary ? 'primary' : ''} onClick={a.run}>
                <a.icon size={14} />
                {a.label}
                {a.count > 0 && <b className="jv-hud-badge">{a.count}</b>}
              </button>
            ))}
          </nav>
        )}
      </header>

      {view === 'core' && (
        <div className="jv-hud-stats">
          {hudStats(hud, alerts).map((s) => (
            <div key={s.id} className={`jv-hud-stat ${s.tone}`}>
              <span className="ic" aria-hidden="true">
                <s.icon size={16} />
              </span>
              <div>
                <b>{s.value}</b>
                <small>{s.label}</small>
              </div>
            </div>
          ))}
        </div>
      )}
      {error && (
        <p className="jv-hud-pill crit" title={error}>
          <AlertTriangle size={12} /> Telemetry offline: {error}
        </p>
      )}
      {hud && !hud.engines.cloud.ok && !hud.engines.local.ok && (
        <button type="button" className="jv-hud-pill warn" onClick={onConnect} title={hud.engines.cloud.setup}>
          <Sparkles size={12} /> No AI model: connect one so JARVIS can answer more than instant skills
        </button>
      )}

      {pending && (
        <div className="jv-hud-pending" role="alert">
          <span>{pending.label}?</span>
          <button type="button" className="jv-btn sm primary" onClick={onYes}>
            Yes
          </button>
          <button type="button" className="jv-btn sm" onClick={onNo}>
            No
          </button>
        </div>
      )}
      {view === 'command' ? (
        <CommandDeck
          {...{ hud, state, status, tasks, providers, insights, version, jv, lastExchange, prefs, updatePrefs }}
          {...{ send, listen, go, openTab, onConnect, onMic, setWakeNeeded, onHelp, held, takeControl, halt, acting }}
          fmt={bytes}
          jobAction={jobAction}
          canControl={can(user, 'system.control')}
          reload={() => {
            void load()
            loadSlow()
          }}
        />
      ) : view === 'mainframe' ? (
        <Mainframe
          hud={hud}
          error={error}
          state={state}
          status={status}
          version={version}
          lastExchange={lastExchange}
          send={send}
          listen={listen}
          openTab={openTab}
          go={go}
          onMic={onMic}
          canControl={can(user, 'system.control')}
          halt={halt}
          acting={acting}
        />
      ) : (
        <>
          <div className="jv-cd-grid">
            <CoreOverview hud={hud} insights={insights} status={status} providers={providers} jv={jv} />
            <div className="jv-cd-center">
              <CoreGlobe state={state} cpu={h?.cpu || 0} mem={h?.mem.percent || 0} version={version} onClick={listen} />
              <form className="jv-hud-cmd" onSubmit={submit}>
                <button type="button" className={`jv-hud-mic ${status.listening ? 'on' : ''}`} onClick={listen}>
                  <Mic size={16} />
                  <span className="sr-only">Talk to JARVIS</span>
                </button>
                <input
                  ref={inputRef}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Command JARVIS — e.g. “open YouTube, weather in Delhi and research fusion power”"
                  aria-label="Command"
                />
                <button type="submit" disabled={!text.trim()} aria-label="Send">
                  {status.busy ? <Loader2 size={16} className="jv-spin" /> : <Send size={16} />}
                </button>
              </form>
              <div className="jv-hud-chips">
                {CHIPS.map((c) => (
                  <button key={c.label} onClick={() => chip(c)}>
                    {c.label}
                  </button>
                ))}
              </div>
              {lastExchange && (
                <div className="jv-hud-xmit" aria-live="polite">
                  <div className="q">› {lastExchange.q}</div>
                  {r?.tasks ? (
                    <>
                      <div className="a">{r.reply.split('\n')[0]}</div>
                      <TaskList tasks={r.tasks} />
                    </>
                  ) : (
                    <div className="a">{lastExchange.error ? `⚠ ${lastExchange.error}` : r?.reply}</div>
                  )}
                  <BrainTrace brain={r?.brain} />
                </div>
              )}
            </div>
            <LiveFeed items={feedItems(hud, insights)} go={go} openTab={openTab} onConnect={onConnect} />
            <ActiveAgents agents={insights?.agents} openTab={openTab} />
            <MissionTimeline
              items={tasks ? missionItems(tasks, clock) : null}
              go={go}
              onAdd={() => fill('Remind me to ')}
            />
            <QuickCommands listen={listen} fill={fill} go={go} openTab={openTab} />
            <SystemMonitor host={h} netRate={h?.netRate || 0} fmt={bytes} />
            <MemoryInsights insights={insights} hud={hud} go={go} />
            <LlmStatus providers={providers} go={go} />
          </div>

          <div className="jv-cd-ops">
            <div className="jv-cd-opsrow">
              <Panel
                title="Task command center"
                icon={ListChecks}
                right={
                  <button className="jv-hud-link" onClick={() => go?.('jobs')}>
                    All tasks
                  </button>
                }
              >
                <div className="jv-hud-counts">
                  {['running', 'queued', 'paused', 'completed', 'failed'].map((k) => (
                    <span key={k} className={k}>
                      <b>{counts[k] || 0}</b> {k}
                    </span>
                  ))}
                </div>
                <ul className="jv-hud-jobs">
                  {(hud?.tasks.items || []).slice(0, 6).map((j) => (
                    <li key={j.id} className={j.status}>
                      <i className="dot" />
                      <div>
                        <b>{j.title}</b>
                        <small>
                          {j.agent || 'agent'} · {j.status}
                          {j.attempts > 1 ? ` · try ${j.attempts}` : ''}
                        </small>
                      </div>
                      {(JOB_ACTIONS[j.status] || []).map((a) => {
                        const Icon = ACTION_ICON[a]
                        return (
                          <button
                            key={a}
                            title={a}
                            aria-label={`${a} ${j.title}`}
                            disabled={Boolean(acting)}
                            onClick={() => jobAction(j, a)}
                          >
                            {acting === `${j.id}:${a}` ? <Loader2 size={13} className="jv-spin" /> : <Icon size={13} />}
                          </button>
                        )
                      })}
                    </li>
                  ))}
                  {hud && !hud.tasks.items.length && (
                    <li className="jv-hud-empty">
                      No background tasks. Long jobs from the Workspace and agents show here.
                    </li>
                  )}
                </ul>
              </Panel>
              <Panel title="Agent activity" icon={MessageSquare} right={<small className="jv-dim">latest 7</small>}>
                <ul className="jv-hud-feed">
                  {(hud?.activity || []).slice(0, 7).map((t) => {
                    const eng = ENGINE[t.engine] || { icon: Activity, label: t.engine || 'agent' }
                    return (
                      <li key={t.id}>
                        <span className={`eng ${t.engine}`}>
                          <eng.icon size={10} /> {eng.label}
                        </span>
                        <div>
                          <b>{t.query}</b>
                          <small>{t.reply}</small>
                        </div>
                        <time>{ago(t.created_at)}</time>
                      </li>
                    )
                  })}
                  {hud && !hud.activity.length && <li className="jv-hud-empty">No requests yet. Say “Hey Jarvis”.</li>}
                </ul>
              </Panel>
              <Panel
                title="Alerts"
                icon={Bell}
                className={alerts ? 'alert' : ''}
                right={alerts ? <b className="jv-hud-badge">{alerts}</b> : null}
              >
                <ul className="jv-hud-alerts">
                  {halted && (
                    <li className="crit">
                      <OctagonX size={13} /> Emergency stop is on{hud.halt.reason ? `: ${hud.halt.reason}` : ''}
                    </li>
                  )}
                  {hud?.approvals > 0 && (
                    <li className="warn">
                      <button className="jv-hud-link" onClick={() => go?.('approvals')}>
                        {hud.approvals} action{hud.approvals === 1 ? '' : 's'} waiting for your approval
                      </button>
                    </li>
                  )}
                  {hud?.monitors.alerts.map((m) => (
                    <li key={m} className="warn">
                      <AlertTriangle size={13} /> Monitor: {m}
                    </li>
                  ))}
                  {degraded.map((w) => (
                    <li key={w.name} className="warn">
                      <AlertTriangle size={13} /> Worker {w.label || w.name}: {w.state}
                    </li>
                  ))}
                  {hud?.notifications.map((n, i) => (
                    <li key={i}>
                      <Bell size={13} /> {n.title}
                    </li>
                  ))}
                  {hud && !alerts && !hud.notifications.length && (
                    <li className="ok">
                      <CheckCircle2 size={13} /> All clear · {hud.reminders} open reminder
                      {hud.reminders === 1 ? '' : 's'} · {hud.monitors.total} monitor
                      {hud.monitors.total === 1 ? '' : 's'}
                    </li>
                  )}
                </ul>
                {can(user, 'system.control') && hud && (
                  <button
                    className={`jv-hud-estop ${halted ? 'resume' : ''}`}
                    onClick={() => halt(!halted)}
                    disabled={acting === 'halt'}
                  >
                    {halted ? <Play size={14} /> : <OctagonX size={14} />}
                    {halted ? 'Resume operations' : 'Emergency stop'}
                  </button>
                )}
              </Panel>
              {hud?.workers?.length > 0 && (
                <Panel title="Services" icon={Server}>
                  <ul className="jv-hud-svcs">
                    {hud.workers.map((w) => (
                      <li key={w.name} className={`s-${w.state.replace(' ', '-')}`} title={w.last_error || ''}>
                        <i aria-hidden="true" />
                        <span>{w.label}</span>
                        <small>{w.state}</small>
                      </li>
                    ))}
                  </ul>
                </Panel>
              )}
            </div>
          </div>

          <VoiceBar state={state} status={status} listen={listen} openTab={openTab} setWakeNeeded={setWakeNeeded} />
        </>
      )}
    </div>
  )
}

// JARVIS Command Center — the holographic workshop HUD.
// Everything on it is live: host telemetry, engines, background tasks (with pause / resume / cancel / retry),
// JARVIS activity, alerts and the emergency stop come from /api/jarvis/hud every few seconds; the command bar and
// mic drive the same JARVIS console (instant skills, multi-task commands, local-first model).
import {
  Activity,
  AlertTriangle,
  BadgeCheck,
  Battery,
  BatteryCharging,
  Bell,
  CheckCircle2,
  Cloud,
  Cpu,
  HardDrive,
  LayoutDashboard,
  ListChecks,
  Loader2,
  MemoryStick,
  MessageSquare,
  Mic,
  Network,
  OctagonX,
  Pause,
  Play,
  RotateCcw,
  Send,
  Server,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Timer,
  XCircle,
  Zap,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { TaskList } from './TaskList'
import { BrainTrace } from './BrainTrace'
import { api, can, currentUser } from '../../lib/api'
import { toast } from '../../lib/toast'

const POLL_MS = 2500
const HISTORY = 48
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
function duration(s) {
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`
}
function ago(iso) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  return s < 60 ? `${Math.round(s)}s` : s < 3600 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`
}
const level = (p) => (p >= 90 ? 'crit' : p >= 70 ? 'warn' : 'ok')

function Spark({ data, max = 100 }) {
  if (data.length < 2) return <svg className="jv-hud-spark" viewBox="0 0 100 24" />
  const pts = data.map((v, i) => `${(i / (HISTORY - 1)) * 100},${24 - (Math.min(v, max) / max) * 22}`).join(' ')
  return (
    <svg className="jv-hud-spark" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={`0,24 ${pts} ${((data.length - 1) / (HISTORY - 1)) * 100},24`} className="fill" />
      <polyline points={pts} className="line" />
    </svg>
  )
}

function Bar({ icon: Icon, label, pct, detail }) {
  return (
    <div className="jv-hud-bar">
      <div className="jv-hud-bar-h">
        <Icon size={13} /> {label}
        <span className="sp" />
        <b>{Math.round(pct)}%</b>
      </div>
      <div className={`jv-hud-track ${level(pct)}`}>
        <i style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
      {detail && <small>{detail}</small>}
    </div>
  )
}

/** The arc reactor: rings rotate, the inner arcs show CPU and memory, the core pulses with JARVIS's state. */
function Reactor({ state, cpu, mem, onClick }) {
  const arc = (r, pct) => {
    const c = 2 * Math.PI * r
    return { strokeDasharray: `${(Math.min(100, pct) / 100) * c} ${c}` }
  }
  const now = new Date()
  return (
    <button className={`jv-hud-reactor ${state}`} onClick={onClick} aria-label={`JARVIS is ${state}. Talk to JARVIS`}>
      <svg viewBox="0 0 400 400" aria-hidden="true">
        <defs>
          <radialGradient id="jvHudCore">
            <stop offset="0%" stopColor="#e9fbff" />
            <stop offset="35%" stopColor="var(--hud-c)" stopOpacity="0.9" />
            <stop offset="100%" stopColor="var(--hud-c)" stopOpacity="0" />
          </radialGradient>
        </defs>
        <g className="spin slow">
          <circle cx="200" cy="200" r="192" className="ticks" />
        </g>
        <g className="spin rev">
          {[0, 90, 180, 270].map((a) => (
            <path key={a} d="M 200 30 A 170 170 0 0 1 320 80" className="seg" transform={`rotate(${a} 200 200)`} />
          ))}
        </g>
        <circle cx="200" cy="200" r="152" className="thin" />
        <circle cx="200" cy="200" r="138" className="track" />
        <circle cx="200" cy="200" r="138" className="val cpu" style={arc(138, cpu)} transform="rotate(-90 200 200)" />
        <circle cx="200" cy="200" r="124" className="track" />
        <circle cx="200" cy="200" r="124" className="val mem" style={arc(124, mem)} transform="rotate(-90 200 200)" />
        <g className="spin">
          <circle cx="200" cy="200" r="104" className="dash" />
        </g>
        <circle cx="200" cy="200" r="92" fill="url(#jvHudCore)" className="glow" />
        <circle cx="200" cy="200" r="58" className="core" />
        <text x="200" y="192" className="t1">
          {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </text>
        <text x="200" y="218" className="t2">
          {state.toUpperCase()}
        </text>
      </svg>
      <span className="jv-hud-reactor-legend">
        <i className="cpu" /> CPU {Math.round(cpu)}% <i className="mem" /> RAM {Math.round(mem)}%
      </span>
    </button>
  )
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

export function CommandCenter({ jv, status, lastExchange, send, listen, go, openTab, onConnect }) {
  const [hud, setHud] = useState(null)
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const [hist, setHist] = useState({ cpu: [], net: [] })
  const [acting, setActing] = useState('')
  const prevNet = useRef(null)
  const inputRef = useRef(null)
  const user = currentUser()

  const load = useCallback(async () => {
    try {
      const h = await api('/api/jarvis/hud')
      const t = Date.now()
      let rate = 0
      if (prevNet.current) {
        const dt = (t - prevNet.current.t) / 1000
        const d = h.host.net.sent + h.host.net.recv - prevNet.current.total
        rate = dt > 0 && d >= 0 ? d / dt : 0
      }
      prevNet.current = { t, total: h.host.net.sent + h.host.net.recv }
      h.host.netRate = rate
      setHud(h)
      setError('')
      setHist((x) => ({ cpu: [...x.cpu, h.host.cpu].slice(-HISTORY), net: [...x.net, rate].slice(-HISTORY) }))
    } catch (e) {
      setError(e.message)
    }
  }, [])
  useEffect(() => {
    void load()
    const id = setInterval(() => document.visibilityState === 'visible' && load(), POLL_MS)
    return () => clearInterval(id)
  }, [load])
  useEffect(() => {
    if (lastExchange) void load() // a command may have created tasks or traces
  }, [lastExchange, load])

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
    if (!q || status.busy) return
    setText('')
    send(q)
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
    { id: 'talk', icon: Mic, label: status.listening ? 'Listening…' : 'Talk to JARVIS', run: listen, primary: true },
    { id: 'doctor', icon: Stethoscope, label: 'Run diagnostics', run: () => openTab?.('doctor') },
    { id: 'jobs', icon: ListChecks, label: 'All tasks', run: () => go?.('jobs') },
    {
      id: 'approvals',
      icon: BadgeCheck,
      label: 'Approvals',
      count: hud?.approvals || 0,
      run: () => go?.('approvals'),
    },
    {
      id: 'live',
      icon: LayoutDashboard,
      label: 'Live dashboards',
      run: () => document.getElementById('jv-live')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    },
  ]

  return (
    <div className="jv-hud">
      <div className="jv-hud-scan" aria-hidden="true" />

      <header className="jv-hud-head">
        <span className={`jv-hud-state ${state}`} aria-hidden="true">
          <Sparkles size={18} />
        </span>
        <div className="jv-hud-title">
          <h2>Command Center</h2>
          <p>
            {greetingFor(now)}
            {first ? `, ${first}` : ''} ·{' '}
            {now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })} ·{' '}
            <b className={`st ${state}`}>{STATE_LABEL[state] || state}</b>
          </p>
        </div>
        <nav className="jv-hud-actions" aria-label="Quick actions">
          {actions.map((a) => (
            <button key={a.id} type="button" className={a.primary ? 'primary' : ''} onClick={a.run}>
              <a.icon size={14} />
              {a.label}
              {a.count > 0 && <b className="jv-hud-badge">{a.count}</b>}
            </button>
          ))}
        </nav>
      </header>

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

      <div className="jv-hud-top">
        {hud?.engines.local.hosted && !hud.engines.local.ok ? (
          <span
            className="jv-hud-pill muted"
            title="The online server has no local engine; local models run only when Autopilot runs on your PC."
          >
            <Cpu size={12} /> Local · on your PC only
          </span>
        ) : (
          <span className={`jv-hud-pill ${hud?.engines.local.ok ? 'ok' : 'off'}`}>
            <Cpu size={12} /> Local {hud?.engines.local.ok ? hud.engines.local.models[0] || 'ready' : 'offline'}
          </span>
        )}
        {hud && !hud.engines.cloud.ok ? (
          <button type="button" className="jv-hud-pill warn" onClick={onConnect} title={hud.engines.cloud.setup}>
            <Sparkles size={12} /> Connect AI model
          </button>
        ) : (
          <span className={`jv-hud-pill ${hud?.engines.cloud.ok ? 'ok' : 'off'}`}>
            <Sparkles size={12} /> Cloud {hud?.engines.cloud.ok ? hud.engines.cloud.model || 'ready' : '…'}
          </span>
        )}
        <span className={`jv-hud-pill ${halted ? 'crit' : 'ok'}`}>
          <ShieldCheck size={12} /> {halted ? 'EMERGENCY STOP' : 'Systems nominal'}
        </span>
        {error && (
          <span className="jv-hud-pill crit" title={error}>
            <AlertTriangle size={12} /> Telemetry offline
          </span>
        )}
        <span className="sp" />
        {h && (
          <span className="jv-hud-meta">
            {h.os} · up {duration(h.uptime_s)} · {h.processes} processes
          </span>
        )}
      </div>

      <div className="jv-hud-stage">
        {/* ---------------- left wing: telemetry */}
        <div className="jv-hud-wing left">
          <Panel title="System" icon={Activity} right={<small className="jv-dim">API host</small>}>
            {h ? (
              <>
                <Bar icon={Cpu} label="CPU" pct={h.cpu} />
                <Spark data={hist.cpu} />
                <div className="jv-hud-cores" title="Per-core load">
                  {h.cores.map((c, i) => (
                    <i key={i} className={level(c)} style={{ height: `${Math.max(6, c)}%` }} />
                  ))}
                </div>
                <Bar
                  icon={MemoryStick}
                  label="Memory"
                  pct={h.mem.percent}
                  detail={`${bytes(h.mem.used)} of ${bytes(h.mem.total)}`}
                />
                <Bar
                  icon={HardDrive}
                  label="Disk"
                  pct={h.disk.percent}
                  detail={`${bytes(h.disk.used)} of ${bytes(h.disk.total)}`}
                />
                <div className="jv-hud-bar">
                  <div className="jv-hud-bar-h">
                    <Network size={13} /> Network
                    <span className="sp" />
                    <b>{bytes(h.netRate)}/s</b>
                  </div>
                  <Spark data={hist.net} max={Math.max(1024, ...hist.net)} />
                </div>
                {h.battery && (
                  <div className="jv-hud-bar-h">
                    {h.battery.plugged ? <BatteryCharging size={13} /> : <Battery size={13} />} Battery
                    <span className="sp" />
                    <b>
                      {h.battery.percent}% {h.battery.plugged ? '· charging' : ''}
                    </b>
                  </div>
                )}
              </>
            ) : (
              <div className="jv-hud-empty">
                <Loader2 size={16} className="jv-spin" /> Connecting to telemetry…
              </div>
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

        {/* ---------------- center: reactor + command */}
        <div className="jv-hud-center">
          <Reactor state={state} cpu={h?.cpu || 0} mem={h?.mem.percent || 0} onClick={listen} />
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
            <button type="submit" disabled={!text.trim() || status.busy} aria-label="Send">
              {status.busy ? <Loader2 size={16} className="jv-spin" /> : <Send size={16} />}
            </button>
          </form>
          <div className="jv-hud-chips">
            {CHIPS.map((c) => (
              <button key={c.label} onClick={() => chip(c)} disabled={status.busy && !c.fill}>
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

        {/* ---------------- right wing: tasks, activity, alerts */}
        <div className="jv-hud-wing right">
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
                  <CheckCircle2 size={13} /> All clear · {hud.reminders} open reminder{hud.reminders === 1 ? '' : 's'} ·{' '}
                  {hud.monitors.total} monitor{hud.monitors.total === 1 ? '' : 's'}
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
        </div>
      </div>
    </div>
  )
}

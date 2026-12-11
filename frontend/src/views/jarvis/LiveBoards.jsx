// The JARVIS tab pictures, built for real: each board follows its banner's design (Command Center, automation
// metrics, agent control panel, orchestration, automation platform) and every number, chart, list and button runs
// on live data from /api/jarvis/insights. Nothing is decorative: an empty series says "no data yet".
import {
  Activity,
  AlertTriangle,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  Clock,
  Cpu,
  DollarSign,
  Gauge,
  Info,
  ListChecks,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Users,
  X,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useId, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import './liveBoards.css'

export const BOARD_TABS = new Set(['hud', 'monitors', 'engines', 'doctor', 'abilities'])
const POLL_MS = 30000

export function useInsights(enabled = true) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    try {
      setData(await api('/api/jarvis/insights'))
      setError('')
    } catch (e) {
      setError(e.message || 'Could not load the live numbers.')
    }
  }, [])
  useEffect(() => {
    if (!enabled) return undefined
    void load()
    const t = setInterval(() => document.visibilityState === 'visible' && void load(), POLL_MS)
    return () => clearInterval(t)
  }, [enabled, load])
  return { data, error, reload: load }
}

// ---------------------------------------------------------------- formatting
export const money = (v) => (v == null ? '—' : v >= 1 || v === 0 ? `$${v.toFixed(2)}` : `$${v.toFixed(4)}`)
export const pct = (v) => (v == null ? '—' : `${v % 1 ? v.toFixed(1) : v}%`)
const ms = (v) => (v == null ? '—' : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${v} ms`)
/** "+12.4% vs last month", or '' when there is nothing honest to compare with. */
export function delta(now, before, label, unit = '%') {
  if (now == null || before == null) return ''
  if (unit === 'pt') {
    const d = Math.round((now - before) * 10) / 10
    return `${d >= 0 ? '+' : ''}${d} pts ${label}`
  }
  if (!before) return ''
  const d = Math.round(((now - before) / before) * 1000) / 10
  return `${d >= 0 ? '+' : ''}${d}% ${label}`
}
const shortDay = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

// ---------------------------------------------------------------- small charts (plain SVG)
export function AreaChart({ values, color = '#22d3ee', height = 90, label, format = (v) => v }) {
  const id = useId().replace(/:/g, '')
  const n = values.length
  const max = Math.max(...values, 0)
  if (!n || max === 0)
    return (
      <div className="jv-lb-empty" style={{ height }}>
        No data yet
      </div>
    )
  const w = 300
  const pts = values.map((v, i) => [n === 1 ? w / 2 : (i / (n - 1)) * w, height - 6 - (v / max) * (height - 16)])
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const last = pts[pts.length - 1]
  return (
    <svg
      className="jv-lb-area"
      viewBox={`0 0 ${w} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={`${label}: peak ${format(max)}, latest ${format(values[n - 1])}`}
    >
      <defs>
        <linearGradient id={`g${id}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.45" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${w},${height} L0,${height} Z`} fill={`url(#g${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
      <circle cx={last[0]} cy={last[1]} r="3.5" fill={color} />
    </svg>
  )
}

export function Spark({ values, color = '#34d399' }) {
  const max = Math.max(...values, 0)
  if (!values.length || !max) return <span className="jv-lb-spark-none">idle</span>
  const pts = values.map((v, i) => `${(i / Math.max(values.length - 1, 1)) * 60},${18 - (v / max) * 16}`).join(' ')
  return (
    <svg className="jv-lb-spark" viewBox="0 0 60 20" aria-hidden="true">
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.6" />
    </svg>
  )
}

function Ring({ value, label, sub, color = '#22d3ee' }) {
  const v = value == null ? 0 : Math.max(0, Math.min(100, value))
  const c = 2 * Math.PI * 16
  return (
    <div className="jv-lb-ring">
      <svg viewBox="0 0 40 40" aria-hidden="true">
        <circle cx="20" cy="20" r="16" className="track" />
        <circle
          cx="20"
          cy="20"
          r="16"
          stroke={color}
          strokeDasharray={`${(v / 100) * c} ${c}`}
          transform="rotate(-90 20 20)"
        />
      </svg>
      <b>{sub}</b>
      <span>{label}</span>
    </div>
  )
}

function Panel({ title, icon: Icon, action, children, className = '' }) {
  return (
    <section className={`jv-lb-panel ${className}`} aria-label={title}>
      <header>
        <h4>
          {Icon && <Icon size={14} aria-hidden="true" />} {title}
        </h4>
        {action}
      </header>
      {children}
    </section>
  )
}

function Kpi({ icon: Icon, label, value, note, tone = 'cyan' }) {
  return (
    <article className={`jv-lb-kpi t-${tone}`}>
      <i aria-hidden="true">
        <Icon size={18} />
      </i>
      <div>
        <span>{label}</span>
        <b>{value}</b>
        {note && <small className={note.startsWith('-') ? 'down' : note.startsWith('+') ? 'up' : ''}>{note}</small>}
      </div>
    </article>
  )
}

// ---------------------------------------------------------------- shared panels
const STAGES = ['Intake', 'Classify', 'Route', 'Verify', 'Deliver']
const LANE_COLOR = { builtin: '#a78bfa', local: '#38bdf8', cloud: '#22d3ee', none: '#f87171' }

/** Intake → classify → route → verify → deliver, one lane per engine, thickness = share of requests. */
export function RoutingMap({ routing }) {
  const lanes = routing.paths.filter((p) => p.count > 0)
  if (!routing.total) return <div className="jv-lb-empty tall">No requests in the last 30 days yet.</div>
  const W = 600
  const H = 190
  const xs = STAGES.map((_, i) => 30 + i * ((W - 60) / (STAGES.length - 1)))
  const laneY = (i) => 40 + (i + 0.5) * ((H - 60) / lanes.length)
  const mid = H / 2
  return (
    <div className="jv-lb-route">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Request routing map">
        {STAGES.map((s, i) => (
          <g key={s}>
            <text x={xs[i]} y="16" textAnchor="middle" className="stage">
              {s}
            </text>
            <rect x={xs[i] - 7} y="28" width="14" height={H - 44} rx="7" className="pillar" />
          </g>
        ))}
        {lanes.map((p, i) => {
          const y = laneY(i)
          const sw = Math.max(2, (p.count / routing.total) * 16)
          const end = p.id === 'none' ? y : mid
          const d = `M${xs[0]},${mid} C${xs[0] + 50},${mid} ${xs[1] + 10},${y} ${xs[2]},${y} S${xs[3] - 30},${y} ${xs[3]},${y} C${xs[3] + 40},${y} ${xs[4] - 40},${end} ${xs[4]},${end}`
          return (
            <g key={p.id}>
              <path d={d} fill="none" stroke={LANE_COLOR[p.id]} strokeWidth={sw} strokeOpacity="0.75" />
              <text x={xs[2]} y={y - sw / 2 - 4} textAnchor="middle" className="lane">
                {pct(p.pct)}
              </text>
            </g>
          )
        })}
        <circle cx={xs[4]} cy={mid} r="12" className="done" />
        <path d={`M${xs[4] - 5},${mid} l4,4 l7,-8`} className="tick" />
      </svg>
      <ul className="jv-lb-legend">
        {routing.paths.map((p) => (
          <li key={p.id}>
            <i style={{ background: LANE_COLOR[p.id] }} /> {p.label} <b>{pct(p.pct)}</b> <small>({p.count})</small>
          </li>
        ))}
        <li>
          Delivered <b>{pct(routing.delivered)}</b>
        </li>
      </ul>
    </div>
  )
}

export function ApprovalQueue({ approvals, onDone, go }) {
  const [busy, setBusy] = useState('')
  const decide = async (a, approved) => {
    setBusy(a.id)
    try {
      await api(`/api/approvals/${a.id}/decision`, { method: 'POST', json: { approved, note: 'from JARVIS' } })
      toast.ok(approved ? `Approved: ${a.tool}` : `Rejected: ${a.tool}`)
      onDone?.()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  return (
    <Panel
      title={`Approval queue · ${approvals.pending}`}
      icon={ShieldCheck}
      action={
        <button type="button" className="jv-lb-link" onClick={() => go?.('approvals')}>
          View all
        </button>
      }
    >
      {approvals.items.length ? (
        <ul className="jv-lb-list">
          {approvals.items.map((a) => (
            <li key={a.id}>
              <div>
                <b>{a.tool}</b>
                <small>
                  {a.agent || 'agent'}
                  {a.reason ? ` · ${a.reason}` : ''}
                </small>
              </div>
              <span className="jv-lb-acts">
                <button
                  type="button"
                  className="ok"
                  disabled={busy === a.id}
                  onClick={() => decide(a, true)}
                  aria-label={`Approve ${a.tool}`}
                >
                  <Check size={13} />
                </button>
                <button
                  type="button"
                  className="no"
                  disabled={busy === a.id}
                  onClick={() => decide(a, false)}
                  aria-label={`Reject ${a.tool}`}
                >
                  <X size={13} />
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="jv-lb-quiet">
          <CheckCircle2 size={14} /> Nothing is waiting for your approval.
        </p>
      )}
    </Panel>
  )
}

const STATUS = { healthy: 'Healthy', degraded: 'Degraded', failing: 'Failing', idle: 'Idle', browser: 'In browser' }
export function AgentHealth({ agents, compact = false }) {
  return (
    <ul className={`jv-lb-agents ${compact ? 'compact' : ''}`}>
      {agents.map((a) => (
        <li key={a.id} title={a.note || a.about}>
          <i className={`dot s-${a.status}`} aria-hidden="true" />
          <div>
            <b>{a.name}</b>
            <small>
              {a.requests == null
                ? a.note.split(';')[0]
                : !a.requests
                  ? 'No requests in the last 30 days'
                  : `${a.requests} request${a.requests === 1 ? '' : 's'} · ${pct(a.success)} ok · ${ms(a.latency)}`}
            </small>
          </div>
          <span className={`jv-lb-status s-${a.status}`}>{STATUS[a.status]}</span>
          {!compact && <Spark values={a.spark} color={a.status === 'failing' ? '#f87171' : '#34d399'} />}
        </li>
      ))}
    </ul>
  )
}

export function Alerts({ alerts, go, openTab, onConnect }) {
  const act = (a) => {
    if (a.action === 'connect') return onConnect?.()
    if (['doctor', 'monitors', 'engines'].includes(a.action)) return openTab?.(a.action)
    if (a.action) return go?.(a.action)
  }
  if (!alerts.length)
    return (
      <p className="jv-lb-quiet">
        <CheckCircle2 size={14} /> No alerts. All systems operational.
      </p>
    )
  return (
    <ul className="jv-lb-alerts">
      {alerts.map((a, i) => (
        <li key={i} className={`l-${a.level}`}>
          {a.level === 'info' ? <Info size={15} /> : <AlertTriangle size={15} />}
          <div>
            <b>{a.title}</b>
            {a.body && <small>{a.body}</small>}
          </div>
          {a.action && (
            <button type="button" className="jv-lb-link" onClick={() => act(a)}>
              {a.action === 'connect' ? 'Connect' : 'Open'}
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

// ---------------------------------------------------------------- boards
function CommandBoard({ d, go, openTab, onConnect, reload }) {
  const k = d.kpis
  const bad = d.alerts.some((a) => a.level === 'bad')
  const cost = d.daily.map((x) => x.cost)
  const monthCost = d.daily.filter((x) => x.date.slice(0, 7) === d.daily[d.daily.length - 1].date.slice(0, 7))
  return (
    <>
      <div className="jv-lb-title">
        <div>
          <h3>AI Workflow Command Center</h3>
          <p>Monitor routing, quality, approvals, cost and agent health in one place.</p>
        </div>
        <span className={`jv-lb-platform ${bad ? 'bad' : 'ok'}`}>
          <i /> {bad ? 'Attention needed' : 'All systems operational'}
        </span>
        <button type="button" className="jv-lb-cta" onClick={() => openTab?.('console')}>
          Open console
        </button>
      </div>
      <div className="jv-lb-kpis">
        <Kpi
          icon={DollarSign}
          label="Monthly AI spend"
          value={money(k.spend)}
          note={delta(k.spend, k.spend_prev, 'vs last month')}
        />
        <Kpi
          icon={Activity}
          label="Workflow health"
          value={pct(k.health)}
          note={k.health == null ? 'No requests this week' : delta(k.health, k.health_prev, 'vs last week', 'pt')}
          tone="violet"
        />
        <Kpi
          icon={ShieldCheck}
          label="Approval rate"
          value={pct(k.approval_rate)}
          note={k.approvals_decided ? `${k.approvals_decided} decided in 30 days` : 'No decisions yet'}
          tone="green"
        />
        <Kpi
          icon={Users}
          label="Active agents"
          value={`${k.active_agents} / ${k.agents_total}`}
          note="worked in the last 7 days"
          tone="blue"
        />
      </div>
      <div className="jv-lb-grid g-route">
        <Panel title="Workflow routing map" icon={Gauge} action={<span className="jv-lb-live">● Live</span>}>
          <RoutingMap routing={d.routing} />
        </Panel>
        <ApprovalQueue approvals={d.approvals} onDone={reload} go={go} />
      </div>
      <div className="jv-lb-grid g-three">
        <Panel title="Agent health" icon={Bot}>
          <AgentHealth agents={d.agents.filter((a) => a.id !== 'voice').slice(0, 5)} />
        </Panel>
        <Panel title="System alerts" icon={AlertTriangle}>
          <Alerts alerts={d.alerts} go={go} openTab={openTab} onConnect={onConnect} />
        </Panel>
        <Panel title="Cost pulse" icon={DollarSign}>
          <p className="jv-lb-big">
            {money(monthCost.reduce((s, x) => s + x.cost, 0))} <small>this month</small>
          </p>
          {cost.some(Boolean) ? (
            <AreaChart values={cost} color="#a78bfa" label="Daily AI cost" format={money} />
          ) : (
            <div className="jv-lb-empty" style={{ height: 90 }}>
              No paid AI usage in the last 30 days
            </div>
          )}
          <p className="jv-lb-axis">
            <span>{shortDay(d.daily[0].date)}</span>
            <span>today</span>
          </p>
        </Panel>
      </div>
    </>
  )
}

const METRICS = [
  ['Task throughput', 'requests', '#a78bfa', (v) => `${v} requests`],
  ['Agent efficiency', 'success', '#38bdf8', (v) => `${v}% succeeded`],
  ['Error rate', 'errors', '#f472b6', (v) => `${v} failed`],
  ['Collaborative output', 'multi', '#22d3ee', (v) => `${v} multi-task steps`],
]
function MetricsBoard({ d }) {
  const [sel, setSel] = useState(null)
  const agents = d.agents.filter((a) => a.id !== 'core')
  const core = d.agents.find((a) => a.id === 'core')
  const maxReq = Math.max(1, ...agents.map((a) => a.requests || 0))
  const pick = sel ? d.agents.find((a) => a.id === sel) : null
  return (
    <>
      <div className="jv-lb-title">
        <div>
          <h3>AI Task Automation Metrics</h3>
          <p>The agent pool and how it performed over the last 30 days. Click an agent for its numbers.</p>
        </div>
      </div>
      <div className="jv-lb-grid g-metrics">
        <Panel title="Agent pool" icon={Users}>
          <div className="jv-lb-pool">
            <svg viewBox="0 0 400 300" aria-hidden="true">
              {agents.map((a, i) => {
                const ang = (i / agents.length) * Math.PI * 2 - Math.PI / 2
                return (
                  <line
                    key={a.id}
                    x1="200"
                    y1="150"
                    x2={200 + Math.cos(ang) * 130}
                    y2={150 + Math.sin(ang) * 110}
                    className={a.requests ? 'on' : ''}
                  />
                )
              })}
            </svg>
            <button
              type="button"
              className={`node core ${sel === 'core' ? 'sel' : ''}`}
              style={{ left: '50%', top: '50%' }}
              onClick={() => setSel('core')}
            >
              <Brain size={18} />
              <span>JARVIS Core</span>
              <small>{core?.requests ?? 0}</small>
            </button>
            {agents.map((a, i) => {
              const ang = (i / agents.length) * Math.PI * 2 - Math.PI / 2
              const size = 34 + ((a.requests || 0) / maxReq) * 14
              return (
                <button
                  type="button"
                  key={a.id}
                  className={`node s-${a.status} ${sel === a.id ? 'sel' : ''}`}
                  style={{
                    left: `${50 + (Math.cos(ang) * 130 * 100) / 400}%`,
                    top: `${50 + (Math.sin(ang) * 110 * 100) / 300}%`,
                    '--sz': `${size}px`,
                  }}
                  onClick={() => setSel(a.id)}
                  aria-label={`${a.name}: ${a.requests == null ? 'runs in the browser' : `${a.requests} requests`}`}
                >
                  <i />
                  <span>{a.name.replace(' agent', '')}</span>
                </button>
              )
            })}
          </div>
          {pick && (
            <p className="jv-lb-pick" role="status">
              <b>{pick.name}</b> — {pick.about}{' '}
              {pick.requests == null
                ? pick.note
                : `${pick.requests} requests in 30 days, ${pct(pick.success)} succeeded, average ${ms(pick.latency)}.`}
            </p>
          )}
        </Panel>
        <div className="jv-lb-charts">
          {METRICS.map(([title, key, color, fmt]) => (
            <Panel key={key} title={title}>
              <AreaChart
                values={d.daily.map((x) => x[key] ?? 0)}
                color={color}
                height={70}
                label={title}
                format={fmt}
              />
            </Panel>
          ))}
        </div>
      </div>
    </>
  )
}

function ControlBoard({ d, openTab }) {
  const k = d.kpis
  const latest = d.activity.slice(0, 3)
  return (
    <>
      <div className="jv-lb-title">
        <div>
          <h3>AI Agent Control Panel</h3>
          <p>What the agents did most recently, and how well.</p>
        </div>
        <button type="button" className="jv-lb-cta" onClick={() => openTab?.('console')}>
          Give a command
        </button>
      </div>
      <div className="jv-lb-grid g-control">
        <Panel title="AI agent brain" icon={Brain} className="jv-lb-brain">
          <div className="jv-lb-core" aria-hidden="true">
            <Brain size={46} />
          </div>
          <p>Reasoning and decision engine: routes every request to an instant skill, the local model or the cloud.</p>
          {d.brain?.tiers && (
            <ul className="jv-lb-tiers" aria-label="Model selection">
              {d.brain.tiers.map((t) => (
                <li key={t.tier} title={t.about}>
                  <b>{t.tier}</b>
                  <span>
                    {t.tier === 'skill'
                      ? 'instant skill'
                      : t.tier === 'vision'
                        ? 'vision model'
                        : t.model || `${d.brain.main_model} (main)`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Latest actions" icon={Activity}>
          {latest.length ? (
            <ul className="jv-lb-actions">
              {latest.map((a, i) => (
                <li key={i}>
                  <div>
                    <b>{a.query}</b>
                    <small>
                      {a.intent} · {a.engine} · {ms(a.ms)}
                    </small>
                  </div>
                  <div className={`jv-lb-bar ${a.ok ? 'ok' : 'bad'}`}>
                    <i style={{ width: '100%' }} />
                  </div>
                  <span className={a.ok ? 'ok' : 'bad'}>
                    {a.ok ? <CheckCircle2 size={13} /> : <XCircle size={13} />} {a.ok ? 'Completed' : 'Failed'}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="jv-lb-quiet">No actions yet. Give JARVIS a command in the console.</p>
          )}
        </Panel>
      </div>
      <div className="jv-lb-kpis">
        <Kpi icon={Sparkles} label="Actions today" value={k.requests_today} note={`${k.requests_30d} in 30 days`} />
        <Kpi icon={Gauge} label="Success rate today" value={pct(k.success_today)} tone="violet" />
        <Kpi icon={Clock} label="Average response" value={ms(k.latency_avg)} note="last 7 days" tone="green" />
        <Kpi icon={ListChecks} label="Records managed" value={k.records} note="memories and tasks" tone="blue" />
      </div>
      <Panel title="Recent activity" icon={Activity}>
        <ul className="jv-lb-list">
          {d.activity.map((a, i) => (
            <li key={i}>
              {a.ok ? <CheckCircle2 size={14} className="ok" /> : <XCircle size={14} className="bad" />}
              <div>
                <b>{a.query}</b>
                <small>
                  {a.agent} agent · {new Date(a.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </small>
              </div>
            </li>
          ))}
        </ul>
      </Panel>
    </>
  )
}

function OrchestrationBoard({ d }) {
  const k = d.kpis
  const m = d.memory
  const today = d.daily[d.daily.length - 1]
  const maxMem = Math.max(1, m.memories, m.documents, m.chunks, m.open_tasks + m.done_tasks, m.monitors)
  const TELE = [
    ['Throughput', 'requests', '#22d3ee'],
    ['Latency', 'latency', '#a78bfa'],
    ['Token stream', 'tokens', '#38bdf8'],
    ['Success', 'success', '#34d399'],
    ['Cost', 'cost', '#f472b6'],
    ['Multi-task', 'multi', '#fbbf24'],
  ]
  return (
    <>
      <div className="jv-lb-title">
        <div>
          <h3>Agentic AI · autonomous workflow</h3>
          <p>Agent registry, system metrics, tools and memory — the health picture behind the Doctor.</p>
        </div>
      </div>
      <div className="jv-lb-grid g-orch">
        <Panel title="Agent registry" icon={Users}>
          <ul className="jv-lb-registry">
            {d.agents.map((a) => (
              <li key={a.id}>
                <span>{a.name}</span>
                <small className={`s-${a.status}`}>{STATUS[a.status]}</small>
                <div className="jv-lb-bar">
                  <i style={{ width: `${a.success ?? 0}%` }} />
                </div>
                <b>{a.success == null ? '—' : pct(a.success)}</b>
              </li>
            ))}
          </ul>
        </Panel>
        <div className="jv-lb-col">
          <Panel title="System metrics" icon={Cpu}>
            <dl className="jv-lb-metrics">
              <div>
                <dt>Requests today</dt>
                <dd>{today.requests}</dd>
              </div>
              <div>
                <dt>Success · 7 days</dt>
                <dd>{pct(k.health)}</dd>
              </div>
              <div>
                <dt>Latency · 7 days</dt>
                <dd>{ms(k.latency_avg)}</dd>
              </div>
              <div>
                <dt>Tokens today</dt>
                <dd>{today.tokens.toLocaleString()}</dd>
              </div>
            </dl>
          </Panel>
          <Panel title="Context & memory" icon={Brain}>
            <ul className="jv-lb-membars">
              {[
                ['Memories', m.memories],
                ['Knowledge documents', m.documents],
                ['Knowledge chunks', m.chunks],
                ['Tasks', m.open_tasks + m.done_tasks],
                ['Monitors', m.monitors],
              ].map(([label, v]) => (
                <li key={label}>
                  <span>{label}</span>
                  <div className="jv-lb-bar">
                    <i style={{ width: `${(v / maxMem) * 100}%` }} />
                  </div>
                  <b>{v}</b>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
        <Panel title="Routing ecosystem" icon={Gauge}>
          <div className="jv-lb-rings">
            {d.routing.paths.map((p) => (
              <Ring key={p.id} value={p.pct} sub={pct(p.pct)} label={p.label} color={LANE_COLOR[p.id]} />
            ))}
            <Ring value={d.routing.delivered} sub={pct(d.routing.delivered)} label="Delivered" color="#34d399" />
            <Ring value={k.approval_rate} sub={pct(k.approval_rate)} label="Approved" color="#fbbf24" />
          </div>
        </Panel>
      </div>
      <div className="jv-lb-tele">
        {TELE.map(([label, key, color], i) => (
          <Panel key={key} title={`${String(i + 1).padStart(2, '0')} / ${label}`}>
            <AreaChart values={d.daily.map((x) => x[key] ?? 0)} color={color} height={44} label={label} />
          </Panel>
        ))}
      </div>
    </>
  )
}

function AutomationBoard({ d, go, openTab, onConnect }) {
  const k = d.kpis
  const r = d.routing
  const week = d.daily.slice(-7).reduce((s, x) => s + x.requests, 0)
  const prev = d.daily.slice(-14, -7).reduce((s, x) => s + x.requests, 0)
  const flow = [
    ['Trigger', `${r.total} requests`, () => openTab?.('console')],
    ['Understand', `${pct(r.classified)} classified`, () => openTab?.('engines')],
    ['Plan', `${d.daily.reduce((s, x) => s + x.multi, 0)} multi-task steps`, () => openTab?.('console')],
    ['Approve', `${d.approvals.pending} waiting`, () => go?.('approvals')],
    ['Execute', `${r.total - (r.paths.find((p) => p.id === 'none')?.count || 0)} answered`, () => openTab?.('hud')],
    ['Verify & report', `${pct(r.delivered)} delivered`, () => openTab?.('doctor')],
  ]
  return (
    <>
      <div className="jv-lb-title">
        <div>
          <h3>AI Automation Platform</h3>
          <p>The live workflow behind every request: trigger → understand → plan → approve → execute → report.</p>
        </div>
      </div>
      <Panel title="Workflow overview" icon={RefreshCw}>
        <ol className="jv-lb-flow">
          {flow.map(([name, stat, onClick], i) => (
            <li key={name}>
              <button type="button" onClick={onClick}>
                <i>{i + 1}</i>
                <b>{name}</b>
                <small>{stat}</small>
              </button>
            </li>
          ))}
        </ol>
      </Panel>
      <div className="jv-lb-grid g-three">
        <Panel title="Notifications" icon={AlertTriangle}>
          <ul className="jv-lb-alerts">
            <li className="l-info">
              <CheckCircle2 size={15} />
              <div>
                <b>{k.requests_today} tasks handled today</b>
                <small>{pct(k.success_today)} succeeded</small>
              </div>
            </li>
            {d.approvals.pending > 0 && (
              <li className="l-warn">
                <ShieldCheck size={15} />
                <div>
                  <b>Approval required</b>
                  <small>{d.approvals.pending} action(s) are waiting for you</small>
                </div>
                <button type="button" className="jv-lb-link" onClick={() => go?.('approvals')}>
                  Review
                </button>
              </li>
            )}
          </ul>
          <Alerts alerts={d.alerts} go={go} openTab={openTab} onConnect={onConnect} />
        </Panel>
        <Panel title="Reports & analytics" icon={Gauge}>
          <div className="jv-lb-report">
            <div>
              <span>Request growth</span>
              <b>{prev ? `${week >= prev ? '+' : ''}${Math.round(((week - prev) / prev) * 100)}%` : '—'}</b>
              <small>
                {week} this week vs {prev} last week
              </small>
            </div>
            <Ring value={k.health} sub={pct(k.health)} label="Efficiency" color="#38bdf8" />
          </div>
        </Panel>
        <Panel title="Throughput · 30 days" icon={Activity}>
          <AreaChart values={d.daily.map((x) => x.requests)} label="Requests per day" />
        </Panel>
      </div>
    </>
  )
}

/** The live board for a JARVIS tab (or nothing for tabs without one). */
export function LiveBoard({ tab, go, openTab, onConnect }) {
  const on = BOARD_TABS.has(tab)
  const { data, error, reload } = useInsights(on)
  if (!on) return null
  if (!data)
    return (
      <div id="jv-live" className="jv-lb jv-lb-loading" role="status">
        {error ? `Live board unavailable: ${error}` : 'Loading live numbers…'}
      </div>
    )
  const props = { d: data, go, openTab, onConnect, reload }
  return (
    <div id="jv-live" className="jv-lb" aria-label="Live board">
      {tab === 'hud' && <CommandBoard {...props} />}
      {tab === 'monitors' && <MetricsBoard {...props} />}
      {tab === 'engines' && <ControlBoard {...props} />}
      {tab === 'doctor' && <OrchestrationBoard {...props} />}
      {tab === 'abilities' && <AutomationBoard {...props} />}
      <p className="jv-lb-foot">
        Live from your own JARVIS records · updates every 30 s ·{' '}
        <button type="button" className="jv-lb-link" onClick={reload}>
          Refresh now
        </button>
      </p>
    </div>
  )
}

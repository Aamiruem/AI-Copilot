import {
  Activity,
  ArrowRight,
  Bot,
  BrainCircuit,
  CheckCircle2,
  Clock3,
  Cpu,
  ListTodo,
  Orbit,
  ShieldAlert,
  Sparkles,
  Wrench,
  Zap,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { OrchestratorMap } from '../components/OrchestratorMap'
import { Sparkline } from '../components/Sparkline'
import { api } from '../lib/api'
import { agentColor, timeAgo } from '../lib/agents'
import { describeEvent } from '../lib/events'
import { PageHighlights } from '../components/PageHeader'
import { ink } from '../lib/ink'
export function Overview({ agents, system, go, pickAgent, user, pending = 0 }) {
  const [m, setM] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let alive = true
    const load = () =>
      api('/api/metrics')
        .then((d) => {
          if (alive) {
            setM(d)
            setErr('')
          }
        })
        .catch((e) => alive && setErr(e.message))
    load()
    const t = setInterval(() => !document.hidden && load(), 5000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [])
  const { active, live } = useMemo(() => {
    const set = new Set()
    let liveAgent = null
    const cutoff = Date.now() - 10 * 60 * 1000
    for (const e of m?.recent_events || []) {
      const a = e.data?.agent
      if (a && e.ts && new Date(e.ts).getTime() > cutoff) set.add(a)
      if (!liveAgent && a && e.ts && Date.now() - new Date(e.ts).getTime() < 20000) liveAgent = a
    }
    return { active: set, live: liveAgent }
  }, [m])
  const usageMax = Math.max(1, ...Object.values(m?.agent_usage || {}))
  return (
    <div className="page">
      <DashHero agents={agents} system={system} go={go} user={user} pending={m?.pending_approvals ?? pending} />

      <PageHighlights id="overview" />
      {err && <div className="alert">{err}</div>}

      <section className="kpis">
        <Kpi
          icon={Zap}
          tone="blue"
          label="Runs (24h)"
          value={m?.runs_24h ?? '—'}
          foot={m ? (m.runs_total ? `${m.runs_total} all-time` : 'No runs yet') : 'Loading…'}
        >
          <Sparkline data={m?.runs_series || []} color="var(--accent)" />
        </Kpi>
        <Kpi
          icon={CheckCircle2}
          tone="green"
          label="Success rate"
          value={m?.success_rate != null ? `${m.success_rate}%` : '—'}
          foot={m?.success_rate != null ? 'completed of finished runs' : 'Shown after the first run'}
        />
        <Kpi
          icon={Wrench}
          tone="violet"
          label="Tool calls (24h)"
          value={m?.tool_calls_24h ?? '—'}
          foot="checked by the permission layer"
        />
        <Kpi
          icon={Clock3}
          tone="cyan"
          label="Avg run time"
          value={m?.avg_duration_ms != null ? `${(m.avg_duration_ms / 1000).toFixed(1)}s` : '—'}
          foot={m?.avg_duration_ms != null ? 'request to verified answer' : 'Shown after the first run'}
        />
        <Kpi
          icon={ShieldAlert}
          tone="amber"
          label="Pending approvals"
          value={m?.pending_approvals ?? '—'}
          foot={m?.pending_approvals ? 'Review gated actions →' : 'Nothing waiting'}
          onClick={() => go('approvals')}
        />
      </section>

      <section className="grid-main">
        <div className="panel map-panel">
          <div className="panel-head">
            <div>
              <h3>Multi-agent orchestration</h3>
              <p className="panel-sub">Click an agent to start a task with it.</p>
            </div>
            <span className="live-pill">
              <span className="pulse" /> Live · {agents.length} agents
            </span>
          </div>
          <OrchestratorMap agents={agents} active={active} live={live} onSelect={pickAgent} />
          <p className="map-hint">Highlighted connections were used in the last 10 minutes.</p>
        </div>

        <div className="panel feed-panel">
          <div className="panel-head">
            <div>
              <h3>Live activity</h3>
              <p className="panel-sub">Agent steps, tool calls and approvals</p>
            </div>
            <Activity size={16} className="muted" />
          </div>
          {m && (m.recent_events || []).length === 0 && (
            <div className="feed-empty">
              <span className="feed-empty-ico">
                <Sparkles size={20} />
              </span>
              <b>No activity yet</b>
              <small>Everything your agents do appears here in real time.</small>
              <button className="btn primary sm" onClick={() => go('workspace')}>
                Start a task <ArrowRight size={14} />
              </button>
            </div>
          )}
          <ul className="feed">
            {(m?.recent_events || []).map((e) => {
              const { text, tone } = describeEvent(e)
              return (
                <li key={e.id}>
                  <span className={`feed-dot ${tone}`} />
                  <div>
                    <p>{text}</p>
                    <small>{timeAgo(e.ts)}</small>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      </section>

      <section className="grid-3">
        <div className="panel">
          <div className="panel-head">
            <div>
              <h3>Agent registry</h3>
              <p className="panel-sub">Runs per agent</p>
            </div>
            <button className="link-btn" onClick={() => go('agents')}>
              All agents →
            </button>
          </div>
          <ul className="registry">
            {agents.map((a, i) => {
              const n = m?.agent_usage?.[a.id] || 0
              return (
                <li key={a.id}>
                  <button
                    className="reg-item"
                    onClick={() => pickAgent(a.id)}
                    title={`Start a task with the ${a.name}`}
                    disabled={a.status === 'restricted'}
                  >
                    <span className="reg-num" style={{ borderColor: agentColor(a.id), color: ink(agentColor(a.id)) }}>
                      {String(i + 1).padStart(2, '0')}
                    </span>
                    <div className="reg-body">
                      <div className="reg-row">
                        <b>{a.name}</b>
                        <span>{n} runs</span>
                      </div>
                      <div className="bar">
                        <i style={{ width: `${(n / usageMax) * 100}%`, background: agentColor(a.id) }} />
                      </div>
                      <small className={a.status === 'restricted' ? 'amber-t' : ''}>
                        {a.status === 'restricted' ? 'Restricted' : `${a.tools.length} tools`}
                      </small>
                    </div>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>

        <div className="panel">
          <div className="panel-head">
            <div>
              <h3>Execution pipeline</h3>
              <p className="panel-sub">How every request is handled</p>
            </div>
          </div>
          <ol className="pipeline-list">
            {[
              ['Understand', 'Parse the request with conversation context.'],
              ['Plan', 'Decompose into the minimum steps and pick specialist agents.'],
              ['Delegate', 'Hand each step to an agent with least-privilege tools.'],
              ['Execute', 'Agents call tools; risky actions pause for your approval.'],
              ['Verify', 'Combine outputs, check coverage, never claim unconfirmed actions.'],
            ].map(([t, d], i) => (
              <li key={t}>
                <span>{i + 1}</span>
                <div>
                  <b>{t}</b>
                  <p>{d}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>

        <div className="panel">
          <div className="panel-head">
            <div>
              <h3>System</h3>
              <p className="panel-sub">Live configuration</p>
            </div>
            <Cpu size={16} className="muted" />
          </div>
          <dl className="sys">
            <dt>Model provider</dt>
            <dd>{system?.provider ?? '—'}</dd>
            <dt>Model</dt>
            <dd className={system?.model_available ? '' : 'amber-t'}>
              {system?.model_available ? system.model : 'demo mode (none)'}
            </dd>
            <dt>Web search</dt>
            <dd>{system?.search_provider ?? '—'}</dd>
            <dt>Email (SMTP)</dt>
            <dd>{system ? (system.smtp_configured ? 'configured' : 'not configured') : '—'}</dd>
            <dt>Auto-approved tools</dt>
            <dd>{system?.auto_approve_tools.length ? system.auto_approve_tools.join(', ') : 'none'}</dd>
            <dt>Open tasks</dt>
            <dd>{m?.open_tasks ?? '—'}</dd>
            <dt>Knowledge docs</dt>
            <dd>{m?.knowledge_docs ?? '—'}</dd>
            <dt>Environment</dt>
            <dd>
              {system?.environment ?? '—'} · v{system?.version ?? '—'}
            </dd>
          </dl>
          {system && !system.model_available && (
            <button className="btn ghost full" onClick={() => go('models')}>
              Connect a model →
            </button>
          )}
        </div>
      </section>
    </div>
  )
}
function Kpi({ icon: Icon, tone, label, value, foot, onClick, children }) {
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag className={`kpi t-${tone} ${onClick ? 'kpi-btn' : ''}`} onClick={onClick}>
      <div className="kpi-top">
        <span className="kpi-ico">
          <Icon size={17} />
        </span>
        <span className="kpi-label">{label}</span>
      </div>
      <div className="kpi-val">{value}</div>
      {children}
      <div className="kpi-foot">{foot}</div>
    </Tag>
  )
}

function greeting() {
  const h = new Date().getHours()
  return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

/** Dashboard header: greeting, real system status chips and the primary actions (no stock imagery). */
function DashHero({ agents, system, go, user, pending }) {
  const first = (user?.name || user?.email?.split('@')[0] || '').split(' ')[0]
  const ready = agents.filter((a) => a.status !== 'restricted').length
  const model = system
    ? system.model_available
      ? `${system.provider} · ${system.model}`
      : 'Demo mode · connect a model'
    : 'Checking model…'
  return (
    <header className="dash-hero">
      <div className="dash-orbit" aria-hidden="true">
        <svg viewBox="0 0 240 240">
          <defs>
            <linearGradient id="dashOrbitGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" className="s1" />
              <stop offset="100%" className="s2" />
            </linearGradient>
            <radialGradient id="dashOrbitGlow">
              <stop offset="0%" className="g1" />
              <stop offset="100%" className="g2" />
            </radialGradient>
          </defs>
          <circle cx="120" cy="120" r="86" fill="url(#dashOrbitGlow)" />
          <circle cx="120" cy="120" r="112" className="track faint" />
          <g className="spin slow">
            <circle cx="120" cy="120" r="112" className="track dashed" />
            <circle cx="232" cy="120" r="5" className="node a" />
            <circle cx="8" cy="120" r="3" className="node b" />
          </g>
          <circle cx="120" cy="120" r="84" className="track" />
          <g className="spin rev">
            <circle cx="120" cy="36" r="4.5" className="node b" />
            <circle cx="120" cy="204" r="3" className="node a" />
            <path d="M120 36 L120 64" className="link" />
          </g>
          <g className="spin fast">
            <circle cx="120" cy="120" r="58" className="arc" />
          </g>
          <circle cx="120" cy="120" r="58" className="track faint" />
        </svg>
        <span className="dash-orbit-core">
          <BrainCircuit size={30} />
        </span>
      </div>
      <div className="dash-hero-main">
        <div className="eyebrow">
          <span className="pulse" /> {greeting()}
          {first ? `, ${first}` : ''}
        </div>
        <h1>Command Center</h1>
        <p className="sub">
          One orchestrator and {agents.length} specialist agents. Risky actions wait for your approval, and everything
          is audited.
        </p>
        <div className="dash-status">
          <button className={`status-chip ${system?.model_available ? 'ok' : 'warn'}`} onClick={() => go('models')}>
            <BrainCircuit size={14} /> {model}
          </button>
          <button className="status-chip ok" onClick={() => go('agents')}>
            <Bot size={14} /> {ready} agents ready
          </button>
          <button className={`status-chip ${pending ? 'warn' : 'ok'}`} onClick={() => go('approvals')}>
            <ShieldAlert size={14} />{' '}
            {pending ? `${pending} approval${pending === 1 ? '' : 's'} waiting` : 'No approvals waiting'}
          </button>
        </div>
      </div>
      <div className="dash-hero-actions">
        <button className="btn primary lg" onClick={() => go('workspace')}>
          <Sparkles size={16} /> New task
        </button>
        <button className="btn ghost" onClick={() => go('jobs')}>
          <ListTodo size={15} /> Run in background
        </button>
        <button className="btn jarvis-cta" onClick={() => go('jarvis')}>
          <Orbit size={16} /> Open JARVIS
        </button>
      </div>
    </header>
  )
}

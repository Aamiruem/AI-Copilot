import { Activity, ArrowRight, CheckCircle2, Clock3, Cpu, ShieldAlert, Wrench, Zap } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { PageHero } from '../components/Media'
import { OrchestratorMap } from '../components/OrchestratorMap'
import { IMAGES } from '../lib/images'
import { Sparkline } from '../components/Sparkline'
import { api } from '../lib/api'
import { agentColor, timeAgo } from '../lib/agents'
import { describeEvent } from '../lib/events'
export function Overview({ agents, system, go, pickAgent }) {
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
    const t = setInterval(load, 5000)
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
      <PageHero
        image={IMAGES.workflowCenter}
        eyebrow={
          <>
            <span className="pulse" /> Autonomous workflow · live
          </>
        }
        title="Command Center"
        sub={`One orchestrator, ${agents.length} specialist agents, every action gated and audited.`}
      >
        <button className="btn primary" onClick={() => go('workspace')}>
          New task <ArrowRight size={16} />
        </button>
      </PageHero>

      {err && <div className="alert">{err}</div>}

      <section className="kpis">
        <Kpi
          icon={<Zap size={16} />}
          label="Runs · 24h"
          value={m?.runs_24h ?? '—'}
          foot={`${m?.runs_total ?? 0} all-time`}
        >
          <Sparkline data={m?.runs_series || []} color="#22d3ee" />
        </Kpi>
        <Kpi
          icon={<CheckCircle2 size={16} />}
          label="Success rate"
          value={m?.success_rate != null ? `${m.success_rate}%` : '—'}
          foot="completed / finished runs"
          tone="green"
        />
        <Kpi
          icon={<Wrench size={16} />}
          label="Tool calls · 24h"
          value={m?.tool_calls_24h ?? '—'}
          foot="through the permission layer"
          tone="violet"
        />
        <Kpi
          icon={<Clock3 size={16} />}
          label="Avg run time"
          value={m?.avg_duration_ms != null ? `${(m.avg_duration_ms / 1000).toFixed(1)}s` : '—'}
          foot="understand → verify"
          tone="blue"
        />
        <button className="kpi kpi-btn" onClick={() => go('approvals')}>
          <div className="kpi-top">
            <span className="kpi-ico amber">
              <ShieldAlert size={16} />
            </span>
            Pending approvals
          </div>
          <div className="kpi-val">{m?.pending_approvals ?? '—'}</div>
          <div className="kpi-foot">review gated actions →</div>
        </button>
      </section>

      <section className="grid-main">
        <div className="panel map-panel">
          <div className="panel-head">
            <h3>Multi-agent orchestration</h3>
            <span className="chip cyan">LIVE · {agents.length} AGENTS</span>
          </div>
          <OrchestratorMap agents={agents} active={active} live={live} onSelect={pickAgent} />
          <p className="map-hint">
            Click an agent to start a task with it. Lit connections were used in the last 10 minutes.
          </p>
        </div>

        <div className="panel feed-panel">
          <div className="panel-head">
            <h3>Live activity</h3>
            <Activity size={15} className="muted" />
          </div>
          <ul className="feed">
            {(m?.recent_events || []).length === 0 && (
              <li className="muted small">No activity yet — run your first task.</li>
            )}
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
            <h3>Agent registry</h3>
            <button className="link-btn" onClick={() => go('agents')}>
              All agents →
            </button>
          </div>
          <ul className="registry">
            {agents.map((a, i) => {
              const n = m?.agent_usage?.[a.id] || 0
              return (
                <li key={a.id}>
                  <span className="reg-num" style={{ borderColor: agentColor(a.id), color: agentColor(a.id) }}>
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
                      {a.status === 'restricted' ? 'RESTRICTED' : `${a.tools.length} tools`}
                    </small>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>

        <div className="panel">
          <div className="panel-head">
            <h3>Execution pipeline</h3>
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
            <h3>System</h3>
            <Cpu size={15} className="muted" />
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
            <button className="btn ghost full" onClick={() => go('settings')}>
              Connect a model →
            </button>
          )}
        </div>
      </section>
    </div>
  )
}
function Kpi({ icon, label, value, foot, tone = 'cyan', children }) {
  return (
    <div className="kpi">
      <div className="kpi-top">
        <span className={`kpi-ico ${tone}`}>{icon}</span>
        {label}
      </div>
      <div className="kpi-val">{value}</div>
      {children}
      <div className="kpi-foot">{foot}</div>
    </div>
  )
}

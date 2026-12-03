// Overview, the 27-agent grid and agent groups.
import {
  Activity,
  AlertOctagon,
  Bot,
  CheckCircle2,
  CirclePause,
  Clock,
  Cpu,
  Hourglass,
  KeyRound,
  Lock,
  Play,
  Settings2,
  ShieldAlert,
  Zap,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { STATUS, STATUS_ORDER, ago, fleetApi, pad2 } from '../../lib/fleet'
import { ActionButton, AgentAvatar, Empty, Section, Skeleton, StatusBadge, Tone } from './ui'

function Kpi({ icon: Icon, label, value, tone, hint, onClick }) {
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag className={`mac-kpi t-${tone}`} onClick={onClick} title={hint}>
      <span className="mac-kpi-ico" aria-hidden="true">
        <Icon size={18} />
      </span>
      <span className="mac-kpi-text">
        <b>{value ?? '—'}</b>
        <small>{label}</small>
      </span>
    </Tag>
  )
}

export function OverviewPage({ data, go }) {
  if (!data) return <Skeleton rows={4} />
  const k = data.kpis
  const working = data.agents.filter((a) => a.status === 'working')
  return (
    <div className="mac-page">
      <div className="mac-page-head">
        <div>
          <h2>Control Center Overview</h2>
          <p className="mac-muted">
            Live state of the 27 specialist agents. Values come from the task queue, running steps and approvals —
            nothing is simulated.
          </p>
        </div>
        <span className={`mac-working ${k.busy ? 'on' : ''}`} role="status">
          <span aria-hidden="true" />
          {k.busy} working now
        </span>
      </div>
      <div className="mac-kpis">
        <Kpi icon={Bot} label="Total agents" value={k.total} tone="accent" onClick={() => go('agents')} />
        <Kpi icon={Zap} label="Active agents" value={k.active} tone="teal" hint="Started (not paused or stopped)" />
        <Kpi icon={Clock} label="Idle agents" value={k.idle} tone="gray" />
        <Kpi icon={Activity} label="Busy agents" value={k.busy} tone="green" hint="Executing right now" />
        <Kpi
          icon={ShieldAlert}
          label="Awaiting approval"
          value={k.awaiting_approval}
          tone="orange"
          onClick={() => go('approvals')}
        />
        <Kpi icon={AlertOctagon} label="Failed agents" value={k.failed} tone="red" />
        <Kpi icon={Hourglass} label="Running tasks" value={k.running_tasks} tone="blue" onClick={() => go('queue')} />
        <Kpi icon={CheckCircle2} label="Completed tasks" value={k.completed_tasks} tone="teal" />
      </div>

      <div className="mac-grid-2">
        <Section title="Agent states" icon={Activity}>
          <ul className="mac-states">
            {STATUS_ORDER.map((s) => {
              const n = data.agents.filter((a) => a.status === s).length
              return (
                <li key={s}>
                  <StatusBadge status={s} small />
                  <span className="mac-states-bar" aria-hidden="true">
                    <i className={`t-${STATUS[s].tone}`} style={{ width: `${(n / 27) * 100}%` }} />
                  </span>
                  <b>{n}</b>
                </li>
              )
            })}
          </ul>
        </Section>
        <Section title="Working now" icon={Zap}>
          {working.length === 0 ? (
            <Empty icon={CirclePause} title="0 working now">
              Agents start when you dispatch a task with the command bar or assign one from an agent's page.
            </Empty>
          ) : (
            <ul className="mac-list">
              {working.map((a) => (
                <li key={a.id}>
                  <button className="mac-row-btn" onClick={() => go('agent', a.id)}>
                    <AgentAvatar agent={a} size={30} />
                    <span>
                      <b>{a.name}</b>
                      <small>{a.current_task || 'Working'}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <Section
        title="Agent groups"
        icon={Bot}
        actions={
          <button className="mac-btn sm" onClick={() => go('groups')}>
            Manage groups
          </button>
        }
      >
        <div className="mac-group-strip">
          {data.groups.map((g) => {
            const list = data.agents.filter((a) => a.group === g.id)
            return (
              <button key={g.id} className="mac-group-chip" onClick={() => go('groups')}>
                <b>{g.label}</b>
                <small>
                  {list.length} agents · {list.filter((a) => a.status === 'working').length} working
                </small>
              </button>
            )
          })}
        </div>
      </Section>

      <Section
        title="All agents"
        icon={Bot}
        actions={
          <button className="mac-btn sm" onClick={() => go('agents')}>
            Open the grid
          </button>
        }
      >
        <div className="mac-mini-grid">
          {data.agents.map((a) => (
            <button
              key={a.id}
              className={`mac-mini s-${a.status}`}
              onClick={() => go('agent', a.id)}
              title={`${a.name} — ${STATUS[a.status].label}`}
            >
              <AgentAvatar agent={a} size={28} />
              <span>
                <b>{pad2(a.number)}</b>
                <small>{a.name}</small>
              </span>
              <i className={`dot t-${STATUS[a.status].tone}`} aria-label={STATUS[a.status].label} />
            </button>
          ))}
        </div>
      </Section>
    </div>
  )
}

export function AgentCard({ agent: a, go, me, reload }) {
  const p = a.permission
  return (
    <article className={`mac-card s-${a.status}`} aria-label={`Agent ${a.number}: ${a.name}`}>
      <header>
        <span className="mac-num">AGENT {pad2(a.number)}</span>
        <StatusBadge status={a.status} small />
      </header>
      <div className="mac-card-id">
        <AgentAvatar agent={a} />
        <div>
          <h3>{a.name}</h3>
          <p>{a.summary}</p>
        </div>
      </div>
      <dl className="mac-facts">
        <div>
          <dt>
            <Cpu size={13} aria-hidden="true" /> Model
          </dt>
          <dd title={a.model ? 'Assigned model' : `Prefers a ${a.model_kind} model`}>
            {a.model || `Server default (${a.model_kind})`}
          </dd>
        </div>
        <div>
          <dt>
            <Activity size={13} aria-hidden="true" /> Current task
          </dt>
          <dd className={a.current_task ? '' : 'mac-muted'}>{a.current_task || 'None'}</dd>
        </div>
        <div>
          <dt>
            <Clock size={13} aria-hidden="true" /> Last activity
          </dt>
          <dd>{ago(a.last_activity)}</dd>
        </div>
        <div>
          <dt>
            <KeyRound size={13} aria-hidden="true" /> Permissions
          </dt>
          <dd>
            <Tone
              tone={p.indicator === 'standard' ? 'green' : p.indicator === 'read-only' ? 'blue' : 'orange'}
              title={`${p.tools} tools · ${p.gated} need approval · ${p.overrides} overrides`}
            >
              {p.gated > 0 && <Lock size={11} aria-hidden="true" />}
              {p.indicator === 'read-only' ? 'Read-only' : p.indicator === 'restricted' ? 'Restricted' : 'Standard'}
            </Tone>{' '}
            <span className="mac-muted small">{p.tools} tools</span>
          </dd>
        </div>
      </dl>
      <div className="mac-tool-tags" aria-label="Tools">
        {a.tools.slice(0, 5).map((t) => (
          <span key={t.name} className={`mac-tag a-${t.access}`} title={t.access}>
            {t.locked && <Lock size={10} aria-hidden="true" />}
            {t.name}
          </span>
        ))}
        {a.tools.length > 5 && <span className="mac-tag">+{a.tools.length - 5}</span>}
        {a.tools.length === 0 && <span className="mac-muted small">No tools (guidance only)</span>}
      </div>
      <footer>
        <span className="mac-muted small" title="Steps, tool calls and tasks you have run with this agent">
          {a.activity_count} activities
        </span>
        <div>
          {me.can_manage && (a.state === 'paused' || a.state === 'stopped') && (
            <ActionButton
              className="sm"
              icon={Play}
              onAction={async () => {
                await fleetApi.action(a.id, a.state === 'paused' ? 'resume' : 'start')
                reload()
              }}
              ok={`${a.name} is active`}
            >
              {a.state === 'paused' ? 'Resume' : 'Start'}
            </ActionButton>
          )}
          <button className="mac-btn sm" onClick={() => go('agent', a.id)}>
            View details
          </button>
          <button
            className="mac-btn sm"
            onClick={() => {
              sessionStorage.setItem('mac.section', 'configuration')
              go('agent', a.id)
            }}
            aria-label={`Configure ${a.name}`}
          >
            <Settings2 size={14} aria-hidden="true" /> Configure
          </button>
        </div>
      </footer>
    </article>
  )
}

export function AgentsPage({ data, go, me, reload }) {
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [group, setGroup] = useState('')
  const list = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (data?.agents || []).filter(
      (a) =>
        (!status || a.status === status) &&
        (!group || a.group === group) &&
        (!s || `${a.number} ${a.name} ${a.summary} ${a.responsibilities.join(' ')}`.toLowerCase().includes(s)),
    )
  }, [data, q, status, group])
  if (!data) return <Skeleton rows={6} height={220} />
  return (
    <div className="mac-page">
      <div className="mac-page-head">
        <div>
          <h2>All 27 agents</h2>
          <p className="mac-muted">Each agent has its own role, model, least-privilege tools and permissions.</p>
        </div>
      </div>
      <div className="mac-filters" role="group" aria-label="Filter agents">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Filter by name or skill"
          aria-label="Filter"
        />
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">All states</option>
          {STATUS_ORDER.map((s) => (
            <option key={s} value={s}>
              {STATUS[s].label} ({data.agents.filter((a) => a.status === s).length})
            </option>
          ))}
        </select>
        <select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Group">
          <option value="">All groups</option>
          {data.groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.label}
            </option>
          ))}
        </select>
        <span className="mac-muted small">
          {list.length} of {data.agents.length}
        </span>
      </div>
      {list.length === 0 ? (
        <Empty icon={Bot} title="No agent matches these filters" />
      ) : (
        <div className="mac-cards">
          {list.map((a) => (
            <AgentCard key={a.id} agent={a} go={go} me={me} reload={reload} />
          ))}
        </div>
      )}
    </div>
  )
}

export function GroupsPage({ data, go, me, reload, confirm }) {
  if (!data) return <Skeleton rows={4} />
  const act = async (g, action) => {
    if (action === 'stop') {
      const ok = await confirm({
        title: `Stop every agent in “${g.label}”?`,
        body: 'Their running tasks are cancelled and queued tasks are dropped. New tasks are refused until they are started again.',
        confirm: 'Stop group',
        danger: true,
      })
      if (!ok) return null
    }
    const r = await fleetApi.groupAction(g.id, action)
    reload()
    return r
  }
  return (
    <div className="mac-page">
      <div className="mac-page-head">
        <div>
          <h2>Agent groups</h2>
          <p className="mac-muted">The 27 agents organised by discipline. Group actions apply to every member.</p>
        </div>
      </div>
      <div className="mac-groups">
        {data.groups.map((g) => {
          const list = data.agents.filter((a) => a.group === g.id)
          return (
            <Section
              key={g.id}
              title={g.label}
              actions={
                me.can_manage && (
                  <>
                    <ActionButton className="sm" onAction={() => act(g, 'pause')} ok={`${g.label}: paused`}>
                      Pause all
                    </ActionButton>
                    <ActionButton className="sm" onAction={() => act(g, 'resume')} ok={`${g.label}: active`}>
                      Resume all
                    </ActionButton>
                    <ActionButton className="sm danger" onAction={() => act(g, 'stop')}>
                      Stop all
                    </ActionButton>
                  </>
                )
              }
            >
              <p className="mac-muted small">{g.description}</p>
              <ul className="mac-list">
                {list.map((a) => (
                  <li key={a.id}>
                    <button className="mac-row-btn" onClick={() => go('agent', a.id)}>
                      <AgentAvatar agent={a} size={30} />
                      <span>
                        <b>
                          {pad2(a.number)} · {a.name}
                        </b>
                        <small>{a.current_task || a.summary}</small>
                      </span>
                      <StatusBadge status={a.status} small />
                    </button>
                  </li>
                ))}
              </ul>
            </Section>
          )
        })}
      </div>
      {!me.can_manage && (
        <p className="mac-muted small">
          Group actions need the “agents.manage” permission (admin, developer or operator).
        </p>
      )}
    </div>
  )
}

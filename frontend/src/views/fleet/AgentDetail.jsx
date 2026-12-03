// One agent's management page: overview, responsibilities, model, tools, permissions, current task, history,
// logs, metrics, communication and configuration — with lifecycle actions that call the real backend.
import {
  ArrowLeft,
  BarChart3,
  ClipboardList,
  Cpu,
  KeyRound,
  ListChecks,
  Lock,
  MessagesSquare,
  Pause,
  Play,
  RotateCcw,
  ScrollText,
  Send,
  Settings2,
  Square,
  Wrench,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { ACCESS, LEVELS, TASK_STATUS, ago, fleetApi, pad2, stamp, until } from '../../lib/fleet'
import { toast } from '../../lib/toast'
import { ActionButton, AgentAvatar, Empty, ErrorNote, Section, Skeleton, StatusBadge, Tone } from './ui'

const SECTIONS = [
  ['overview', 'Overview'],
  ['responsibilities', 'Responsibilities'],
  ['model', 'Model'],
  ['tools', 'Tools'],
  ['permissions', 'Permissions'],
  ['current', 'Current task'],
  ['history', 'Task history'],
  ['logs', 'Logs'],
  ['metrics', 'Metrics'],
  ['communication', 'Communication'],
  ['configuration', 'Configuration'],
]

export function AgentDetail({ agentId, go, me, reload: reloadAll, confirm, data }) {
  const [a, setA] = useState(null)
  const [error, setError] = useState(null)
  const [models, setModels] = useState(null)
  const load = useCallback(async () => {
    try {
      setA(await fleetApi.agent(agentId))
      setError(null)
    } catch (e) {
      setError(e)
    }
  }, [agentId])
  useEffect(() => {
    load()
    fleetApi
      .models()
      .then(setModels)
      .catch(() => setModels({ models: [] }))
  }, [load])
  // keep live while the shared overview refreshes
  useEffect(() => {
    if (data) load()
  }, [data, load])
  useEffect(() => {
    const target = sessionStorage.getItem('mac.section')
    if (a && target) {
      sessionStorage.removeItem('mac.section')
      document.getElementById(`ag-${target}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [a])

  if (error) return <ErrorNote error={error} onRetry={load} />
  if (!a) return <Skeleton rows={5} />
  const refresh = () => {
    load()
    reloadAll()
  }
  const lifecycle = async (action) => {
    if (action === 'stop' || action === 'restart') {
      const running = a.running + a.queued
      const ok = await confirm({
        title: action === 'stop' ? `Stop ${a.name}?` : `Restart ${a.name}?`,
        body:
          action === 'stop'
            ? `Its running task is cancelled cleanly and ${a.queued} queued task(s) are dropped. New tasks are refused until you start it again.`
            : `Any running task is cancelled (you can retry it from the Task Queue), the failed state is cleared and the agent becomes active.${running ? '' : ' It has no work right now.'}`,
        confirm: action === 'stop' ? 'Stop agent' : 'Restart agent',
        danger: action === 'stop',
      })
      if (!ok) return null
    }
    const r = await fleetApi.action(a.id, action)
    refresh()
    toast.ok(`${a.name}: ${r.state}${r.tasks_affected ? ` · ${r.tasks_affected} task(s) affected` : ''}`)
    return r
  }
  const jump = (id) => document.getElementById(`ag-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  const m = a.metrics
  const running = a.tasks.filter((t) => t.status === 'running' || t.status === 'queued' || t.status === 'paused')

  return (
    <div className="mac-page mac-detail">
      <button className="mac-link mac-back" onClick={() => go('agents')}>
        <ArrowLeft size={15} aria-hidden="true" /> All agents
      </button>
      <header className="mac-detail-head" id="ag-overview">
        <AgentAvatar agent={a} size={58} />
        <div className="mac-detail-title">
          <span className="mac-num">AGENT {pad2(a.number)}</span>
          <h2>{a.name}</h2>
          <p>{a.summary}</p>
          <div className="mac-detail-tags">
            <StatusBadge status={a.status} />
            <Tone tone="gray">State: {a.state}</Tone>
            <Tone tone={a.level === 'standard' ? 'green' : 'orange'}>{LEVELS[a.level].label} access</Tone>
            {a.is_lead && <Tone tone="accent">Coordinates the fleet</Tone>}
            {a.is_reviewer && <Tone tone="accent">Independent verification layer</Tone>}
          </div>
        </div>
        <div className="mac-detail-actions" role="group" aria-label="Agent actions">
          {me.can_manage ? (
            <>
              {a.state === 'stopped' && (
                <ActionButton icon={Play} className="primary" onAction={() => lifecycle('start')}>
                  Start
                </ActionButton>
              )}
              {a.state === 'active' && (
                <ActionButton icon={Pause} onAction={() => lifecycle('pause')}>
                  Pause
                </ActionButton>
              )}
              {a.state === 'paused' && (
                <ActionButton icon={Play} className="primary" onAction={() => lifecycle('resume')}>
                  Resume
                </ActionButton>
              )}
              {a.state !== 'stopped' && (
                <ActionButton icon={Square} className="danger" onAction={() => lifecycle('stop')}>
                  Stop
                </ActionButton>
              )}
              <ActionButton icon={RotateCcw} onAction={() => lifecycle('restart')}>
                Restart
              </ActionButton>
            </>
          ) : (
            <span className="mac-muted small">Lifecycle actions need the agents.manage permission.</span>
          )}
          <button className="mac-btn" onClick={() => jump('assign')}>
            <Send size={15} aria-hidden="true" /> Assign task
          </button>
          <button className="mac-btn" onClick={() => jump('model')}>
            <Cpu size={15} aria-hidden="true" /> Configure model
          </button>
          <button className="mac-btn" onClick={() => jump('permissions')}>
            <KeyRound size={15} aria-hidden="true" /> Manage permissions
          </button>
          <button className="mac-btn" onClick={() => jump('logs')}>
            <ScrollText size={15} aria-hidden="true" /> View logs
          </button>
        </div>
      </header>

      <nav className="mac-tabs" aria-label="Sections">
        {SECTIONS.map(([id, label]) => (
          <button key={id} onClick={() => jump(id)}>
            {label}
          </button>
        ))}
      </nav>

      <div className="mac-grid-2">
        <Section title="Agent responsibilities" icon={ListChecks} id="ag-responsibilities">
          <ul className="mac-bullets">
            {a.responsibilities.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          {a.guardrail && (
            <p className="mac-guard">
              <Lock size={13} aria-hidden="true" /> {a.guardrail}
            </p>
          )}
        </Section>
        <ModelSection a={a} me={me} models={models} onSaved={refresh} />
      </div>

      <Section title="Available tools" icon={Wrench} id="ag-tools">
        {a.tools.length === 0 ? (
          <Empty title="No tools">This agent works from its knowledge and instructions only.</Empty>
        ) : (
          <table className="mac-table">
            <thead>
              <tr>
                <th>Tool</th>
                <th>Risk</th>
                <th>Access</th>
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              {a.tools.map((t) => (
                <tr key={t.name}>
                  <td>
                    {t.locked && <Lock size={12} aria-label="Locked" />} <code>{t.name}</code>
                  </td>
                  <td>{t.risk}</td>
                  <td>
                    <Tone tone={ACCESS[t.access].tone}>{ACCESS[t.access].label}</Tone>
                    {t.preapproved_until && <small className="mac-muted"> · {until(t.preapproved_until)}</small>}
                  </td>
                  <td>
                    {t.source}
                    {t.expires_at && <small className="mac-muted"> · {until(t.expires_at)}</small>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <PermissionSection a={a} me={me} onSaved={refresh} confirm={confirm} />

      <div className="mac-grid-2">
        <Section title="Current task" icon={ClipboardList} id="ag-current">
          {a.current_task ? (
            <p>
              <b>{a.current_task}</b>
            </p>
          ) : (
            <p className="mac-muted">None — the agent is {a.status.replace('_', ' ')}.</p>
          )}
          {running.length > 0 && (
            <ul className="mac-list compact">
              {running.map((t) => (
                <li key={t.id}>
                  <Tone tone={TASK_STATUS[t.status].tone}>{TASK_STATUS[t.status].label}</Tone> {t.title}
                </li>
              ))}
            </ul>
          )}
          {a.last_error && <p className="mac-error-text">Last failure: {a.last_error}</p>}
        </Section>
        <AssignTask a={a} onDone={refresh} />
      </div>

      <Section title="Task history" icon={ClipboardList} id="ag-history">
        {a.tasks.length === 0 ? (
          <Empty title="No tasks yet">Assign one above or dispatch from the command bar.</Empty>
        ) : (
          <table className="mac-table">
            <thead>
              <tr>
                <th>Task</th>
                <th>Status</th>
                <th>Created</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {a.tasks.map((t) => (
                <tr key={t.id}>
                  <td>{t.title}</td>
                  <td>
                    <Tone tone={TASK_STATUS[t.status]?.tone}>{TASK_STATUS[t.status]?.label || t.status}</Tone>
                  </td>
                  <td>{ago(t.created_at)}</td>
                  <td className="mac-clip">{t.error || t.result || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <div className="mac-grid-2">
        <Section title="Agent logs" icon={ScrollText} id="ag-logs">
          {a.logs.length === 0 ? (
            <p className="mac-muted">No log entries for this agent yet.</p>
          ) : (
            <ol className="mac-log">
              {a.logs.map((l) => (
                <li key={l.id} className={`lv-${l.level}`}>
                  <time>{stamp(l.created_at)}</time>
                  <b>{l.event}</b>
                  <span>{l.detail}</span>
                </li>
              ))}
            </ol>
          )}
        </Section>
        <Section title="Performance metrics" icon={BarChart3} id="ag-metrics">
          <dl className="mac-metrics">
            <div>
              <dt>Tasks finished</dt>
              <dd>{m.tasks_finished}</dd>
            </div>
            <div>
              <dt>Success rate</dt>
              <dd>{m.success_rate == null ? '—' : `${m.success_rate}%`}</dd>
            </div>
            <div>
              <dt>Avg task time</dt>
              <dd>{m.avg_task_seconds == null ? '—' : `${m.avg_task_seconds}s`}</dd>
            </div>
            <div>
              <dt>Steps completed</dt>
              <dd>{m.steps}</dd>
            </div>
            <div>
              <dt>Avg step time</dt>
              <dd>{m.avg_step_ms == null ? '—' : `${(m.avg_step_ms / 1000).toFixed(1)}s`}</dd>
            </div>
            <div>
              <dt>Tokens used</dt>
              <dd>{m.tokens.toLocaleString()}</dd>
            </div>
            <div>
              <dt>Tool calls</dt>
              <dd>{m.tool_calls}</dd>
            </div>
            <div>
              <dt>Tool calls refused</dt>
              <dd>{m.tool_denied}</dd>
            </div>
            <div>
              <dt>Approvals asked</dt>
              <dd>{Object.values(m.approvals).reduce((s, n) => s + n, 0)}</dd>
            </div>
          </dl>
        </Section>
      </div>

      <Section title="Communication history" icon={MessagesSquare} id="ag-communication">
        {a.messages.length === 0 ? (
          <p className="mac-muted">
            No messages yet. Agents exchange work through the Central Orchestrator: it delegates a step, the agent
            returns its result, and the verification agent reviews.
          </p>
        ) : (
          <ol className="mac-msgs">
            {a.messages.map((msg) => (
              <li key={msg.id} className={msg.source === a.id ? 'out' : 'in'}>
                <header>
                  <b>
                    {msg.source} → {msg.target}
                  </b>
                  <Tone tone="gray">{msg.type}</Tone>
                  <time>{ago(msg.created_at)}</time>
                </header>
                <p>{msg.content}</p>
              </li>
            ))}
          </ol>
        )}
      </Section>

      <ConfigSection a={a} me={me} onSaved={refresh} />
    </div>
  )
}

function ModelSection({ a, me, models, onSaved }) {
  const [model, setModel] = useState(a.model)
  useEffect(() => setModel(a.model), [a.model])
  const list = models?.models || []
  const canEdit = me.can_manage && me.can_models
  return (
    <Section title="Assigned model" icon={Cpu} id="ag-model">
      <p>
        <b>{a.model || 'Server default model'}</b>
        <span className="mac-muted small"> · prefers a {a.model_kind} model</span>
      </p>
      {list.length === 0 ? (
        <p className="mac-muted small">
          {models?.note || 'No language model is configured on this server, so every agent runs in demo mode.'}
        </p>
      ) : canEdit ? (
        <div className="mac-inline-form">
          <select value={model} onChange={(e) => setModel(e.target.value)} aria-label="Model for this agent">
            <option value="">Server default</option>
            {list.map((x) => (
              <option key={x.id} value={x.id}>
                {x.id} ({x.kind})
              </option>
            ))}
          </select>
          <ActionButton
            className="primary sm"
            disabled={model === a.model}
            onAction={async () => {
              await fleetApi.configure(a.id, { model })
              onSaved()
            }}
            ok="Model saved"
          >
            Save
          </ActionButton>
        </div>
      ) : (
        <p className="mac-muted small">Changing models needs the models.manage and agents.manage permissions.</p>
      )}
    </Section>
  )
}

function PermissionSection({ a, me, onSaved, confirm }) {
  const [tool, setTool] = useState('')
  const [hours, setHours] = useState(4)
  const [reason, setReason] = useState('')
  const [catalog, setCatalog] = useState([])
  useEffect(() => {
    fleetApi
      .tools()
      .then((r) => setCatalog(r.categories.flatMap((c) => c.tools.map((t) => t.name))))
      .catch(() => setCatalog([]))
  }, [])
  const outside = catalog.filter((t) => !a.tools.some((x) => x.name === t))
  const set = async (t, access, h) => {
    await fleetApi.grant({ agent_id: a.id, tool: t, access, hours: h || null, reason })
    onSaved()
  }
  const live = a.permissions.filter((p) => p.live)
  return (
    <Section title="Permission configuration" icon={KeyRound} id="ag-permissions">
      <p className="mac-muted small">
        Level: <b>{LEVELS[a.level].label}</b> — {LEVELS[a.level].hint}. Locked tools{' '}
        <Lock size={11} aria-hidden="true" /> always wait for your explicit approval.
      </p>
      {me.can_manage ? (
        <>
          <table className="mac-table">
            <thead>
              <tr>
                <th>Tool</th>
                <th>Access now</th>
                <th>Change</th>
              </tr>
            </thead>
            <tbody>
              {a.tools.map((t) => (
                <tr key={t.name}>
                  <td>
                    {t.locked && <Lock size={12} aria-label="Locked" />} <code>{t.name}</code>
                  </td>
                  <td>
                    <Tone tone={ACCESS[t.access].tone}>{ACCESS[t.access].label}</Tone>
                  </td>
                  <td className="mac-actions-cell">
                    {!t.locked && t.access === 'allowed' && (
                      <ActionButton className="sm" onAction={() => set(t.name, 'approval')} ok="Now requires approval">
                        Require approval
                      </ActionButton>
                    )}
                    {!t.locked && t.access === 'approval' && (
                      <ActionButton
                        className="sm"
                        onAction={() => set(t.name, 'preapproved', 1)}
                        ok="Pre-approved for 1 hour"
                      >
                        Pre-approve 1h
                      </ActionButton>
                    )}
                    <ActionButton
                      className="sm danger"
                      onAction={async () => {
                        const ok = await confirm({
                          title: `Revoke ${t.name}?`,
                          body: `${a.name} will be refused this tool until you lift the revocation in the override list.`,
                          confirm: 'Revoke',
                          danger: true,
                        })
                        if (ok) await set(t.name, 'deny')
                      }}
                    >
                      Revoke
                    </ActionButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mac-inline-form" aria-label="Temporary tool grant">
            <select value={tool} onChange={(e) => setTool(e.target.value)} aria-label="Tool to grant temporarily">
              <option value="">Grant a tool outside the role…</option>
              {outside.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <select value={hours} onChange={(e) => setHours(Number(e.target.value))} aria-label="Duration">
              <option value={1}>1 hour</option>
              <option value={4}>4 hours</option>
              <option value={24}>24 hours</option>
              <option value={168}>7 days</option>
            </select>
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (audit log)" />
            <ActionButton
              className="primary sm"
              disabled={!tool}
              onAction={async () => {
                await set(tool, 'grant', hours)
                setTool('')
              }}
              ok="Temporary permission granted"
            >
              Grant temporarily
            </ActionButton>
          </div>
        </>
      ) : (
        <p className="mac-muted small">Changing permissions needs the agents.manage permission.</p>
      )}
      {live.length > 0 && (
        <>
          <h4 className="mac-sub">Active overrides</h4>
          <ul className="mac-list compact">
            {live.map((p) => (
              <li key={p.id}>
                <Tone tone="gray">{p.access}</Tone> <code>{p.tool}</code> · {until(p.expires_at)} · by {p.granted_by}
                {me.can_manage && (
                  <ActionButton
                    className="sm"
                    onAction={async () => {
                      await fleetApi.revoke(p.id)
                      onSaved()
                    }}
                    ok="Override removed"
                  >
                    Remove
                  </ActionButton>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </Section>
  )
}

function AssignTask({ a, onDone }) {
  const [prompt, setPrompt] = useState('')
  const [title, setTitle] = useState('')
  const [priority, setPriority] = useState(5)
  return (
    <Section title="Assign task" icon={Send} id="ag-assign">
      {a.state === 'stopped' ? (
        <p className="mac-muted">This agent is stopped. Start it to assign work.</p>
      ) : (
        <form className="mac-form" onSubmit={(e) => e.preventDefault()} aria-label={`Assign a task to ${a.name}`}>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title (optional)"
            maxLength={200}
          />
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={3}
            placeholder={`What should ${a.name} do?`}
            aria-label="Task instructions"
          />
          <div className="mac-inline-form">
            <select value={priority} onChange={(e) => setPriority(Number(e.target.value))} aria-label="Priority">
              <option value={2}>High priority</option>
              <option value={5}>Normal priority</option>
              <option value={8}>Low priority</option>
            </select>
            <ActionButton
              className="primary"
              icon={Send}
              disabled={!prompt.trim()}
              onAction={async () => {
                const t = await fleetApi.assign({ agent: a.id, prompt, title, priority })
                setPrompt('')
                setTitle('')
                onDone()
                return t
              }}
              ok={(t) => (t.status === 'paused' ? 'Queued — runs when the agent is resumed' : 'Task queued')}
            >
              Assign
            </ActionButton>
          </div>
          {a.state === 'paused' && (
            <p className="mac-muted small">The agent is paused: the task waits until you resume it.</p>
          )}
        </form>
      )}
    </Section>
  )
}

function ConfigSection({ a, me, onSaved }) {
  const [level, setLevel] = useState(a.level)
  const [note, setNote] = useState(a.note)
  useEffect(() => {
    setLevel(a.level)
    setNote(a.note)
  }, [a.level, a.note])
  return (
    <Section title="Configuration" icon={Settings2} id="ag-configuration">
      <div className="mac-grid-2">
        <div>
          <h4 className="mac-sub">Permission level</h4>
          <div className="mac-radio" role="radiogroup" aria-label="Permission level">
            {Object.entries(LEVELS).map(([id, l]) => (
              <label key={id} className={level === id ? 'on' : ''}>
                <input
                  type="radio"
                  name="level"
                  value={id}
                  checked={level === id}
                  disabled={!me.can_manage}
                  onChange={() => setLevel(id)}
                />
                <span>
                  <b>{l.label}</b>
                  <small>{l.hint}</small>
                </span>
              </label>
            ))}
          </div>
        </div>
        <div>
          <h4 className="mac-sub">Operator note</h4>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={4}
            maxLength={300}
            disabled={!me.can_manage}
            placeholder="Why this agent is configured this way (shown to other operators)"
            aria-label="Operator note"
          />
          <dl className="mac-facts">
            <div>
              <dt>Routing keywords</dt>
              <dd>{a.keywords.join(', ')}</dd>
            </div>
            <div>
              <dt>Role tools</dt>
              <dd>{a.role_tools.join(', ') || 'none'}</dd>
            </div>
            <div>
              <dt>Last changed by</dt>
              <dd>{a.updated_by || '—'}</dd>
            </div>
          </dl>
        </div>
      </div>
      {me.can_manage ? (
        <ActionButton
          className="primary"
          disabled={level === a.level && note === a.note}
          onAction={async () => {
            await fleetApi.configure(a.id, { level, note })
            onSaved()
          }}
          ok="Configuration saved"
        >
          Save configuration
        </ActionButton>
      ) : (
        <p className="mac-muted small">Configuration changes need the agents.manage permission.</p>
      )}
    </Section>
  )
}

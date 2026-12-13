import {
  AlertOctagon,
  Bot,
  Loader2,
  Play,
  Plus,
  Power,
  RefreshCw,
  Save,
  Trash2,
  Workflow as WorkflowIcon,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { api } from '../../lib/api'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import { Modal } from '../social/shared'
import { Gauge, JobRow, WorkerList, fmtTime } from './shared'

const TABS = [
  ['execution', 'Execution'],
  ['agents', 'Agents'],
  ['automations', 'Automations'],
  ['system', 'System'],
]

/** Manage the whole AI system: tasks, agents, automations, health, limits and the emergency stop. */
export function ControlCenter({ go, user, initialTab }) {
  const [tab, setTab] = useState(initialTab || 'execution')
  const [health, setHealth] = useState(null)
  const loadHealth = useCallback(
    () =>
      api('/api/control/health')
        .then(setHealth)
        .catch((e) => toast.err(e)),
    [],
  )
  useEffect(() => {
    loadHealth()
    const t = setInterval(loadHealth, 15000)
    return () => clearInterval(t)
  }, [loadHealth])
  return (
    <div className="page command-suite">
      <PageHeader id="control" />
      {health?.halt?.on && (
        <div className="banner static danger-banner">
          <AlertOctagon size={16} />
          <span>
            Emergency stop is ON since {fmtTime(health.halt.at)} by {health.halt.by}: {health.halt.reason}
          </span>
        </div>
      )}
      <div className="tabbar" role="tablist">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'on' : ''}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'execution' && <Execution health={health} onHealth={loadHealth} />}
      {tab === 'agents' && <Agents user={user} />}
      {tab === 'automations' && <Automations go={go} />}
      {tab === 'system' && <System health={health} onHealth={loadHealth} go={go} />}
    </div>
  )
}

function Execution({ health, onHealth }) {
  const [jobs, setJobs] = useState(null)
  const [filter, setFilter] = useState('')
  const [busy, setBusy] = useState('')
  const [reason, setReason] = useState('')
  const load = useCallback(() => {
    api(`/api/jobs?limit=200${filter ? `&status=${filter}` : ''}`)
      .then(setJobs)
      .catch((e) => toast.err(e))
  }, [filter])
  useEffect(() => {
    load()
    return live.on('job', load)
  }, [load])
  const bulk = async (op) => {
    setBusy(op)
    try {
      const r = await api('/api/control/tasks/bulk', { method: 'POST', json: { op } })
      toast.ok(`${op.replace('_', ' ')}: ${r.affected} task(s)`)
      load()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const halt = async (on) => {
    setBusy('halt')
    try {
      if (on)
        await api('/api/control/emergency-stop', {
          method: 'POST',
          json: { reason: reason || 'Emergency stop from the Control Center' },
        })
      else await api('/api/control/resume', { method: 'POST' })
      toast.ok(on ? 'Emergency stop activated' : 'Operations resumed')
      onHealth()
      load()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const counts = (jobs || []).reduce((a, j) => ({ ...a, [j.status]: (a[j.status] || 0) + 1 }), {})
  return (
    <>
      <section className="panel stack">
        <h3>Your task queue</h3>
        <div className="row wrap" style={{ gap: 8 }}>
          {[
            ['pause_all', 'Pause all queued'],
            ['resume_all', 'Resume all paused'],
            ['retry_failed', 'Retry all failed'],
            ['cancel_all', 'Stop & cancel all'],
          ].map(([op, label]) => (
            <button
              key={op}
              className={`btn ${op === 'cancel_all' ? 'danger' : ''}`}
              disabled={!!busy}
              onClick={() => bulk(op)}
            >
              {busy === op && <Loader2 size={15} className="spin" />} {label}
            </button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Filter">
          {['', 'running', 'queued', 'paused', 'completed', 'failed', 'cancelled'].map((s) => (
            <button
              key={s || 'all'}
              className={filter === s ? 'on' : ''}
              aria-pressed={filter === s}
              onClick={() => setFilter(s)}
            >
              {s || 'all'}
              {!filter && s && counts[s] ? ` (${counts[s]})` : ''}
            </button>
          ))}
        </div>
        {!jobs ? (
          <div className="skeleton" style={{ height: 120 }} />
        ) : jobs.length === 0 ? (
          <p className="muted">No tasks. Use the Command Center or Automation to start one.</p>
        ) : (
          <ul className="plain job-list">
            {jobs.map((j) => (
              <JobRow key={j.id} job={j} onChanged={load} />
            ))}
          </ul>
        )}
      </section>
      <section className="panel stack emergency">
        <h3>
          <Power size={16} /> Emergency shutdown
        </h3>
        <p className="small">
          Stops every running background task for all users, keeps queued work queued, and blocks the task queue,
          workflow scheduler, support worker and social publisher until resumed. It stays on after a server restart.
        </p>
        {health?.can_control ? (
          health.halt?.on ? (
            <button
              className="btn primary"
              style={{ alignSelf: 'flex-start' }}
              disabled={busy === 'halt'}
              onClick={() => halt(false)}
            >
              {busy === 'halt' ? <Loader2 size={15} className="spin" /> : <Play size={15} />} Resume operations
            </button>
          ) : (
            <div className="row wrap" style={{ gap: 8 }}>
              <input
                aria-label="Reason"
                placeholder="Reason (recorded in the audit log)"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                style={{ flex: 1, minWidth: 220 }}
              />
              <button className="btn danger" disabled={busy === 'halt'} onClick={() => halt(true)}>
                {busy === 'halt' ? <Loader2 size={15} className="spin" /> : <AlertOctagon size={15} />} Emergency stop
              </button>
            </div>
          )
        ) : (
          <p className="muted small">
            Only administrators can use the emergency stop. You can stop all of your own tasks above.
          </p>
        )}
      </section>
    </>
  )
}

function Agents({ user }) {
  const [agents, setAgents] = useState(null)
  const [tools, setTools] = useState([])
  const [editing, setEditing] = useState(null)
  const canManage = user?.permissions?.includes('agents.manage')
  const load = useCallback(() => {
    api('/api/agent-center')
      .then(setAgents)
      .catch((e) => toast.err(e))
  }, [])
  useEffect(() => {
    load()
    api('/api/control/agents/tools')
      .then(setTools)
      .catch(() => {})
  }, [load])
  const toggle = async (a) => {
    try {
      await api(`/api/admin/agents/${a.id}`, { method: 'PATCH', json: { enabled: !a.enabled } })
      toast.ok(`${a.name} ${a.enabled ? 'stopped' : 'started'}`)
      load()
    } catch (e) {
      toast.err(e)
    }
  }
  const edit = async (a) => {
    try {
      const list = await api('/api/control/agents')
      setEditing(list.find((x) => x.id === a.id))
    } catch (e) {
      toast.err(e)
    }
  }
  return (
    <section className="panel stack">
      <div className="panel-head">
        <h3>
          <Bot size={15} /> Agents ({agents?.length || 0})
        </h3>
        {canManage && (
          <button
            className="btn primary sm"
            onClick={() => setEditing({ name: '', description: '', prompt: '', tools: [], keywords: [] })}
          >
            <Plus size={14} /> Create agent
          </button>
        )}
      </div>
      {!agents ? (
        <div className="skeleton" style={{ height: 160 }} />
      ) : (
        <div className="table-wrap">
          <table className="table compact">
            <thead>
              <tr>
                <th>Agent</th>
                <th>State</th>
                <th>Runs</th>
                <th>Success</th>
                <th>Tokens</th>
                <th>Last run</th>
                <th>Doing now</th>
                <th aria-label="Controls" />
              </tr>
            </thead>
            <tbody>
              {agents.map((a) => (
                <tr key={a.id}>
                  <td>
                    <b>{a.name}</b>
                    {a.id.startsWith('custom-') && <span className="chip tiny violet"> custom</span>}
                    <small className="muted" style={{ display: 'block' }}>
                      {a.description}
                    </small>
                  </td>
                  <td>
                    <span
                      className={`chip tiny ${a.state === 'working' ? 'cyan' : a.state === 'disabled' ? '' : 'green'}`}
                    >
                      {a.state}
                    </span>
                  </td>
                  <td>{a.runs}</td>
                  <td>{a.success_rate == null ? '—' : `${a.success_rate}%`}</td>
                  <td>{a.tokens.toLocaleString()}</td>
                  <td>
                    <small>{fmtTime(a.last_run)}</small>
                  </td>
                  <td>
                    <small>{a.current_task || '—'}</small>
                  </td>
                  <td>
                    <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                      {canManage && a.id !== 'general' && (
                        <button className="btn sm ghost" onClick={() => toggle(a)}>
                          {a.enabled ? 'Stop' : 'Start'}
                        </button>
                      )}
                      {canManage && a.id.startsWith('custom-') && (
                        <button className="btn sm ghost" onClick={() => edit(a)}>
                          Edit
                        </button>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small">
        Stopped agents are never chosen by the orchestrator. Custom agents run with the same safety rules and approval
        gates as built-in ones and can only use existing tools.
      </p>
      {editing && (
        <AgentForm
          value={editing}
          tools={tools}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            load()
          }}
        />
      )}
    </section>
  )
}

function AgentForm({ value, tools, onClose, onSaved }) {
  const [f, setF] = useState({ ...value, keywordsText: (value.keywords || []).join(', ') })
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try {
      const body = {
        name: f.name,
        description: f.description,
        prompt: f.prompt,
        tools: f.tools,
        keywords: f.keywordsText
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean),
      }
      if (f.id) await api(`/api/control/agents/${f.id}`, { method: 'PUT', json: body })
      else await api('/api/control/agents', { method: 'POST', json: body })
      toast.ok('Agent saved')
      onSaved()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    try {
      await api(`/api/control/agents/${f.id}`, { method: 'DELETE' })
      toast.ok('Agent deleted')
      onSaved()
    } catch (e) {
      toast.err(e)
    }
  }
  return (
    <Modal
      title={f.id ? `Edit ${f.name}` : 'Create an agent'}
      onClose={onClose}
      footer={
        <div className="row" style={{ gap: 8, width: '100%' }}>
          <button className="btn primary" disabled={busy} onClick={save}>
            {busy ? <Loader2 size={15} className="spin" /> : <Save size={15} />} Save
          </button>
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <span style={{ flex: 1 }} />
          {f.id && (
            <button className="btn ghost danger" onClick={remove}>
              <Trash2 size={15} /> Delete
            </button>
          )}
        </div>
      }
    >
      <div className="form-grid">
        <label className="field">
          Name
          <input
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
            placeholder="e.g. Interview Coach"
          />
        </label>
        <label className="field">
          Short description
          <input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </label>
        <label className="field full">
          Role and instructions (what it does, how, what to avoid)
          <textarea rows={6} value={f.prompt} onChange={(e) => setF({ ...f, prompt: e.target.value })} />
        </label>
        <label className="field full">
          Routing keywords (comma-separated — requests mentioning these go to this agent)
          <input value={f.keywordsText} onChange={(e) => setF({ ...f, keywordsText: e.target.value })} />
        </label>
        <fieldset className="full tool-picker">
          <legend>Tools it may use</legend>
          {tools.map((t) => (
            <label key={t.name} className="chip-check" title={t.description}>
              <input
                type="checkbox"
                checked={f.tools.includes(t.name)}
                onChange={(e) =>
                  setF({ ...f, tools: e.target.checked ? [...f.tools, t.name] : f.tools.filter((x) => x !== t.name) })
                }
              />
              {t.name}
              {t.risk && t.risk !== 'read' && <small className="warn-text"> ({t.risk})</small>}
            </label>
          ))}
        </fieldset>
      </div>
    </Modal>
  )
}

function Automations({ go }) {
  const [list, setList] = useState(null)
  const [busy, setBusy] = useState('')
  const load = useCallback(() => {
    api('/api/workflows')
      .then(setList)
      .catch((e) => toast.err(e))
  }, [])
  useEffect(() => {
    load()
  }, [load])
  const toggle = async (w) => {
    setBusy(w.id)
    try {
      const body = {
        name: w.name,
        description: w.description,
        trigger: w.trigger,
        interval_minutes: w.interval_minutes,
        daily_time: w.daily_time,
        utc_offset_minutes: w.utc_offset_minutes,
        steps: w.steps,
        notify: w.notify,
        enabled: !w.enabled,
      }
      await api(`/api/workflows/${w.id}`, { method: 'PUT', json: body })
      toast.ok(w.enabled ? 'Workflow disabled' : 'Workflow enabled')
      load()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const runNow = async (w) => {
    setBusy(w.id)
    try {
      await api(`/api/workflows/${w.id}/run`, { method: 'POST' })
      toast.ok('Workflow started — its steps are in the task queue')
      load()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  return (
    <section className="panel stack">
      <div className="panel-head">
        <h3>
          <WorkflowIcon size={15} /> Automation workflows
        </h3>
        <button className="btn sm primary" onClick={() => go('jobs')}>
          <Plus size={14} /> New workflow
        </button>
      </div>
      {!list ? (
        <div className="skeleton" style={{ height: 120 }} />
      ) : list.length === 0 ? (
        <p className="muted">
          No workflows yet. Create one in Automation: steps run by agents, on a schedule or by hand.
        </p>
      ) : (
        <ul className="plain job-list">
          {list.map((w) => (
            <li key={w.id} className="job-row">
              <span className={`dot tone-${w.enabled ? 'green' : 'none'}`} aria-hidden="true" />
              <span className="job-main">
                <b>{w.name}</b>
                <small className="muted">
                  {w.trigger === 'manual'
                    ? 'run by hand'
                    : w.trigger === 'daily'
                      ? `daily at ${w.daily_time}`
                      : `every ${w.interval_minutes} min`}
                  {' · '}
                  {w.steps.length} step(s) · next {fmtTime(w.next_run_at)} · last {fmtTime(w.last_run_at)}
                </small>
              </span>
              <span className="row" style={{ gap: 6 }}>
                <button className="btn sm ghost" disabled={busy === w.id} onClick={() => toggle(w)}>
                  {w.enabled ? 'Disable' : 'Enable'}
                </button>
                <button className="btn sm" disabled={busy === w.id} onClick={() => runNow(w)}>
                  <Play size={14} /> Run now
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function System({ health, onHealth, go }) {
  const [integrations, setIntegrations] = useState([])
  const [s, setS] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api('/api/integrations')
      .then(setIntegrations)
      .catch(() => {})
    api('/api/control/settings')
      .then(setS)
      .catch(() => {})
  }, [])
  const save = async () => {
    setBusy(true)
    try {
      setS(await api('/api/control/settings', { method: 'PUT', json: s }))
      toast.ok('Saved')
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  const reset = async (name) => {
    try {
      await api(`/api/control/breakers/${encodeURIComponent(name)}/reset`, { method: 'POST' })
      onHealth()
    } catch (e) {
      toast.err(e)
    }
  }
  const r = health?.resources
  return (
    <>
      {health && (
        <div className="grid-2">
          <section className="panel stack">
            <div className="panel-head">
              <h3>Health</h3>
              <button className="btn ghost sm" onClick={onHealth}>
                <RefreshCw size={14} /> Refresh
              </button>
            </div>
            <p className="small">
              Status <b>{health.status}</b> · up {Math.floor(health.uptime_seconds / 3600)} h{' '}
              {Math.floor((health.uptime_seconds % 3600) / 60)} min · database{' '}
              {health.database.ok ? `OK (${health.database.latency_ms} ms, ${health.database.engine})` : 'error'} ·
              model {health.llm.available ? `${health.llm.provider} / ${health.llm.model}` : 'not configured'}
            </p>
            {r?.available ? (
              <div className="gauge-grid">
                <Gauge label="CPU" value={r.cpu_percent} detail={`${r.cpu_count} cores`} />
                <Gauge
                  label="Memory"
                  value={r.memory_percent}
                  detail={`${r.memory_used_mb.toLocaleString()} / ${r.memory_total_mb.toLocaleString()} MB`}
                />
                <Gauge label="Disk" value={r.disk_percent} detail={`${r.disk_free_gb} GB free`} />
                <Gauge
                  label="This server process"
                  value={r.process_memory_mb}
                  suffix=" MB"
                  max={Math.max(1024, r.process_memory_mb)}
                />
              </div>
            ) : (
              <p className="muted small">{r?.reason || 'Resource metrics unavailable.'}</p>
            )}
            <small className="muted">Checked {fmtTime(health.checked_at)} · refreshes every 15 s</small>
          </section>
          <section className="panel stack">
            <h3>Background workers</h3>
            <WorkerList workers={health.workers} />
            <h4>Circuit breakers</h4>
            {health.breakers.length === 0 ? (
              <p className="muted small">No external calls made yet since the server started.</p>
            ) : (
              <ul className="plain worker-list">
                {health.breakers.map((b) => (
                  <li key={b.name}>
                    <span
                      className={`dot tone-${b.state === 'closed' ? 'green' : b.state === 'open' ? 'red' : 'amber'}`}
                      aria-hidden="true"
                    />
                    <span>
                      <b>{b.name}</b>
                      <small className="muted">
                        {b.calls} calls · {b.total_failures} failures
                        {b.state === 'open' && ` · retrying in ${b.retry_in_seconds}s`}
                        {b.last_error && ` · ${b.last_error.slice(0, 80)}`}
                      </small>
                    </span>
                    <span className="row" style={{ gap: 6 }}>
                      <span className="chip tiny">{b.state.replace('_', '-')}</span>
                      {health.can_control && b.state !== 'closed' && (
                        <button className="btn sm ghost" onClick={() => reset(b.name)}>
                          Reset
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
      <div className="grid-2">
        <section className="panel stack">
          <div className="panel-head">
            <h3>Integrations & API connections</h3>
            <button className="btn ghost sm" onClick={() => go('integrations')}>
              Manage
            </button>
          </div>
          <ul className="plain worker-list">
            {integrations.map((i) => (
              <li key={i.key}>
                <span className={`dot tone-${i.connected ? 'green' : 'none'}`} aria-hidden="true" />
                <span>
                  <b>{i.name}</b>
                  <small className="muted">{i.detail}</small>
                </span>
                <span className={`chip tiny ${i.connected ? 'green' : ''}`}>
                  {i.connected ? 'connected' : 'not set up'}
                </span>
              </li>
            ))}
          </ul>
        </section>
        {s && (
          <section className="panel stack">
            <h3>Limits & voice</h3>
            <div className="form-grid">
              <label className="field">
                Max active background tasks
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={s.max_active_jobs}
                  onChange={(e) => setS({ ...s, max_active_jobs: Number(e.target.value) })}
                />
              </label>
              <label className="field">
                Background tasks per 24 h
                <input
                  type="number"
                  min={1}
                  max={1000}
                  value={s.daily_job_limit}
                  onChange={(e) => setS({ ...s, daily_job_limit: Number(e.target.value) })}
                />
              </label>
              <label className="field">
                Wake word
                <input value={s.wake_word} onChange={(e) => setS({ ...s, wake_word: e.target.value })} />
              </label>
              <label className="field">
                Speech rate ({s.speech_rate}×)
                <input
                  type="range"
                  min={0.5}
                  max={2}
                  step={0.1}
                  value={s.speech_rate}
                  onChange={(e) => setS({ ...s, speech_rate: Number(e.target.value) })}
                />
              </label>
            </div>
            <p className="muted small">
              The server runs at most {s.server_max_concurrency} tasks at the same time for everyone. Memory,
              notifications and tool permissions have their own pages.
            </p>
            <div className="row wrap" style={{ gap: 8 }}>
              <button className="btn primary" disabled={busy} onClick={save}>
                {busy ? <Loader2 size={15} className="spin" /> : <Save size={15} />} Save
              </button>
              <button className="btn ghost" onClick={() => go('memory')}>
                Memory
              </button>
              <button className="btn ghost" onClick={() => go('notifications')}>
                Notifications
              </button>
              <button className="btn ghost" onClick={() => go('mcp')}>
                Tool permissions
              </button>
              <button className="btn ghost" onClick={() => go('audit')}>
                System log
              </button>
            </div>
          </section>
        )}
      </div>
    </>
  )
}

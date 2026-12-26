import {
  ArrowDown,
  Bell,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  GitFork,
  Loader2,
  Pause,
  Pencil,
  Play,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  Workflow as WorkflowIcon,
  X,
  XCircle,
  Zap,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { agentColor, agentIcon, timeAgo } from '../lib/agents'
import { live } from '../lib/live'
import { toast } from '../lib/toast'

const STEP_TONE = { completed: 'green', running: 'cyan', queued: 'blue', paused: 'amber', failed: 'red', cancelled: '' }
const RUN_LABEL = {
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
  running: 'Running',
  waiting_approval: 'Waiting for approval',
}
const blankStep = () => ({ title: '', prompt: '', agent: 'auto', checkpoint: false, parallel: false })
const offset = () => -new Date().getTimezoneOffset()

// What automations can use, checked live: [key, name, page that connects it, shown when connected, when not]
const CONNECTIONS = [
  ['model', 'AI model', 'models', 'Connected', 'Connect a model so automations can think'],
  ['web', 'Web search', null, 'Ready', 'Not set up on this server'],
  ['email', 'Gmail', 'altron', 'Connected', 'Connect to draft and send email'],
  ['social', 'Social accounts', 'social-accounts', 'Connected', 'Connect to publish posts'],
  ['mcp', 'Business apps (MCP)', 'mcp', 'Connected', 'Connect CRM, ERP or other tools'],
]
const NEED_LABEL = { model: 'AI model', web: 'Web search', email: 'Gmail' }

/** Live connection status for the automation page. Each value is true, false or null while checking. */
export async function loadConnections() {
  const [caps, mail, social, mcp] = await Promise.all([
    api('/api/chat/capabilities').catch(() => null),
    api('/api/jarvis/mail/status').catch(() => null),
    api('/api/social/accounts').catch(() => null),
    api('/api/mcp/servers').catch(() => null),
  ])
  return {
    model: caps ? Boolean(caps.model?.available) : null,
    web: caps ? Boolean(caps.tools?.web_search?.available) : null,
    email: mail ? Boolean(mail.enabled) : null,
    social: social ? social.length > 0 : null,
    mcp: mcp ? mcp.length > 0 : null,
    counts: { social: social?.length || 0, mcp: mcp?.length || 0 },
  }
}

function triggerText(w) {
  if (w.trigger === 'manual') return 'Manual — run it when you want'
  if (w.trigger === 'daily') return `Every day at ${w.daily_time}`
  const m = w.interval_minutes
  if (m === 10080) return 'Every week'
  return m % 1440 === 0
    ? `Every ${m / 1440 === 1 ? 'day' : `${m / 1440} days`}`
    : m % 60 === 0
      ? `Every ${m / 60} hour(s)`
      : `Every ${m} minutes`
}

/** Automation workflows: trigger → agent steps (sequential / parallel) → approval checkpoints → report. */
export function Workflows({ agents, go }) {
  const [items, setItems] = useState(null)
  const [templates, setTemplates] = useState([])
  const [conn, setConn] = useState({})
  const [editing, setEditing] = useState(null) // null | draft object
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(null)

  const load = useCallback(() => {
    api('/api/workflows')
      .then((w) => {
        setItems(w)
        setError('')
      })
      .catch((e) => setError(e.message))
  }, [])
  useEffect(() => {
    load()
    api('/api/workflow-templates')
      .then(setTemplates)
      .catch(() => {})
    loadConnections().then(setConn)
    const off = live.on('job', (e) => e.data?.workflow_id && load())
    return off
  }, [load])

  async function save() {
    setBusy('save')
    setError('')
    const body = { ...editing, utc_offset_minutes: offset() }
    try {
      if (editing.id) await api(`/api/workflows/${editing.id}`, { method: 'PUT', json: body })
      else await api('/api/workflows', { method: 'POST', json: body })
      toast.ok(editing.id ? 'Workflow updated' : 'Workflow created')
      setEditing(null)
      load()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy('')
    }
  }

  async function setupStarter() {
    setBusy('starter')
    try {
      const r = await api('/api/workflows/starter', { method: 'POST', json: { utc_offset_minutes: offset() } })
      toast.ok(r.created.length ? `Set up: ${r.created.join(', ')}` : 'Your recommended automations are already set up')
      load()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy('')
    }
  }

  async function run(w) {
    setBusy(w.id)
    try {
      await api(`/api/workflows/${w.id}/run`, { method: 'POST' })
      toast.ok(`“${w.name}” started`)
      load()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }

  async function toggle(w) {
    try {
      await api(`/api/workflows/${w.id}`, {
        method: 'PUT',
        json: { ...w, enabled: !w.enabled, utc_offset_minutes: w.utc_offset_minutes },
      })
      load()
    } catch (e) {
      toast.err(e)
    }
  }

  async function remove(w) {
    try {
      await api(`/api/workflows/${w.id}`, { method: 'DELETE' })
      setConfirmDelete(null)
      toast.ok('Workflow deleted')
      load()
    } catch (e) {
      toast.err(e)
    }
  }

  async function stepAction(jobId, action) {
    try {
      await api(`/api/jobs/${jobId}/action`, { method: 'POST', json: { action } })
      toast.ok(action === 'resume' ? 'Approved — the workflow continues' : 'Step cancelled')
      load()
    } catch (e) {
      toast.err(e)
    }
  }

  if (editing) {
    return (
      <WorkflowEditor
        draft={editing}
        setDraft={setEditing}
        agents={agents}
        onSave={save}
        onCancel={() => setEditing(null)}
        busy={busy === 'save'}
        error={error}
      />
    )
  }

  return (
    <div className="stack">
      {error && <div className="alert">{error}</div>}
      <div className="row between">
        <p className="muted" style={{ margin: 0 }}>
          A workflow runs agent steps on a schedule or on demand. Steps can run in parallel, pause for your approval,
          and end with a report in your notifications. Connect CRM, ERP or email systems on the MCP Servers page and the
          Automation agent can use them.
        </p>
        <button
          className="btn primary"
          onClick={() =>
            setEditing({
              name: '',
              description: '',
              trigger: 'manual',
              interval_minutes: 1440,
              daily_time: '09:00',
              notify: true,
              enabled: true,
              steps: [blankStep()],
            })
          }
        >
          <Plus size={15} /> New workflow
        </button>
      </div>

      <section className="wf-conn" aria-label="Connections">
        {CONNECTIONS.map(([key, label, view, okText, offText]) => {
          const ok = conn[key]
          const count = conn.counts?.[key]
          return (
            <div key={key} className={`wf-conn-item ${ok ? 'ok' : ok === false ? 'off' : 'wait'}`}>
              <i aria-hidden="true" />
              <span>
                <b>{label}</b>
                <small>{ok == null ? 'Checking…' : ok ? (count ? `${count} connected` : okText) : offText}</small>
              </span>
              {ok === false && view && go && (
                <button className="btn sm" onClick={() => go(view)}>
                  Connect
                </button>
              )}
            </div>
          )
        })}
      </section>

      {(() => {
        const have = new Set((items || []).map((w) => w.name))
        const missing = templates.filter((t) => t.starter && !have.has(t.name))
        if (!items || !missing.length) return null
        return (
          <section className="panel wf-starter">
            <div>
              <h3>
                <Sparkles size={16} /> Recommended automations, ready to run
              </h3>
              <ul>
                {missing.map((t) => (
                  <li key={t.id}>
                    <b>{t.name}</b> · {triggerText(t)}
                  </li>
                ))}
              </ul>
              <p className="muted small">
                They run on their own, send the result to your notifications, and never send, buy or delete anything.
                Pause or edit any of them later.
              </p>
            </div>
            <button className="btn primary" onClick={setupStarter} disabled={busy === 'starter'}>
              {busy === 'starter' ? <Loader2 size={15} className="spin" /> : <Zap size={15} />} Set up{' '}
              {missing.length === templates.filter((t) => t.starter).length ? 'all' : missing.length}
            </button>
          </section>
        )
      })()}

      {templates.length > 0 && (
        <div>
          <h4 className="trace-h">Start from a template</h4>
          <div className="template-grid">
            {templates.map((t) => (
              <button
                key={t.id}
                className="template"
                onClick={() =>
                  setEditing({
                    name: t.name,
                    description: t.description,
                    trigger: t.trigger,
                    interval_minutes: t.interval_minutes || 1440,
                    daily_time: t.daily_time || '09:00',
                    notify: true,
                    enabled: true,
                    steps: t.steps.map((s) => ({ ...blankStep(), ...s })),
                  })
                }
              >
                <b>{t.name}</b>
                <span>{t.description}</span>
                <small className="muted">
                  {t.steps.length} {t.steps.length === 1 ? 'step' : 'steps'}
                  {t.steps.some((s) => s.checkpoint) ? ' · approval checkpoint' : ''}
                </small>
                <span className="wf-tags">
                  <em className={t.ready ? 'ok' : 'fill'}>{t.ready ? 'Ready to run' : 'Fill in the blanks'}</em>
                  {(t.needs || [])
                    .filter((n) => n !== 'model')
                    .map((n) => (
                      <em key={n} className={conn[n] === false ? 'off' : ''}>
                        {conn[n] === false ? `Needs ${NEED_LABEL[n]}` : NEED_LABEL[n]}
                      </em>
                    ))}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {items === null ? (
        <div className="skeleton" style={{ height: 120 }} />
      ) : items.length === 0 ? (
        <div className="empty-state">
          <WorkflowIcon size={28} />
          <p>No workflows yet. Pick a template above or create one.</p>
        </div>
      ) : (
        items.map((w) => (
          <article key={w.id} className={`panel stack workflow-card ${w.enabled ? '' : 'off'}`}>
            <div className="panel-head">
              <div>
                <h3>{w.name}</h3>
                <p className="muted small" style={{ margin: 0 }}>
                  <CalendarClock size={12} /> {triggerText(w)}
                  {w.enabled && w.next_run_at && ` · next ${new Date(w.next_run_at).toLocaleString()}`}
                  {!w.enabled && ' · paused'} · {w.runs_count} run(s)
                </p>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <button className="btn primary sm" onClick={() => void run(w)} disabled={busy === w.id}>
                  {busy === w.id ? <Loader2 size={14} className="spin" /> : <Play size={14} />} Run now
                </button>
                <button
                  className="btn ghost sm"
                  onClick={() => void toggle(w)}
                  title={w.enabled ? 'Pause the schedule' : 'Resume the schedule'}
                >
                  {w.enabled ? <Pause size={14} /> : <Zap size={14} />} {w.enabled ? 'Pause' : 'Enable'}
                </button>
                <button className="icon-btn" aria-label={`Edit ${w.name}`} onClick={() => setEditing({ ...w })}>
                  <Pencil size={15} />
                </button>
                {confirmDelete === w.id ? (
                  <>
                    <button className="btn danger sm" onClick={() => void remove(w)}>
                      Delete
                    </button>
                    <button className="icon-btn" aria-label="Keep" onClick={() => setConfirmDelete(null)}>
                      <X size={15} />
                    </button>
                  </>
                ) : (
                  <button className="icon-btn" aria-label={`Delete ${w.name}`} onClick={() => setConfirmDelete(w.id)}>
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
            </div>
            {w.description && (
              <p className="muted" style={{ margin: 0 }}>
                {w.description}
              </p>
            )}
            <FlowPreview steps={w.steps} trigger={triggerText(w)} notify={w.notify} />
            {w.runs.length > 0 && (
              <div>
                <h4 className="trace-h">Recent runs</h4>
                {w.runs.map((r) => (
                  <div key={r.run_id} className="run-row">
                    <span
                      className={`chip tiny ${r.status === 'completed' ? 'green' : r.status === 'failed' ? 'red' : r.status === 'waiting_approval' ? 'amber' : 'cyan'}`}
                    >
                      {RUN_LABEL[r.status] || r.status}
                    </span>
                    <small className="muted">{timeAgo(r.started_at)}</small>
                    <div className="run-steps">
                      {r.steps.map((s) => (
                        <span
                          key={s.job_id}
                          className={`chip tiny ${STEP_TONE[s.status] || ''}`}
                          title={s.error || s.result || s.status}
                        >
                          {s.status === 'running' && <Loader2 size={10} className="spin" />}
                          {s.status === 'completed' && <Check size={10} />}
                          {s.status === 'failed' && <XCircle size={10} />}
                          {s.status === 'paused' && <ShieldCheck size={10} />} {s.title}
                          {s.status === 'paused' && (
                            <>
                              <button className="link-btn" onClick={() => void stepAction(s.job_id, 'resume')}>
                                Approve
                              </button>
                              <button className="link-btn red-t" onClick={() => void stepAction(s.job_id, 'cancel')}>
                                Stop
                              </button>
                            </>
                          )}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </article>
        ))
      )}
    </div>
  )
}

/** Trigger → steps (parallel steps side by side, checkpoints marked) → report. */
function FlowPreview({ steps, trigger, notify }) {
  const groups = []
  steps.forEach((s, i) => {
    if (s.parallel && i > 0) groups[groups.length - 1].push(s)
    else groups.push([s])
  })
  return (
    <div className="wf-flow" aria-label="Workflow steps">
      <div className="wf-node trigger">
        <Clock size={14} /> {trigger}
      </div>
      {groups.map((g, gi) => (
        <div key={gi} className="wf-stage">
          <ArrowDown size={14} className="wf-arrow" aria-hidden="true" />
          <div className="wf-row">
            {g.map((s, si) => {
              const Icon = agentIcon(s.agent)
              return (
                <div key={si} className={`wf-node ${s.checkpoint ? 'checkpoint' : ''}`}>
                  {s.checkpoint && (
                    <span className="wf-gate">
                      <ShieldCheck size={12} /> Your approval
                    </span>
                  )}
                  <span style={{ color: agentColor(s.agent) }}>
                    <Icon size={14} />
                  </span>{' '}
                  {s.title || 'Untitled step'}
                  {g.length > 1 && <GitFork size={11} className="muted" aria-label="runs in parallel" />}
                </div>
              )
            })}
          </div>
        </div>
      ))}
      {notify && (
        <div className="wf-stage">
          <ArrowDown size={14} className="wf-arrow" aria-hidden="true" />
          <div className="wf-node report">
            <Bell size={14} /> Send report
          </div>
        </div>
      )}
    </div>
  )
}

function WorkflowEditor({ draft, setDraft, agents, onSave, onCancel, busy, error }) {
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }))
  const setStep = (i, patch) => set({ steps: draft.steps.map((s, k) => (k === i ? { ...s, ...patch } : s)) })
  const move = (i, dir) => {
    const steps = [...draft.steps]
    ;[steps[i], steps[i + dir]] = [steps[i + dir], steps[i]]
    set({ steps: steps.map((s, k) => (k === 0 ? { ...s, parallel: false } : s)) })
  }
  return (
    <form
      className="panel stack"
      onSubmit={(e) => {
        e.preventDefault()
        void onSave()
      }}
    >
      <div className="panel-head">
        <h3>{draft.id ? 'Edit workflow' : 'New workflow'}</h3>
        <button type="button" className="icon-btn" aria-label="Close editor" onClick={onCancel}>
          <X size={16} />
        </button>
      </div>
      <div className="form-grid">
        <label className="field">
          Name
          <input required maxLength={120} value={draft.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="field">
          Trigger
          <select value={draft.trigger} onChange={(e) => set({ trigger: e.target.value })}>
            <option value="manual">Manual</option>
            <option value="daily">Every day at a time</option>
            <option value="interval">Every N minutes / hours / days</option>
          </select>
        </label>
        {draft.trigger === 'daily' && (
          <label className="field">
            Time (your local time)
            <input
              type="time"
              required
              value={draft.daily_time}
              onChange={(e) => set({ daily_time: e.target.value })}
            />
          </label>
        )}
        {draft.trigger === 'interval' && (
          <label className="field">
            Every (minutes, at least 15)
            <input
              type="number"
              min={15}
              max={44640}
              required
              value={draft.interval_minutes}
              onChange={(e) => set({ interval_minutes: Number(e.target.value) })}
            />
          </label>
        )}
      </div>
      <label className="field">
        Description
        <input maxLength={1000} value={draft.description} onChange={(e) => set({ description: e.target.value })} />
      </label>

      <h4 className="trace-h">Steps</h4>
      {draft.steps.map((s, i) => (
        <div key={i} className="step-edit">
          <div className="row between">
            <b>Step {i + 1}</b>
            <div className="row" style={{ gap: 4 }}>
              <button
                type="button"
                className="icon-btn sm"
                aria-label="Move up"
                disabled={i === 0}
                onClick={() => move(i, -1)}
              >
                <ChevronUp size={14} />
              </button>
              <button
                type="button"
                className="icon-btn sm"
                aria-label="Move down"
                disabled={i === draft.steps.length - 1}
                onClick={() => move(i, 1)}
              >
                <ChevronDown size={14} />
              </button>
              <button
                type="button"
                className="icon-btn sm"
                aria-label="Remove step"
                disabled={draft.steps.length === 1}
                onClick={() => set({ steps: draft.steps.filter((_, k) => k !== i) })}
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
          <div className="form-grid">
            <label className="field">
              Title
              <input maxLength={120} value={s.title} onChange={(e) => setStep(i, { title: e.target.value })} />
            </label>
            <label className="field">
              Agent
              <select value={s.agent} onChange={(e) => setStep(i, { agent: e.target.value })}>
                <option value="auto">Auto — orchestrator decides</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="field">
            What should the agent do? (the previous step's result is passed on automatically)
            <textarea
              required
              rows={3}
              maxLength={6000}
              value={s.prompt}
              onChange={(e) => setStep(i, { prompt: e.target.value })}
            />
          </label>
          <div className="row">
            <label className="switch">
              <input
                type="checkbox"
                checked={s.checkpoint}
                onChange={(e) => setStep(i, { checkpoint: e.target.checked })}
              />
              <span>Wait for my approval before this step</span>
            </label>
            {i > 0 && (
              <label className="switch">
                <input
                  type="checkbox"
                  checked={s.parallel}
                  onChange={(e) => setStep(i, { parallel: e.target.checked })}
                />
                <span>Run in parallel with the previous step</span>
              </label>
            )}
          </div>
        </div>
      ))}
      {draft.steps.length < 8 && (
        <button type="button" className="btn ghost" onClick={() => set({ steps: [...draft.steps, blankStep()] })}>
          <Plus size={15} /> Add step
        </button>
      )}
      <label className="switch">
        <input type="checkbox" checked={draft.notify} onChange={(e) => set({ notify: e.target.checked })} />
        <span>Send me the final report as a notification</span>
      </label>
      <FlowPreview steps={draft.steps} trigger={triggerText(draft)} notify={draft.notify} />
      {error && <div className="alert">{error}</div>}
      <div className="row" style={{ gap: 8 }}>
        <button className="btn primary" disabled={busy}>
          {busy ? <Loader2 size={15} className="spin" /> : <Check size={15} />} Save workflow
        </button>
        <button type="button" className="btn ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}

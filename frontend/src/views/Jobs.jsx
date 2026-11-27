import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleDashed,
  Clock,
  Link2,
  Loader2,
  MessageSquare,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Send,
  Square,
  Trash2,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Markdown } from '../components/Markdown'
import { api } from '../lib/api'
import { agentColor, agentIcon, timeAgo } from '../lib/agents'
import { live } from '../lib/live'

const STATUS = {
  queued: { icon: Clock, tone: 'blue', label: 'Queued' },
  paused: { icon: Pause, tone: 'amber', label: 'Paused' },
  running: { icon: Loader2, tone: 'cyan', label: 'Running' },
  completed: { icon: CheckCircle2, tone: 'green', label: 'Completed' },
  failed: { icon: XCircle, tone: 'red', label: 'Failed' },
  cancelled: { icon: Square, tone: 'muted', label: 'Cancelled' },
}
const FILTERS = ['all', 'running', 'queued', 'paused', 'completed', 'failed', 'cancelled']
const blankRow = () => ({
  key: Math.random().toString(36).slice(2),
  title: '',
  prompt: '',
  agent: 'auto',
  priority: 5,
  after: [],
})

export function Jobs({ agents, openConversation }) {
  const [jobs, setJobs] = useState([])
  const [filter, setFilter] = useState('all')
  const [rows, setRows] = useState([blankRow()])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(null)
  const [activity, setActivity] = useState({}) // job id -> latest run event description

  const load = useCallback(() => {
    api('/api/jobs?limit=200')
      .then((d) => {
        setJobs(d)
        setError('')
      })
      .catch((e) => setError(e.message))
  }, [])

  useEffect(() => {
    load()
    const offJob = live.on('job', ({ data }) =>
      setJobs((list) => {
        const i = list.findIndex((j) => j.id === data.id)
        if (i === -1) return [data, ...list]
        const next = [...list]
        next[i] = data
        return next
      }),
    )
    const offEvent = live.on('job_event', ({ job_id, event }) => {
      const d = event.data || {}
      const text =
        event.type === 'step_started'
          ? `${d.agent_name || d.agent} working…`
          : event.type === 'tool_call'
            ? `${d.agent} → ${d.tool}`
            : event.type === 'approval_required'
              ? `waiting for approval: ${d.tool}`
              : event.type === 'phase'
                ? d.phase
                : null
      if (text) setActivity((a) => ({ ...a, [job_id]: text }))
    })
    return () => {
      offJob()
      offEvent()
    }
  }, [load])

  const counts = useMemo(() => {
    const c = { all: jobs.length }
    jobs.forEach((j) => (c[j.status] = (c[j.status] || 0) + 1))
    return c
  }, [jobs])
  const shown = filter === 'all' ? jobs : jobs.filter((j) => j.status === filter)
  const byId = useMemo(() => Object.fromEntries(jobs.map((j) => [j.id, j])), [jobs])

  const update = (key, patch) => setRows((r) => r.map((row) => (row.key === key ? { ...row, ...patch } : row)))
  const valid = rows.every((r) => r.title.trim() && r.prompt.trim())

  async function submit(e) {
    e.preventDefault()
    if (!valid) return
    setBusy(true)
    setError('')
    try {
      const payload = rows.map((r) => ({
        title: r.title.trim(),
        prompt: r.prompt.trim(),
        agent: r.agent,
        priority: Number(r.priority),
        depends_on: r.after.map((k) => `$${rows.findIndex((x) => x.key === k)}`),
      }))
      await api('/api/jobs/batch', { method: 'POST', json: { jobs: payload } })
      setRows([blankRow()])
      load()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function act(job, action) {
    try {
      await api(`/api/jobs/${job.id}/action`, { method: 'POST', json: { action } })
    } catch (err) {
      setError(err.message)
    }
  }

  async function setPriority(job, priority) {
    try {
      await api(`/api/jobs/${job.id}`, { method: 'PATCH', json: { priority } })
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Concurrent execution</div>
          <h1>Task manager</h1>
          <p className="sub">
            Queue several tasks at once. Independent tasks run in parallel; chained tasks wait for their prerequisites
            and receive their results.
          </p>
        </div>
      </header>
      {error && (
        <div className="alert" role="alert">
          {error}
        </div>
      )}

      <form className="panel stack" onSubmit={submit}>
        <div className="panel-head">
          <h3>New tasks</h3>
          <span className="muted small">{rows.length} in this batch</span>
        </div>
        {rows.map((row, i) => (
          <fieldset key={row.key} className="job-row">
            <legend>Task {i + 1}</legend>
            <div className="job-row-grid">
              <input
                value={row.title}
                onChange={(e) => update(row.key, { title: e.target.value })}
                placeholder="Title, e.g. Build the FastAPI backend"
                aria-label={`Task ${i + 1} title`}
                maxLength={200}
              />
              <select value={row.agent} onChange={(e) => update(row.key, { agent: e.target.value })} aria-label="Agent">
                <option value="auto">Auto agent</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <select
                value={row.priority}
                onChange={(e) => update(row.key, { priority: e.target.value })}
                aria-label="Priority"
              >
                {[1, 3, 5, 7, 9].map((p) => (
                  <option key={p} value={p}>
                    Priority {p}
                    {p === 1 ? ' (highest)' : p === 9 ? ' (lowest)' : ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="icon-btn"
                aria-label="Remove task"
                disabled={rows.length === 1}
                onClick={() =>
                  setRows((r) =>
                    r
                      .filter((x) => x.key !== row.key)
                      .map((x) => ({ ...x, after: x.after.filter((k) => k !== row.key) })),
                  )
                }
              >
                <Trash2 size={15} />
              </button>
            </div>
            <textarea
              value={row.prompt}
              onChange={(e) => update(row.key, { prompt: e.target.value })}
              rows={2}
              placeholder="Describe what this task should accomplish…"
              aria-label={`Task ${i + 1} instructions`}
            />
            {i > 0 && (
              <div className="job-deps">
                <span className="muted small">
                  <Link2 size={12} /> Run after:
                </span>
                {rows.slice(0, i).map((prev, j) => (
                  <label key={prev.key} className="chip-check">
                    <input
                      type="checkbox"
                      checked={row.after.includes(prev.key)}
                      onChange={(e) =>
                        update(row.key, {
                          after: e.target.checked ? [...row.after, prev.key] : row.after.filter((k) => k !== prev.key),
                        })
                      }
                    />
                    Task {j + 1}
                    {prev.title ? `: ${prev.title.slice(0, 24)}` : ''}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
        ))}
        <div className="job-form-actions">
          <button
            type="button"
            className="btn ghost"
            disabled={rows.length >= 20}
            onClick={() => setRows((r) => [...r, blankRow()])}
          >
            <Plus size={15} /> Add another task
          </button>
          <button className="btn primary" disabled={!valid || busy}>
            {busy ? <Loader2 size={15} className="spin" /> : <Send size={15} />} Queue {rows.length} task
            {rows.length > 1 ? 's' : ''}
          </button>
        </div>
      </form>

      <div className="seg wrap" role="tablist" aria-label="Filter by status">
        {FILTERS.map((f) => (
          <button
            key={f}
            className={filter === f ? 'on' : ''}
            onClick={() => setFilter(f)}
            role="tab"
            aria-selected={filter === f}
          >
            {f === 'all' ? 'All' : STATUS[f].label} <em>{counts[f] || 0}</em>
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <div className="empty panel">
          <CircleDashed size={28} />
          <b>No tasks here</b>
          <span>Queue a batch above — several tasks can run at the same time.</span>
        </div>
      ) : (
        <div className="job-list">
          {shown.map((job) => {
            const s = STATUS[job.status]
            const Icon = s.icon
            const AgentIcon = agentIcon(job.agent)
            const expanded = open === job.id
            return (
              <article key={job.id} className={`panel job ${job.status}`}>
                <div className="job-head">
                  <span className={`job-status ${s.tone}`}>
                    <Icon size={15} className={job.status === 'running' ? 'spin' : ''} />
                  </span>
                  <div className="job-main">
                    <b>{job.title}</b>
                    <small className="muted">
                      <AgentIcon size={11} color={agentColor(job.agent)} /> {job.agent} · P{job.priority} · {s.label}
                      {job.status === 'running' && activity[job.id] ? ` · ${activity[job.id]}` : ''}
                      {' · '}
                      {timeAgo(job.created_at)}
                      {job.attempts > 1 ? ` · attempt ${job.attempts}/${job.max_attempts}` : ''}
                    </small>
                    {job.depends_on.length > 0 && (
                      <small className="muted">
                        <Link2 size={11} /> after{' '}
                        {job.depends_on.map((d) => byId[d]?.title || d.slice(0, 8)).join(', ')}
                      </small>
                    )}
                  </div>
                  <div className="job-actions">
                    {(job.status === 'queued' || job.status === 'paused') && (
                      <select
                        value={job.priority}
                        onChange={(e) => void setPriority(job, Number(e.target.value))}
                        aria-label="Change priority"
                      >
                        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((p) => (
                          <option key={p} value={p}>
                            P{p}
                          </option>
                        ))}
                      </select>
                    )}
                    {job.status === 'queued' && (
                      <button className="btn ghost sm" onClick={() => void act(job, 'pause')}>
                        <Pause size={13} /> Pause
                      </button>
                    )}
                    {job.status === 'paused' && (
                      <button className="btn ghost sm" onClick={() => void act(job, 'resume')}>
                        <Play size={13} /> Resume
                      </button>
                    )}
                    {['queued', 'paused', 'running'].includes(job.status) && (
                      <button className="btn danger sm" onClick={() => void act(job, 'cancel')}>
                        <Square size={12} /> Cancel
                      </button>
                    )}
                    {['failed', 'cancelled'].includes(job.status) && (
                      <button className="btn ghost sm" onClick={() => void act(job, 'retry')}>
                        <RotateCcw size={13} /> Retry
                      </button>
                    )}
                    <button
                      className="icon-btn"
                      aria-expanded={expanded}
                      aria-label={expanded ? 'Hide details' : 'Show details'}
                      onClick={() => setOpen(expanded ? null : job.id)}
                    >
                      {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                    </button>
                  </div>
                </div>
                {expanded && (
                  <div className="job-detail">
                    <h4 className="trace-h">Instructions</h4>
                    <p className="muted">{job.prompt}</p>
                    {job.error && (
                      <div className="alert">
                        <b>Error:</b> {job.error}
                      </div>
                    )}
                    {job.result ? (
                      <>
                        <h4 className="trace-h">Result</h4>
                        <Markdown text={job.result} />
                      </>
                    ) : (
                      <p className="muted small">No output yet.</p>
                    )}
                    {job.conversation_id && (
                      <button className="btn ghost sm" onClick={() => openConversation(job.conversation_id)}>
                        <MessageSquare size={13} /> Open full conversation & trace
                      </button>
                    )}
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}

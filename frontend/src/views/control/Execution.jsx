// Control Center → Execution: the task queue. Active work on top, finished work grouped by automation run, one tap
// for the result of any task. Bulk buttons appear only when they would change something.
import {
  AlertOctagon,
  CheckCircle2,
  ChevronDown,
  Copy,
  Loader2,
  MessageSquare,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Markdown } from '../../components/Markdown'
import { api } from '../../lib/api'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import { fmtTime } from './shared'

const ACTIVE = ['running', 'queued', 'paused']
export const FILTERS = [
  ['all', 'All'],
  ['active', 'Active'],
  ['failed', 'Failed'],
  ['completed', 'Done'],
  ['cancelled', 'Cancelled'],
]
const STATUS_TEXT = {
  running: 'Running',
  queued: 'Queued',
  paused: 'Paused',
  completed: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
}
const PAGE = 12

export function ago(iso, now = Date.now()) {
  if (!iso) return ''
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000)
  if (s < 45) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  if (s < 7 * 86400) return `${Math.round(s / 86400)} d ago`
  return fmtTime(iso)
}

export function took(job) {
  if (!job.started_at) return ''
  const end = job.finished_at ? new Date(job.finished_at) : new Date()
  const s = Math.max(0, (end - new Date(job.started_at)) / 1000)
  return s < 60 ? `${s.toFixed(s < 10 ? 1 : 0)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`
}

const agentName = (id) =>
  !id || id === 'auto'
    ? 'Auto'
    : id
        .replace(/^(custom|ma)-/, '')
        .split(/[-_]/)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ')

/** Status of a group: anything running or waiting wins, then failures, then done. */
function groupStatus(jobs) {
  for (const s of ['running', 'queued', 'paused', 'failed', 'cancelled']) if (jobs.some((j) => j.status === s)) return s
  return 'completed'
}

/** Tasks of one automation run become one entry; other tasks stand alone. Newest first. */
export function groupJobs(jobs) {
  const out = []
  const byRun = {}
  for (const j of jobs) {
    if (!j.workflow_run) {
      out.push({ key: j.id, jobs: [j] })
      continue
    }
    if (!byRun[j.workflow_run]) {
      byRun[j.workflow_run] = { key: j.workflow_run, run: true, jobs: [] }
      out.push(byRun[j.workflow_run])
    }
    byRun[j.workflow_run].jobs.push(j)
  }
  for (const g of out) {
    g.jobs.sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
    g.status = groupStatus(g.jobs)
    const first = g.jobs[0]
    g.title = g.run ? first.title.split(' · ')[0] : first.title
    g.at = g.jobs[g.jobs.length - 1].created_at
  }
  return out
}

export function Execution({ stats, onChanged, openConversation, filter, setFilter, health, onHealth }) {
  const [jobs, setJobs] = useState(null)
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState('')
  const [shown, setShown] = useState(PAGE)
  const [open, setOpen] = useState(null)

  const load = useCallback(async () => {
    try {
      const lists =
        filter === 'active'
          ? await Promise.all(ACTIVE.map((s) => api(`/api/jobs?limit=200&status=${s}`)))
          : [await api(`/api/jobs?limit=200${filter === 'all' ? '' : `&status=${filter}`}`)]
      setJobs(lists.flat().sort((a, b) => new Date(b.created_at) - new Date(a.created_at)))
    } catch (e) {
      toast.err(e)
    }
  }, [filter])
  useEffect(() => {
    setJobs(null)
    setShown(PAGE)
    load()
    return live.on('job', load)
  }, [load])
  const refresh = () => {
    load()
    onChanged?.()
  }

  const by = stats?.by_status || {}
  const active = (by.running || 0) + (by.queued || 0) + (by.paused || 0)
  const count = (id) => (id === 'all' ? null : id === 'active' ? active : by[id] || 0)

  const bulk = async (op, label) => {
    if (op === 'cancel_all' && !window.confirm(`Stop and cancel all ${active} active task(s)?`)) return
    setBusy(op)
    try {
      const r = await api('/api/control/tasks/bulk', { method: 'POST', json: { op } })
      toast.ok(`${label}: ${r.affected} task(s)`)
      refresh()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const actions = [
    ['pause_all', `Pause ${by.queued || 0} queued`, Pause, by.queued],
    ['resume_all', `Resume ${by.paused || 0} paused`, Play, by.paused],
    ['retry_failed', `Retry ${by.failed || 0} failed`, RefreshCw, by.failed],
    ['cancel_all', `Stop all ${active}`, Square, active],
  ].filter((a) => a[3] > 0)

  const groups = useMemo(() => {
    const term = q.trim().toLowerCase()
    const list = (jobs || []).filter(
      (j) => !term || j.title.toLowerCase().includes(term) || (j.agent || '').toLowerCase().includes(term),
    )
    return groupJobs(list)
  }, [jobs, q])
  const activeGroups = groups.filter((g) => ACTIVE.includes(g.status))
  const restGroups = groups.filter((g) => !ACTIVE.includes(g.status))

  return (
    <>
      <section className="panel ctl-queue">
        <div className="ctl-tools">
          <label className="ctl-search">
            <Search size={15} />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search tasks"
              aria-label="Search tasks"
            />
          </label>
          <div className="ctl-filters" role="group" aria-label="Filter">
            {FILTERS.map(([id, label]) => {
              const n = count(id)
              if (id !== 'all' && id !== filter && !n) return null
              return (
                <button
                  key={id}
                  className={`${filter === id ? 'on' : ''} ${id === 'failed' && n ? 'bad' : ''}`}
                  aria-pressed={filter === id}
                  onClick={() => setFilter(id)}
                >
                  {label}
                  {n ? <span>{n}</span> : null}
                </button>
              )
            })}
          </div>
          {actions.length > 0 && (
            <div className="ctl-bulk">
              {actions.map(([op, label, Icon]) => (
                <button
                  key={op}
                  className={`btn sm ${op === 'cancel_all' ? 'danger' : 'ghost'}`}
                  disabled={!!busy}
                  onClick={() => bulk(op, label)}
                >
                  {busy === op ? <Loader2 size={14} className="spin" /> : <Icon size={14} />} {label}
                </button>
              ))}
            </div>
          )}
        </div>

        {!jobs ? (
          <div className="skeleton" style={{ height: 160 }} />
        ) : groups.length === 0 ? (
          <div className="ctl-empty">
            <CheckCircle2 size={22} />
            <p>
              {q
                ? 'No task matches your search.'
                : filter === 'all'
                  ? 'No tasks yet. Tasks appear here when you run an automation or give an agent work.'
                  : 'Nothing here right now.'}
            </p>
          </div>
        ) : (
          <>
            {activeGroups.length > 0 && filter === 'all' && <h4 className="ctl-sub">Working now</h4>}
            <ul className="plain ctl-list">
              {activeGroups.map((g) => (
                <Group
                  key={g.key}
                  g={g}
                  open={open}
                  setOpen={setOpen}
                  onChanged={refresh}
                  openConversation={openConversation}
                />
              ))}
            </ul>
            {restGroups.length > 0 && filter === 'all' && activeGroups.length > 0 && (
              <h4 className="ctl-sub">History</h4>
            )}
            <ul className="plain ctl-list">
              {restGroups.slice(0, shown).map((g) => (
                <Group
                  key={g.key}
                  g={g}
                  open={open}
                  setOpen={setOpen}
                  onChanged={refresh}
                  openConversation={openConversation}
                />
              ))}
            </ul>
            {restGroups.length > shown && (
              <button className="btn ghost sm ctl-more" onClick={() => setShown(shown + PAGE * 2)}>
                Show more ({restGroups.length - shown})
              </button>
            )}
          </>
        )}
      </section>
      {health?.can_control && <EmergencyStop health={health} onHealth={onHealth} onChanged={refresh} />}
    </>
  )
}

function Group({ g, open, setOpen, onChanged, openConversation }) {
  if (!g.run || g.jobs.length === 1)
    return (
      <Task
        job={g.jobs[0]}
        title={g.run ? g.jobs[0].title : null}
        open={open === g.jobs[0].id}
        toggle={() => setOpen(open === g.jobs[0].id ? null : g.jobs[0].id)}
        onChanged={onChanged}
        openConversation={openConversation}
      />
    )
  const isOpen = open === g.key
  const done = g.jobs.filter((j) => j.status === 'completed').length
  return (
    <li className={`ctl-item ctl-group s-${g.status}${isOpen ? ' open' : ''}`}>
      <button className="ctl-head" onClick={() => setOpen(isOpen ? null : g.key)} aria-expanded={isOpen}>
        <StatusIcon s={g.status} />
        <span className="ctl-main">
          <b>{g.title}</b>
          <small>
            Automation run · {done} of {g.jobs.length} steps done · {ago(g.at)}
          </small>
        </span>
        <span className={`ctl-badge s-${g.status}`}>{STATUS_TEXT[g.status]}</span>
        <ChevronDown size={16} className="ctl-chev" />
      </button>
      {isOpen && (
        <ul className="plain ctl-steps">
          {g.jobs.map((j) => (
            <TaskBody key={j.id} job={j} step onChanged={onChanged} openConversation={openConversation} />
          ))}
        </ul>
      )}
    </li>
  )
}

function Task({ job, title, open, toggle, onChanged, openConversation }) {
  return (
    <li className={`ctl-item s-${job.status}${open ? ' open' : ''}`}>
      <button className="ctl-head" onClick={toggle} aria-expanded={open}>
        <StatusIcon s={job.status} />
        <span className="ctl-main">
          <b>{title || job.title}</b>
          <small>
            {agentName(job.agent)} · {ago(job.created_at)}
            {job.finished_at && job.started_at ? ` · took ${took(job)}` : ''}
            {job.attempts > 1 ? ` · try ${job.attempts} of ${job.max_attempts}` : ''}
          </small>
          {job.error && job.status === 'failed' && !open && (
            <small className="ctl-err">{job.error.slice(0, 120)}</small>
          )}
        </span>
        <span className={`ctl-badge s-${job.status}`}>{STATUS_TEXT[job.status] || job.status}</span>
        <ChevronDown size={16} className="ctl-chev" />
      </button>
      {open && (
        <div className="ctl-detail">
          <TaskBody job={job} onChanged={onChanged} openConversation={openConversation} />
        </div>
      )}
    </li>
  )
}

/** Result, error, timing, priority and the controls valid for this task's state. */
function TaskBody({ job, step, onChanged, openConversation }) {
  const [busy, setBusy] = useState('')
  const [full, setFull] = useState(false)
  const s = job.status
  const act = async (action) => {
    setBusy(action)
    try {
      if (action === 'restart') {
        await api(`/api/control/tasks/${job.id}/restart`, { method: 'POST' })
        toast.ok('Started again as a new task')
      } else {
        await api(`/api/jobs/${job.id}/action`, { method: 'POST', json: { action } })
        toast.ok({ pause: 'Paused', resume: 'Resumed', cancel: 'Stopped', retry: 'Retrying' }[action] || 'Done')
      }
      onChanged?.()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const priority = async (p) => {
    try {
      await api(`/api/jobs/${job.id}`, { method: 'PATCH', json: { priority: p } })
      toast.ok('Priority changed')
      onChanged?.()
    } catch (e) {
      toast.err(e)
    }
  }
  const btn = (action, label, Icon, cls = 'ghost') => (
    <button className={`btn sm ${cls}`} disabled={!!busy} onClick={() => act(action)}>
      {busy === action ? <Loader2 size={14} className="spin" /> : <Icon size={14} />} {label}
    </button>
  )
  const result = job.result || ''
  const long = result.length > 1200
  const body = (
    <>
      {step && (
        <div className="ctl-step-head">
          <StatusIcon s={s} />
          <b>{job.title.split(' · ').slice(1).join(' · ') || job.title}</b>
          <small>
            {agentName(job.agent)}
            {took(job) ? ` · ${took(job)}` : ''}
          </small>
        </div>
      )}
      {!step && (
        <dl className="ctl-facts">
          <div>
            <dt>Agent</dt>
            <dd>{agentName(job.agent)}</dd>
          </div>
          <div>
            <dt>Created</dt>
            <dd>{fmtTime(job.created_at)}</dd>
          </div>
          {job.started_at && (
            <div>
              <dt>{job.finished_at ? 'Took' : 'Running for'}</dt>
              <dd>{took(job)}</dd>
            </div>
          )}
          <div>
            <dt>Priority</dt>
            <dd>
              {['queued', 'paused'].includes(s) ? (
                <select aria-label="Priority" value={job.priority} onChange={(e) => priority(Number(e.target.value))}>
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((p) => (
                    <option key={p} value={p}>
                      {p === 1 ? '1 (first)' : p === 10 ? '10 (last)' : p}
                    </option>
                  ))}
                </select>
              ) : (
                job.priority
              )}
            </dd>
          </div>
        </dl>
      )}
      {job.error && s !== 'completed' && <p className="ctl-err">{job.error}</p>}
      {result ? (
        <div className="ctl-result">
          <Markdown text={full || !long ? result : `${result.slice(0, 1200)}…`} />
          {long && (
            <button className="link-btn" onClick={() => setFull(!full)}>
              {full ? 'Show less' : 'Show the whole result'}
            </button>
          )}
        </div>
      ) : (
        !step &&
        !job.error && (
          <p className="ctl-dim">
            {ACTIVE.includes(s) ? 'The result appears here when it is done.' : 'No result text.'}
          </p>
        )
      )}
      <div className="ctl-actions">
        {s === 'queued' && btn('pause', 'Pause', Pause)}
        {s === 'paused' && btn('resume', 'Resume', Play)}
        {ACTIVE.includes(s) && btn('cancel', 'Stop', Square, 'danger')}
        {['failed', 'cancelled'].includes(s) && btn('retry', 'Retry', RefreshCw)}
        {['completed', 'failed', 'cancelled'].includes(s) && btn('restart', 'Run again', RotateCcw)}
        {result && (
          <button
            className="btn sm ghost"
            onClick={() =>
              navigator.clipboard?.writeText(result).then(
                () => toast.ok('Result copied'),
                () => toast.err('Copy is not allowed here'),
              )
            }
          >
            <Copy size={14} /> Copy result
          </button>
        )}
        {job.conversation_id && openConversation && (
          <button className="btn sm ghost" onClick={() => openConversation(job.conversation_id)}>
            <MessageSquare size={14} /> Open chat
          </button>
        )}
      </div>
    </>
  )
  return step ? <li className="ctl-step">{body}</li> : body
}

function StatusIcon({ s }) {
  if (s === 'running') return <Loader2 size={17} className="spin ctl-ic s-running" aria-hidden="true" />
  if (s === 'completed') return <CheckCircle2 size={17} className="ctl-ic s-completed" aria-hidden="true" />
  if (s === 'failed') return <XCircle size={17} className="ctl-ic s-failed" aria-hidden="true" />
  if (s === 'paused') return <Pause size={17} className="ctl-ic s-paused" aria-hidden="true" />
  return <span className={`ctl-dot s-${s}`} aria-hidden="true" />
}

function EmergencyStop({ health, onHealth, onChanged }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const on = health.halt?.on
  const go = async () => {
    if (!on && !window.confirm('Emergency stop: stop all background work for every user until you resume?')) return
    setBusy(true)
    try {
      if (on) await api('/api/control/resume', { method: 'POST' })
      else
        await api('/api/control/emergency-stop', {
          method: 'POST',
          json: { reason: reason.trim() || 'Emergency stop from the Control Center' },
        })
      toast.ok(on ? 'Operations resumed' : 'Emergency stop is on')
      setReason('')
      onHealth()
      onChanged()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className={`panel ctl-estop${on ? ' on' : ''}`}>
      <AlertOctagon size={20} />
      <div className="ctl-estop-text">
        <b>{on ? 'Emergency stop is on' : 'Emergency stop'}</b>
        <small>
          {on
            ? `Since ${fmtTime(health.halt.at)} by ${health.halt.by}: ${health.halt.reason}`
            : 'Stops running work for everyone and holds the queue, scheduler, support and publishing until you resume.'}
        </small>
      </div>
      {!on && (
        <input
          aria-label="Reason"
          placeholder="Reason (saved in the log)"
          value={reason}
          maxLength={300}
          onChange={(e) => setReason(e.target.value)}
        />
      )}
      <button className={`btn ${on ? 'primary' : 'danger'}`} disabled={busy} onClick={go}>
        {busy ? <Loader2 size={15} className="spin" /> : on ? <Play size={15} /> : <AlertOctagon size={15} />}{' '}
        {on ? 'Resume operations' : 'Stop everything'}
      </button>
    </section>
  )
}

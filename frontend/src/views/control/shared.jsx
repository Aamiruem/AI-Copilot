// Shared pieces for the Command Center and the Control Center.
import { Loader2, Pause, Play, RefreshCw, RotateCcw, Square } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'

export const JOB_TONE = {
  running: 'cyan',
  queued: 'blue',
  paused: 'amber',
  completed: 'green',
  failed: 'red',
  cancelled: '',
}

export function fmtTime(iso) {
  if (!iso) return '—'
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
}

/** One background task with the controls valid for its state. Every button calls the real queue API. */
export function JobRow({ job, onChanged, compact }) {
  const [busy, setBusy] = useState('')
  const act = async (action) => {
    setBusy(action)
    try {
      if (action === 'restart') {
        await api(`/api/control/tasks/${job.id}/restart`, { method: 'POST' })
        toast.ok('Restarted as a new task')
      } else {
        await api(`/api/jobs/${job.id}/action`, { method: 'POST', json: { action } })
      }
      onChanged?.()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const btn = (action, label, Icon) => (
    <button
      className="icon-btn"
      title={label}
      aria-label={`${label}: ${job.title}`}
      disabled={!!busy}
      onClick={() => act(action)}
    >
      {busy === action ? <Loader2 size={14} className="spin" /> : <Icon size={14} />}
    </button>
  )
  const s = job.status
  return (
    <li className="job-row">
      <span className={`dot tone-${JOB_TONE[s] || 'none'}`} aria-hidden="true" />
      <span className="job-main">
        <b>{job.title}</b>
        {!compact && (
          <small className="muted">
            {job.agent} · priority {job.priority} · {fmtTime(job.created_at)}
            {job.attempts > 0 && ` · attempt ${job.attempts}/${job.max_attempts}`}
          </small>
        )}
        {job.error && s !== 'completed' && <small className="err-text">{job.error.slice(0, 140)}</small>}
      </span>
      <span className={`chip tiny ${JOB_TONE[s] || ''}`}>{s}</span>
      <span className="row-actions">
        {s === 'queued' && btn('pause', 'Pause', Pause)}
        {s === 'paused' && btn('resume', 'Resume', Play)}
        {['queued', 'paused', 'running'].includes(s) && btn('cancel', 'Stop', Square)}
        {['failed', 'cancelled'].includes(s) && btn('retry', 'Retry', RefreshCw)}
        {['completed', 'failed', 'cancelled'].includes(s) && btn('restart', 'Restart as new', RotateCcw)}
      </span>
    </li>
  )
}

export function Gauge({ label, value, suffix = '%', max = 100, detail }) {
  const pct = value == null ? 0 : Math.min(100, (value / max) * 100)
  const tone = pct >= 90 ? 'red' : pct >= 75 ? 'amber' : 'green'
  return (
    <div
      className="gauge"
      role="meter"
      aria-label={label}
      aria-valuenow={value ?? 0}
      aria-valuemin={0}
      aria-valuemax={max}
    >
      <div className="gauge-head">
        <small>{label}</small>
        <b>{value == null ? '—' : `${value}${suffix}`}</b>
      </div>
      <span className="gauge-bar">
        <i className={`tone-${tone}`} style={{ width: `${pct}%` }} />
      </span>
      {detail && <small className="muted">{detail}</small>}
    </div>
  )
}

const WORKER_TONE = { running: 'green', halted: 'amber', stalled: 'red', 'not started': 'amber', disabled: '' }

export function WorkerList({ workers }) {
  return (
    <ul className="plain worker-list">
      {(workers || []).map((w) => (
        <li key={w.name}>
          <span className={`dot tone-${WORKER_TONE[w.state] || 'none'}`} aria-hidden="true" />
          <span>
            <b>{w.label}</b>
            <small className="muted">
              {w.state === 'disabled'
                ? 'turned off in server settings'
                : w.last_beat
                  ? `last check ${fmtTime(w.last_beat)} · every ${w.interval_seconds}s · ${w.ticks} checks`
                  : 'has not reported yet'}
              {w.errors > 0 && ` · ${w.errors} error(s)`}
            </small>
          </span>
          <span className={`chip tiny ${WORKER_TONE[w.state] || ''}`}>{w.state}</span>
        </li>
      ))}
    </ul>
  )
}

// Shared pieces of the AI Autopilot pages (CSS prefix ap-, in autopilot.css).
import { AlertTriangle, Bot, CheckCircle2, CircleDot, Cpu, FileCode2, FlaskConical, Info, Loader2 } from 'lucide-react'
import { STATUS, isRunning, timeAgo } from '../../lib/autopilot'
import './autopilot.css'

export function StatusChip({ project }) {
  const s = STATUS[project?.status] || { label: project?.status || '—', tone: '' }
  return (
    <span className={`ap-status t-${s.tone || 'none'}`}>
      {isRunning(project) ? <Loader2 size={12} className="ap-spin" aria-hidden="true" /> : <i aria-hidden="true" />}
      {s.label}
    </span>
  )
}

export function Progress({ value, live = false, label }) {
  const v = Math.max(0, Math.min(100, Number(value) || 0))
  return (
    <div
      className={`ap-progress${live ? ' live' : ''}`}
      role="progressbar"
      aria-valuenow={v}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label || 'Progress'}
    >
      <span style={{ width: `${v}%` }} />
    </div>
  )
}

const ORDER = ['analyze', 'plan', 'design', 'build', 'verify', 'fix', 'review', 'docs', 'deliver']

/** The pipeline as a stepper: done / current / pending, from the project's phase and status. */
export function Pipeline({ pipeline, project }) {
  const idx = ORDER.indexOf(project?.phase)
  const finished = project?.status === 'completed'
  return (
    <ol className="ap-pipeline">
      {(pipeline || []).map((step, i) => {
        const state = finished || i < idx ? 'done' : i === idx ? (isRunning(project) ? 'current' : 'paused') : 'todo'
        return (
          <li key={step.phase} className={`ap-step ${state}`}>
            <span className="ap-step-dot" aria-hidden="true">
              {state === 'done' ? (
                <CheckCircle2 size={16} />
              ) : state === 'current' ? (
                <Loader2 size={16} className="ap-spin" />
              ) : (
                <CircleDot size={16} />
              )}
            </span>
            <div>
              <b>{step.steps[0]}</b>
              {step.steps.length > 1 && <small>{step.steps.slice(1).join(' · ')}</small>}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

const EVENT_ICON = { file: FileCode2, test: FlaskConical, error: AlertTriangle, success: CheckCircle2, model: Cpu }

export function Timeline({ events, empty = 'Nothing has happened yet.' }) {
  if (!events?.length) return <p className="muted small">{empty}</p>
  return (
    <ul className="ap-timeline">
      {events.map((e) => {
        const Icon = EVENT_ICON[e.kind] || (e.kind === 'step' ? Bot : Info)
        return (
          <li key={e.id} className={`k-${e.kind}`}>
            <Icon size={14} aria-hidden="true" />
            <div>
              <div className="ap-tl-head">
                <b>{e.agent}</b>
                {e.project && <span className="muted"> · {e.project}</span>}
                <time dateTime={e.at}>{timeAgo(e.at)}</time>
              </div>
              <p>{e.message}</p>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

export function fmtBytes(n) {
  if (n == null) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

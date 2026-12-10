// Shared pieces for the Life OS hub pages: picture banners, the orchestrator call, the lifecycle stepper and the
// approval card (bound to the exact action: the hash shown is the hash approved).
import {
  Ban,
  Check,
  CheckCircle2,
  CircleDashed,
  Clock3,
  Loader2,
  PauseCircle,
  Pencil,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react'
import { useCallback, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'

/** A picture banner. `src` is a /images path without extension; the 800px variant serves small screens. */
export function Banner({ src, alt, eyebrow, title, children, tall = false, position = 'center' }) {
  return (
    <section className={`lfx-banner${tall ? ' tall' : ''}`}>
      <picture>
        <source media="(max-width: 820px)" srcSet={`${src}-800.webp`} />
        <img src={`${src}.webp`} alt={alt} style={{ objectPosition: position }} loading="lazy" decoding="async" />
      </picture>
      <div className="lfx-banner-text">
        {eyebrow && <span className="lfx-eyebrow">{eyebrow}</span>}
        <h2>{title}</h2>
        {children}
      </div>
    </section>
  )
}

export const AGENT_HUE = {
  personal: '#f59e0b',
  career: '#3b82f6',
  learning: '#8b5cf6',
  computer: '#22d3ee',
  research: '#10b981',
  finance: '#22c55e',
  communication: '#ec4899',
  problem: '#ef4444',
}

export const STATUS = {
  completed: ['Completed', 'ok', CheckCircle2],
  waiting: ['Waiting for approval', 'warn', Clock3],
  blocked: ['Blocked (level 3)', 'bad', Ban],
  failed: ['Failed', 'bad', XCircle],
  cancelled: ['Cancelled', 'muted', X],
  expired: ['Expired', 'muted', Clock3],
  paused: ['Paused', 'warn', PauseCircle],
  unavailable: ['Not available', 'muted', ShieldAlert],
  needs_input: ['Needs input', 'warn', Pencil],
  executing: ['Executing', 'info', Loader2],
}

export function StatusBadge({ status }) {
  const [label, tone, Icon] = STATUS[status] || [status, 'muted', CircleDashed]
  return (
    <span className={`lfx-badge ${tone}`}>
      <Icon size={12} aria-hidden="true" /> {label}
    </span>
  )
}

export function LevelBadge({ level }) {
  const names = { 1: 'L1 automatic', 2: 'L2 approval', 3: 'L3 restricted' }
  return <span className={`lfx-level l${level}`}>{names[level] || `L${level}`}</span>
}

const FLOW = ['created', 'planned', 'permission_check', 'executing', 'verifying', 'completed']
const LABEL = {
  created: 'Created',
  planned: 'Planned',
  permission_check: 'Permission',
  waiting: 'Waiting',
  approved: 'Approved',
  executing: 'Executing',
  verifying: 'Verifying',
  completed: 'Completed',
}

/** The task lifecycle as a stepper: done states are filled, the terminal state is coloured by outcome. */
export function Lifecycle({ states }) {
  const seen = states.map((s) => s.state)
  const flow = seen.includes('waiting') ? [...FLOW.slice(0, 3), 'waiting', 'approved', ...FLOW.slice(3)] : FLOW
  const last = seen[seen.length - 1]
  const terminalBad = ['blocked', 'failed', 'cancelled', 'expired', 'rejected', 'paused', 'unavailable', 'needs_input']
  return (
    <ol className="lfx-steps" aria-label="Lifecycle">
      {flow.map((s) => {
        const done = seen.includes(s)
        return (
          <li key={s} className={done ? 'done' : ''}>
            <span className="dot" aria-hidden="true">
              {done ? <Check size={11} /> : null}
            </span>
            {LABEL[s]}
          </li>
        )
      })}
      {terminalBad.includes(last) && (
        <li className="end bad">
          <span className="dot" aria-hidden="true">
            <X size={11} />
          </span>
          {STATUS[last]?.[0] || last}
        </li>
      )}
    </ol>
  )
}

/** POST /api/life/agents/run with busy state. */
export function useAgentRun({ onDone } = {}) {
  const [busy, setBusy] = useState(false)
  const [run, setRun] = useState(null)
  const go = useCallback(
    async (text, extra = {}) => {
      const q = (text || '').trim()
      if (!q) return null
      setBusy(true)
      try {
        const r = await api('/api/life/agents/run', { method: 'POST', json: { text: q, ...extra } })
        setRun(r)
        onDone?.(r)
        return r
      } catch (e) {
        toast.err(e.message)
        return null
      } finally {
        setBusy(false)
      }
    },
    [onDone],
  )
  return { busy, run, setRun, go }
}

/** One orchestrator result: who handled it, the reply, the lifecycle and (when waiting) the approval card. */
export function RunCard({ run, onChange, compact = false }) {
  if (!run) return null
  return (
    <article className={`lfx-run${compact ? ' compact' : ''}`} aria-label={`Request: ${run.text}`}>
      <header>
        <span className="lfx-agent-dot" style={{ '--hue': AGENT_HUE[run.agent] }} aria-hidden="true" />
        <strong>{run.agent_name}</strong>
        <LevelBadge level={run.level} />
        <StatusBadge status={run.status} />
        <span className="lfx-lang" title="Detected language">
          {run.lang === 'hinglish' ? 'Hinglish' : run.lang === 'hi' ? 'हिन्दी' : 'English'}
        </span>
      </header>
      <p className="lfx-q">“{run.text}”</p>
      {run.reply && <p className="lfx-reply">{run.reply}</p>}
      {run.result?.sources?.length > 0 && (
        <ol className="lfx-sources">
          {run.result.sources.map((s) => (
            <li key={s.url}>
              <a href={s.url} target="_blank" rel="noreferrer noopener">
                {s.title || s.url}
              </a>
            </li>
          ))}
        </ol>
      )}
      {!compact && <Lifecycle states={run.states} />}
      {run.status === 'waiting' && <Approval run={run} onChange={onChange} />}
    </article>
  )
}

export function Approval({ run, onChange }) {
  const [busy, setBusy] = useState('')
  const [editing, setEditing] = useState(false)
  const action = run.plan?.action || {}
  const [subject, setSubject] = useState(action.subject || '')
  const [body, setBody] = useState(action.body || '')
  const decide = async (approve) => {
    setBusy(approve ? 'yes' : 'no')
    try {
      const r = await api(`/api/life/agents/runs/${run.id}/decide`, {
        method: 'POST',
        json: { approve, action_hash: run.action_hash },
      })
      onChange?.(r)
      if (r.status === 'completed') toast.ok(r.reply)
    } catch (e) {
      toast.err(e.message)
    } finally {
      setBusy('')
    }
  }
  const saveEdit = async () => {
    setBusy('edit')
    try {
      const r = await api(`/api/life/agents/runs/${run.id}`, { method: 'PATCH', json: { subject, body } })
      setEditing(false)
      onChange?.(r)
      toast.ok('Changed. Approve the new version to send it.')
    } catch (e) {
      toast.err(e.message)
    } finally {
      setBusy('')
    }
  }
  const expires = run.expires_at ? new Date(run.expires_at) : null
  return (
    <div className="lfx-approval" role="group" aria-label="Action approval">
      <div className="lfx-approval-head">
        <ShieldCheck size={16} aria-hidden="true" />
        <strong>Action approval</strong>
        <span className="lfx-badge warn">Pending · one-time</span>
      </div>
      <dl>
        <dt>Action</dt>
        <dd>{run.plan?.summary}</dd>
        {action.to && (
          <>
            <dt>Recipient</dt>
            <dd>{action.to}</dd>
          </>
        )}
        {expires && (
          <>
            <dt>Expires</dt>
            <dd>{expires.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</dd>
          </>
        )}
        <dt>Bound to</dt>
        <dd>
          <code title={run.action_hash}>{run.action_hash.slice(0, 16)}…</code>
        </dd>
      </dl>
      {action.type === 'email.send' &&
        (editing ? (
          <div className="lfx-edit">
            <label>
              Subject
              <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} />
            </label>
            <label>
              Message
              <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={7} maxLength={4000} />
            </label>
            <div className="lfx-row">
              <button className="btn primary sm" onClick={saveEdit} disabled={Boolean(busy)}>
                Save changes
              </button>
              <button className="btn ghost sm" onClick={() => setEditing(false)}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <pre className="lfx-mail">
            <b>Subject: {action.subject}</b>
            {'\n\n'}
            {action.body}
          </pre>
        ))}
      {run.plan?.preview?.length > 0 && (
        <ul className="lfx-preview">
          {run.plan.preview.map((m) => (
            <li key={m.src}>
              {m.src} → {m.dst}
            </li>
          ))}
        </ul>
      )}
      <div className="lfx-row">
        <button className="btn primary" onClick={() => void decide(true)} disabled={Boolean(busy)}>
          {busy === 'yes' ? <Loader2 size={14} className="lf-spin" /> : <Check size={14} />} Approve
        </button>
        <button className="btn" onClick={() => void decide(false)} disabled={Boolean(busy)}>
          <X size={14} aria-hidden="true" /> Reject
        </button>
        {action.type === 'email.send' && !editing && (
          <button className="btn ghost" onClick={() => setEditing(true)} disabled={Boolean(busy)}>
            <Pencil size={14} aria-hidden="true" /> Edit
          </button>
        )}
      </div>
      <p className="lfx-fine">Changing the action after approval requires a new approval.</p>
    </div>
  )
}

export function timeAgo(iso) {
  if (!iso) return ''
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}

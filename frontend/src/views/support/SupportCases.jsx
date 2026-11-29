import {
  ArrowLeft,
  CheckCircle2,
  Headphones,
  Loader2,
  PhoneCall,
  Search,
  ShieldAlert,
  StickyNote,
  UserRound,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { timeAgo } from '../../lib/agents'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import { CALL_LABEL, CALL_TONE, Chip, PRIORITY_TONE, STATUS_LABEL, STATUS_TONE, duration } from './shared'

const FILTERS = [
  ['open', 'Open'],
  ['escalated', 'With a human'],
  ['resolved', 'Resolved'],
  ['closed', 'Closed'],
  ['', 'All'],
]

/** Case queue (sorted by priority) and the case detail with its full, traceable lifecycle. */
export function SupportCases({ issueId, setIssueId, go }) {
  const [filter, setFilter] = useState('open')
  const [q, setQ] = useState('')
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    api(`/api/support/issues?status=${filter}&q=${encodeURIComponent(q)}`)
      .then((r) => {
        setRows(r)
        setError('')
      })
      .catch((e) => setError(e.message))
  }, [filter, q])
  useEffect(() => {
    load()
    return live.on('support_issue', load)
  }, [load])

  if (issueId) return <CaseDetail id={issueId} onBack={() => setIssueId(null)} go={go} />
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Customer support</div>
          <h1>Cases</h1>
          <p className="sub">Every detected problem, highest priority first, with who (or which agent) owns it.</p>
        </div>
      </header>
      <div className="row between">
        <div className="seg" role="radiogroup" aria-label="Filter cases">
          {FILTERS.map(([id, label]) => (
            <button
              key={id}
              role="radio"
              aria-checked={filter === id}
              className={filter === id ? 'on' : ''}
              onClick={() => setFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="search-row" style={{ maxWidth: 320 }}>
          <Search size={15} aria-hidden="true" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search cases"
            aria-label="Search cases"
          />
        </label>
      </div>
      {error && <div className="alert">{error}</div>}
      {rows === null ? (
        <div className="skeleton" style={{ height: 160 }} />
      ) : rows.length === 0 ? (
        <div className="empty-state">
          <Headphones size={28} />
          <p>
            No cases here. Detected problems appear automatically; you can also check a message on Support overview.
          </p>
        </div>
      ) : (
        <div className="table-wrap panel">
          <table className="table">
            <thead>
              <tr>
                <th>Case</th>
                <th>Customer</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Owner</th>
                <th>Detected</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => (
                <tr key={i.id} className="clickable" onClick={() => setIssueId(i.id)}>
                  <td>
                    <button className="link-btn" onClick={() => setIssueId(i.id)}>
                      #{i.number} {i.title}
                    </button>
                    <div className="muted small">
                      {i.category_label} · {i.source} · confidence {Math.round(i.confidence * 100)}%
                    </div>
                  </td>
                  <td>{i.customer?.name || <span className="muted">—</span>}</td>
                  <td>
                    <Chip tone={PRIORITY_TONE[i.priority]}>{i.priority}</Chip>
                  </td>
                  <td>
                    <Chip tone={STATUS_TONE[i.status]}>{STATUS_LABEL[i.status] || i.status}</Chip>
                  </td>
                  <td className="small">{i.assignee || i.assigned_agent_label}</td>
                  <td className="muted small">{timeAgo(i.detected_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function CaseDetail({ id, onBack, go }) {
  const [c, setC] = useState(null)
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const load = useCallback(() => {
    api(`/api/support/issues/${id}`)
      .then((d) => {
        setC(d)
        setError('')
      })
      .catch((e) => setError(e.message))
  }, [id])
  useEffect(() => {
    load()
    const a = live.on('support_issue', (e) => e.data?.id === id && load())
    const b = live.on('support_call', (e) => e.data?.issue_id === id && load())
    return () => {
      a()
      b()
    }
  }, [load, id])

  async function act(action, extra = {}) {
    setBusy(action)
    setError('')
    try {
      setC(await api(`/api/support/issues/${id}/action`, { method: 'POST', json: { action, note, ...extra } }))
      setNote('')
      toast.ok('Case updated')
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy('')
    }
  }

  async function call(mode) {
    setBusy(mode)
    setError('')
    try {
      const r = await api('/api/support/calls', { method: 'POST', json: { issue_id: id, mode } })
      if (mode === 'browser') go('support-calls', r.id)
      else {
        toast.ok(r.status === 'cancelled' ? `Call blocked: ${r.error}` : `Call ${r.status}`)
        load()
      }
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy('')
    }
  }

  if (!c)
    return <div className="page">{error ? <div className="alert">{error}</div> : <div className="skeleton" />}</div>
  const open = !['resolved', 'closed', 'dismissed'].includes(c.status)
  return (
    <div className="page">
      <button className="btn ghost sm" onClick={onBack} style={{ alignSelf: 'flex-start' }}>
        <ArrowLeft size={14} /> All cases
      </button>
      <header className="page-head">
        <div>
          <div className="eyebrow">
            Case #{c.number} · {c.category_label} · from {c.source}
          </div>
          <h1>{c.title}</h1>
          <div className="row" style={{ gap: 6 }}>
            <Chip tone={PRIORITY_TONE[c.priority]}>{c.priority} priority</Chip>
            <Chip tone={STATUS_TONE[c.status]}>{STATUS_LABEL[c.status] || c.status}</Chip>
            <Chip>sentiment: {c.sentiment_label}</Chip>
            <Chip>confidence {Math.round(c.confidence * 100)}%</Chip>
            {c.csat && <Chip tone="green">CSAT {c.csat}/5</Chip>}
          </div>
        </div>
      </header>
      {error && <div className="alert">{error}</div>}
      <div className="grid-2 case-grid">
        <div className="stack">
          <section className="panel stack">
            <h3>Problem</h3>
            <p className="pre">{c.description}</p>
            {c.root_cause && (
              <p>
                <b>Root cause:</b> {c.root_cause}
              </p>
            )}
            {c.suggested_solution && (
              <p>
                <b>Suggested solution:</b> {c.suggested_solution}
              </p>
            )}
            <h4 className="trace-h">Evidence from connected systems</h4>
            {c.evidence.length === 0 ? (
              <p className="muted small">
                None yet. Use <b>Investigate</b> to have the Resolution Agent check your connected business systems.
                Nothing is reported as fact without evidence.
              </p>
            ) : (
              <ul className="small">
                {c.evidence.map((e, k) => (
                  <li key={k}>
                    <b>{e.source}:</b> {e.fact}
                  </li>
                ))}
              </ul>
            )}
            {c.resolution && (
              <p className="result-line ok">
                <CheckCircle2 size={14} /> {c.resolution}
              </p>
            )}
          </section>

          <section className="panel stack">
            <h3>Actions</h3>
            {c.customer ? (
              <p className="small" style={{ margin: 0 }}>
                <UserRound size={13} /> {c.customer.name || 'Customer'} · {c.customer.phone} ·{' '}
                {c.call_eligibility?.eligible ? (
                  <span className="green-t">eligible for a phone call</span>
                ) : (
                  <span className="amber-t">phone call blocked: {c.call_eligibility?.reasons.join(' ')}</span>
                )}
              </p>
            ) : (
              <p className="muted small">No customer linked, so calls are not possible.</p>
            )}
            <div className="row wrap" style={{ gap: 6 }}>
              {open && c.customer && (
                <>
                  <button
                    className="btn primary sm"
                    disabled={!!busy || !c.call_eligibility?.eligible}
                    onClick={() => void call('phone')}
                  >
                    {busy === 'phone' ? <Loader2 size={14} className="spin" /> : <PhoneCall size={14} />} Call customer
                  </button>
                  <button className="btn ghost sm" disabled={!!busy} onClick={() => void call('browser')}>
                    <Headphones size={14} /> Test call in browser
                  </button>
                </>
              )}
              {open && (
                <>
                  <button
                    className="btn ghost sm"
                    disabled={!!busy || c.status === 'investigating'}
                    onClick={() => void act('investigate')}
                  >
                    {busy === 'investigate' ? <Loader2 size={14} className="spin" /> : <Search size={14} />} Investigate
                  </button>
                  <button className="btn ghost sm" disabled={!!busy} onClick={() => void act('escalate')}>
                    <ShieldAlert size={14} /> Escalate to a human
                  </button>
                </>
              )}
            </div>
            <label className="field">
              Note / resolution evidence
              <textarea
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={3000}
                placeholder="e.g. Gateway confirmed refund ref RF123 on 29 Nov"
              />
            </label>
            <div className="row wrap" style={{ gap: 6 }}>
              <button className="btn ghost sm" disabled={!!busy || !note.trim()} onClick={() => void act('note')}>
                <StickyNote size={14} /> Add note
              </button>
              {open && (
                <button
                  className="btn success sm"
                  disabled={!!busy || !note.trim()}
                  onClick={() => void act('resolve')}
                  title="Resolving needs the evidence in the note"
                >
                  <CheckCircle2 size={14} /> Mark resolved
                </button>
              )}
              {c.status === 'resolved' && (
                <button className="btn ghost sm" disabled={!!busy} onClick={() => void act('close')}>
                  Close case
                </button>
              )}
              {['resolved', 'closed', 'dismissed'].includes(c.status) && (
                <button className="btn ghost sm" disabled={!!busy} onClick={() => void act('reopen')}>
                  Reopen
                </button>
              )}
              {open && (
                <button className="btn ghost sm" disabled={!!busy} onClick={() => void act('dismiss')}>
                  <XCircle size={14} /> Not a real problem
                </button>
              )}
              <select
                aria-label="Priority"
                value={c.priority}
                onChange={(e) => void act('priority', { priority: e.target.value })}
                className="sm"
              >
                {['critical', 'high', 'medium', 'low'].map((p) => (
                  <option key={p} value={p}>
                    {p} priority
                  </option>
                ))}
              </select>
            </div>
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault()
                void act('assign', { assignee: e.currentTarget.assignee.value })
              }}
            >
              <input
                name="assignee"
                defaultValue={c.assignee}
                placeholder="Assign to a team member"
                aria-label="Assignee"
              />
              <button className="btn ghost sm">Assign</button>
            </form>
          </section>

          {c.handover && (
            <section className="panel stack">
              <h3>Handover for the human representative</h3>
              <p className="small">
                <b>Reason:</b> {c.handover.reason}
              </p>
              <p className="small">
                <b>Recommended next step:</b> {c.handover.recommended_next_step}
              </p>
              <details>
                <summary className="small">Actions already attempted ({c.handover.actions_attempted.length})</summary>
                <ul className="small">
                  {c.handover.actions_attempted.map((a, k) => (
                    <li key={k}>{a}</li>
                  ))}
                </ul>
              </details>
            </section>
          )}
        </div>

        <div className="stack">
          <section className="panel stack">
            <h3>Calls</h3>
            {c.calls.length === 0 ? (
              <p className="muted small">No calls yet.</p>
            ) : (
              c.calls.map((x) => (
                <button key={x.id} className="call-row" onClick={() => go('support-calls', x.id)}>
                  <Chip tone={CALL_TONE[x.status]}>{CALL_LABEL[x.status]}</Chip>
                  <span className="small">
                    {x.mode === 'browser' ? 'Browser test' : x.direction} · {duration(x.duration_seconds)}
                    {x.outcome && ` · ${x.outcome.replace('_', ' ')}`}
                  </span>
                  <small className="muted">{timeAgo(x.created_at)}</small>
                </button>
              ))
            )}
          </section>
          <section className="panel stack">
            <h3>Lifecycle</h3>
            <ol className="timeline">
              {c.timeline.map((e) => (
                <li key={e.id}>
                  <b>{e.actor}</b> <small className="muted">{new Date(e.created_at).toLocaleString()}</small>
                  <p>{e.detail}</p>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </div>
  )
}

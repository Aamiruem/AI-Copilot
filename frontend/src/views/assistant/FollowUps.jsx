import { Check, ClipboardCheck, Loader2, RotateCcw, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { PageHeader } from '../../components/PageHeader'
import { Chip } from '../support/shared'
import { fmtDate } from './common'
import './assistant.css'

const KIND = {
  ticket: 'Ticket',
  notify: 'Team alert',
  sms: 'SMS',
  email: 'Email',
  callback: 'Callback',
  escalate: 'Escalation',
  crm: 'CRM',
}
const TONE = { proposed: 'amber', approved: 'blue', done: 'green', failed: 'red', dismissed: '' }
const STATUS = {
  proposed: 'Waiting for approval',
  approved: 'Approved',
  done: 'Done',
  failed: 'Failed',
  dismissed: 'Dismissed',
}
const TABS = [
  ['proposed', 'To approve'],
  ['failed', 'Failed'],
  ['done', 'Done'],
  ['', 'All'],
]

/** Post-call automation: what the assistant proposed after each call. External messages wait for a person. */
export function FollowUps() {
  const [tab, setTab] = useState('proposed')
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    api(`/api/call-assistant/followups${tab ? `?status=${tab}` : ''}`)
      .then((r) => {
        setRows(r)
        setError('')
      })
      .catch((e) => setError(e.message))
  }, [tab])
  useEffect(() => {
    setRows(null)
    load()
  }, [load])

  return (
    <div className="page narrow ca">
      <PageHeader id="assistant-followups" cards={false} />
      <div className="seg ca-boxes" role="tablist" aria-label="Follow-up status">
        {TABS.map(([id, label]) => (
          <button
            key={label}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'on' : ''}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {error && <div className="alert">{error}</div>}
      <section className="panel stack">
        {rows === null ? (
          <div className="skeleton" style={{ height: 120 }} />
        ) : rows.length === 0 ? (
          <div className="empty-state">
            <ClipboardCheck size={26} />
            <p>{tab === 'proposed' ? 'Nothing waiting for your approval.' : 'No follow-ups here.'}</p>
          </div>
        ) : (
          rows.map((f) => <FollowUpRow key={f.id} f={f} onChanged={load} />)
        )}
      </section>
    </div>
  )
}

export function FollowUpRow({ f, onChanged }) {
  const [busy, setBusy] = useState('')
  async function act(action) {
    setBusy(action)
    try {
      const r = await api(`/api/call-assistant/followups/${f.id}/${action}`, { method: 'POST' })
      if (r.status === 'failed') toast.err(`Failed: ${r.result}`)
      else toast.ok(r.status === 'dismissed' ? 'Dismissed' : r.result || 'Done')
      onChanged()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const p = f.payload || {}
  return (
    <div className="ca-followup">
      <div className="ca-followup-main">
        <div className="row wrap" style={{ gap: 6 }}>
          <Chip tone="blue">{KIND[f.kind] || f.kind}</Chip>
          <Chip tone={TONE[f.status]}>{STATUS[f.status] || f.status}</Chip>
          <b>{f.title}</b>
        </div>
        {(p.to || p.body || p.text) && (
          <p className="small" style={{ margin: '6px 0 0' }}>
            {p.to && <span className="muted">To {p.to}: </span>}
            {p.body || p.text}
          </p>
        )}
        {f.result && (
          <p className="muted small" style={{ margin: '4px 0 0' }}>
            {f.result}
          </p>
        )}
        <small className="muted">
          {fmtDate(f.created_at)}
          {f.decided_by && ` · ${f.decided_by}`}
        </small>
      </div>
      <div className="ca-followup-actions">
        {f.status === 'proposed' && (
          <button className="btn primary sm" onClick={() => void act('approve')} disabled={Boolean(busy)}>
            {busy === 'approve' ? <Loader2 size={14} className="spin" /> : <Check size={14} />} Approve & send
          </button>
        )}
        {f.status === 'failed' && (
          <button className="btn ghost sm" onClick={() => void act('retry')} disabled={Boolean(busy)}>
            {busy === 'retry' ? <Loader2 size={14} className="spin" /> : <RotateCcw size={14} />} Retry
          </button>
        )}
        {['proposed', 'failed'].includes(f.status) && (
          <button className="btn ghost sm" onClick={() => void act('dismiss')} disabled={Boolean(busy)}>
            <X size={14} /> Dismiss
          </button>
        )}
      </div>
    </div>
  )
}

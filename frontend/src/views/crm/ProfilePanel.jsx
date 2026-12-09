// The customer profile beside a chat (and on the Customers page): editable details, the lead score with its
// reasons, the requirements collected so far and the next question, open tickets and deals, the next task and
// appointment, and an AI call that is checked for consent first and only queued after you confirm.
import { CalendarClock, Pencil, PhoneCall, Save, X } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Chip, PRIORITY_TONE, SLA_LABEL, SLA_TONE, STAGE_TONE, TEMP_TONE, label, money, when } from './shared'

const LIFECYCLES = ['lead', 'prospect', 'customer', 'inactive']
const FIELDS = [
  ['company', 'Company'],
  ['location', 'Location'],
  ['category', 'Category'],
  ['owner', 'Owner'],
]

function Details({ c, onSaved }) {
  const [edit, setEdit] = useState(false)
  const [f, setF] = useState(null)
  const [busy, setBusy] = useState(false)
  const start = () => {
    setF({
      name: c.name,
      email: c.email,
      company: c.company,
      location: c.location,
      category: c.category,
      owner: c.owner,
      lifecycle: c.lifecycle,
      tags: (c.tags || []).join(', '),
    })
    setEdit(true)
  }
  const save = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      const tags = f.tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
      await api(`/api/crm/customers/${c.id}`, { method: 'PATCH', json: { ...f, tags } })
      toast.ok('Profile saved.')
      setEdit(false)
      onSaved()
    } catch (err) {
      toast.err(err.message)
    } finally {
      setBusy(false)
    }
  }
  if (!edit)
    return (
      <section className="crm-pp-sec" aria-label="Customer details">
        <div className="crm-row crm-between">
          <strong>{c.name || c.phone_masked}</strong>
          <button className="btn sm ghost" onClick={start} aria-label="Edit customer details">
            <Pencil size={13} aria-hidden="true" />
          </button>
        </div>
        <span className="crm-sub">
          {c.phone_masked}
          {c.email && ` · ${c.email}`}
        </span>
        <dl className="crm-pp-dl">
          {FIELDS.map(([k, l]) =>
            c[k] ? (
              <div key={k}>
                <dt>{l}</dt>
                <dd>{c[k]}</dd>
              </div>
            ) : null,
          )}
        </dl>
        <div className="crm-row">
          <Chip tone={c.lifecycle === 'customer' ? 'green' : 'violet'}>{c.lifecycle}</Chip>
          {(c.tags || []).map((t) => (
            <Chip key={t}>#{t}</Chip>
          ))}
        </div>
      </section>
    )
  return (
    <form className="crm-pp-sec crm-pp-form" onSubmit={(e) => void save(e)} aria-label="Edit customer details">
      {[['name', 'Name'], ['email', 'Email'], ...FIELDS].map(([k, l]) => (
        <label key={k}>
          {l}
          <input value={f[k] || ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
        </label>
      ))}
      <label>
        Tags (comma separated)
        <input value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} />
      </label>
      <label>
        Lifecycle
        <select value={f.lifecycle} onChange={(e) => setF({ ...f, lifecycle: e.target.value })}>
          {LIFECYCLES.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </label>
      <div className="crm-row">
        <button className="btn sm primary" disabled={busy}>
          <Save size={13} aria-hidden="true" /> Save
        </button>
        <button type="button" className="btn sm ghost" onClick={() => setEdit(false)}>
          <X size={13} aria-hidden="true" /> Cancel
        </button>
      </div>
    </form>
  )
}

function Lead({ lead }) {
  return (
    <section className="crm-pp-sec" aria-label="Lead">
      <div className="crm-row crm-between">
        <strong>Lead score</strong>
        <span className="crm-row">
          <span className="crm-score" aria-label={`Score ${lead.score} out of 100`}>
            {lead.score}
          </span>
          <Chip tone={TEMP_TONE[lead.temperature]}>{lead.temperature}</Chip>
        </span>
      </div>
      <div className="crm-bar" aria-hidden="true">
        <span style={{ width: `${lead.score}%` }} />
      </div>
      {lead.score_reasons.length > 0 && (
        <ul className="crm-pp-reasons" aria-label="Why this score">
          {lead.score_reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
      <dl className="crm-pp-dl">
        {lead.requirements.map((r) => (
          <div key={r.field}>
            <dt>{r.label}</dt>
            <dd className={r.value ? '' : 'crm-missing'}>{r.value || 'not stated yet'}</dd>
          </div>
        ))}
      </dl>
      {lead.next_question && (
        <p className="crm-note">
          Next question the AI will ask: <em>{lead.next_question}</em>
        </p>
      )}
      <span className="crm-sub">
        {label(lead.status)} · from {lead.source}
        {lead.owner && ` · ${lead.owner}`}
      </span>
    </section>
  )
}

function Call({ customerId, check, onDone }) {
  const [purpose, setPurpose] = useState('sales')
  const [preview, setPreview] = useState(null)
  const [busy, setBusy] = useState(false)
  const go = async (confirm) => {
    setBusy(true)
    try {
      const r = await api(`/api/crm/customers/${customerId}/call`, {
        method: 'POST',
        json: { purpose, confirm, when: check.allowed ? null : check.next_window },
      })
      if (r.confirm_required) setPreview(r.summary)
      else {
        toast.ok(`Call queued (${r.call.status}). ${r.note}`)
        setPreview(null)
        onDone()
      }
    } catch (e) {
      toast.err(e.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="crm-pp-sec" aria-label="AI call">
      <strong>AI phone call</strong>
      {!check.can_schedule ? (
        <ul className="crm-pp-reasons crm-blocked-list" aria-label="Why a call is not allowed">
          {check.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      ) : preview ? (
        <div className="crm-confirm" role="group" aria-label="Confirm call">
          <span>{preview}</span>
          <button className="btn sm primary" disabled={busy} onClick={() => void go(true)}>
            Confirm call
          </button>
          <button className="btn sm ghost" onClick={() => setPreview(null)}>
            Cancel
          </button>
        </div>
      ) : (
        <div className="crm-row">
          <label className="sr-only" htmlFor={`crm-call-${customerId}`}>
            Call purpose
          </label>
          <select id={`crm-call-${customerId}`} value={purpose} onChange={(e) => setPurpose(e.target.value)}>
            {['sales', 'follow_up', 'booking', 'reminder', 'support', 'survey'].map((p) => (
              <option key={p} value={p}>
                {label(p)}
              </option>
            ))}
          </select>
          <button className="btn sm" disabled={busy} onClick={() => void go(false)}>
            <PhoneCall size={13} aria-hidden="true" /> {check.allowed ? 'Call now' : 'Schedule for calling hours'}
          </button>
        </div>
      )}
    </section>
  )
}

export function ProfilePanel({ p, onChange, compact = false }) {
  if (!p) return null
  const c = p.customer
  return (
    <div className={`crm-pp${compact ? ' compact' : ''}`}>
      <Details c={c} onSaved={onChange} />
      {p.lead ? (
        <Lead lead={p.lead} />
      ) : (
        <section className="crm-pp-sec">
          <span className="crm-sub">No open lead for this customer.</span>
        </section>
      )}
      {(p.tickets.length > 0 || p.deals.length > 0) && (
        <section className="crm-pp-sec" aria-label="Open tickets and deals">
          {p.tickets.map((t) => (
            <div key={t.id} className="crm-row">
              <Chip tone={PRIORITY_TONE[t.priority]}>#{t.number}</Chip>
              <span className="crm-pp-grow">{t.title}</span>
              <Chip tone={SLA_TONE[t.sla_state]}>{SLA_LABEL[t.sla_state]}</Chip>
            </div>
          ))}
          {p.deals.map((d) => (
            <div key={d.id} className="crm-row">
              <Chip tone={STAGE_TONE[d.stage]}>{label(d.stage)}</Chip>
              <span className="crm-pp-grow">{d.title}</span>
              <span className="crm-sub">{money(d.value, d.currency)}</span>
            </div>
          ))}
        </section>
      )}
      {(p.next_task || p.next_appointment) && (
        <section className="crm-pp-sec" aria-label="Next steps">
          {p.next_task && (
            <div className={p.next_task.overdue ? 'crm-overdue' : ''}>
              Next task: {p.next_task.title}
              {p.next_task.due_at && ` · ${when(p.next_task.due_at)}`}
              {p.next_task.overdue && ' (overdue)'}
            </div>
          )}
          {p.next_appointment && (
            <div>
              <CalendarClock size={13} aria-hidden="true" /> {p.next_appointment.kind}
              {p.next_appointment.item && ` · ${p.next_appointment.item}`} · {when(p.next_appointment.starts_at)}
            </div>
          )}
        </section>
      )}
      <Call customerId={c.id} check={p.call} onDone={onChange} />
      {p.won_value > 0 && <span className="crm-sub">Lifetime won: {money(p.won_value)}</span>}
    </div>
  )
}

// Tickets with SLA timers (built on support cases). Sorted by urgency: breached, at risk, on track.
import { Plus } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Chip, Empty, PRIORITY_TONE, SLA_LABEL, SLA_TONE, slaLeft, when } from './shared'

const STATUSES = [
  'new',
  'investigating',
  'contacting',
  'awaiting_customer',
  'escalated',
  'resolved',
  'closed',
  'reopened',
  'dismissed',
]

export function Tickets() {
  const [scope, setScope] = useState('open')
  const [rows, setRows] = useState(null)
  const [form, setForm] = useState(null)

  const load = useCallback(
    () =>
      api(`/api/crm/tickets?scope=${scope}`)
        .then(setRows)
        .catch((e) => toast.err(e.message)),
    [scope],
  )
  useEffect(() => {
    void load()
  }, [load])

  const patch = async (t, json) => {
    if (json.status === 'resolved') {
      const note = window.prompt('How was it resolved? (kept as evidence)')
      if (!note?.trim()) return
      json.note = note
    }
    try {
      await api(`/api/crm/tickets/${t.id}`, { method: 'PATCH', json })
      void load()
    } catch (e) {
      toast.err(e.message)
    }
  }
  const create = async (e) => {
    e.preventDefault()
    try {
      await api('/api/crm/tickets', { method: 'POST', json: form })
      setForm(null)
      void load()
    } catch (err) {
      toast.err(err.message)
    }
  }

  return (
    <div className="crm-stack">
      <div className="crm-toolbar">
        <div className="crm-filters" role="group" aria-label="Ticket filter">
          {[
            ['open', 'Open'],
            ['breached', 'Past SLA'],
            ['closed', 'Closed'],
            ['all', 'All'],
          ].map(([id, label]) => (
            <button
              key={id}
              className={`crm-pill${scope === id ? ' active' : ''}`}
              aria-pressed={scope === id}
              onClick={() => setScope(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          className="btn sm primary"
          onClick={() => setForm(form ? null : { title: '', description: '', priority: 'medium' })}
        >
          <Plus size={14} aria-hidden="true" /> New ticket
        </button>
      </div>
      {form && (
        <form className="crm-card crm-form" onSubmit={(e) => void create(e)} aria-label="New ticket">
          <label>
            Title
            <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </label>
          <label>
            Priority
            <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
              {['critical', 'high', 'medium', 'low'].map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <label className="crm-wide">
            Description
            <textarea
              rows={2}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </label>
          <div className="crm-row">
            <button className="btn sm primary" disabled={!form.title.trim()}>
              Create ticket
            </button>
            <button type="button" className="btn sm ghost" onClick={() => setForm(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {rows === null && <p className="crm-empty">Loading tickets…</p>}
      {rows?.length === 0 && <Empty>No tickets here.</Empty>}
      <ul className="crm-list">
        {rows?.map((t) => (
          <li key={t.id} className={`crm-ticket ${t.sla_state}`}>
            <div>
              <strong>
                #{t.number} {t.title}
              </strong>
              <div className="crm-row">
                <Chip tone={PRIORITY_TONE[t.priority]}>{t.priority}</Chip>
                <Chip tone={SLA_TONE[t.sla_state]}>
                  {SLA_LABEL[t.sla_state]} {slaLeft(t.sla_minutes_left)}
                </Chip>
                <Chip>{t.source}</Chip>
                {t.customer && <span className="crm-sub">{t.customer.name}</span>}
                <span className="crm-sub">opened {when(t.detected_at)}</span>
                {t.first_response_at && <span className="crm-sub">first reply {when(t.first_response_at)}</span>}
              </div>
              {t.description && <p className="crm-sub">{t.description.slice(0, 220)}</p>}
            </div>
            <div className="crm-row">
              <label className="sr-only" htmlFor={`tk-p-${t.id}`}>
                Priority for ticket {t.number}
              </label>
              <select
                id={`tk-p-${t.id}`}
                value={t.priority}
                onChange={(e) => void patch(t, { priority: e.target.value })}
              >
                {['critical', 'high', 'medium', 'low'].map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <label className="sr-only" htmlFor={`tk-s-${t.id}`}>
                Status for ticket {t.number}
              </label>
              <select id={`tk-s-${t.id}`} value={t.status} onChange={(e) => void patch(t, { status: e.target.value })}>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s.replace('_', ' ')}
                  </option>
                ))}
              </select>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

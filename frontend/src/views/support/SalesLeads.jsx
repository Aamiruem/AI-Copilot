import { CalendarCheck, Flame, Loader2, PhoneCall, Snowflake, Thermometer, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { timeAgo } from '../../lib/agents'
import { api } from '../../lib/api'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import { Chip } from './shared'
import './sales.css'

export const LEAD_STATUS = {
  new: 'New',
  qualified: 'Qualified',
  visit_booked: 'Booked',
  follow_up: 'Follow-up',
  won: 'Won',
  lost: 'Lost',
  not_interested: 'Not interested',
}
const LEAD_TONE = {
  new: 'violet',
  qualified: 'cyan',
  visit_booked: 'green',
  follow_up: 'amber',
  won: 'green',
  lost: '',
  not_interested: '',
}
const TEMP = {
  hot: ['red', Flame],
  warm: ['amber', Thermometer],
  cold: ['blue', Snowflake],
}
const APPT_STATUS = ['booked', 'confirmed', 'done', 'no_show', 'cancelled']

/** Leads the AI call agent captured and qualified, with their bookings, plus a test-call launcher. */
export function SalesLeads({ openCall }) {
  const [data, setData] = useState(null)
  const [appts, setAppts] = useState([])
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('')
  const load = useCallback(() => {
    Promise.all([api(`/api/support/leads${filter ? `?status=${filter}` : ''}`), api('/api/support/appointments')])
      .then(([d, a]) => {
        setData(d)
        setAppts(a)
        setError('')
      })
      .catch((e) => setError(e.message))
  }, [filter])
  useEffect(() => {
    load()
    return live.on('support_call', load)
  }, [load])

  async function patchLead(id, json) {
    try {
      await api(`/api/support/leads/${id}`, { method: 'PATCH', json })
      load()
    } catch (e) {
      toast.err(e)
    }
  }
  async function removeLead(lead) {
    if (!window.confirm(`Delete the lead ${lead.name || lead.phone} and its bookings?`)) return
    try {
      await api(`/api/support/leads/${lead.id}`, { method: 'DELETE' })
      load()
    } catch (e) {
      toast.err(e)
    }
  }
  async function patchAppt(id, status) {
    try {
      await api(`/api/support/appointments/${id}`, { method: 'PATCH', json: { status } })
      load()
    } catch (e) {
      toast.err(e)
    }
  }

  const f = data?.funnel
  const upcoming = appts.filter((a) => ['booked', 'confirmed'].includes(a.status))
  return (
    <div className="page">
      <PageHeader id="support-leads" />
      {error && <div className="alert">{error}</div>}
      {!f ? (
        <div className="skeleton" style={{ height: 110 }} />
      ) : (
        <div className="kpi-grid">
          {[
            ['Agent calls', f.calls],
            ['Leads', f.leads],
            ['Qualified', f.qualified],
            ['Booked', f.booked],
            ['Booking rate', `${f.conversion}%`],
            ['Hot · warm · cold', `${f.by_temperature.hot} · ${f.by_temperature.warm} · ${f.by_temperature.cold}`],
          ].map(([label, value]) => (
            <div key={label} className="kpi-tile">
              <small>{label}</small>
              <b>{value}</b>
            </div>
          ))}
        </div>
      )}

      <div className="grid-2 leads-grid">
        <TestCall openCall={openCall} />
        <section className="panel stack">
          <div className="panel-head">
            <h3>
              <CalendarCheck size={16} /> Upcoming bookings ({upcoming.length})
            </h3>
          </div>
          {upcoming.length === 0 ? (
            <p className="muted small">
              No bookings yet. When a caller agrees to a visit, it appears here with a reminder call the day before.
            </p>
          ) : (
            <ul className="appt-list">
              {upcoming.map((a) => (
                <li key={a.id}>
                  <div>
                    <b>{new Date(a.starts_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</b>
                    <small className="muted">
                      {a.kind}
                      {a.item ? ` · ${a.item}` : ''} · {a.lead_name || 'caller'}
                    </small>
                  </div>
                  <select
                    value={a.status}
                    onChange={(e) => void patchAppt(a.id, e.target.value)}
                    aria-label="Booking status"
                  >
                    {APPT_STATUS.map((s) => (
                      <option key={s} value={s}>
                        {s.replace('_', ' ')}
                      </option>
                    ))}
                  </select>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="panel stack">
        <div className="panel-head">
          <h3>Leads</h3>
          <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter leads">
            <option value="">All statuses</option>
            {Object.entries(LEAD_STATUS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
        {!data ? (
          <div className="skeleton" style={{ height: 120 }} />
        ) : data.leads.length === 0 ? (
          <p className="muted small">
            No leads yet. Start a test call above (choose “Enquiry”), ask about a price and book a visit — the lead
            appears here with its score.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="table leads-table">
              <thead>
                <tr>
                  <th>Lead</th>
                  <th>Score</th>
                  <th>Needs</th>
                  <th>Interested in</th>
                  <th>Next step</th>
                  <th>Status</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {data.leads.map((l) => {
                  const [tone, Icon] = TEMP[l.temperature] || TEMP.cold
                  const next = l.appointments.find((a) => ['booked', 'confirmed'].includes(a.status))
                  return (
                    <tr key={l.id}>
                      <td>
                        <b>{l.name || 'Unknown caller'}</b>
                        <small className="muted block">
                          {l.phone || l.email || '—'} · {timeAgo(l.updated_at)}
                        </small>
                      </td>
                      <td>
                        <span className="lead-score" style={{ '--score': `${l.score}%` }} title={`${l.score} / 100`}>
                          <i />
                        </span>
                        <Chip tone={tone}>
                          <Icon size={11} /> {l.temperature} · {l.score}
                        </Chip>
                      </td>
                      <td>
                        <div className="chips">
                          {Object.entries(l.requirements).map(([k, v]) => (
                            <span key={k} className="chip tiny" title={k}>
                              {k.replace('_', ' ')}: {v}
                            </span>
                          ))}
                          {Object.keys(l.requirements).length === 0 && <span className="muted small">—</span>}
                        </div>
                      </td>
                      <td className="small">{l.interests.join(', ') || '—'}</td>
                      <td className="small">
                        {next
                          ? `${next.kind} ${new Date(next.starts_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`
                          : l.next_follow_up_at
                            ? `Follow-up call ${new Date(l.next_follow_up_at).toLocaleDateString()}`
                            : '—'}
                        {l.details_sent && <small className="muted block">details sent by {l.details_sent}</small>}
                        {l.crm_error && <small className="block text-red">CRM: {l.crm_error}</small>}
                      </td>
                      <td>
                        <select
                          value={l.status}
                          onChange={(e) => void patchLead(l.id, { status: e.target.value })}
                          aria-label={`Status of ${l.name || 'lead'}`}
                        >
                          {Object.entries(LEAD_STATUS).map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                        </select>
                        <Chip tone={LEAD_TONE[l.status]}>{LEAD_STATUS[l.status]}</Chip>
                      </td>
                      <td>
                        <button className="icon-btn" aria-label="Delete lead" onClick={() => void removeLead(l)}>
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}

/** Start a browser test call of any type with one of your customers (no phone line needed). */
function TestCall({ openCall }) {
  const [customers, setCustomers] = useState(null)
  const [settings, setSettings] = useState(null)
  const [form, setForm] = useState({ customer_id: '', purpose: 'sales' })
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    Promise.all([api('/api/support/customers'), api('/api/support/settings')])
      .then(([c, s]) => {
        const list = Array.isArray(c) ? c : c.customers || []
        setCustomers(list)
        setSettings(s)
        setForm((f) => ({ ...f, customer_id: list[0]?.id || '' }))
      })
      .catch((e) => toast.err(e))
  }, [])
  async function start(e) {
    e.preventDefault()
    setBusy(true)
    try {
      const call = await api('/api/support/calls', { method: 'POST', json: { ...form, mode: 'browser' } })
      openCall?.(call.id)
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy(false)
    }
  }
  const pb = settings?.playbooks?.find((p) => p.id === settings.industry)
  return (
    <form className="panel stack" onSubmit={start}>
      <div className="panel-head">
        <h3>
          <PhoneCall size={16} /> Test the call agent
        </h3>
        {pb && <Chip tone="cyan">{pb.label}</Chip>}
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        Talk to the agent in your browser as the caller — it uses the same engine as real phone calls, your catalog and
        your playbook.
      </p>
      {customers && customers.length === 0 ? (
        <p className="small">Add a customer first (Customers page), then come back to test a call.</p>
      ) : (
        <div className="form-grid">
          <label className="field">
            Caller
            <select value={form.customer_id} onChange={(e) => setForm({ ...form, customer_id: e.target.value })}>
              {(customers || []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name || c.phone}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Call type
            <select value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })}>
              {Object.entries(settings?.purposes || {})
                .filter(([k]) => k !== 'support')
                .map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
            </select>
          </label>
        </div>
      )}
      <div>
        <button className="btn primary" disabled={busy || !form.customer_id}>
          {busy ? <Loader2 size={15} className="spin" /> : <PhoneCall size={15} />} Start test call
        </button>
      </div>
    </form>
  )
}

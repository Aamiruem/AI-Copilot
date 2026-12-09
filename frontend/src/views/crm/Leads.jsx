// Leads from every source (voice calls, WhatsApp, manual, web): filter, add, update, convert to a deal.
import { ArrowRightLeft, Plus } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Chip, Empty, TEMP_TONE, when } from './shared'

const STATUSES = ['new', 'contacted', 'qualified', 'visit_booked', 'follow_up', 'won', 'lost', 'not_interested']
const BLANK = { name: '', phone: '', email: '', interests: '', temperature: 'warm', notes: '' }

export function Leads({ open }) {
  const [rows, setRows] = useState(null)
  const [f, setF] = useState({ status: '', temperature: '', source: '', q: '' })
  const [form, setForm] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    const p = new URLSearchParams(Object.entries(f).filter(([, v]) => v))
    return api(`/api/crm/leads?${p}`)
      .then(setRows)
      .catch((e) => toast.err(e.message))
  }, [f])
  useEffect(() => {
    void load()
  }, [load])

  const save = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      await api('/api/crm/leads', {
        method: 'POST',
        json: {
          ...form,
          interests: form.interests
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        },
      })
      toast.ok('Lead added.')
      setForm(null)
      void load()
    } catch (err) {
      toast.err(err.message)
    } finally {
      setBusy(false)
    }
  }
  const patch = async (id, json) => {
    try {
      await api(`/api/crm/leads/${id}`, { method: 'PATCH', json })
      void load()
    } catch (e) {
      toast.err(e.message)
    }
  }
  const convert = async (lead) => {
    const raw = window.prompt(`Deal value for ${lead.name || 'this lead'} (numbers only, 0 if unknown)`, '0')
    if (raw === null) return
    const value = Number(raw.replace(/[^\d.]/g, '')) || 0
    try {
      await api(`/api/crm/leads/${lead.id}/deal`, { method: 'POST', json: { value } })
      toast.ok('Deal created in the pipeline.')
      open('pipeline')
    } catch (e) {
      toast.err(e.message)
    }
  }

  return (
    <div className="crm-stack">
      <div className="crm-toolbar">
        <label className="sr-only" htmlFor="crm-lead-q">
          Search leads
        </label>
        <input
          id="crm-lead-q"
          placeholder="Search name, interest, notes"
          value={f.q}
          onChange={(e) => setF({ ...f, q: e.target.value })}
        />
        <label className="sr-only" htmlFor="crm-lead-status">
          Status
        </label>
        <select id="crm-lead-status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
          <option value="">Any status</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s.replace('_', ' ')}
            </option>
          ))}
        </select>
        <label className="sr-only" htmlFor="crm-lead-temp">
          Temperature
        </label>
        <select id="crm-lead-temp" value={f.temperature} onChange={(e) => setF({ ...f, temperature: e.target.value })}>
          <option value="">Any temperature</option>
          <option value="hot">Hot</option>
          <option value="warm">Warm</option>
          <option value="cold">Cold</option>
        </select>
        <label className="sr-only" htmlFor="crm-lead-source">
          Source
        </label>
        <select id="crm-lead-source" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}>
          <option value="">Any source</option>
          {['whatsapp', 'call', 'manual', 'web', 'import'].map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <button className="btn sm primary" onClick={() => setForm(form ? null : BLANK)}>
          <Plus size={14} aria-hidden="true" /> Add lead
        </button>
      </div>

      {form && (
        <form className="crm-card crm-form" onSubmit={(e) => void save(e)} aria-label="New lead">
          {[
            ['name', 'Name'],
            ['phone', 'Phone (+91 …)'],
            ['email', 'Email'],
            ['interests', 'Interests (comma separated)'],
          ].map(([k, label]) => (
            <label key={k}>
              {label}
              <input value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
            </label>
          ))}
          <label>
            Temperature
            <select value={form.temperature} onChange={(e) => setForm({ ...form, temperature: e.target.value })}>
              <option value="hot">Hot</option>
              <option value="warm">Warm</option>
              <option value="cold">Cold</option>
            </select>
          </label>
          <label className="crm-wide">
            Notes
            <textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </label>
          <div className="crm-row">
            <button className="btn sm primary" disabled={busy || !(form.name.trim() || form.phone.trim())}>
              Save lead
            </button>
            <button type="button" className="btn sm ghost" onClick={() => setForm(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {rows === null && <p className="crm-empty">Loading leads…</p>}
      {rows?.length === 0 && <Empty>No leads match.</Empty>}
      {rows?.length > 0 && (
        <div className="crm-tablewrap">
          <table className="crm-table">
            <thead>
              <tr>
                <th scope="col">Lead</th>
                <th scope="col">Interests</th>
                <th scope="col">Source</th>
                <th scope="col">Temperature</th>
                <th scope="col">Status</th>
                <th scope="col">Owner</th>
                <th scope="col">Added</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((l) => (
                <tr key={l.id}>
                  <td>
                    <strong>{l.name || '—'}</strong>
                    <div className="crm-sub">{l.phone}</div>
                  </td>
                  <td>{l.interests.join(', ') || '—'}</td>
                  <td>
                    <Chip>{l.source}</Chip>
                  </td>
                  <td>
                    <label className="sr-only" htmlFor={`temp-${l.id}`}>
                      Temperature for {l.name}
                    </label>
                    <select
                      id={`temp-${l.id}`}
                      value={l.temperature}
                      onChange={(e) => void patch(l.id, { temperature: e.target.value })}
                    >
                      <option value="hot">Hot</option>
                      <option value="warm">Warm</option>
                      <option value="cold">Cold</option>
                    </select>{' '}
                    <Chip tone={TEMP_TONE[l.temperature]}>{l.score}</Chip>
                  </td>
                  <td>
                    <label className="sr-only" htmlFor={`status-${l.id}`}>
                      Status for {l.name}
                    </label>
                    <select
                      id={`status-${l.id}`}
                      value={l.status}
                      onChange={(e) => void patch(l.id, { status: e.target.value })}
                    >
                      {STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s.replace('_', ' ')}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>{l.owner || '—'}</td>
                  <td className="crm-sub">{when(l.created_at)}</td>
                  <td>
                    <div className="crm-row">
                      {l.customer_id && (
                        <button className="btn sm ghost" onClick={() => open('customers', { customer: l.customer_id })}>
                          Profile
                        </button>
                      )}
                      <button
                        className="btn sm"
                        onClick={() => void convert(l)}
                        aria-label={`Create a deal for ${l.name || 'this lead'}`}
                      >
                        <ArrowRightLeft size={14} aria-hidden="true" /> Deal
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

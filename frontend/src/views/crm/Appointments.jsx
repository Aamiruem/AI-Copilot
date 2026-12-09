// Appointments: meetings, demos and site visits (shared with bookings made on AI calls). Booking one creates a
// reminder task; nothing is sent to the customer automatically.
import { CalendarPlus } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Chip, Empty, label, localInput, when } from './shared'

const SCOPES = [
  ['upcoming', 'Upcoming'],
  ['past', 'Past'],
  ['all', 'All'],
]
const STATUS_TONE = { booked: 'blue', confirmed: 'green', cancelled: '', done: 'green', no_show: 'red' }

function NewAppointment({ onDone }) {
  const [customers, setCustomers] = useState([])
  const [f, setF] = useState(() => {
    const d = new Date(Date.now() + 24 * 3600 * 1000)
    d.setMinutes(0)
    return { customer_id: '', kind: 'meeting', item: '', starts_at: localInput(d), notes: '' }
  })
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api('/api/crm/customers')
      .then(setCustomers)
      .catch(() => setCustomers([]))
  }, [])
  const save = async (e, allow_overlap = false) => {
    e?.preventDefault()
    setBusy(true)
    try {
      await api('/api/crm/appointments', {
        method: 'POST',
        json: { ...f, starts_at: new Date(f.starts_at).toISOString(), allow_overlap },
      })
      toast.ok('Appointment booked and a reminder task created.')
      onDone()
    } catch (err) {
      if (err.status === 409 && !allow_overlap && window.confirm(`${err.message}\n\nBook it anyway?`))
        return void save(null, true)
      toast.err(err.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="crm-card crm-form" onSubmit={(e) => void save(e)} aria-label="Book an appointment">
      <label>
        Customer
        <select required value={f.customer_id} onChange={(e) => setF({ ...f, customer_id: e.target.value })}>
          <option value="">Choose…</option>
          {customers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name || c.phone_masked}
            </option>
          ))}
        </select>
      </label>
      <label>
        Type
        <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
          {['meeting', 'demo', 'site visit', 'consultation', 'call'].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </label>
      <label>
        When
        <input
          type="datetime-local"
          required
          value={f.starts_at}
          onChange={(e) => setF({ ...f, starts_at: e.target.value })}
        />
      </label>
      <label>
        About (product / property)
        <input value={f.item} onChange={(e) => setF({ ...f, item: e.target.value })} />
      </label>
      <label className="crm-wide">
        Notes
        <input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
      </label>
      <div className="crm-row">
        <button className="btn sm primary" disabled={busy || !f.customer_id}>
          <CalendarPlus size={14} aria-hidden="true" /> Book
        </button>
      </div>
    </form>
  )
}

export function Appointments() {
  const [scope, setScope] = useState('upcoming')
  const [rows, setRows] = useState(null)
  const [adding, setAdding] = useState(false)
  const load = useCallback(
    () =>
      api(`/api/crm/appointments?scope=${scope}`)
        .then(setRows)
        .catch((e) => toast.err(e.message)),
    [scope],
  )
  useEffect(() => {
    void load()
  }, [load])
  const set = async (id, status) => {
    try {
      await api(`/api/crm/appointments/${id}`, { method: 'PATCH', json: { status } })
      void load()
    } catch (e) {
      toast.err(e.message)
    }
  }
  return (
    <div className="crm-stack">
      <div className="crm-row crm-between">
        <div className="crm-filters" role="group" aria-label="Which appointments">
          {SCOPES.map(([id, l]) => (
            <button
              key={id}
              className={`crm-pill${scope === id ? ' active' : ''}`}
              aria-pressed={scope === id}
              onClick={() => setScope(id)}
            >
              {l}
            </button>
          ))}
        </div>
        <button className="btn sm primary" onClick={() => setAdding((a) => !a)} aria-expanded={adding}>
          <CalendarPlus size={14} aria-hidden="true" /> New appointment
        </button>
      </div>
      {adding && (
        <NewAppointment
          onDone={() => {
            setAdding(false)
            void load()
          }}
        />
      )}
      {rows === null && <p className="crm-empty">Loading…</p>}
      {rows?.length === 0 && <Empty>No appointments here yet.</Empty>}
      <ul className="crm-list">
        {rows?.map((a) => (
          <li key={a.id}>
            <div>
              <strong>{when(a.starts_at)}</strong> · {a.kind}
              {a.item && ` · ${a.item}`}
              <div className="crm-sub">
                {a.customer?.name || 'Customer'}
                {a.notes && ` · ${a.notes}`}
              </div>
            </div>
            <div className="crm-row">
              <Chip tone={STATUS_TONE[a.status]}>{label(a.status)}</Chip>
              {['booked', 'confirmed'].includes(a.status) && (
                <>
                  {a.status === 'booked' && (
                    <button className="btn sm" onClick={() => void set(a.id, 'confirmed')}>
                      Confirmed
                    </button>
                  )}
                  {a.past && (
                    <>
                      <button className="btn sm" onClick={() => void set(a.id, 'done')}>
                        Done
                      </button>
                      <button className="btn sm ghost" onClick={() => void set(a.id, 'no_show')}>
                        No-show
                      </button>
                    </>
                  )}
                  <button className="btn sm ghost" onClick={() => void set(a.id, 'cancelled')}>
                    Cancel
                  </button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

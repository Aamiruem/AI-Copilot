import { Loader2, Pencil, Plus, Save, Trash2, UsersRound, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { PageHeader } from '../../components/PageHeader'
import { Chip } from '../support/shared'
import { LANG_NAME } from './common'
import './assistant.css'

const DEPTS = { support: 'Support', billing: 'Billing', technical: 'Technical', sales: 'Sales', delivery: 'Delivery' }
const STATUS_TONE = { available: 'green', busy: 'amber', offline: '' }
const BLANK = {
  name: '',
  phone: '',
  email: '',
  department: 'support',
  languages: ['en', 'hi'],
  priority: 5,
  status: 'available',
  notes: '',
}

/** The people calls are handed to. Transfers ring the right department first, in the caller's language. */
export function HumanAgents() {
  const [rows, setRows] = useState(null)
  const [edit, setEdit] = useState(null) // null | 'new' | agent id
  const [form, setForm] = useState(BLANK)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    api('/api/call-assistant/agents')
      .then(setRows)
      .catch((e) => setError(e.message))
  }, [])
  useEffect(load, [load])

  function start(agent) {
    setEdit(agent ? agent.id : 'new')
    setForm(agent ? { ...BLANK, ...agent } : BLANK)
    setError('')
  }
  async function save(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api(edit === 'new' ? '/api/call-assistant/agents' : `/api/call-assistant/agents/${edit}`, {
        method: edit === 'new' ? 'POST' : 'PUT',
        json: form,
      })
      toast.ok('Agent saved')
      setEdit(null)
      load()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }
  async function quickStatus(a, status) {
    try {
      await api(`/api/call-assistant/agents/${a.id}`, { method: 'PUT', json: { ...a, status } })
      load()
    } catch (e) {
      toast.err(e)
    }
  }
  async function remove(a) {
    if (!window.confirm(`Remove ${a.name}?`)) return
    try {
      await api(`/api/call-assistant/agents/${a.id}`, { method: 'DELETE' })
      load()
    } catch (e) {
      toast.err(e)
    }
  }
  const set = (patch) => setForm((x) => ({ ...x, ...patch }))

  return (
    <div className="page narrow ca">
      <PageHeader id="assistant-agents" cards={false}>
        <button className="btn primary sm" onClick={() => start(null)}>
          <Plus size={14} /> Add agent
        </button>
      </PageHeader>
      {edit && (
        <form className="panel stack" onSubmit={save}>
          <div className="panel-head">
            <h3>{edit === 'new' ? 'New agent' : `Edit ${form.name}`}</h3>
            <button type="button" className="icon-btn" aria-label="Cancel" onClick={() => setEdit(null)}>
              <X size={16} />
            </button>
          </div>
          <div className="form-grid">
            <label className="field">
              <span>Name</span>
              <input required maxLength={120} value={form.name} onChange={(e) => set({ name: e.target.value })} />
            </label>
            <label className="field">
              <span>Phone (calls ring here)</span>
              <input value={form.phone} placeholder="+91 …" onChange={(e) => set({ phone: e.target.value })} />
            </label>
            <label className="field">
              <span>Email</span>
              <input type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} />
            </label>
            <label className="field">
              <span>Department</span>
              <select value={form.department} onChange={(e) => set({ department: e.target.value })}>
                {Object.entries(DEPTS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Priority (1 rings first)</span>
              <input
                type="number"
                min={1}
                max={10}
                value={form.priority}
                onChange={(e) => set({ priority: Number(e.target.value) })}
              />
            </label>
            <label className="field">
              <span>Status</span>
              <select value={form.status} onChange={(e) => set({ status: e.target.value })}>
                <option value="available">Available</option>
                <option value="busy">Busy</option>
                <option value="offline">Offline</option>
              </select>
            </label>
          </div>
          <fieldset className="ca-langs">
            <legend>Languages spoken</legend>
            {Object.entries(LANG_NAME).map(([code, name]) => (
              <label key={code} className="switch">
                <input
                  type="checkbox"
                  checked={form.languages.includes(code)}
                  onChange={() =>
                    set({
                      languages: form.languages.includes(code)
                        ? form.languages.filter((x) => x !== code)
                        : [...form.languages, code],
                    })
                  }
                />
                <span>{name}</span>
              </label>
            ))}
          </fieldset>
          <label className="field">
            <span>Notes</span>
            <input value={form.notes} maxLength={1000} onChange={(e) => set({ notes: e.target.value })} />
          </label>
          {error && <div className="alert">{error}</div>}
          <div>
            <button className="btn primary" disabled={busy}>
              {busy ? <Loader2 size={15} className="spin" /> : <Save size={15} />} Save agent
            </button>
          </div>
        </form>
      )}
      <section className="panel stack">
        {rows === null ? (
          <div className="skeleton" style={{ height: 120 }} />
        ) : rows.length === 0 ? (
          <div className="empty-state">
            <UsersRound size={26} />
            <p>No agents yet. Add the people who should take calls the AI hands over.</p>
          </div>
        ) : (
          <ul className="ca-agents">
            {rows.map((a) => (
              <li key={a.id}>
                <div>
                  <b>{a.name}</b>
                  <small className="muted">
                    {DEPTS[a.department] || a.department} · priority {a.priority} ·{' '}
                    {a.languages.map((l) => LANG_NAME[l] || l).join(', ') || 'no languages set'}
                  </small>
                  <small className="muted">{a.phone || 'No phone number — can’t receive transfers'}</small>
                </div>
                <select
                  aria-label={`Status of ${a.name}`}
                  value={a.status}
                  onChange={(e) => void quickStatus(a, e.target.value)}
                >
                  <option value="available">Available</option>
                  <option value="busy">Busy</option>
                  <option value="offline">Offline</option>
                </select>
                <Chip tone={STATUS_TONE[a.status]}>{a.status}</Chip>
                <button className="icon-btn" aria-label={`Edit ${a.name}`} onClick={() => start(a)}>
                  <Pencil size={15} />
                </button>
                <button className="icon-btn" aria-label={`Remove ${a.name}`} onClick={() => void remove(a)}>
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

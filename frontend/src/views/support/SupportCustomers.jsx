import { Ban, Loader2, Pencil, Plus, Save, Search, Trash2, UserRound, Users, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { timeAgo } from '../../lib/agents'
import { toast } from '../../lib/toast'
import { Chip } from './shared'

const CHANNELS = [
  ['voice', 'Voice calls'],
  ['sms', 'SMS'],
  ['whatsapp', 'WhatsApp'],
  ['email', 'Email'],
]
const blank = () => ({
  name: '',
  phone: '',
  email: '',
  external_id: '',
  language: 'en',
  notes: '',
  channels: [],
  consent_source: '',
  recording_consent: false,
  dnd: false,
})

/** Customer records with consent and contact preferences (DPDP / TRAI). Phone numbers are masked in lists. */
export function SupportCustomers({ openIssue }) {
  const [rows, setRows] = useState(null)
  const [q, setQ] = useState('')
  const [form, setForm] = useState(null) // draft (with id when editing)
  const [detail, setDetail] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState('')

  const load = useCallback(() => {
    api(`/api/support/customers?q=${encodeURIComponent(q)}`)
      .then(setRows)
      .catch((e) => setError(e.message))
  }, [q])
  useEffect(load, [load])

  async function open(id) {
    try {
      const d = await api(`/api/support/customers/${id}`)
      setDetail(d)
      setForm(null)
      setConfirm('')
    } catch (e) {
      toast.err(e)
    }
  }

  async function save(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const body = { ...form }
      const saved = form.id
        ? await api(`/api/support/customers/${form.id}`, { method: 'PUT', json: body })
        : await api('/api/support/customers', { method: 'POST', json: body })
      toast.ok('Customer saved')
      setForm(null)
      load()
      void open(saved.id)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function optOut(restore) {
    try {
      await api(`/api/support/customers/${detail.id}/opt-out`, { method: 'POST', json: { restore } })
      toast.ok(restore ? 'Opt-out removed: record fresh consent before calling' : 'Customer opted out of calls')
      void open(detail.id)
      load()
    } catch (e) {
      toast.err(e)
    }
  }

  async function remove() {
    try {
      await api(`/api/support/customers/${detail.id}`, { method: 'DELETE' })
      toast.ok('Customer data deleted')
      setDetail(null)
      load()
    } catch (e) {
      toast.err(e)
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Customer support</div>
          <h1>Customers</h1>
          <p className="sub">
            Contact details, consent and preferences. Calls are only possible with recorded voice consent.
          </p>
        </div>
        <button
          className="btn primary"
          onClick={() => {
            setForm(blank())
            setDetail(null)
          }}
        >
          <Plus size={15} /> Add customer
        </button>
      </header>
      {error && !form && <div className="alert">{error}</div>}
      <div className="grid-2 case-grid">
        <section className="panel stack">
          <label className="search-row">
            <Search size={15} aria-hidden="true" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search name, phone, email or ID"
              aria-label="Search customers"
            />
          </label>
          {rows === null ? (
            <div className="skeleton" style={{ height: 120 }} />
          ) : rows.length === 0 ? (
            <div className="empty-state">
              <Users size={26} />
              <p>No customers yet. Add one, or let your connected systems create them through events.</p>
            </div>
          ) : (
            <ul className="case-list">
              {rows.map((c) => (
                <li key={c.id}>
                  <button onClick={() => void open(c.id)} className={detail?.id === c.id ? 'on' : ''}>
                    <UserRound size={16} />
                    <span>
                      <b>{c.name || c.email || 'Unnamed customer'}</b>
                      <small className="muted">
                        {c.phone || 'no phone'} · {c.language === 'hi' ? 'Hindi' : 'English'}
                      </small>
                    </span>
                    {c.opted_out_at ? (
                      <Chip tone="red">opted out</Chip>
                    ) : c.channels.includes('voice') ? (
                      <Chip tone="green">voice consent</Chip>
                    ) : (
                      <Chip>no call consent</Chip>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel stack">
          {form ? (
            <form className="stack" onSubmit={save}>
              <div className="panel-head">
                <h3>{form.id ? 'Edit customer' : 'New customer'}</h3>
                <button type="button" className="icon-btn" aria-label="Close" onClick={() => setForm(null)}>
                  <X size={16} />
                </button>
              </div>
              <div className="form-grid">
                <label className="field">
                  Name
                  <input
                    value={form.name}
                    maxLength={160}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                </label>
                <label className="field">
                  Phone
                  <input
                    value={form.phone}
                    placeholder="+91 98765 43210"
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  />
                </label>
                <label className="field">
                  Email
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                  />
                </label>
                <label className="field">
                  ID in your CRM / shop
                  <input value={form.external_id} onChange={(e) => setForm({ ...form, external_id: e.target.value })} />
                </label>
                <label className="field">
                  Preferred language
                  <select value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value })}>
                    <option value="en">English</option>
                    <option value="hi">Hindi</option>
                  </select>
                </label>
              </div>
              <fieldset className="consent-box">
                <legend>Consent and preferences</legend>
                <div className="row wrap">
                  {CHANNELS.map(([id, label]) => (
                    <label key={id} className="chip-check">
                      <input
                        type="checkbox"
                        checked={form.channels.includes(id)}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            channels: e.target.checked ? [...form.channels, id] : form.channels.filter((x) => x !== id),
                          })
                        }
                      />
                      {label}
                    </label>
                  ))}
                </div>
                <label className="field">
                  Where and how was consent given? (required for any channel)
                  <input
                    value={form.consent_source}
                    maxLength={200}
                    placeholder="e.g. Checkout form checkbox, 2026-11-01"
                    onChange={(e) => setForm({ ...form, consent_source: e.target.value })}
                  />
                </label>
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={form.recording_consent}
                    onChange={(e) => setForm({ ...form, recording_consent: e.target.checked })}
                  />
                  <span>Agreed to call recording</span>
                </label>
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={form.dnd}
                    onChange={(e) => setForm({ ...form, dnd: e.target.checked })}
                  />
                  <span>Number is registered on DND / NCPR (blocks calls)</span>
                </label>
              </fieldset>
              <label className="field">
                Notes
                <textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </label>
              {error && <div className="alert">{error}</div>}
              <button className="btn primary" disabled={busy}>
                {busy ? <Loader2 size={15} className="spin" /> : <Save size={15} />} Save customer
              </button>
            </form>
          ) : detail ? (
            <>
              <div className="panel-head">
                <h3>{detail.name || 'Customer'}</h3>
                <button
                  className="icon-btn"
                  aria-label="Edit customer"
                  onClick={() => setForm({ ...blank(), ...detail })}
                >
                  <Pencil size={15} />
                </button>
              </div>
              <p className="small" style={{ margin: 0 }}>
                {detail.phone || 'no phone'} · {detail.email || 'no email'}
                {detail.external_id && ` · ID ${detail.external_id}`}
              </p>
              <p className="small" style={{ margin: 0 }}>
                Consent: {detail.channels.length ? detail.channels.join(', ') : 'none'}
                {detail.consent_source && ` — ${detail.consent_source}`}
                {detail.consent_at && ` (${new Date(detail.consent_at).toLocaleDateString()})`}
                {detail.recording_consent ? ' · recording allowed' : ' · no recording'}
              </p>
              <div className={`result-line ${detail.call_eligibility.eligible ? 'ok' : 'bad'}`}>
                {detail.call_eligibility.eligible
                  ? 'Can be called now.'
                  : `Cannot be called now: ${detail.call_eligibility.reasons.join(' ')}`}
              </div>
              <div className="row wrap" style={{ gap: 6 }}>
                {detail.opted_out_at ? (
                  <button className="btn ghost sm" onClick={() => void optOut(true)}>
                    Remove opt-out (needs fresh consent)
                  </button>
                ) : (
                  <button className="btn ghost sm" onClick={() => void optOut(false)}>
                    <Ban size={14} /> Stop all calls (opt-out)
                  </button>
                )}
                {confirm === detail.id ? (
                  <>
                    <button className="btn danger sm" onClick={() => void remove()}>
                      Delete permanently
                    </button>
                    <button className="btn ghost sm" onClick={() => setConfirm('')}>
                      Keep
                    </button>
                  </>
                ) : (
                  <button className="btn ghost sm" onClick={() => setConfirm(detail.id)}>
                    <Trash2 size={14} /> Delete data
                  </button>
                )}
              </div>
              <h4 className="trace-h">Cases</h4>
              {detail.issues.length === 0 ? (
                <p className="muted small">No cases.</p>
              ) : (
                <ul className="small">
                  {detail.issues.map((i) => (
                    <li key={i.id}>
                      <button className="link-btn" onClick={() => openIssue(i.id)}>
                        #{i.number} {i.title}
                      </button>{' '}
                      <span className="muted">
                        {i.status.replace('_', ' ')} · {timeAgo(i.detected_at)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <p className="muted">Select a customer to see consent, call eligibility and cases.</p>
          )}
        </section>
      </div>
    </div>
  )
}

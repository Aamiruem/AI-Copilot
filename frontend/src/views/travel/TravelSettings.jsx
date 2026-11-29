import { KeyRound, Loader2, Save, ShieldCheck, Trash2, UserPlus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { CATEGORY, Modal } from './shared'

const LEVELS = [
  ['search_only', 'Search only', 'Search, compare and recommend. Nothing is ever booked.'],
  ['confirm', 'Confirm before payment', 'Every booking shows the final amount and waits for you to confirm it.'],
  [
    'preauthorized',
    'Preauthorized',
    'Within your limits, providers and categories; refundable only. Otherwise asks you.',
  ],
]
const PREFS = [
  ['home_city', 'Home city'],
  ['travel_class', 'Preferred class (e.g. 3A, economy)'],
  ['diet', 'Food preference / allergies'],
  ['hotel_needs', 'Hotel must-haves (Wi-Fi, AC, breakfast…)'],
  ['budget_style', 'Usual budget (budget / standard / premium)'],
]
const EMPTY = {
  label: '',
  title: 'mr',
  given_name: '',
  family_name: '',
  born_on: '',
  gender: 'm',
  email: '',
  phone_number: '',
}

/** Booking permission, spending limits, preferences and travellers. */
export function TravelSettings() {
  const [s, setS] = useState(null)
  const [travelers, setTravelers] = useState([])
  const [editing, setEditing] = useState(null)
  const [busy, setBusy] = useState(false)
  const loadT = () =>
    api('/api/travel/travelers')
      .then(setTravelers)
      .catch(() => {})
  useEffect(() => {
    api('/api/travel/settings')
      .then(setS)
      .catch((e) => toast.err(e))
    loadT()
  }, [])
  const save = async () => {
    setBusy(true)
    try {
      setS(await api('/api/travel/settings', { method: 'PUT', json: s }))
      toast.ok('Travel settings saved')
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  const toggle = (key, value) =>
    setS({ ...s, [key]: s[key].includes(value) ? s[key].filter((x) => x !== value) : [...s[key], value] })
  const openTraveler = async (t) => {
    if (!t) return setEditing({ ...EMPTY })
    try {
      const full = await api(`/api/travel/travelers/${t.id}`)
      setEditing({ id: t.id, label: full.label, ...EMPTY, ...full.details })
    } catch (e) {
      toast.err(e)
    }
  }
  return (
    <div className="page">
      <PageHeader id="travel-settings" />
      {s && (
        <section className="panel stack">
          <h3>
            <ShieldCheck size={15} /> Booking permission
          </h3>
          <div className="mode-cards" role="radiogroup" aria-label="Booking permission">
            {LEVELS.map(([id, label, text]) => (
              <button
                key={id}
                role="radio"
                aria-checked={s.permission === id}
                className={`mode-card${s.permission === id ? ' on' : ''}`}
                onClick={() => setS({ ...s, permission: id })}
              >
                <b>{label}</b>
                <small>{text}</small>
              </button>
            ))}
          </div>
          <div className="form-grid">
            <label className="field">
              Currency for limits
              <input
                maxLength={3}
                value={s.currency}
                onChange={(e) => setS({ ...s, currency: e.target.value.toUpperCase() })}
              />
            </label>
            <label className="field">
              Preauthorized limit per booking (0 = none)
              <input
                type="number"
                min={0}
                value={s.per_booking_limit}
                onChange={(e) => setS({ ...s, per_booking_limit: Number(e.target.value) })}
              />
            </label>
            <label className="field">
              Monthly limit (0 = no monthly cap)
              <input
                type="number"
                min={0}
                value={s.monthly_limit}
                onChange={(e) => setS({ ...s, monthly_limit: Number(e.target.value) })}
              />
            </label>
          </div>
          {s.permission === 'preauthorized' && (
            <>
              <div className="row wrap" style={{ gap: 6 }}>
                <span className="small">Preauthorized providers:</span>
                {[
                  ['duffel', 'Duffel flights'],
                  ['duffel_stays', 'Duffel Stays'],
                ].map(([id, label]) => (
                  <label key={id} className="chip-check">
                    <input
                      type="checkbox"
                      checked={s.preauthorized_providers.includes(id)}
                      onChange={() => toggle('preauthorized_providers', id)}
                    />
                    {label}
                  </label>
                ))}
              </div>
              <div className="row wrap" style={{ gap: 6 }}>
                <span className="small">Preauthorized categories:</span>
                {['flight', 'hotel'].map((c) => (
                  <label key={c} className="chip-check">
                    <input
                      type="checkbox"
                      checked={s.preauthorized_categories.includes(c)}
                      onChange={() => toggle('preauthorized_categories', c)}
                    />
                    {CATEGORY[c].label}
                  </label>
                ))}
              </div>
            </>
          )}
          <h4>Preferences (used to pre-fill searches and plans)</h4>
          <div className="form-grid">
            {PREFS.map(([k, label]) => (
              <label key={k} className="field">
                {label}
                <input
                  value={s.preferences[k] || ''}
                  onChange={(e) => setS({ ...s, preferences: { ...s.preferences, [k]: e.target.value } })}
                />
              </label>
            ))}
          </div>
          <p className="small muted">
            <KeyRound size={13} /> This app never asks for card numbers, CVV, banking passwords or OTPs. Duffel bookings
            are paid from your Duffel balance; everything else is paid on the provider's own site.
          </p>
          <button className="btn primary" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={save}>
            {busy ? <Loader2 size={15} className="spin" /> : <Save size={15} />} Save settings
          </button>
        </section>
      )}
      <section className="panel stack">
        <div className="panel-head">
          <h3>Travellers</h3>
          <button className="btn sm primary" onClick={() => openTraveler(null)}>
            <UserPlus size={14} /> Add traveller
          </button>
        </div>
        {travelers.length === 0 ? (
          <p className="muted">
            Add each traveller exactly as on their passport or government ID. Details are encrypted.
          </p>
        ) : (
          <ul className="plain stack" style={{ gap: 6 }}>
            {travelers.map((t) => (
              <li key={t.id} className="row" style={{ justifyContent: 'space-between' }}>
                <button className="linkish" onClick={() => openTraveler(t)}>
                  {t.label} — {t.name}
                </button>
                <span className="row" style={{ gap: 6 }}>
                  <span className={`chip tiny ${t.complete ? 'green' : 'amber'}`}>
                    {t.complete ? 'complete' : 'incomplete'}
                  </span>
                  <button
                    className="icon-btn"
                    aria-label={`Delete ${t.label}`}
                    onClick={() =>
                      api(`/api/travel/travelers/${t.id}`, { method: 'DELETE' })
                        .then(loadT)
                        .catch((e) => toast.err(e))
                    }
                  >
                    <Trash2 size={14} />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {editing && (
        <TravelerForm
          value={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            loadT()
          }}
        />
      )}
    </div>
  )
}

function TravelerForm({ value, onClose, onSaved }) {
  const [f, setF] = useState(value)
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const save = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      const body = { ...f }
      delete body.id
      await api(f.id ? `/api/travel/travelers/${f.id}` : '/api/travel/travelers', {
        method: f.id ? 'PUT' : 'POST',
        json: body,
      })
      toast.ok('Traveller saved')
      onSaved()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title={f.id ? 'Edit traveller' : 'Add traveller'} onClose={onClose}>
      <form className="form-grid" onSubmit={save}>
        <label className="field">
          Label (e.g. Me, Mother)
          <input value={f.label} onChange={set('label')} />
        </label>
        <label className="field">
          Title
          <select value={f.title} onChange={set('title')}>
            {['mr', 'ms', 'mrs', 'miss', 'dr'].map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label className="field">
          Given name(s) as on ID
          <input required value={f.given_name} onChange={set('given_name')} />
        </label>
        <label className="field">
          Family name as on ID
          <input required value={f.family_name} onChange={set('family_name')} />
        </label>
        <label className="field">
          Date of birth
          <input type="date" value={f.born_on} onChange={set('born_on')} />
        </label>
        <label className="field">
          Gender (as airlines require)
          <select value={f.gender} onChange={set('gender')}>
            <option value="m">m</option>
            <option value="f">f</option>
          </select>
        </label>
        <label className="field">
          Email
          <input type="email" value={f.email} onChange={set('email')} />
        </label>
        <label className="field">
          Phone (international, e.g. +919876543210)
          <input value={f.phone_number} onChange={set('phone_number')} />
        </label>
        <div className="row full" style={{ gap: 8 }}>
          <button className="btn primary" disabled={busy}>
            {busy && <Loader2 size={15} className="spin" />} Save
          </button>
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  )
}

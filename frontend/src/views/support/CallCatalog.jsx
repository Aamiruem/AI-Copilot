import { Loader2, Pencil, Plus, Save, Trash2, Upload, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { api, freshAccessToken, getApiBase } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Chip } from './shared'
import './sales.css'

const EMPTY = {
  name: '',
  category: '',
  location: '',
  price_min: '',
  price_max: '',
  currency: 'INR',
  price_note: '',
  availability: 'available',
  units_left: '',
  details: '',
  link: '',
  active: true,
}
const AVAIL_TONE = { available: 'green', limited: 'amber', sold_out: 'red' }
const AVAIL_LABEL = { available: 'Available', limited: 'Limited', sold_out: 'Sold out' }

/** "85 lakh", "1.2 crore", "950000" -> number (INR words are what people type in India). */
function parsePrice(v) {
  const s = String(v ?? '')
    .trim()
    .toLowerCase()
    .replace(/[,₹\s]/g, '')
  if (!s) return null
  const m = s.match(/^(\d+(?:\.\d+)?)(crore|cr|lakh|lac|l|k)?$/)
  if (!m) return NaN
  const mult = { crore: 1e7, cr: 1e7, lakh: 1e5, lac: 1e5, l: 1e5, k: 1e3 }[m[2]] || 1
  return Number(m[1]) * mult
}
function priceInput(n) {
  if (n == null) return ''
  if (n >= 1e7) return `${+(n / 1e7).toFixed(2)} crore`
  if (n >= 1e5) return `${+(n / 1e5).toFixed(2)} lakh`
  return String(n)
}

/** What the voice agent may quote: projects / properties / services with live price and availability. */
export function CallCatalog() {
  const [items, setItems] = useState(null)
  const [edit, setEdit] = useState(null) // item being edited (or EMPTY for a new one)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileRef = useRef(null)
  const load = useCallback(() => {
    api('/api/support/catalog')
      .then(setItems)
      .catch((e) => setError(e.message))
  }, [])
  useEffect(load, [load])

  async function save(e) {
    e.preventDefault()
    const min = parsePrice(edit.price_min)
    const max = parsePrice(edit.price_max)
    if (Number.isNaN(min) || Number.isNaN(max))
      return toast.err('Prices: use a number, or e.g. “85 lakh” / “1.2 crore”.')
    const body = {
      ...edit,
      price_min: min,
      price_max: max,
      units_left: edit.units_left === '' || edit.units_left == null ? null : Number(edit.units_left),
    }
    delete body.id
    for (const k of ['updated_at', 'price_text', 'availability_text']) delete body[k]
    setBusy(true)
    try {
      await api(edit.id ? `/api/support/catalog/${edit.id}` : '/api/support/catalog', {
        method: edit.id ? 'PUT' : 'POST',
        json: body,
      })
      toast.ok(edit.id ? 'Saved' : 'Added to the catalog')
      setEdit(null)
      load()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy(false)
    }
  }
  async function quick(item, patch) {
    try {
      const { id, updated_at, price_text, availability_text, ...rest } = item // eslint-disable-line no-unused-vars
      await api(`/api/support/catalog/${id}`, { method: 'PUT', json: { ...rest, ...patch } })
      load()
    } catch (err) {
      toast.err(err)
    }
  }
  async function remove(item) {
    if (!window.confirm(`Remove “${item.name}” from the catalog?`)) return
    try {
      await api(`/api/support/catalog/${item.id}`, { method: 'DELETE' })
      load()
    } catch (err) {
      toast.err(err)
    }
  }
  async function importCsv(file) {
    if (!file) return
    setBusy(true)
    try {
      const form = new FormData()
      form.append('file', file)
      const token = await freshAccessToken()
      const res = await fetch(`${getApiBase()}/api/support/catalog/import`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form,
      })
      const r = await res.json()
      if (!res.ok) throw new Error(r.detail || `Import failed (HTTP ${res.status})`)
      toast.ok(
        `Imported: ${r.added} added, ${r.updated} updated${r.errors.length ? `, ${r.errors.length} skipped` : ''}`,
      )
      if (r.errors.length) setError(r.errors.join(' · '))
      load()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  return (
    <div className="page">
      <PageHeader id="support-catalog" />
      {error && (
        <div className="alert" role="alert">
          {error}
        </div>
      )}
      <section className="panel stack">
        <div className="panel-head">
          <h3>Catalog ({items?.length ?? 0})</h3>
          <div className="row wrap" style={{ gap: 8 }}>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              hidden
              onChange={(e) => void importCsv(e.target.files?.[0])}
            />
            <button className="btn ghost sm" onClick={() => fileRef.current?.click()} disabled={busy}>
              <Upload size={14} /> Import CSV
            </button>
            <button className="btn primary sm" onClick={() => setEdit({ ...EMPTY })}>
              <Plus size={14} /> Add
            </button>
          </div>
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          CSV columns: name, category, location, price_min, price_max, currency, price_note, availability (available /
          limited / sold_out), units_left, details, link. Prices can be written as 85 lakh or 1.2 crore. Rows with an
          existing name update it.
        </p>

        {edit && (
          <form className="catalog-form stack" onSubmit={save}>
            <div className="form-grid">
              <label className="field">
                Name *
                <input
                  required
                  maxLength={160}
                  value={edit.name}
                  onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                  placeholder="Skyline Heights"
                />
              </label>
              <label className="field">
                Type / category
                <input
                  maxLength={60}
                  value={edit.category}
                  onChange={(e) => setEdit({ ...edit, category: e.target.value })}
                  placeholder="3BHK flat · cardiology · SUV · MBA"
                />
              </label>
              <label className="field">
                Location
                <input
                  maxLength={160}
                  value={edit.location}
                  onChange={(e) => setEdit({ ...edit, location: e.target.value })}
                  placeholder="Whitefield, Bengaluru"
                />
              </label>
              <label className="field">
                Price from
                <input
                  value={edit.price_min}
                  onChange={(e) => setEdit({ ...edit, price_min: e.target.value })}
                  placeholder="85 lakh"
                />
              </label>
              <label className="field">
                Price up to
                <input
                  value={edit.price_max}
                  onChange={(e) => setEdit({ ...edit, price_max: e.target.value })}
                  placeholder="1.2 crore"
                />
              </label>
              <label className="field">
                Price note
                <input
                  maxLength={160}
                  value={edit.price_note}
                  onChange={(e) => setEdit({ ...edit, price_note: e.target.value })}
                  placeholder="onwards · + GST · per night"
                />
              </label>
              <label className="field">
                Availability
                <select value={edit.availability} onChange={(e) => setEdit({ ...edit, availability: e.target.value })}>
                  {Object.entries(AVAIL_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Units / slots left
                <input
                  type="number"
                  min={0}
                  value={edit.units_left ?? ''}
                  onChange={(e) => setEdit({ ...edit, units_left: e.target.value })}
                />
              </label>
              <label className="field">
                Currency
                <input
                  maxLength={3}
                  value={edit.currency}
                  onChange={(e) => setEdit({ ...edit, currency: e.target.value.toUpperCase() })}
                />
              </label>
            </div>
            <label className="field">
              Details the agent may share (amenities, possession date, timings, eligibility…)
              <textarea
                rows={3}
                maxLength={3000}
                value={edit.details}
                onChange={(e) => setEdit({ ...edit, details: e.target.value })}
              />
            </label>
            <label className="field">
              Link (brochure, listing or booking page)
              <input
                type="url"
                maxLength={500}
                value={edit.link}
                onChange={(e) => setEdit({ ...edit, link: e.target.value })}
                placeholder="https://"
              />
            </label>
            <div className="row" style={{ gap: 8 }}>
              <button className="btn primary sm" disabled={busy}>
                {busy ? <Loader2 size={14} className="spin" /> : <Save size={14} />} Save
              </button>
              <button type="button" className="btn ghost sm" onClick={() => setEdit(null)}>
                <X size={14} /> Cancel
              </button>
            </div>
          </form>
        )}

        {!items ? (
          <div className="skeleton" style={{ height: 120 }} />
        ) : items.length === 0 ? (
          <p className="muted small">
            Nothing yet. Add your projects, properties, services or products so the agent can answer price and
            availability questions — it never quotes anything that isn't here.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Location</th>
                  <th>Price</th>
                  <th>Availability</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.id} className={i.active ? '' : 'muted'}>
                    <td>
                      <b>{i.name}</b>
                      {i.category && <small className="muted block">{i.category}</small>}
                    </td>
                    <td className="small">{i.location || '—'}</td>
                    <td className="small">{i.price_text}</td>
                    <td>
                      <select
                        value={i.availability}
                        aria-label={`Availability of ${i.name}`}
                        onChange={(e) => void quick(i, { availability: e.target.value })}
                      >
                        {Object.entries(AVAIL_LABEL).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                      <Chip tone={AVAIL_TONE[i.availability]}>{i.availability_text}</Chip>
                    </td>
                    <td>
                      <div className="row" style={{ gap: 4 }}>
                        <button
                          className="icon-btn"
                          aria-label={`Edit ${i.name}`}
                          onClick={() =>
                            setEdit({ ...i, price_min: priceInput(i.price_min), price_max: priceInput(i.price_max) })
                          }
                        >
                          <Pencil size={15} />
                        </button>
                        <button className="icon-btn" aria-label={`Remove ${i.name}`} onClick={() => void remove(i)}>
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}

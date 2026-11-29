import { Loader2, Plus, Save, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { CATEGORY, RankBadges, money } from './shared'

const COST = [
  ['base', 'Base'],
  ['taxes', 'Taxes'],
  ['service_fee', 'Service / platform fee'],
  ['booking_fee', 'Booking charge'],
  ['delivery', 'Delivery / packaging'],
  ['optional', 'Optional (bags, seat…)'],
  ['discount', 'Discount'],
]
const blank = (n) => ({
  id: `o${n}`,
  label: '',
  provider: '',
  currency: 'INR',
  quality: '',
  convenience: '',
  url: '',
  notes: '',
})
const finalOf = (o) =>
  Math.max(0, COST.slice(0, 6).reduce((s, [k]) => s + Number(o[k] || 0), 0) - Number(o.discount || 0))

/** Compare any options by the amount you actually pay, then see cheapest / best value / premium. */
export function TravelCompare() {
  const [list, setList] = useState([])
  const [edit, setEdit] = useState(null)
  const [busy, setBusy] = useState(false)
  const load = () =>
    api('/api/travel/comparisons')
      .then(setList)
      .catch((e) => toast.err(e))
  useEffect(() => {
    load()
  }, [])
  const start = () => setEdit({ title: '', category: 'food', options: [blank(1), blank(2)] })
  const setOpt = (i, patch) =>
    setEdit((e) => ({ ...e, options: e.options.map((o, j) => (j === i ? { ...o, ...patch } : o)) }))
  const save = async () => {
    setBusy(true)
    try {
      const body = {
        ...edit,
        options: edit.options.map((o) => ({
          ...o,
          ...Object.fromEntries(COST.map(([k]) => [k, Number(o[k] || 0)])),
          quality: o.quality === '' ? null : Number(o.quality),
          convenience: o.convenience === '' ? null : Number(o.convenience),
        })),
      }
      const saved = edit.id
        ? await api(`/api/travel/comparisons/${edit.id}`, { method: 'PUT', json: body })
        : await api('/api/travel/comparisons', { method: 'POST', json: body })
      toast.ok('Comparison saved')
      setEdit(null)
      await load()
      return saved
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  const remove = async (c) => {
    try {
      await api(`/api/travel/comparisons/${c.id}`, { method: 'DELETE' })
      load()
    } catch (e) {
      toast.err(e)
    }
  }
  return (
    <div className="page">
      <PageHeader id="travel-compare" />
      {!edit && (
        <button className="btn primary" style={{ alignSelf: 'flex-start' }} onClick={start}>
          <Plus size={15} /> New comparison
        </button>
      )}
      {edit && (
        <section className="panel stack">
          <div className="form-grid">
            <label className="field">
              What are you comparing?
              <input
                value={edit.title}
                placeholder="e.g. Dinner tonight, Pune → Goa bus"
                onChange={(e) => setEdit({ ...edit, title: e.target.value })}
              />
            </label>
            <label className="field">
              Category
              <select value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })}>
                {Object.entries(CATEGORY).map(([k, c]) => (
                  <option key={k} value={k}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="table-wrap">
            <table className="table compact compare-table">
              <thead>
                <tr>
                  <th>Option</th>
                  {COST.map(([, label]) => (
                    <th key={label}>{label}</th>
                  ))}
                  <th>Rating (0–5)</th>
                  <th>Final</th>
                  <th aria-label="Remove" />
                </tr>
              </thead>
              <tbody>
                {edit.options.map((o, i) => (
                  <tr key={o.id}>
                    <td>
                      <input
                        aria-label="Option name"
                        placeholder="Provider – item"
                        value={o.label}
                        onChange={(e) => setOpt(i, { label: e.target.value })}
                      />
                    </td>
                    {COST.map(([k, label]) => (
                      <td key={k}>
                        <input
                          aria-label={label}
                          type="number"
                          min={0}
                          step="0.01"
                          value={o[k] ?? ''}
                          onChange={(e) => setOpt(i, { [k]: e.target.value })}
                        />
                      </td>
                    ))}
                    <td>
                      <input
                        aria-label="Rating"
                        type="number"
                        min={0}
                        max={5}
                        step="0.1"
                        value={o.quality}
                        onChange={(e) => setOpt(i, { quality: e.target.value })}
                      />
                    </td>
                    <td>
                      <b>{money(finalOf(o), o.currency)}</b>
                    </td>
                    <td>
                      <button
                        className="icon-btn"
                        aria-label="Remove option"
                        onClick={() => setEdit({ ...edit, options: edit.options.filter((_, j) => j !== i) })}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small muted">
            Enter the numbers exactly as each provider shows them at checkout. Final = base + taxes + fees + delivery +
            optional − discount. Ratings are the provider's own star or review score.
          </p>
          <div className="row" style={{ gap: 8 }}>
            <button
              className="btn ghost"
              onClick={() => setEdit({ ...edit, options: [...edit.options, blank(edit.options.length + 1)] })}
            >
              <Plus size={15} /> Add option
            </button>
            <button className="btn primary" disabled={busy} onClick={save}>
              {busy ? <Loader2 size={15} className="spin" /> : <Save size={15} />} Save and rank
            </button>
            <button className="btn ghost" onClick={() => setEdit(null)}>
              Cancel
            </button>
          </div>
        </section>
      )}
      {list.map((c) => (
        <section key={c.id} className="panel stack">
          <div className="panel-head">
            <h3>
              {c.title} <span className="chip tiny">{CATEGORY[c.category]?.label}</span>
            </h3>
            <div className="row" style={{ gap: 6 }}>
              <button className="btn ghost sm" onClick={() => setEdit({ ...c })}>
                Edit
              </button>
              <button className="icon-btn" aria-label={`Delete ${c.title}`} onClick={() => remove(c)}>
                <Trash2 size={15} />
              </button>
            </div>
          </div>
          <ul className="offer-list">
            {[...c.options]
              .sort((a, b) => a.final - b.final)
              .map((o) => (
                <li key={o.id} className="offer">
                  <div className="offer-main">
                    <b>{o.label}</b>
                    <small className="muted">
                      {COST.filter(([k]) => o[k])
                        .map(([k, label]) => `${label} ${k === 'discount' ? '−' : ''}${money(o[k], o.currency)}`)
                        .join(' · ')}
                      {o.quality != null && ` · rating ${o.quality}/5`}
                    </small>
                  </div>
                  <div className="offer-side">
                    <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                      <RankBadges ranking={c.ranking} id={o.id} />
                    </div>
                    <b className="price">{money(o.final, o.currency)}</b>
                  </div>
                </li>
              ))}
          </ul>
          {c.ranking && (
            <ul className="plain small muted">
              {['cheapest', 'best_value', 'premium'].map((k) => (
                <li key={k}>
                  <b>{k.replace('_', ' ')}:</b> {c.ranking[k]?.reason}
                </li>
              ))}
              {c.ranking.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </section>
      ))}
      {!edit && list.length === 0 && (
        <div className="empty-state">
          <p>
            Compare food delivery, cabs, trains, buses or products by what you actually pay — not the advertised price.
          </p>
        </div>
      )}
    </div>
  )
}

import { Compass, Plane, Plus, Scale, Search, Trash2, Wallet } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { PageHero } from '../../components/Media'
import { api } from '../../lib/api'
import { IMAGES } from '../../lib/images'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import { BookingDetail } from './TravelBookings'
import { BookingStatus, CATEGORY, CategoryIcon, fmtDate, money } from './shared'

const PERMISSION = {
  search_only: 'Search only — nothing is ever booked',
  confirm: 'Confirm before payment — you approve the exact amount',
  preauthorized: 'Preauthorized — within your limits, providers and categories',
}

/** Personal travel & bookings dashboard. Every number here comes from real bookings and expenses. */
export function TravelOverview({ go }) {
  const [data, setData] = useState(null)
  const [exp, setExp] = useState(null)
  const [open, setOpen] = useState(null)
  const [form, setForm] = useState({ description: '', amount: '', category: 'food' })
  const load = useCallback(() => {
    api('/api/travel/overview')
      .then(setData)
      .catch((e) => toast.err(e))
    api('/api/travel/expenses?days=90')
      .then(setExp)
      .catch(() => {})
  }, [])
  useEffect(() => {
    load()
    return live.on('travel', load)
  }, [load])
  const addExpense = async (e) => {
    e.preventDefault()
    try {
      await api('/api/travel/expenses', {
        method: 'POST',
        json: { ...form, amount: Number(form.amount), currency: data?.settings.currency || 'INR' },
      })
      setForm({ description: '', amount: '', category: form.category })
      load()
    } catch (err) {
      toast.err(err)
    }
  }
  const removeExpense = async (id) => {
    try {
      await api(`/api/travel/expenses/${id}`, { method: 'DELETE' })
      load()
    } catch (err) {
      toast.err(err)
    }
  }
  const s = data?.by_status || {}
  const cur = data?.settings.currency || 'INR'
  const tiles = data
    ? [
        ['Confirmed', s.confirmed, 'green', 'confirmed'],
        ['Pending', (s.pending || 0) + (s.processing || 0) + (s.awaiting_approval || 0), 'violet', 'pending'],
        ['Verification required', s.verification_required, 'amber', 'verification_required'],
        ['Failed', s.failed, 'red', 'failed'],
        ['Refund pending', s.refund_pending, 'amber', 'refund_pending'],
        ['Refunded', s.refunded, 'cyan', 'refunded'],
        ['Spent this month', money(data.spent_this_month, cur), '', null],
      ]
    : []
  const totals = exp?.totals?.[cur]
  const maxCat = totals ? Math.max(1, ...Object.values(totals.by_category).map(Math.abs)) : 1
  return (
    <div className="page">
      <PageHero
        id="travel"
        image={IMAGES.travelDesk}
        eyebrow="Understand → search → compare → authorise → book → verify → track"
        title="Travel & bookings"
        sub="Flights, hotels, trains, cabs, metro, food and shopping in one place: real prices with every charge, bookings only with your approval, and a booking is CONFIRMED only when the provider confirms it."
      >
        <button className="btn primary" onClick={() => go('travel-search')}>
          <Search size={15} /> Search & book
        </button>
        <button className="btn" onClick={() => go('travel-compare')}>
          <Scale size={15} /> Compare prices
        </button>
        <button className="btn ghost" onClick={() => go('travel-destinations')}>
          <Compass size={15} /> Plan a trip
        </button>
      </PageHero>
      {data && (
        <div className="banner static">
          <Plane size={15} />
          <span>
            Booking permission: <b>{PERMISSION[data.settings.permission]}</b>. Flight booking:{' '}
            <b>
              {data.settings.duffel === 'off'
                ? 'not set up (add DUFFEL_ACCESS_TOKEN)'
                : data.settings.duffel === 'test'
                  ? 'Duffel test mode (not real tickets)'
                  : 'Duffel live'}
            </b>
            .
          </span>
          <button className="btn sm" onClick={() => go('travel-settings')}>
            Settings
          </button>
        </div>
      )}
      {!data ? (
        <div className="skeleton" style={{ height: 120 }} />
      ) : (
        <div className="kpi-grid">
          {tiles.map(([label, value, tone, status]) => (
            <button
              key={label}
              className={`kpi-tile kpi-btn tone-${tone || 'none'}`}
              onClick={() => go('travel-bookings', status)}
            >
              <small>{label}</small>
              <b>{value ?? 0}</b>
            </button>
          ))}
        </div>
      )}
      {data && (
        <div className="grid-2">
          <section className="panel stack">
            <div className="panel-head">
              <h3>Upcoming</h3>
              <button className="btn ghost sm" onClick={() => go('travel-bookings')}>
                All bookings
              </button>
            </div>
            {data.upcoming.length === 0 ? (
              <p className="muted">Nothing coming up.</p>
            ) : (
              <ul className="case-list">
                {data.upcoming.map((b) => (
                  <li key={b.id}>
                    <button onClick={() => setOpen(b.id)}>
                      <span className="cat-ico">
                        <CategoryIcon id={b.category} size={18} />
                      </span>
                      <span>
                        <b>{b.title}</b>
                        <small className="muted">
                          {fmtDate(b.start_at)} · {b.reference || 'no reference yet'}
                        </small>
                      </span>
                      <BookingStatus status={b.status} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {data.itineraries.length > 0 && (
              <>
                <h4>Trip plans</h4>
                <ul className="plain small">
                  {data.itineraries.map((t) => (
                    <li key={t.id}>
                      <button className="linkish" onClick={() => go('travel-destinations')}>
                        {t.title}
                      </button>{' '}
                      <span className="muted">
                        {t.start_date} → {t.end_date}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
          <section className="panel stack">
            <h3>
              <Wallet size={15} /> Expenses (last 90 days)
            </h3>
            {totals ? (
              <>
                <p>
                  Total: <b className="price">{money(totals.total, cur)}</b>
                </p>
                <ul className="bar-list">
                  {Object.entries(totals.by_category).map(([k, v]) => (
                    <li key={k}>
                      <span>{CATEGORY[k]?.label || k}</span>
                      <span className="bar">
                        <i style={{ width: `${(Math.abs(v) / maxCat) * 100}%` }} />
                      </span>
                      <span>{money(v, cur)}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="muted small">
                No expenses yet. Confirmed bookings are added automatically; refunds are subtracted.
              </p>
            )}
            <form className="row wrap" style={{ gap: 6 }} onSubmit={addExpense}>
              <select
                aria-label="Expense category"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
              >
                {Object.entries(CATEGORY).map(([k, c]) => (
                  <option key={k} value={k}>
                    {c.label}
                  </option>
                ))}
              </select>
              <input
                aria-label="Description"
                placeholder="Description"
                required
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
              <input
                aria-label="Amount"
                type="number"
                step="0.01"
                placeholder="Amount"
                required
                style={{ width: 120 }}
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
              />
              <button className="btn sm">
                <Plus size={14} /> Add
              </button>
            </form>
            {exp?.items?.length > 0 && (
              <ul className="plain small expense-list">
                {exp.items.slice(0, 8).map((x) => (
                  <li key={x.id}>
                    <span>
                      {fmtDate(x.spent_on, false)} · {x.description}
                    </span>
                    <span>
                      {money(x.amount, x.currency)}
                      {!x.booking_id && (
                        <button
                          className="icon-btn"
                          aria-label={`Delete ${x.description}`}
                          onClick={() => removeExpense(x.id)}
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
      {data && (
        <div className="grid-2">
          <section className="panel stack">
            <h3>Providers</h3>
            <ul className="plain provider-list">
              {data.providers.map((p) => (
                <li key={p.id}>
                  <span className="cat-ico">
                    <CategoryIcon id={p.category} />
                  </span>
                  <span>
                    <a href={p.url} target="_blank" rel="noreferrer">
                      {p.name}
                    </a>
                    <small className="muted">{p.region}</small>
                  </span>
                  <span className={`chip tiny ${p.kind === 'api' ? (p.status === 'off' ? 'amber' : 'green') : ''}`}>
                    {p.kind === 'api' ? (p.status === 'off' ? 'API not set up' : `API · ${p.status}`) : 'official link'}
                  </span>
                </li>
              ))}
            </ul>
            <p className="small muted">
              “Official link” providers have no public booking API for third-party apps: you book there (with your own
              login, OTP and CAPTCHA) and record the PNR or order ID here.
            </p>
          </section>
          <section className="panel stack">
            <h3>Activity</h3>
            {data.events.length === 0 ? (
              <p className="muted">
                Searches, approvals, bookings, verifications, cancellations and refunds appear here.
              </p>
            ) : (
              <ul className="timeline">
                {data.events.map((e) => (
                  <li key={e.id} className={e.level}>
                    {e.booking_id ? (
                      <button className="linkish" onClick={() => setOpen(e.booking_id)}>
                        <b>{e.event}</b>
                      </button>
                    ) : (
                      <b>{e.event}</b>
                    )}{' '}
                    {e.detail}
                    <small>{fmtDate(e.created_at)}</small>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
      {open && <BookingDetail id={open} onClose={() => setOpen(null)} onChanged={load} />}
    </div>
  )
}

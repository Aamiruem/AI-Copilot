import { AlertTriangle, CheckCircle2, Loader2, Luggage, Search, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { RecordBooking } from './TravelBookings'
import { CATEGORY, CategoryIcon, Modal, OfficialLinks, RankBadges, fmtDate, minutes, money } from './shared'

const TABS = ['flight', 'hotel', 'rail', 'cab', 'transit', 'food', 'restaurant', 'shopping']
const today = () => new Date(Date.now() + 86400000).toISOString().slice(0, 10)

/** Search every category; book through official APIs where they exist, official sites everywhere else. */
export function TravelSearch({ initialCategory, go }) {
  const [cat, setCat] = useState(initialCategory || 'flight')
  const [q, setQ] = useState({ date: today(), adults: 1, cabin: 'economy', rooms: 1 })
  const [busy, setBusy] = useState(false)
  const [res, setRes] = useState(null)
  const [booking, setBooking] = useState(null) // {kind, item}
  const [recording, setRecording] = useState(false)
  useEffect(() => {
    if (initialCategory) setCat(initialCategory)
  }, [initialCategory])
  useEffect(() => setRes(null), [cat])
  const set = (k) => (e) => setQ({ ...q, [k]: e.target.value })

  const run = async (e) => {
    e?.preventDefault()
    setBusy(true)
    try {
      setRes(await api('/api/travel/search', { method: 'POST', json: { category: cat, query: q } }))
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy(false)
    }
  }
  const field = (k, label, props = {}) => (
    <label className="field">
      {label}
      <input value={q[k] ?? ''} onChange={set(k)} {...props} />
    </label>
  )
  return (
    <div className="page">
      <PageHeader id="travel-search" />
      <div className="tabbar" role="tablist">
        {TABS.map((id) => (
          <button
            key={id}
            role="tab"
            aria-selected={cat === id}
            className={cat === id ? 'on' : ''}
            onClick={() => setCat(id)}
          >
            <CategoryIcon id={id} /> {CATEGORY[id].label}
          </button>
        ))}
      </div>
      <form className="panel stack" onSubmit={run}>
        <div className="form-grid search-grid">
          {cat === 'flight' && (
            <>
              {field('origin', 'From (airport code, e.g. DEL)', { required: true, maxLength: 3 })}
              {field('destination', 'To (e.g. BOM, BLR, DXB)', { required: true, maxLength: 3 })}
              {field('date', 'Departure', { type: 'date', required: true })}
              {field('return_date', 'Return (optional)', { type: 'date' })}
              {field('adults', 'Adults', { type: 'number', min: 1, max: 9 })}
              {field('children', 'Children', { type: 'number', min: 0, max: 9 })}
              <label className="field">
                Class
                <select value={q.cabin} onChange={set('cabin')}>
                  <option value="economy">Economy</option>
                  <option value="premium_economy">Premium economy</option>
                  <option value="business">Business</option>
                  <option value="first">First</option>
                </select>
              </label>
            </>
          )}
          {cat === 'hotel' && (
            <>
              {field('city', 'City or area', { required: true })}
              {field('check_in', 'Check-in', { type: 'date', required: true })}
              {field('check_out', 'Check-out', { type: 'date', required: true })}
              {field('adults', 'Guests', { type: 'number', min: 1, max: 9 })}
              {field('rooms', 'Rooms', { type: 'number', min: 1, max: 5 })}
            </>
          )}
          {cat === 'rail' && (
            <>
              {field('from', 'From station')}
              {field('to', 'To station')}
              {field('date', 'Journey date', { type: 'date' })}
            </>
          )}
          {(cat === 'cab' || cat === 'transit') && (
            <>
              {field('from', cat === 'cab' ? 'Pickup (address or place)' : 'From', { required: true })}
              {field('to', cat === 'cab' ? 'Drop' : 'To', { required: true })}
            </>
          )}
          {['food', 'restaurant', 'shopping'].includes(cat) &&
            field('query', cat === 'shopping' ? 'Product' : 'Dish, cuisine or restaurant', { required: true })}
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn primary" disabled={busy}>
            {busy ? <Loader2 size={15} className="spin" /> : <Search size={15} />} Search
          </button>
          <button type="button" className="btn ghost" onClick={() => setRecording(true)}>
            Record a booking made elsewhere
          </button>
        </div>
      </form>

      {res && (
        <section className="stack">
          {res.notes?.map((n) => (
            <div key={n} className="banner static">
              <AlertTriangle size={15} /> <span>{n}</span>
            </div>
          ))}
          <OfficialLinks links={res.links} />
          {res.ranking?.notes?.map((n) => (
            <p key={n} className="small muted">
              {n}
            </p>
          ))}
          {cat === 'flight' && <FlightResults res={res} onBook={(o) => setBooking({ kind: 'flight', item: o })} />}
          {cat === 'hotel' && <HotelResults res={res} onBook={(h) => setBooking({ kind: 'hotel', item: h })} />}
          {(cat === 'cab' || cat === 'transit') && res.route && (
            <section className="panel">
              <h3>Road distance and time</h3>
              <div className="kpi-grid">
                <div className="kpi-tile">
                  <small>Distance</small>
                  <b>{res.route.distance_km} km</b>
                </div>
                <div className="kpi-tile">
                  <small>Driving time (no traffic)</small>
                  <b>{minutes(res.route.duration_min)}</b>
                </div>
              </div>
              <p className="small muted">
                From {res.from?.name} to {res.to?.name}. Routing © OpenStreetMap contributors, OSRM.
              </p>
            </section>
          )}
        </section>
      )}
      {booking && (
        <BookFlow
          kind={booking.kind}
          item={booking.item}
          searchId={res?.id}
          onClose={() => setBooking(null)}
          onDone={() => {
            setBooking(null)
            go('travel-bookings')
          }}
        />
      )}
      {recording && (
        <RecordBooking category={cat} onClose={() => setRecording(false)} onSaved={() => go('travel-bookings')} />
      )}
    </div>
  )
}

function FlightResults({ res, onBook }) {
  const [sort, setSort] = useState('price')
  const list = [...(res.results || [])].sort((a, b) =>
    sort === 'price' ? a.total - b.total : (a.duration_min || 1e9) - (b.duration_min || 1e9),
  )
  if (!list.length) return null
  return (
    <section className="panel stack">
      <div className="panel-head">
        <h3>
          {list.length} flights · checked {fmtDate(res.checked_at)}
        </h3>
        <div className="seg" role="group" aria-label="Sort">
          <button className={sort === 'price' ? 'on' : ''} onClick={() => setSort('price')}>
            Price
          </button>
          <button className={sort === 'time' ? 'on' : ''} onClick={() => setSort('time')}>
            Duration
          </button>
        </div>
      </div>
      <ul className="offer-list">
        {list.map((o) => (
          <li key={o.id} className="offer">
            <div className="offer-main">
              <b>{o.airline}</b>
              {o.slices.map((s, i) => (
                <div key={i} className="slice">
                  <span className="big">
                    {s.segments[0]?.departing_at?.slice(11, 16)} {s.origin} →{' '}
                    {s.segments.at(-1)?.arriving_at?.slice(11, 16)} {s.destination}
                  </span>
                  <small className="muted">
                    {minutes(s.duration_min)} · {s.stops ? `${s.stops} stop(s)` : 'non-stop'} ·{' '}
                    {s.segments.map((g) => g.flight).join(', ')}
                  </small>
                </div>
              ))}
              <small className="muted">
                <Luggage size={13} /> {o.baggage.length ? o.baggage.join(', ') : 'No checked bag included'} ·{' '}
                {o.refundable == null
                  ? 'refund rules not given'
                  : o.refundable
                    ? `refundable${o.refund_penalty ? ` (penalty ${money(o.refund_penalty, o.currency)})` : ''}`
                    : 'non-refundable'}
              </small>
            </div>
            <div className="offer-side">
              <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                <RankBadges ranking={res.ranking} id={o.id} />
              </div>
              <b className="price">{money(o.total, o.currency)}</b>
              <small className="muted">
                fare {money(o.base, o.currency)} + taxes {money(o.taxes, o.currency)}
              </small>
              <button className="btn primary sm" onClick={() => onBook(o)}>
                Select
              </button>
            </div>
          </li>
        ))}
      </ul>
      {res.ranking && (
        <ul className="plain small muted">
          {['cheapest', 'best_value', 'premium', 'fastest'].map(
            (k) =>
              res.ranking[k] && (
                <li key={k}>
                  <b>{k.replace('_', ' ')}:</b> {res.ranking[k].reason}
                </li>
              ),
          )}
        </ul>
      )}
    </section>
  )
}

function HotelResults({ res, onBook }) {
  const [rates, setRates] = useState({})
  const loadRates = async (h) => {
    setRates((r) => ({ ...r, [h.id]: 'loading' }))
    try {
      const out = await api('/api/travel/hotel-rates', { method: 'POST', json: { result_id: h.id } })
      setRates((r) => ({ ...r, [h.id]: out }))
    } catch (e) {
      toast.err(e)
      setRates((r) => ({ ...r, [h.id]: null }))
    }
  }
  if (!res.results?.length) return null
  return (
    <section className="panel stack">
      <h3>
        {res.results.length} properties · {res.nights} night(s)
      </h3>
      <ul className="offer-list">
        {res.results.map((h) => (
          <li key={h.id} className="offer column">
            <div className="row" style={{ justifyContent: 'space-between', width: '100%' }}>
              <div className="offer-main">
                <b>{h.name}</b>
                <small className="muted">
                  {h.stars ? `${h.stars}★ · ` : ''}
                  {h.review_score ? `guest score ${h.review_score}/10 · ` : ''}
                  {h.address}
                </small>
                {h.amenities?.length > 0 && <small className="muted">{h.amenities.join(' · ')}</small>}
              </div>
              <div className="offer-side">
                <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                  <RankBadges ranking={res.ranking} id={h.id} />
                </div>
                <b className="price">from {money(h.total, h.currency)}</b>
                <small className="muted">total for the stay</small>
                <button className="btn sm" onClick={() => loadRates(h)} disabled={rates[h.id] === 'loading'}>
                  {rates[h.id] === 'loading' && <Loader2 size={14} className="spin" />} See rooms
                </button>
              </div>
            </div>
            {rates[h.id] && rates[h.id] !== 'loading' && (
              <table className="table compact">
                <tbody>
                  {rates[h.id].rates.map((r) => (
                    <tr key={r.id}>
                      <td>{r.room}</td>
                      <td>{r.board}</td>
                      <td>{r.refundable ? 'free cancellation window' : 'non-refundable'}</td>
                      <td>
                        {money(r.total, r.currency)}{' '}
                        <small className="muted">incl. taxes {money(r.taxes, r.currency)}</small>
                      </td>
                      <td>
                        <button className="btn sm primary" onClick={() => onBook({ ...r, hotel: h })}>
                          Select
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Choose travellers -> provider re-checks the price -> you confirm the exact amount -> book -> verify. */
function BookFlow({ kind, item, searchId, onClose, onDone }) {
  const [travelers, setTravelers] = useState(null)
  const [chosen, setChosen] = useState([])
  const [booking, setBooking] = useState(null)
  const [busy, setBusy] = useState('')
  const [agree, setAgree] = useState(false)
  useEffect(() => {
    api('/api/travel/travelers')
      .then(setTravelers)
      .catch((e) => toast.err(e))
  }, [])
  const prepare = async () => {
    setBusy('prepare')
    try {
      const b = await api('/api/travel/bookings/prepare', {
        method: 'POST',
        json:
          kind === 'flight'
            ? { search_id: searchId, offer_id: item.id, traveler_ids: chosen }
            : { search_id: searchId, rate_id: item.id, hotel_name: item.hotel?.name, traveler_ids: chosen },
      })
      setBooking(b)
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const book = async () => {
    setBusy('book')
    try {
      const b = await api(`/api/travel/bookings/${booking.id}/book`, {
        method: 'POST',
        json: { confirmed: true, expected_total: booking.amount },
      })
      setBooking(b)
      if (b.status === 'confirmed') toast.ok(`Confirmed — reference ${b.reference}`)
      else toast.err(`Status: ${b.status_label}`)
    } catch (e) {
      toast.err(e)
      // the price may have changed: reload the booking so the new amount is shown for confirmation
      api(`/api/travel/bookings/${booking.id}`)
        .then(setBooking)
        .catch(() => {})
      setAgree(false)
    } finally {
      setBusy('')
    }
  }
  return (
    <Modal
      title={kind === 'flight' ? `Book ${item.airline}` : `Book ${item.hotel?.name} — ${item.room}`}
      onClose={onClose}
    >
      {!booking ? (
        <div className="stack">
          <p className="small">Choose who is travelling (details must match their passport or ID).</p>
          {travelers === null ? (
            <div className="skeleton" style={{ height: 60 }} />
          ) : travelers.length === 0 ? (
            <p className="muted">No travellers saved yet: add them in Travel settings first.</p>
          ) : (
            <div className="row wrap" style={{ gap: 6 }}>
              {travelers.map((t) => (
                <label key={t.id} className="chip-check">
                  <input
                    type="checkbox"
                    checked={chosen.includes(t.id)}
                    onChange={(e) => setChosen((c) => (e.target.checked ? [...c, t.id] : c.filter((x) => x !== t.id)))}
                  />
                  {t.label} ({t.name}){!t.complete && ' — incomplete'}
                </label>
              ))}
            </div>
          )}
          <button className="btn primary" disabled={!chosen.length || !!busy} onClick={prepare}>
            {busy === 'prepare' && <Loader2 size={15} className="spin" />} Check live price
          </button>
        </div>
      ) : booking.status === 'awaiting_approval' || booking.status === 'failed' ? (
        <div className="stack">
          {booking.details?.test_mode && (
            <div className="banner static">
              <AlertTriangle size={15} /> <span>Test mode: this is not a real ticket.</span>
            </div>
          )}
          <dl className="kv">
            <dt>Booking</dt>
            <dd>{booking.title}</dd>
            <dt>Provider</dt>
            <dd>{booking.provider_name}</dd>
            {booking.start_at && (
              <>
                <dt>Date</dt>
                <dd>{fmtDate(booking.start_at)}</dd>
              </>
            )}
            <dt>Final amount</dt>
            <dd>
              <b className="price">{money(booking.amount, booking.currency)}</b> (re-checked with the provider just now)
            </dd>
            {booking.breakdown?.taxes != null && (
              <>
                <dt>Includes taxes</dt>
                <dd>{money(booking.breakdown.taxes, booking.currency)}</dd>
              </>
            )}
            {booking.details?.offer?.refundable === false && (
              <>
                <dt>Refund</dt>
                <dd className="warn-text">Non-refundable</dd>
              </>
            )}
          </dl>
          {booking.error && <div className="alert">{booking.error}</div>}
          <label className="chip-check">
            <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />I confirm the
            travellers, dates and the final amount of {money(booking.amount, booking.currency)}.
          </label>
          <button className="btn primary" disabled={!agree || !!busy} onClick={book}>
            {busy === 'book' ? <Loader2 size={15} className="spin" /> : <ShieldCheck size={15} />} Confirm and book
          </button>
          <p className="small muted">
            Paid from the provider account balance. No card details are entered or stored in this app.
          </p>
        </div>
      ) : (
        <div className="stack">
          <p>
            <CheckCircle2 size={16} /> <b>{booking.status_label}</b>
          </p>
          {booking.reference && (
            <p>
              Reference / PNR: <code>{booking.reference}</code>
            </p>
          )}
          <p className="small">{booking.verification?.detail}</p>
          {booking.verification?.limitation && <p className="small muted">{booking.verification.limitation}</p>}
          <button className="btn primary" onClick={onDone}>
            Open bookings
          </button>
        </div>
      )}
    </Modal>
  )
}

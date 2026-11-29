import { Ban, ExternalLink, Loader2, Plus, RefreshCw, Search, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { api } from '../../lib/api'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import { BookingStatus, CATEGORY, CategoryIcon, Modal, fmtDate, money } from './shared'

const FILTERS = [
  ['', 'All'],
  ['confirmed', 'Confirmed'],
  ['pending,processing,awaiting_approval', 'Pending'],
  ['verification_required', 'Verify'],
  ['failed', 'Failed'],
  ['cancelled,refund_pending,refunded', 'Cancelled & refunds'],
]
const PROVIDER_OPTIONS = {
  rail: ['irctc'],
  flight: ['google_flights', 'other'],
  hotel: ['booking_com', 'other'],
  cab: ['uber', 'ola', 'rapido', 'other'],
  transit: ['dmrc', 'bmrcl', 'mumbai_metro', 'other'],
  food: ['swiggy', 'zomato', 'other'],
  restaurant: ['zomato', 'other'],
  shopping: ['amazon_in', 'flipkart', 'myntra', 'other'],
  other: ['other'],
}

/** Booking, payment, cancellation and refund history. */
export function TravelBookings({ initialStatus }) {
  const [status, setStatus] = useState(initialStatus || '')
  const [q, setQ] = useState('')
  const [list, setList] = useState(null)
  const [open, setOpen] = useState(null)
  const [recording, setRecording] = useState(false)
  const load = useCallback(() => {
    const p = new URLSearchParams()
    if (status) p.set('status', status)
    if (q.trim()) p.set('q', q.trim())
    api(`/api/travel/bookings?${p}`)
      .then(setList)
      .catch((e) => toast.err(e))
  }, [status, q])
  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0)
    return () => clearTimeout(t)
  }, [load, q])
  useEffect(() => live.on('travel', load), [load])
  return (
    <div className="page">
      <PageHeader id="travel-bookings" />
      <div className="tabbar" role="tablist">
        {FILTERS.map(([id, label]) => (
          <button
            key={id || 'all'}
            role="tab"
            aria-selected={status === id}
            className={status === id ? 'on' : ''}
            onClick={() => setStatus(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="row wrap toolbar" style={{ gap: 8 }}>
        <label className="search-input">
          <Search size={15} />
          <input
            aria-label="Search bookings"
            placeholder="Search title, PNR or order ID"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <button className="btn primary" onClick={() => setRecording(true)}>
          <Plus size={15} /> Record a booking
        </button>
      </div>
      {!list ? (
        <div className="skeleton" style={{ height: 160 }} />
      ) : list.length === 0 ? (
        <div className="empty-state">
          <p>No bookings yet. Search and book, or record a booking you made on IRCTC, Swiggy, Amazon and others.</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Booking</th>
                <th>Status</th>
                <th>Reference</th>
                <th>Date</th>
                <th>Amount</th>
                <th>Payment</th>
              </tr>
            </thead>
            <tbody>
              {list.map((b) => (
                <tr key={b.id}>
                  <td>
                    <button className="post-cell" onClick={() => setOpen(b.id)}>
                      <span className="cat-ico">
                        <CategoryIcon id={b.category} size={18} />
                      </span>
                      <span>
                        <b>{b.title}</b>
                        <small className="muted">
                          {b.provider_name} · {b.source === 'api' ? 'booked here' : 'recorded'}
                        </small>
                      </span>
                    </button>
                  </td>
                  <td>
                    <BookingStatus status={b.status} />
                  </td>
                  <td>
                    <code>{b.reference || '—'}</code>
                  </td>
                  <td>
                    <small>{fmtDate(b.start_at)}</small>
                  </td>
                  <td>
                    {money(b.amount, b.currency)}
                    {b.refund_amount > 0 && (
                      <small className="muted"> · refund {money(b.refund_amount, b.currency)}</small>
                    )}
                  </td>
                  <td>
                    <small>{b.payment_status.replace('_', ' ')}</small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <BookingDetail id={open} onClose={() => setOpen(null)} onChanged={load} />}
      {recording && (
        <RecordBooking
          onClose={() => setRecording(false)}
          onSaved={() => {
            setRecording(false)
            load()
          }}
        />
      )}
    </div>
  )
}

export function BookingDetail({ id, onClose, onChanged }) {
  const [b, setB] = useState(null)
  const [busy, setBusy] = useState('')
  const [quote, setQuote] = useState(null)
  const [refund, setRefund] = useState({ status: 'pending', amount: '' })
  const load = useCallback(
    () =>
      api(`/api/travel/bookings/${id}`)
        .then(setB)
        .catch((e) => toast.err(e)),
    [id],
  )
  useEffect(() => {
    load()
  }, [load])
  const call = async (name, path, json, done) => {
    setBusy(name)
    try {
      const out = await api(`/api/travel/bookings/${id}/${path}`, { method: 'POST', json: json || {} })
      if (name === 'quote') setQuote(out)
      else toast.ok(done || 'Done')
      onChanged?.()
      await load()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  if (!b)
    return (
      <Modal title="Booking" onClose={onClose}>
        <div className="skeleton" style={{ height: 160 }} />
      </Modal>
    )
  const v = b.verification || {}
  const spin = (n) => (busy === n ? <Loader2 size={14} className="spin" /> : null)
  return (
    <Modal title={b.title} onClose={onClose} wide>
      <div className="post-detail">
        <div className="stack">
          <div className="row wrap" style={{ gap: 8 }}>
            <BookingStatus status={b.status} />
            <span className="chip tiny">{CATEGORY[b.category]?.label}</span>
            <span className="chip tiny">
              {b.source === 'api' ? 'Booked through the provider API' : 'Recorded by you'}
            </span>
          </div>
          <dl className="kv">
            <dt>Provider</dt>
            <dd>{b.provider_name}</dd>
            <dt>Reference / PNR</dt>
            <dd>
              <code>{b.reference || '—'}</code>
            </dd>
            {b.provider_booking_id && (
              <>
                <dt>Provider booking ID</dt>
                <dd>
                  <code>{b.provider_booking_id}</code>
                </dd>
              </>
            )}
            <dt>Date</dt>
            <dd>
              {fmtDate(b.start_at)}
              {b.end_at && ` → ${fmtDate(b.end_at)}`}
            </dd>
            <dt>Final amount</dt>
            <dd>{money(b.amount, b.currency)}</dd>
            {Object.entries(b.breakdown || {})
              .filter(([k, val]) => val && k !== 'total')
              .map(([k, val]) => (
                <span key={k} style={{ display: 'contents' }}>
                  <dt className="muted">· {k.replace('_', ' ')}</dt>
                  <dd>
                    {k === 'discount' ? '−' : ''}
                    {money(val, b.currency)}
                  </dd>
                </span>
              ))}
            <dt>Payment</dt>
            <dd>{b.payment_status.replace('_', ' ')}</dd>
            {b.refund_status && (
              <>
                <dt>Refund</dt>
                <dd>
                  {b.refund_status} · {money(b.refund_amount, b.currency)}
                </dd>
              </>
            )}
            {b.details?.berth_status && (
              <>
                <dt>Berth status</dt>
                <dd>{b.details.berth_status}</dd>
              </>
            )}
            {b.travelers?.length > 0 && (
              <>
                <dt>Travellers</dt>
                <dd>{b.travelers.map((t) => t.name).join(', ')}</dd>
              </>
            )}
            <dt>Approved by</dt>
            <dd>{b.approved_by || '—'}</dd>
          </dl>
          {b.error && <div className="alert">{b.error}</div>}
          {b.details?.offer?.slices && (
            <section className="panel tight">
              <h3>Itinerary</h3>
              {b.details.offer.slices.map((s, i) =>
                s.segments.map((g, j) => (
                  <p key={`${i}-${j}`} className="small">
                    {g.flight} · {g.from} {g.departing_at?.replace('T', ' ').slice(0, 16)} → {g.to}{' '}
                    {g.arriving_at?.replace('T', ' ').slice(0, 16)} · {g.cabin}
                  </p>
                )),
              )}
              <p className="small muted">Baggage: {b.details.offer.baggage?.join(', ') || 'none included'}</p>
            </section>
          )}
        </div>
        <aside className="stack">
          <section className={`panel tight verify-${v.status || 'none'}`}>
            <h3>Verification</h3>
            <BookingStatus status={b.status} />
            {v.method && (
              <p className="small">
                <b>Method:</b> {v.method}
              </p>
            )}
            {v.detail && <p className="small">{v.detail}</p>}
            {v.limitation && <p className="small muted">{v.limitation}</p>}
            {v.checked_at && <p className="small muted">Checked {fmtDate(v.checked_at)}</p>}
            {b.source === 'api' && b.provider_booking_id && (
              <button
                className="btn sm"
                disabled={!!busy}
                onClick={() => call('verify', 'verify', {}, 'Checked with the provider')}
              >
                {spin('verify') || <RefreshCw size={14} />} Check with provider
              </button>
            )}
            {b.source === 'manual' &&
              b.status !== 'confirmed' &&
              !['cancelled', 'refunded', 'refund_pending'].includes(b.status) && (
                <div className="stack" style={{ gap: 6 }}>
                  {b.category === 'rail' && (
                    <label className="field">
                      Berth status now (as on IRCTC / NTES)
                      <select
                        defaultValue={b.details?.berth_status}
                        onChange={(e) =>
                          call('berth', 'update', { berth_status: e.target.value }, 'Berth status updated')
                        }
                      >
                        {['CNF', 'RAC', 'WL', 'RLWL', 'PQWL', 'TQWL'].map((s) => (
                          <option key={s}>{s}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  <button
                    className="btn sm primary"
                    disabled={!!busy}
                    onClick={() => call('confirm', 'update', { provider_confirmation: true }, 'Confirmation recorded')}
                  >
                    I have the provider's confirmation
                  </button>
                </div>
              )}
          </section>
          {b.source === 'api' && b.category === 'flight' && b.status === 'confirmed' && (
            <section className="panel tight">
              <h3>
                <Ban size={15} /> Cancel
              </h3>
              {!quote ? (
                <button className="btn sm" disabled={!!busy} onClick={() => call('quote', 'cancel-quote')}>
                  {spin('quote')} Get refund quote
                </button>
              ) : (
                <>
                  <p className="small">
                    Refund: <b>{money(quote.refund_amount, quote.refund_currency)}</b> to {quote.refund_to}
                  </p>
                  <button
                    className="btn sm danger"
                    disabled={!!busy}
                    onClick={() => call('cancel', 'cancel', { confirm_refund: quote.refund_amount }, 'Cancelled')}
                  >
                    {spin('cancel')} Cancel booking for this refund
                  </button>
                </>
              )}
            </section>
          )}
          {b.source === 'api' && b.category === 'hotel' && b.status === 'confirmed' && (
            <button
              className="btn sm danger"
              disabled={!!busy}
              onClick={() => call('cancel', 'cancel', {}, 'Cancellation sent')}
            >
              {spin('cancel')} Cancel stay
            </button>
          )}
          {b.source === 'manual' && ['confirmed', 'pending', 'cancelled', 'refund_pending'].includes(b.status) && (
            <section className="panel tight">
              <h3>
                <Undo2 size={15} /> Cancellation / refund
              </h3>
              <p className="small muted">Cancel on the provider's site, then record the refund it shows.</p>
              <div className="row wrap" style={{ gap: 6 }}>
                <select
                  aria-label="Refund status"
                  value={refund.status}
                  onChange={(e) => setRefund({ ...refund, status: e.target.value })}
                >
                  <option value="pending">Refund pending</option>
                  <option value="refunded">Refunded</option>
                </select>
                <input
                  aria-label="Refund amount"
                  type="number"
                  min={0}
                  placeholder="Amount"
                  value={refund.amount}
                  onChange={(e) => setRefund({ ...refund, amount: e.target.value })}
                />
                <button
                  className="btn sm"
                  disabled={!!busy || refund.amount === ''}
                  onClick={() =>
                    call(
                      'refund',
                      'refund',
                      { status: refund.status, amount: Number(refund.amount) },
                      'Refund recorded',
                    )
                  }
                >
                  Save
                </button>
              </div>
              {b.status === 'pending' && (
                <button
                  className="btn sm ghost"
                  onClick={() => call('cancelled', 'update', { status: 'cancelled' }, 'Marked cancelled')}
                >
                  Mark cancelled (no refund)
                </button>
              )}
            </section>
          )}
          {b.events?.length > 0 && (
            <section className="panel tight">
              <h3>History</h3>
              <ul className="timeline">
                {b.events.map((e, i) => (
                  <li key={i} className={e.level}>
                    <b>{e.event}</b> {e.detail}
                    <small>{fmtDate(e.created_at)}</small>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </Modal>
  )
}

/** Record a booking made on the provider's own site/app so it is tracked with everything else. */
export function RecordBooking({ category = 'rail', onClose, onSaved }) {
  const [f, setF] = useState({
    category: ['flight', 'hotel', 'cab', 'transit', 'food', 'restaurant', 'shopping', 'rail'].includes(category)
      ? category
      : 'rail',
    provider: '',
    title: '',
    reference: '',
    currency: 'INR',
    start_at: '',
    berth_status: 'CNF',
    provider_confirmation: false,
    base: '',
    taxes: '',
    service_fee: '',
    booking_fee: '',
    delivery: '',
    optional: '',
    discount: '',
  })
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const providers = PROVIDER_OPTIONS[f.category] || ['other']
  const total =
    ['base', 'taxes', 'service_fee', 'booking_fee', 'delivery', 'optional'].reduce((n, k) => n + Number(f[k] || 0), 0) -
    Number(f.discount || 0)
  const save = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      await api('/api/travel/bookings/record', {
        method: 'POST',
        json: {
          category: f.category,
          provider: f.provider || providers[0],
          title: f.title,
          reference: f.reference,
          currency: f.currency,
          start_at: f.start_at ? new Date(f.start_at).toISOString() : null,
          provider_confirmation: f.provider_confirmation,
          breakdown: Object.fromEntries(
            ['base', 'taxes', 'service_fee', 'booking_fee', 'delivery', 'optional', 'discount'].map((k) => [
              k,
              Number(f[k] || 0),
            ]),
          ),
          details: f.category === 'rail' ? { berth_status: f.berth_status } : {},
        },
      })
      toast.ok('Booking recorded')
      onSaved?.()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title="Record a booking made elsewhere" onClose={onClose}>
      <form className="form-grid" onSubmit={save}>
        <label className="field">
          Category
          <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value, provider: '' })}>
            {Object.entries(CATEGORY).map(([k, c]) => (
              <option key={k} value={k}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Provider
          <select value={f.provider || providers[0]} onChange={set('provider')}>
            {providers.map((p) => (
              <option key={p} value={p}>
                {p.replace('_', ' ')}
              </option>
            ))}
          </select>
        </label>
        <label className="field full">
          What (e.g. "12951 Rajdhani NDLS→BCT", "Dinner order", "Running shoes")
          <input value={f.title} onChange={set('title')} />
        </label>
        <label className="field">
          {f.category === 'rail' ? 'PNR' : 'Booking / order ID'}
          <input required value={f.reference} onChange={set('reference')} />
        </label>
        <label className="field">
          Date and time
          <input type="datetime-local" value={f.start_at} onChange={set('start_at')} />
        </label>
        {f.category === 'rail' && (
          <label className="field">
            Berth status on the ticket
            <select value={f.berth_status} onChange={set('berth_status')}>
              {['CNF', 'RAC', 'WL', 'RLWL', 'PQWL', 'TQWL'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        )}
        <fieldset className="full cost-fields">
          <legend>Charges (final cost = base + taxes + fees + delivery + optional − discount)</legend>
          {[
            ['base', 'Base price'],
            ['taxes', 'Taxes'],
            ['service_fee', 'Service / platform fee'],
            ['booking_fee', 'Booking charge'],
            ['delivery', 'Delivery / packaging'],
            ['optional', 'Optional extras'],
            ['discount', 'Discount'],
          ].map(([k, label]) => (
            <label key={k} className="field">
              {label}
              <input type="number" min={0} step="0.01" value={f[k]} onChange={set(k)} />
            </label>
          ))}
          <p className="full">
            Final: <b>{money(total, f.currency)}</b>
          </p>
        </fieldset>
        <label className="chip-check full">
          <input type="checkbox" checked={f.provider_confirmation} onChange={set('provider_confirmation')} />I have the
          provider's confirmation (email, SMS or in-app)
          {f.category === 'rail' && ' — only CNF tickets count as confirmed'}
        </label>
        <div className="row full" style={{ gap: 8 }}>
          <button className="btn primary" disabled={busy}>
            {busy && <Loader2 size={15} className="spin" />} Save
          </button>
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <a
            className="btn ghost"
            href="https://www.irctc.co.in/nget/train-search"
            target="_blank"
            rel="noreferrer"
            hidden={f.category !== 'rail'}
          >
            IRCTC <ExternalLink size={13} />
          </a>
        </div>
      </form>
    </Modal>
  )
}

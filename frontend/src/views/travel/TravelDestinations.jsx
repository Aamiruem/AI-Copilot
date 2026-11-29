import {
  AlertTriangle,
  CalendarRange,
  Compass,
  ExternalLink,
  Globe2,
  Loader2,
  MapPinned,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { fmtDate, minutes, money } from './shared'

const TIERS = ['budget', 'standard', 'premium']
const COST_INPUTS = [
  ['transport', 'Return transport (total)'],
  ['hotel_per_night', 'Hotel per night'],
  ['food_per_person_day', 'Food per person per day'],
  ['attractions_per_person', 'Attractions per person'],
  ['local_per_day', 'Local travel per day'],
  ['other', 'Other'],
]

/** Destination research from official/open sources, AI discovery, and day-by-day itineraries with budgets. */
export function TravelDestinations() {
  const [place, setPlace] = useState('')
  const [info, setInfo] = useState(null)
  const [busy, setBusy] = useState('')
  const [disc, setDisc] = useState({ budget: '', days: '', month: '', interests: '', region: '', party: '' })
  const [ideas, setIdeas] = useState(null)
  const [trips, setTrips] = useState([])
  const [trip, setTrip] = useState({
    destination: '',
    origin: '',
    start_date: '',
    end_date: '',
    travelers: 2,
    interests: '',
    costs: {},
  })
  const [openTrip, setOpenTrip] = useState(null)
  const loadTrips = () =>
    api('/api/travel/itineraries')
      .then(setTrips)
      .catch(() => {})
  useEffect(() => {
    loadTrips()
  }, [])
  const research = async (p = place) => {
    if (!p) return
    setBusy('research')
    setPlace(p)
    try {
      setInfo(await api('/api/travel/destinations/research', { method: 'POST', json: { place: p } }))
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const discover = async (e) => {
    e.preventDefault()
    setBusy('discover')
    try {
      setIdeas(await api('/api/travel/destinations/discover', { method: 'POST', json: disc }))
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy('')
    }
  }
  const plan = async (e) => {
    e.preventDefault()
    setBusy('plan')
    try {
      const costs = Object.fromEntries(
        TIERS.map((t) => [t, Object.fromEntries(COST_INPUTS.map(([k]) => [k, Number(trip.costs?.[t]?.[k] || 0)]))]),
      )
      const it = await api('/api/travel/itineraries', {
        method: 'POST',
        json: { ...trip, travelers: Number(trip.travelers), costs },
      })
      toast.ok('Itinerary ready')
      setOpenTrip(it)
      loadTrips()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy('')
    }
  }
  const setCost = (tier, k, v) =>
    setTrip((t) => ({ ...t, costs: { ...t.costs, [tier]: { ...(t.costs[tier] || {}), [k]: v } } }))
  return (
    <div className="page">
      <PageHeader id="travel-destinations" />
      <div className="grid-2">
        <section className="panel stack">
          <h3>
            <MapPinned size={15} /> Research a place
          </h3>
          <form
            className="row wrap"
            style={{ gap: 8 }}
            onSubmit={(e) => {
              e.preventDefault()
              research()
            }}
          >
            <input
              aria-label="Place"
              placeholder="e.g. Manali, Kerala, Japan, Paris"
              value={place}
              onChange={(e) => setPlace(e.target.value)}
              style={{ flex: 1 }}
            />
            <button className="btn primary" disabled={busy === 'research'}>
              {busy === 'research' ? <Loader2 size={15} className="spin" /> : <Globe2 size={15} />} Research
            </button>
          </form>
          {info && <DestinationInfo info={info} />}
        </section>
        <section className="panel stack">
          <h3>
            <Sparkles size={15} /> Where should I go?
          </h3>
          <form className="form-grid" onSubmit={discover}>
            {[
              ['budget', 'Budget per person (e.g. ₹40,000)'],
              ['days', 'Days'],
              ['month', 'Month'],
              ['region', 'Region (India, Southeast Asia, Europe…)'],
              ['interests', 'Interests (beaches, hills, history, food…)'],
              ['party', 'Who (solo, couple, family with kids…)'],
            ].map(([k, label]) => (
              <label key={k} className="field">
                {label}
                <input value={disc[k]} onChange={(e) => setDisc({ ...disc, [k]: e.target.value })} />
              </label>
            ))}
            <button className="btn primary full" style={{ justifySelf: 'start' }} disabled={busy === 'discover'}>
              {busy === 'discover' ? <Loader2 size={15} className="spin" /> : <Compass size={15} />} Suggest
              destinations
            </button>
          </form>
          {ideas && (
            <>
              <p className="small muted">{ideas.note}</p>
              <ul className="idea-list">
                {ideas.destinations.map((d) => (
                  <li key={d.name}>
                    <div>
                      <b>
                        {d.name}, {d.country}
                      </b>
                      <small>{d.why}</small>
                      <small className="muted">
                        Best: {d.best_season} · cost {d.cost_level} · family {d.family} · solo {d.solo}
                      </small>
                      {d.watch_out && <small className="warn-text">Watch out: {d.watch_out}</small>}
                    </div>
                    <button className="btn sm" onClick={() => research(`${d.name}, ${d.country}`)}>
                      Research
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>

      <section className="panel stack">
        <h3>
          <CalendarRange size={15} /> Plan a trip
        </h3>
        <form className="stack" onSubmit={plan}>
          <div className="form-grid search-grid">
            {[
              ['destination', 'Destination', 'text', true],
              ['origin', 'Starting from', 'text', false],
              ['start_date', 'Start', 'date', true],
              ['end_date', 'End', 'date', true],
              ['travelers', 'Travellers', 'number', true],
              ['interests', 'Interests', 'text', false],
            ].map(([k, label, type, req]) => (
              <label key={k} className="field">
                {label}
                <input
                  type={type}
                  required={req}
                  value={trip[k]}
                  onChange={(e) => setTrip({ ...trip, [k]: e.target.value })}
                />
              </label>
            ))}
          </div>
          <details>
            <summary className="small">
              Budget inputs (your own figures — used for budget / standard / premium totals)
            </summary>
            <div className="table-wrap">
              <table className="table compact">
                <thead>
                  <tr>
                    <th>Item</th>
                    {TIERS.map((t) => (
                      <th key={t}>{t}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {COST_INPUTS.map(([k, label]) => (
                    <tr key={k}>
                      <td>{label}</td>
                      {TIERS.map((t) => (
                        <td key={t}>
                          <input
                            aria-label={`${t} ${label}`}
                            type="number"
                            min={0}
                            value={trip.costs?.[t]?.[k] || ''}
                            onChange={(e) => setCost(t, k, e.target.value)}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          <button className="btn primary" style={{ alignSelf: 'flex-start' }} disabled={busy === 'plan'}>
            {busy === 'plan' && <Loader2 size={15} className="spin" />} Build itinerary
          </button>
        </form>
        {trips.length > 0 && (
          <ul className="plain stack" style={{ gap: 6 }}>
            {trips.map((t) => (
              <li key={t.id} className="row" style={{ justifyContent: 'space-between' }}>
                <button className="linkish" onClick={() => setOpenTrip(t)}>
                  {t.title} · {t.start_date} → {t.end_date} · {t.travelers} traveller(s)
                </button>
                <button
                  className="icon-btn"
                  aria-label={`Delete ${t.title}`}
                  onClick={() => api(`/api/travel/itineraries/${t.id}`, { method: 'DELETE' }).then(loadTrips)}
                >
                  <Trash2 size={14} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {openTrip && <Itinerary it={openTrip} onClose={() => setOpenTrip(null)} />}
    </div>
  )
}

function DestinationInfo({ info }) {
  const c = info.country
  const a = info.advice
  return (
    <div className="stack dest-info">
      <p className="small">
        <b>{info.location?.name}</b>
      </p>
      {info.guide?.extract && (
        <p>
          {info.guide.extract}{' '}
          <a href={info.guide.url} target="_blank" rel="noreferrer">
            Wikivoyage guide ↗
          </a>
        </p>
      )}
      {c && (
        <dl className="kv small">
          <dt>Country</dt>
          <dd>
            {c.flag && <img src={c.flag} alt="" className="flag" />} {c.name} ({c.region}
            {c.subregion ? `, ${c.subregion}` : ''})
          </dd>
          <dt>Capital</dt>
          <dd>{c.capital}</dd>
          <dt>Currency</dt>
          <dd>{c.currencies.join(', ')}</dd>
          <dt>Languages</dt>
          <dd>{c.languages.join(', ')}</dd>
          <dt>Drives on</dt>
          <dd>{c.drives_on || '—'}</dd>
        </dl>
      )}
      {info.weather && <pre className="weather-box">{info.weather}</pre>}
      {a && (
        <div className="panel tight">
          <h3>Official travel advice</h3>
          <p className="small">{a.summary}</p>
          <p className="small muted">
            {a.source} · updated {fmtDate(a.updated, false)}
          </p>
          <a className="btn sm ghost" href={a.url} target="_blank" rel="noreferrer">
            Read the full advice <ExternalLink size={13} />
          </a>
        </div>
      )}
      <div className="panel tight">
        <h3>Visa and entry</h3>
        <p className="small">
          <AlertTriangle size={13} /> {info.visa_note}
        </p>
        <ul className="plain small">
          {info.visa_links.map((v) => (
            <li key={v.url}>
              <a href={v.url} target="_blank" rel="noreferrer">
                {v.name} ↗
              </a>
            </li>
          ))}
        </ul>
      </div>
      {info.errors?.length > 0 && <p className="small muted">Unavailable right now: {info.errors.join('; ')}</p>}
    </div>
  )
}

function Itinerary({ it, onClose }) {
  const p = it.plan
  const cur = p.currency || 'INR'
  return (
    <div className="modal-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label={it.title}>
        <div className="modal-head">
          <h2>{it.title}</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="modal-body stack">
          <p className="small muted">
            {it.origin && `${it.origin} → `}
            {it.destination} · {it.start_date} → {it.end_date} · {it.travelers} traveller(s) ·{' '}
            {p.generated_by === 'ai'
              ? 'day plan written by AI — check opening hours and prices yourself'
              : 'blank plan to fill in'}
          </p>
          {p.road && (
            <p className="small">
              By road: {p.road.distance_km} km, about {minutes(p.road.duration_min)} driving.
            </p>
          )}
          <div className="kpi-grid">
            {TIERS.map((t) => (
              <div key={t} className="kpi-tile">
                <small>{t} plan</small>
                <b>{money(p.costs?.[t]?.total || 0, cur)}</b>
                <small className="muted">
                  {Object.entries(p.costs?.[t]?.lines || {})
                    .filter(([, v]) => v)
                    .map(([k, v]) => `${k.replace('_', ' ')} ${money(v, cur)}`)
                    .join(' · ') || 'add budget inputs to calculate'}
                </small>
              </div>
            ))}
          </div>
          <ol className="day-list">
            {(p.days || []).map((d) => (
              <li key={d.day}>
                <b>
                  Day {d.day}: {d.title}
                </b>
                {['morning', 'afternoon', 'evening', 'food', 'local_transport'].map(
                  (k) =>
                    d[k] && (
                      <p key={k} className="small">
                        <span className="muted">{k.replace('_', ' ')}:</span> {d[k]}
                      </p>
                    ),
                )}
              </li>
            ))}
          </ol>
          {p.tips?.length > 0 && (
            <ul className="small">
              {p.tips.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          )}
          <ul className="small muted">
            {p.emergency?.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}

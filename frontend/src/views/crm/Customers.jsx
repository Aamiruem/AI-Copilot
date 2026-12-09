// Customer 360: profile, WhatsApp consent, the unified timeline (messages, calls, tickets, leads, deals, tasks,
// appointments) and explainable recommendations with accept / dismiss (which measures their precision).
import { Check, RefreshCw, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Chip, Empty, money, when } from './shared'

const TYPE_TONE = {
  message: 'blue',
  call: 'cyan',
  ticket: 'amber',
  lead: 'violet',
  deal: 'green',
  task: '',
  appointment: 'cyan',
}

function Profile({ id, open }) {
  const [p, setP] = useState(null)
  const [source, setSource] = useState('')
  const load = useCallback(
    () =>
      api(`/api/crm/customers/${id}`)
        .then(setP)
        .catch((e) => toast.err(e.message)),
    [id],
  )
  useEffect(() => {
    void load()
  }, [load])

  const consent = async (whatsapp) => {
    try {
      await api(`/api/crm/customers/${id}/consent`, { method: 'PUT', json: { whatsapp, source } })
      toast.ok(whatsapp ? 'WhatsApp opt-in recorded.' : 'WhatsApp opt-in withdrawn.')
      setSource('')
      void load()
    } catch (e) {
      toast.err(e.message)
    }
  }
  const refresh = async () => {
    try {
      await api(`/api/crm/customers/${id}/recommendations`, { method: 'POST' })
      void load()
    } catch (e) {
      toast.err(e.message)
    }
  }
  const decide = async (rid, accepted) => {
    try {
      await api(`/api/crm/recommendations/${rid}`, { method: 'POST', json: { accepted } })
      void load()
    } catch (e) {
      toast.err(e.message)
    }
  }

  if (!p) return <p className="crm-empty">Loading customer…</p>
  const c = p.customer
  const optedIn = c.channels.includes('whatsapp')
  return (
    <div className="crm-stack">
      <section className="crm-card">
        <h3>{c.name || c.phone_masked}</h3>
        <p className="crm-sub">
          {c.phone_masked} {c.email && `· ${c.email}`} · language {c.language}
        </p>
        <div className="crm-row">
          <Chip tone={optedIn ? 'green' : ''}>{optedIn ? 'WhatsApp opt-in' : 'No WhatsApp opt-in'}</Chip>
          {c.opted_out_at && <Chip tone="red">Opted out {when(c.opted_out_at)}</Chip>}
          <Chip>{p.open_tickets} open ticket(s)</Chip>
          <Chip tone="green">Won {money(p.lifetime_won)}</Chip>
          {p.conversations[0] && (
            <button className="btn sm ghost" onClick={() => open('inbox', { conversation: p.conversations[0] })}>
              Open conversation
            </button>
          )}
        </div>
        {optedIn ? (
          <p className="crm-sub">
            Consent: {c.consent_source} ({when(c.consent_at)}){' '}
            <button className="crm-linkbtn" onClick={() => void consent(false)}>
              Withdraw
            </button>
          </p>
        ) : (
          <div className="crm-row">
            <label className="sr-only" htmlFor="crm-consent-src">
              Where did the customer opt in?
            </label>
            <input
              id="crm-consent-src"
              placeholder="Where they opted in (e.g. web form 12 Dec)"
              value={source}
              onChange={(e) => setSource(e.target.value)}
            />
            <button className="btn sm" disabled={!source.trim()} onClick={() => void consent(true)}>
              Record WhatsApp opt-in
            </button>
          </div>
        )}
      </section>

      <section className="crm-card" aria-labelledby="crm-recs">
        <div className="crm-row crm-between">
          <h3 id="crm-recs">Recommendations</h3>
          <button className="btn sm ghost" onClick={() => void refresh()}>
            <RefreshCw size={14} aria-hidden="true" /> Recompute
          </button>
        </div>
        <p className="crm-note">
          Strength is how closely it matches what the customer asked about, not a purchase probability.
        </p>
        {p.recommendations.length === 0 && (
          <Empty>None yet. Recompute after the customer has asked about something.</Empty>
        )}
        <ul className="crm-list">
          {p.recommendations.map((r) => (
            <li key={r.id}>
              <div>
                <Chip tone={r.kind === 'product' ? 'violet' : r.kind === 'timing' ? 'cyan' : 'amber'}>{r.kind}</Chip>{' '}
                <strong>{r.item}</strong> <span className="crm-sub">({Math.round(r.strength * 100)}%)</span>
                <div className="crm-sub">{r.reason}</div>
              </div>
              {r.status === 'open' ? (
                <div className="crm-row">
                  <button className="btn sm" aria-label={`Accept ${r.item}`} onClick={() => void decide(r.id, true)}>
                    <Check size={14} aria-hidden="true" />
                  </button>
                  <button
                    className="btn sm ghost"
                    aria-label={`Dismiss ${r.item}`}
                    onClick={() => void decide(r.id, false)}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </div>
              ) : (
                <Chip tone={r.status === 'accepted' ? 'green' : ''}>{r.status}</Chip>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="crm-card" aria-labelledby="crm-timeline">
        <h3 id="crm-timeline">Timeline</h3>
        {p.timeline.length === 0 && <Empty>No activity yet.</Empty>}
        <ol className="crm-timeline">
          {p.timeline.map((e, i) => (
            <li key={`${e.type}-${e.ref}-${i}`}>
              <span className="crm-sub">{when(e.at)}</span>
              <Chip tone={TYPE_TONE[e.type]}>{e.type}</Chip>
              <div>
                <strong>{e.title}</strong>
                {e.detail && <div className="crm-sub">{e.detail}</div>}
              </div>
              {e.status && <span className="crm-sub">{e.status}</span>}
            </li>
          ))}
        </ol>
      </section>
    </div>
  )
}

export function Customers({ initial, open }) {
  const [q, setQ] = useState('')
  const [rows, setRows] = useState(null)
  const [active, setActive] = useState(initial || null)
  useEffect(() => {
    const p = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''
    api(`/api/crm/customers${p}`)
      .then(setRows)
      .catch((e) => toast.err(e.message))
  }, [q])

  return (
    <div className="crm-inbox">
      <aside className="crm-convs" aria-label="Customers">
        <label className="sr-only" htmlFor="crm-cust-q">
          Search customers
        </label>
        <input id="crm-cust-q" placeholder="Search customers" value={q} onChange={(e) => setQ(e.target.value)} />
        {rows?.length === 0 && <Empty>No customers yet.</Empty>}
        <ul>
          {rows?.map((c) => (
            <li key={c.id}>
              <button className={`crm-conv${active === c.id ? ' active' : ''}`} onClick={() => setActive(c.id)}>
                <strong>{c.name || c.phone_masked}</strong>
                <span className="crm-sub">{c.phone_masked}</span>
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <section className="crm-thread-wrap">
        {active ? <Profile key={active} id={active} open={open} /> : <Empty>Select a customer.</Empty>}
      </section>
    </div>
  )
}

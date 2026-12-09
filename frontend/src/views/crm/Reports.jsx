// Reports for a date range (every number counted from stored records; "—" when there is no data) and CSV / Excel
// exports with the same range. Phone numbers are masked in exports; spreadsheet formulas are neutralised.
import { Download, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api, download } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Metric, money } from './shared'

const KINDS = ['leads', 'customers', 'deals', 'tickets', 'tasks', 'appointments', 'messages']
const pct = (v) => (v === null || v === undefined ? null : `${Math.round(v * 100)}%`)
const day = (offset) => {
  const d = new Date(Date.now() + offset * 86400000)
  return d.toISOString().slice(0, 10)
}

function Bars({ rows }) {
  const max = Math.max(1, ...rows.map((r) => r.messages))
  return (
    <div className="crm-bars" role="img" aria-label="Incoming messages per day">
      {rows.map((r) => (
        <div key={r.day} className="crm-bars-col" title={`${r.day}: ${r.messages} message(s), ${r.leads} lead(s)`}>
          <span style={{ height: `${(r.messages / max) * 100}%` }} />
        </div>
      ))}
    </div>
  )
}

export function Reports() {
  const [range, setRange] = useState({ since: day(-29), until: day(0) })
  const [r, setR] = useState(null)
  const [kind, setKind] = useState('leads')
  const [format, setFormat] = useState('xlsx')
  const params = useCallback(() => {
    const p = new URLSearchParams()
    if (range.since) p.set('since', new Date(`${range.since}T00:00:00`).toISOString())
    if (range.until) p.set('until', new Date(`${range.until}T23:59:59`).toISOString())
    return p
  }, [range])
  const load = useCallback(
    () =>
      api(`/api/crm/reports?${params()}`)
        .then(setR)
        .catch((e) => toast.err(e.message)),
    [params],
  )
  useEffect(() => {
    void load()
  }, [load])
  const exportFile = async () => {
    const p = params()
    p.set('kind', kind)
    p.set('format', format)
    try {
      await download(`/api/crm/export?${p}`, `crm-${kind}.${format}`)
      toast.ok('Export downloaded.')
    } catch (e) {
      toast.err(e.message)
    }
  }
  return (
    <div className="crm-stack">
      <section className="crm-card crm-row crm-between" aria-label="Date range and export">
        <div className="crm-row">
          <label>
            From{' '}
            <input type="date" value={range.since} onChange={(e) => setRange({ ...range, since: e.target.value })} />
          </label>
          <label>
            To <input type="date" value={range.until} onChange={(e) => setRange({ ...range, until: e.target.value })} />
          </label>
          <button className="btn sm ghost" onClick={() => void load()} aria-label="Refresh report">
            <RefreshCw size={14} aria-hidden="true" />
          </button>
        </div>
        <div className="crm-row">
          <label className="sr-only" htmlFor="crm-exp-kind">
            What to export
          </label>
          <select id="crm-exp-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            {KINDS.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <label className="sr-only" htmlFor="crm-exp-fmt">
            Format
          </label>
          <select id="crm-exp-fmt" value={format} onChange={(e) => setFormat(e.target.value)}>
            <option value="xlsx">Excel</option>
            <option value="csv">CSV</option>
          </select>
          <button className="btn sm primary" onClick={() => void exportFile()}>
            <Download size={14} aria-hidden="true" /> Export
          </button>
        </div>
      </section>
      {!r && <p className="crm-empty">Loading report…</p>}
      {r && (
        <>
          <p className="crm-card">{r.summary}</p>
          <section className="crm-card" aria-labelledby="crm-r-msg">
            <h3 id="crm-r-msg">Messages and AI</h3>
            <Bars rows={r.daily} />
            <div className="crm-metrics">
              <Metric label="Incoming" value={r.messages.incoming} />
              <Metric label="Conversations" value={r.messages.conversations} />
              <Metric label="Failed sends" value={r.messages.failed} />
              <Metric label="Voice notes" value={r.messages.voice_notes} />
              <Metric label="AI auto-sent" value={r.ai.auto_sent} />
              <Metric label="Draft approval" value={pct(r.ai.approval_rate)} />
              <Metric label="Handover rate" value={pct(r.ai.handover_rate)} hint={r.ai.handover_note} />
            </div>
          </section>
          <div className="crm-grid2">
            <section className="crm-card" aria-labelledby="crm-r-sales">
              <h3 id="crm-r-sales">Sales</h3>
              <div className="crm-metrics">
                <Metric label="Leads" value={r.leads.created} />
                <Metric label="Conversion" value={pct(r.leads.conversion_rate)} />
                <Metric label="Won" value={r.deals.won} />
                <Metric label="Lost" value={r.deals.lost} />
                <Metric label="Win rate" value={pct(r.deals.win_rate)} />
                {r.deals.revenue.map((x) => (
                  <Metric key={x.currency} label={`Revenue (${x.currency})`} value={money(x.value, x.currency)} />
                ))}
              </div>
              {r.deals.top_lost_reasons.length > 0 && (
                <p className="crm-sub">
                  Lost because: {r.deals.top_lost_reasons.map((x) => `${x.reason} (${x.count})`).join(', ')}
                </p>
              )}
            </section>
            <section className="crm-card" aria-labelledby="crm-r-support">
              <h3 id="crm-r-support">Support, calls and automation</h3>
              <div className="crm-metrics">
                <Metric label="Tickets opened" value={r.tickets.opened} />
                <Metric label="Resolved" value={r.tickets.resolved} />
                <Metric label="SLA met" value={pct(r.tickets.sla_met_rate)} />
                <Metric label="CSAT" value={r.tickets.csat_average} hint={`${r.tickets.csat_responses} response(s)`} />
                <Metric label="Calls" value={r.calls.total} />
                <Metric label="Missed" value={r.calls.missed} />
                <Metric label="Appointments" value={r.appointments.booked} />
                <Metric label="Automation success" value={pct(r.automations.success_rate)} />
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  )
}

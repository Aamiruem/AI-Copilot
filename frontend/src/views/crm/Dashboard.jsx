// CRM dashboard: every number is counted from stored records; "—" means not enough data yet (never estimated).
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { Chip, Metric, money } from './shared'

function pct(v) {
  return v === null || v === undefined ? null : `${Math.round(v * 100)}%`
}

export function Dashboard({ open }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  const load = useCallback(
    () =>
      api('/api/crm/overview')
        .then((d) => {
          setData(d)
          setError('')
        })
        .catch((e) => setError(e.message)),
    [],
  )
  useEffect(() => {
    void load()
  }, [load])

  if (error) return <div className="alert">{error}</div>
  if (!data) return <p className="crm-empty">Loading CRM dashboard…</p>
  const { inbox, ai, leads, pipeline, tickets, tasks, recommendations, whatsapp, automation } = data
  const calls = data.calls_7d
  const conv = data.conversion_30d
  return (
    <div className="crm-stack">
      {automation.paused && (
        <div className="alert" role="status">
          Automatic replies, automation rules and campaigns are paused.{' '}
          <button className="crm-linkbtn" onClick={() => open('settings')}>
            Resume in Settings
          </button>
        </div>
      )}
      <div className={`crm-banner ${whatsapp.mode}`}>
        <div>
          <strong>WhatsApp: {whatsapp.mode === 'live' ? 'connected' : 'sandbox'}</strong>
          <span>{whatsapp.detail}</span>
        </div>
        <button className="btn sm ghost" onClick={() => void load()} aria-label="Refresh dashboard">
          <RefreshCw size={14} aria-hidden="true" /> Refresh
        </button>
      </div>

      <section className="crm-card" aria-labelledby="crm-d-inbox">
        <h3 id="crm-d-inbox">Inbox</h3>
        <div className="crm-metrics">
          <Metric label="Waiting for our reply" value={inbox.awaiting_reply} />
          <Metric label="AI drafts to review" value={inbox.drafts} />
          <Metric label="Handled by a person" value={inbox.with_person} />
          <Metric label="Incoming (24 h)" value={inbox.incoming_24h} />
          <Metric
            label="Median first response (7 d)"
            value={
              inbox.median_first_response_minutes_7d === null ? null : `${inbox.median_first_response_minutes_7d} min`
            }
          />
        </div>
        {inbox.drafts > 0 && (
          <button className="btn sm primary" onClick={() => open('inbox')}>
            Review {inbox.drafts} draft{inbox.drafts === 1 ? '' : 's'}
          </button>
        )}
      </section>

      <section className="crm-card" aria-labelledby="crm-d-ai">
        <h3 id="crm-d-ai">AI assistant (last 7 days)</h3>
        <div className="crm-metrics">
          <Metric label="Sent automatically" value={ai.auto_sent_7d} />
          <Metric label="Drafts approved" value={ai.drafts_approved_7d} />
          <Metric label="Edited before sending" value={ai.drafts_edited_7d} />
          <Metric label="Drafts discarded" value={ai.drafts_discarded_7d} />
          <Metric label="Approval rate" value={pct(ai.approval_rate_7d)} hint="Approved ÷ (approved + discarded)" />
        </div>
      </section>

      <div className="crm-grid2">
        <section className="crm-card" aria-labelledby="crm-d-leads">
          <h3 id="crm-d-leads">Leads</h3>
          <div className="crm-metrics">
            <Metric label="Total" value={leads.total} />
            <Metric label="New (24 h)" value={leads.new_24h} />
            <Metric label="Hot" value={leads.by_temperature.hot || 0} />
          </div>
          <div className="crm-chips">
            {Object.entries(leads.by_source).map(([k, v]) => (
              <Chip key={k}>
                {k}: {v}
              </Chip>
            ))}
          </div>
        </section>
        <section className="crm-card" aria-labelledby="crm-d-pipe">
          <h3 id="crm-d-pipe">Pipeline</h3>
          {pipeline.currencies.length === 0 && <p className="crm-empty">No deals yet.</p>}
          {pipeline.currencies.map((c) => (
            <div className="crm-metrics" key={c.currency}>
              <Metric label={`Open (${c.open_deals})`} value={money(c.open_pipeline, c.currency)} />
              <Metric label="Weighted forecast" value={money(c.weighted, c.currency)} hint={pipeline.method} />
              <Metric label="Won this month" value={money(c.won_this_month, c.currency)} />
              <Metric label="Win rate (month)" value={pct(c.win_rate_this_month)} />
            </div>
          ))}
          <p className="crm-note">{pipeline.method}</p>
        </section>
      </div>

      <div className="crm-grid2">
        <section className="crm-card" aria-labelledby="crm-d-conv">
          <h3 id="crm-d-conv">Conversion and calls</h3>
          <div className="crm-metrics">
            <Metric label="Leads (30 d)" value={conv.leads} />
            <Metric label="Converted" value={conv.converted} />
            <Metric label="Conversion rate" value={pct(conv.rate)} hint="Won leads ÷ leads created in 30 days" />
            <Metric label="Calls (7 d)" value={calls.total} />
            <Metric label="Missed calls" value={calls.missed} />
            <Metric label="Answer rate" value={pct(calls.answer_rate)} />
          </div>
        </section>
        <section className="crm-card" aria-labelledby="crm-d-auto">
          <h3 id="crm-d-auto">Automations (7 days)</h3>
          <div className="crm-metrics">
            <Metric label="Active rules" value={automation.enabled_rules} />
            <Metric label="Runs" value={automation.runs_7d} />
            <Metric label="Failed" value={automation.failed_7d} />
            <Metric label="Success rate" value={pct(automation.success_rate_7d)} />
            <Metric label="Messages queued" value={automation.queued} />
          </div>
          <button className="btn sm ghost" onClick={() => open('automations')}>
            Open automations
          </button>
        </section>
      </div>

      <div className="crm-grid2">
        <section className="crm-card" aria-labelledby="crm-d-tickets">
          <h3 id="crm-d-tickets">Tickets</h3>
          <div className="crm-metrics">
            <Metric label="Open" value={tickets.open} />
            <Metric label="Past SLA" value={tickets.breached} />
            <Metric label="At risk" value={tickets.at_risk} />
            <Metric label="SLA met (closed)" value={pct(tickets.sla_met_rate)} />
          </div>
          {tickets.breached > 0 && (
            <button className="btn sm danger" onClick={() => open('tickets')}>
              <AlertTriangle size={14} aria-hidden="true" /> {tickets.breached} past SLA
            </button>
          )}
        </section>
        <section className="crm-card" aria-labelledby="crm-d-tasks">
          <h3 id="crm-d-tasks">Tasks & recommendations</h3>
          <div className="crm-metrics">
            <Metric label="Open tasks" value={tasks.open} />
            <Metric label="Overdue" value={tasks.overdue} />
            <Metric label="Due in 24 h" value={tasks.due_24h} />
            <Metric
              label="Recommendation precision"
              value={pct(recommendations.precision)}
              hint={recommendations.note}
            />
          </div>
        </section>
      </div>
    </div>
  )
}

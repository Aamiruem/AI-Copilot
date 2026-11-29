import { AlertTriangle, CheckCircle2, Inbox, Loader2, PhoneCall, Send, Settings2, XCircle } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { PageHero } from '../../components/Media'
import { api } from '../../lib/api'
import { timeAgo } from '../../lib/agents'
import { IMAGES } from '../../lib/images'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import { Chip, PRIORITY_TONE, STATUS_LABEL, STATUS_TONE } from './shared'

const SOURCES = ['message', 'email', 'whatsapp', 'web_form', 'social', 'survey', 'ticket']

/** Customer support command center: KPIs, telephony status, quick intake and the live priority queue. */
export function SupportOverview({ go, openIssue }) {
  const [data, setData] = useState(null)
  const [queue, setQueue] = useState([])
  const [error, setError] = useState('')
  const load = useCallback(() => {
    Promise.all([api('/api/support/overview'), api('/api/support/issues?status=open')])
      .then(([o, q]) => {
        setData(o)
        setQueue(q.slice(0, 8))
        setError('')
      })
      .catch((e) => setError(e.message))
  }, [])
  useEffect(() => {
    load()
    const a = live.on('support_issue', load)
    const b = live.on('support_call', load)
    return () => {
      a()
      b()
    }
  }, [load])

  const kpis = data
    ? [
        ['Customers', data.customers],
        ['Detected issues', data.detected],
        ['Active issues', data.active],
        ['Pending calls', data.pending_calls],
        ['Active calls', data.active_calls],
        ['Completed calls', data.completed_calls],
        ['Resolved cases', data.resolved],
        ['Escalated cases', data.escalated],
        ['Avg resolution', data.avg_resolution_hours != null ? `${data.avg_resolution_hours} h` : '—'],
        ['Satisfaction', data.csat != null ? `${data.csat} / 5` : '—'],
        ['Call success rate', data.call_success_rate != null ? `${data.call_success_rate}%` : '—'],
      ]
    : []
  return (
    <div className="page">
      <PageHero
        id="support"
        image={IMAGES.voiceCallCenter}
        eyebrow="Autonomous customer support"
        title="Customer support"
        sub="Problems are detected from messages and system events, prioritised, researched in your knowledge base and resolved with evidence — with calls only where the customer gave consent."
      >
        <button className="btn primary" onClick={() => go('support-calls')}>
          <PhoneCall size={15} /> Call center
        </button>
        <button className="btn ghost" onClick={() => go('support-settings')}>
          <Settings2 size={15} /> Settings
        </button>
      </PageHero>
      {error && <div className="alert">{error}</div>}
      {data && !data.telephony.configured && (
        <div className="banner static">
          <AlertTriangle size={15} />
          <span>
            Phone calling is not set up yet (missing: {data.telephony.missing.join(', ')}). Everything else works, and
            you can test the full voice conversation in the browser from the Call center.
          </span>
        </div>
      )}
      {!data ? (
        <div className="skeleton" style={{ height: 120 }} />
      ) : (
        <div className="kpi-grid">
          {kpis.map(([label, value]) => (
            <div key={label} className="kpi-tile">
              <small>{label}</small>
              <b>{value ?? 0}</b>
            </div>
          ))}
        </div>
      )}
      <div className="grid-2">
        <Intake onCreated={(issue) => (issue ? openIssue(issue.id) : load())} />
        <section className="panel stack">
          <div className="panel-head">
            <h3>
              <Inbox size={15} /> Priority queue
            </h3>
            <button className="btn ghost sm" onClick={() => go('support-issues')}>
              All cases
            </button>
          </div>
          {data && (
            <div className="row" style={{ gap: 6 }}>
              {Object.entries(data.open_by_priority)
                .reverse()
                .map(([p, n]) => (
                  <Chip key={p} tone={PRIORITY_TONE[p]}>
                    {p}: {n}
                  </Chip>
                ))}
            </div>
          )}
          {queue.length === 0 ? (
            <p className="muted">No open cases. New problems appear here as they are detected.</p>
          ) : (
            <ul className="case-list">
              {queue.map((i) => (
                <li key={i.id}>
                  <button onClick={() => openIssue(i.id)}>
                    <Chip tone={PRIORITY_TONE[i.priority]}>{i.priority}</Chip>
                    <span>
                      <b>
                        #{i.number} {i.title}
                      </b>
                      <small className="muted">
                        {i.customer?.name || 'Unknown customer'} · {timeAgo(i.detected_at)} · {i.assigned_agent_label}
                      </small>
                    </span>
                    <Chip tone={STATUS_TONE[i.status]}>{STATUS_LABEL[i.status] || i.status}</Chip>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}

/** Paste a customer message (or email / WhatsApp text): detection decides whether it is a real problem. */
function Intake({ onCreated }) {
  const [text, setText] = useState('')
  const [source, setSource] = useState('message')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setResult(null)
    try {
      const customer = name || phone ? { name, phone } : undefined
      const r = await api('/api/support/messages', { method: 'POST', json: { text, source, customer } })
      setResult(r)
      if (r.created || r.updated) {
        toast.ok(r.created ? `Case #${r.issue.number} created` : `Case #${r.issue.number} updated`)
        setText('')
        onCreated(r.issue)
      }
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="panel stack" onSubmit={submit}>
      <div className="panel-head">
        <h3>
          <Send size={15} /> Check a customer message
        </h3>
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        Paste what a customer wrote. Connected systems can send events automatically (see Support settings).
      </p>
      <div className="form-grid">
        <label className="field">
          Customer name (optional)
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={160} />
        </label>
        <label className="field">
          Phone (optional)
          <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98765 43210" />
        </label>
      </div>
      <label className="field">
        Source
        <select value={source} onChange={(e) => setSource(e.target.value)}>
          {SOURCES.map((s) => (
            <option key={s} value={s}>
              {s.replace('_', ' ')}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        Message
        <textarea
          required
          rows={4}
          maxLength={8000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="e.g. My payment of ₹1,499 failed but the money was deducted. Order A-1021."
        />
      </label>
      <button className="btn primary" disabled={busy || !text.trim()}>
        {busy ? <Loader2 size={15} className="spin" /> : <Send size={15} />} Detect problem
      </button>
      {result && !result.created && !result.updated && (
        <div className="result-line ok">
          <XCircle size={15} /> No support case needed: {result.detection.summary} (sentiment{' '}
          {result.detection.sentiment_label}).
        </div>
      )}
      {result?.created && (
        <div className="result-line ok">
          <CheckCircle2 size={15} /> {result.detection.title} · priority {result.detection.priority} · confidence{' '}
          {Math.round(result.detection.confidence * 100)}%
        </div>
      )}
    </form>
  )
}

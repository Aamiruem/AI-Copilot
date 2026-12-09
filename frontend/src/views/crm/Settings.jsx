// CRM settings: WhatsApp connection status, how the AI may reply (off / drafts / automatic + confidence),
// greeting and away messages, business hours, SLA targets, follow-up timing, and the sandbox simulator that plays a
// customer message through the real pipeline without sending anything.
import { FlaskConical, Save } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Chip } from './shared'

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MODES = [
  ['off', 'Off', 'The AI never replies. It still tags intent, opens tickets and captures leads.'],
  ['draft', 'Drafts (recommended)', 'Every AI reply waits for a person to approve, edit or discard it.'],
  [
    'auto',
    'Automatic within rules',
    'Sends only grounded, confident answers inside the 24-hour window; everything else becomes a draft.',
  ],
]

function Simulator({ openInbox }) {
  const [s, setS] = useState({ phone: '+91 98765 43210', name: 'Test Customer', text: '' })
  const [busy, setBusy] = useState(false)
  const [last, setLast] = useState(null)
  const run = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      const r = await api('/api/crm/sandbox/inbound', { method: 'POST', json: s })
      setLast(r)
      setS({ ...s, text: '' })
    } catch (err) {
      toast.err(err.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="crm-card" aria-labelledby="crm-sim">
      <h3 id="crm-sim">
        <FlaskConical size={15} aria-hidden="true" /> Sandbox simulator
      </h3>
      <p className="crm-note">
        Plays a customer message through the real AI pipeline. Replies stay in the sandbox and are never sent.
      </p>
      <form className="crm-form" onSubmit={(e) => void run(e)}>
        <label>
          Customer phone
          <input value={s.phone} onChange={(e) => setS({ ...s, phone: e.target.value })} />
        </label>
        <label>
          Name
          <input value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} />
        </label>
        <label className="crm-wide">
          Message
          <input
            placeholder="e.g. What is the price of your 2BHK in Pune?"
            value={s.text}
            onChange={(e) => setS({ ...s, text: e.target.value })}
          />
        </label>
        <div className="crm-row">
          <button className="btn sm primary" disabled={busy || !s.text.trim()}>
            Send test message
          </button>
        </div>
      </form>
      {last && (
        <div className="crm-row" role="status">
          <Chip tone="violet">intent: {last.intent}</Chip>
          <Chip tone={last.action === 'auto_sent' ? 'green' : 'amber'}>{last.action.replace('_', ' ')}</Chip>
          {last.lead_id && <Chip tone="blue">lead captured</Chip>}
          {last.ticket_id && <Chip tone="red">ticket opened</Chip>}
          {last.reasons?.[0] && <span className="crm-sub">held: {last.reasons.join('; ')}</span>}
          {last.conversation_id && (
            <button className="btn sm ghost" onClick={() => openInbox(last.conversation_id)}>
              Open in inbox
            </button>
          )}
        </div>
      )}
    </section>
  )
}

export function Settings({ openInbox }) {
  const [s, setS] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api('/api/crm/settings')
      .then(setS)
      .catch((e) => toast.err(e.message))
  }, [])

  const save = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      const out = await api('/api/crm/settings', {
        method: 'PUT',
        json: {
          auto_reply: s.auto_reply,
          min_confidence: Number(s.min_confidence),
          greeting: s.greeting,
          away_message: s.away_message,
          business_hours: s.business_hours,
          utc_offset_minutes: Number(s.utc_offset_minutes),
          sla_hours: Object.fromEntries(Object.entries(s.sla_hours).map(([k, v]) => [k, Number(v)])),
          follow_up_hours: Number(s.follow_up_hours),
          wa_phone_number_id: s.wa_phone_number_id,
        },
      })
      setS(out)
      toast.ok('CRM settings saved.')
    } catch (err) {
      toast.err(err.message)
    } finally {
      setBusy(false)
    }
  }

  if (!s) return <p className="crm-empty">Loading settings…</p>
  const wa = s.whatsapp
  const bh = s.business_hours
  const day = (i) =>
    setS({
      ...s,
      business_hours: { ...bh, days: bh.days.includes(i) ? bh.days.filter((d) => d !== i) : [...bh.days, i].sort() },
    })
  return (
    <div className="crm-stack">
      <section className={`crm-banner ${wa.mode}`} aria-label="WhatsApp connection">
        <div>
          <strong>WhatsApp Cloud API: {wa.mode === 'live' ? 'connected' : 'sandbox mode'}</strong>
          <span>{wa.detail}</span>
          {wa.webhook_url && <span className="crm-sub">Webhook URL for Meta: {wa.webhook_url}</span>}
          <span className="crm-sub">
            Incoming messages:{' '}
            {wa.webhook_verified ? 'signature verification on' : 'set WHATSAPP_APP_SECRET and WHATSAPP_VERIFY_TOKEN'}
          </span>
        </div>
      </section>

      <form className="crm-stack" onSubmit={(e) => void save(e)}>
        <section className="crm-card" aria-labelledby="crm-ai-mode">
          <h3 id="crm-ai-mode">AI replies</h3>
          <div role="radiogroup" aria-labelledby="crm-ai-mode" className="crm-modes">
            {MODES.map(([id, label, hint]) => (
              <label key={id} className={`crm-mode${s.auto_reply === id ? ' active' : ''}`}>
                <input
                  type="radio"
                  name="auto_reply"
                  value={id}
                  checked={s.auto_reply === id}
                  onChange={() => setS({ ...s, auto_reply: id })}
                />
                <strong>{label}</strong>
                <span className="crm-sub">{hint}</span>
              </label>
            ))}
          </div>
          <label>
            Minimum confidence for automatic replies: {Math.round(s.min_confidence * 100)}%
            <input
              type="range"
              min="0.5"
              max="0.99"
              step="0.01"
              value={s.min_confidence}
              onChange={(e) => setS({ ...s, min_confidence: e.target.value })}
            />
          </label>
          <p className="crm-note">
            Always reviewed by a person: complaints, order questions, sensitive topics (legal, medical, financial),
            replies quoting figures not found in your catalog or knowledge base, and anyone who asks for a human.
          </p>
          <div className="crm-form">
            <label className="crm-wide">
              Greeting (reply to “hi”)
              <input
                value={s.greeting}
                placeholder="Leave empty for a short default"
                onChange={(e) => setS({ ...s, greeting: e.target.value })}
              />
            </label>
            <label className="crm-wide">
              Away message (outside business hours, at most every 12 h)
              <input
                value={s.away_message}
                placeholder="Leave empty to send none"
                onChange={(e) => setS({ ...s, away_message: e.target.value })}
              />
            </label>
          </div>
        </section>

        <section className="crm-card" aria-labelledby="crm-hours">
          <h3 id="crm-hours">Business hours</h3>
          <div className="crm-row" role="group" aria-label="Working days">
            {DAYS.map((d, i) => (
              <button
                type="button"
                key={d}
                className={`crm-pill${bh.days.includes(i) ? ' active' : ''}`}
                aria-pressed={bh.days.includes(i)}
                onClick={() => day(i)}
              >
                {d}
              </button>
            ))}
          </div>
          <div className="crm-form">
            <label>
              Opens
              <input
                type="time"
                value={bh.start}
                onChange={(e) => setS({ ...s, business_hours: { ...bh, start: e.target.value } })}
              />
            </label>
            <label>
              Closes
              <input
                type="time"
                value={bh.end}
                onChange={(e) => setS({ ...s, business_hours: { ...bh, end: e.target.value } })}
              />
            </label>
            <label>
              UTC offset (minutes)
              <input
                inputMode="numeric"
                value={s.utc_offset_minutes}
                onChange={(e) => setS({ ...s, utc_offset_minutes: e.target.value })}
              />
            </label>
          </div>
        </section>

        <section className="crm-card" aria-labelledby="crm-sla">
          <h3 id="crm-sla">SLA targets and follow-ups</h3>
          <div className="crm-form">
            {['critical', 'high', 'medium', 'low'].map((p) => (
              <label key={p}>
                {p} (hours)
                <input
                  inputMode="numeric"
                  value={s.sla_hours[p]}
                  onChange={(e) => setS({ ...s, sla_hours: { ...s.sla_hours, [p]: e.target.value } })}
                />
              </label>
            ))}
            <label>
              Follow up a silent lead after (hours)
              <input
                inputMode="numeric"
                value={s.follow_up_hours}
                onChange={(e) => setS({ ...s, follow_up_hours: e.target.value })}
              />
            </label>
            <label>
              Your WhatsApp phone number ID (routes incoming messages here)
              <input
                inputMode="numeric"
                value={s.wa_phone_number_id}
                onChange={(e) => setS({ ...s, wa_phone_number_id: e.target.value })}
              />
            </label>
          </div>
        </section>
        <div>
          <button className="btn primary" disabled={busy}>
            <Save size={14} aria-hidden="true" /> Save settings
          </button>
        </div>
      </form>

      <Simulator openInbox={openInbox} />
    </div>
  )
}

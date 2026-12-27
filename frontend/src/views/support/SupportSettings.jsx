import { CheckCircle2, Copy, KeyRound, Loader2, Plus, Save, Settings2, Trash2, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, getApiBase } from '../../lib/api'
import { toast } from '../../lib/toast'
import { PageHeader } from '../../components/PageHeader'
import './sales.css'

/** Company identity, calling rules (window, attempts, daily cap), escalation line, priority rules, ingestion key. */
export function SupportSettings() {
  const [s, setS] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [key, setKey] = useState('')

  useEffect(() => {
    api('/api/support/settings')
      .then(setS)
      .catch((e) => setError(e.message))
  }, [])
  const set = (patch) => setS((x) => ({ ...x, ...patch }))

  async function save(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      setS(await api('/api/support/settings', { method: 'PUT', json: s }))
      toast.ok('Support settings saved')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function rotate() {
    try {
      const r = await api('/api/support/settings/ingest-key', { method: 'POST' })
      setKey(r.key)
      set({ ingest_key_set: true })
    } catch (err) {
      toast.err(err)
    }
  }

  if (!s)
    return (
      <div className="page narrow">
        <PageHeader id="support-settings" />
        {error ? <div className="alert">{error}</div> : <div className="skeleton" style={{ height: 260 }} />}
      </div>
    )
  const tel = s.telephony
  return (
    <div className="page narrow">
      <PageHeader id="support-settings" />

      <section className="panel stack">
        <div className="panel-head">
          <h3>Phone calling (Twilio)</h3>
          <span className={`state ${tel.configured ? 'on' : 'off'}`}>
            {tel.configured ? 'Connected' : 'Not set up'}
          </span>
        </div>
        {tel.configured ? (
          <p className="muted" style={{ margin: 0 }}>
            <CheckCircle2 size={14} /> Calls go out from {tel.number}. Voices: {tel.voices.en} (English),{' '}
            {tel.voices.hi} (Hindi).
          </p>
        ) : (
          <div className="muted small">
            <p style={{ margin: 0 }}>
              <XCircle size={14} /> Missing on the server: <b>{tel.missing.join(', ')}</b>. Set them in{' '}
              <code>backend/.env</code> (never in the browser) and restart the API. In the Twilio console, set the
              number's <i>A call comes in</i> webhook to <code>{getApiBase()}/api/voice/twilio/inbound</code> (POST) for
              inbound calls. Calling Indian numbers needs a Twilio account with India calling enabled and the applicable
              TRAI/DLT registrations.
            </p>
          </div>
        )}
      </section>

      <form className="panel stack span-all" onSubmit={save}>
        <div className="panel-head">
          <h3>Company and calling rules</h3>
        </div>
        <label className="field">
          Company name (said at the start of every call)
          <input
            required
            maxLength={120}
            value={s.company_name}
            onChange={(e) => set({ company_name: e.target.value })}
          />
        </label>
        <div className="form-grid">
          <label className="field">
            Calling window starts
            <input
              type="time"
              value={s.call_window_start}
              onChange={(e) => set({ call_window_start: e.target.value })}
            />
          </label>
          <label className="field">
            Calling window ends
            <input type="time" value={s.call_window_end} onChange={(e) => set({ call_window_end: e.target.value })} />
          </label>
          <label className="field">
            Customers' time zone (UTC offset, minutes)
            <input
              type="number"
              value={s.utc_offset_minutes}
              onChange={(e) => set({ utc_offset_minutes: Number(e.target.value) })}
            />
            <small className="muted">330 = India (IST)</small>
          </label>
          <label className="field">
            Max call attempts per case
            <input
              type="number"
              min={1}
              max={5}
              value={s.max_attempts}
              onChange={(e) => set({ max_attempts: Number(e.target.value) })}
            />
          </label>
          <label className="field">
            Retry after (minutes)
            <input
              type="number"
              min={15}
              max={1440}
              value={s.retry_minutes}
              onChange={(e) => set({ retry_minutes: Number(e.target.value) })}
            />
          </label>
          <label className="field">
            Max calls per customer per day
            <input
              type="number"
              min={1}
              max={5}
              value={s.max_calls_per_customer_day}
              onChange={(e) => set({ max_calls_per_customer_day: Number(e.target.value) })}
            />
          </label>
          <label className="field">
            Human transfer number
            <input
              value={s.human_transfer_number}
              placeholder="+91 …"
              onChange={(e) => set({ human_transfer_number: e.target.value })}
            />
          </label>
          <label className="field">
            Inbound support number (your Twilio number)
            <input
              value={s.inbound_number}
              placeholder="+91 …"
              onChange={(e) => set({ inbound_number: e.target.value })}
            />
          </label>
        </div>
        <label className="switch">
          <input type="checkbox" checked={s.auto_call} onChange={(e) => set({ auto_call: e.target.checked })} />
          <span>Automatically call customers about new high and critical cases (only with voice consent)</span>
        </label>

        <h4 className="trace-h">Priority rules</h4>
        <p className="muted small" style={{ margin: 0 }}>
          The first matching rule sets the priority. A rule matches a category, a keyword in the message, or both.
        </p>
        {s.priority_rules.map((r, i) => (
          <div key={i} className="form-grid rule-row">
            <select
              aria-label="Category"
              value={r.category}
              onChange={(e) =>
                set({
                  priority_rules: s.priority_rules.map((x, k) => (k === i ? { ...x, category: e.target.value } : x)),
                })
              }
            >
              <option value="">Any category</option>
              {Object.entries(s.categories).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
            <input
              aria-label="Keyword"
              placeholder="keyword (optional)"
              value={r.keyword}
              onChange={(e) =>
                set({
                  priority_rules: s.priority_rules.map((x, k) => (k === i ? { ...x, keyword: e.target.value } : x)),
                })
              }
            />
            <select
              aria-label="Priority"
              value={r.priority}
              onChange={(e) =>
                set({
                  priority_rules: s.priority_rules.map((x, k) => (k === i ? { ...x, priority: e.target.value } : x)),
                })
              }
            >
              {['critical', 'high', 'medium', 'low'].map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
            <button
              type="button"
              className="icon-btn"
              aria-label="Remove rule"
              onClick={() => set({ priority_rules: s.priority_rules.filter((_, k) => k !== i) })}
            >
              <Trash2 size={15} />
            </button>
          </div>
        ))}
        <div>
          <button
            type="button"
            className="btn ghost sm"
            onClick={() =>
              set({ priority_rules: [...s.priority_rules, { category: '', keyword: '', priority: 'high' }] })
            }
          >
            <Plus size={14} /> Add rule
          </button>
        </div>
        <CallAgentSettings s={s} set={set} />
        {error && <div className="alert">{error}</div>}
        <button className="btn primary" disabled={busy}>
          {busy ? <Loader2 size={15} className="spin" /> : <Save size={15} />} Save settings
        </button>
      </form>

      <section className="panel stack">
        <div className="panel-head">
          <h3>
            <KeyRound size={15} /> Connect your systems
          </h3>
          <span className={`state ${s.ingest_key_set ? 'on' : 'off'}`}>
            {s.ingest_key_set ? 'Key active' : 'No key'}
          </span>
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          Your shop, payment gateway, courier, helpdesk or website form can send events (for example{' '}
          <code>payment.failed</code>, <code>delivery.delayed</code>, <code>otp.delivery_failed</code>) or customer
          messages to <code>POST {getApiBase()}/api/support/ingest</code> with the header <code>X-Support-Key</code>.
          Events never grant call consent.
        </p>
        {key && (
          <div className="recovery-box">
            <b>Your ingestion key (shown once)</b>
            <code className="mono break">{key}</code>
            <div>
              <button
                className="btn ghost sm"
                onClick={() =>
                  navigator.clipboard.writeText(key).then(
                    () => toast.ok('Copied'),
                    () => toast.err('Copy failed'),
                  )
                }
              >
                <Copy size={14} /> Copy
              </button>
            </div>
          </div>
        )}
        <div>
          <button className="btn ghost" onClick={() => void rotate()}>
            <KeyRound size={15} /> {s.ingest_key_set ? 'Replace key (the old one stops working)' : 'Create key'}
          </button>
        </div>
      </section>
    </div>
  )
}

/** Industry playbook, inbound call purpose, languages, automatic follow-ups and the CRM webhook. */
function CallAgentSettings({ s, set }) {
  const [testing, setTesting] = useState(false)
  const pb = s.playbooks?.find((p) => p.id === s.industry)
  const langs = new Set(s.languages || [])
  const toggle = (code) => {
    const next = new Set(langs)
    if (next.has(code)) next.delete(code)
    else next.add(code)
    set({ languages: [...next] })
  }
  async function testCrm() {
    setTesting(true)
    try {
      await api('/api/support/crm/test', { method: 'POST' })
      toast.ok('The CRM accepted a test event')
    } catch (err) {
      toast.err(err)
    } finally {
      setTesting(false)
    }
  }
  return (
    <div className="stack call-agent-settings">
      <div className="panel-head">
        <h3>AI call agent: playbook, languages and CRM</h3>
      </div>
      <div className="form-grid">
        <label className="field">
          Industry playbook
          <select value={s.industry} onChange={(e) => set({ industry: e.target.value })}>
            {(s.playbooks || []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Calls to your number are treated as
          <select value={s.inbound_purpose} onChange={(e) => set({ inbound_purpose: e.target.value })}>
            {Object.entries(s.purposes || {})
              .filter(([k]) => ['support', 'sales', 'booking', 'survey'].includes(k))
              .map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
          </select>
        </label>
        <label className="field">
          Automatic follow-up call for warm leads after (days, 0 = off)
          <input
            type="number"
            min={0}
            max={30}
            value={s.follow_up_days}
            onChange={(e) => set({ follow_up_days: Number(e.target.value) })}
          />
        </label>
      </div>
      {pb && (
        <p className="muted small" style={{ margin: 0 }}>
          {pb.label}: the agent answers questions about your {pb.items} from the catalog, books a {pb.booking}, and
          asks: {pb.questions.join(' · ')} Callers with an open support case always get support.
        </p>
      )}
      <fieldset className="lang-grid">
        <legend className="small">Languages the agent may switch to (the caller can say “speak in Tamil”)</legend>
        {(s.all_languages || []).map((l) => (
          <label key={l.code} className="chip-check">
            <input type="checkbox" checked={langs.has(l.code)} onChange={() => toggle(l.code)} /> {l.name}
          </label>
        ))}
      </fieldset>
      <p className="muted small" style={{ margin: 0 }}>
        Sending details after a call: SMS {s.channels?.sms ? 'is ready' : 'needs TWILIO_FROM_NUMBER'} · email{' '}
        {s.channels?.email ? 'is ready' : 'needs SMTP settings'} (in <code>backend/.env</code>). Without them the agent
        tells the caller your team will send the details, and the lead is flagged for you.
      </p>
      <div className="form-grid">
        <label className="field">
          CRM webhook (HubSpot, Zoho, Salesforce via Zapier/Make, or your own API)
          <input
            type="url"
            placeholder="https://hooks.zapier.com/…"
            value={s.crm_webhook_url || ''}
            onChange={(e) => set({ crm_webhook_url: e.target.value })}
          />
        </label>
        <label className="field">
          Signing secret {s.crm_secret_set ? '(set — type to replace)' : '(optional)'}
          <input
            type="password"
            autoComplete="new-password"
            placeholder={s.crm_secret_set ? '••••••••' : 'used for X-Autopilot-Signature'}
            value={s.crm_webhook_secret ?? ''}
            onChange={(e) => set({ crm_webhook_secret: e.target.value })}
          />
        </label>
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        Every new or updated lead and booking is POSTed as JSON with the header{' '}
        <code>X-Autopilot-Signature: sha256=…</code> (HMAC of the body with your secret). Save, then test.
      </p>
      <div>
        <button
          type="button"
          className="btn ghost sm"
          onClick={() => void testCrm()}
          disabled={testing || !s.crm_webhook_url}
        >
          {testing ? <Loader2 size={14} className="spin" /> : <CheckCircle2 size={14} />} Send a test event
        </button>
      </div>
    </div>
  )
}

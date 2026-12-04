import { Loader2, Plus, Save, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { PageHeader } from '../../components/PageHeader'
import './assistant.css'

const NL = String.fromCharCode(10)
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const EXAMPLE = `Examples:
- If someone calls about an order, ask for the order number and check the case.
- If the caller sounds urgent or upset, offer to connect them to a person straight away.
- Never promise a refund date; say the billing team will confirm it.
- Sales enquiries: note what they need and their budget, then offer a callback from sales.`

/** "Tell Your AI How to Handle Calls": identity, knowledge, rules, screening, hours, recording and automation. */
export function AssistantInstructions() {
  const [c, setC] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    api('/api/call-assistant/config')
      .then(setC)
      .catch((e) => setError(e.message))
  }, [])
  const set = (patch) => setC((x) => ({ ...x, ...patch }))

  async function save(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      setC(await api('/api/call-assistant/config', { method: 'PUT', json: c }))
      toast.ok('Saved — the next call uses these instructions')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  if (!c) {
    return (
      <div className="page">
        <PageHeader id="assistant-instructions" cards={false} />
        {error ? <div className="alert">{error}</div> : <div className="skeleton" style={{ height: 300 }} />}
      </div>
    )
  }
  const list = (v) => v.join('\n')
  const parse = (v) =>
    v
      .split(/[\n,]/)
      .map((x) => x.trim())
      .filter(Boolean)
  return (
    <div className="page narrow ca">
      <PageHeader id="assistant-instructions" cards={false} />
      <form className="stack" onSubmit={save}>
        <section className="panel stack">
          <h3>Who answers</h3>
          <div className="form-grid">
            <label className="field">
              <span>Assistant name</span>
              <input
                value={c.assistant_name}
                maxLength={60}
                onChange={(e) => set({ assistant_name: e.target.value })}
              />
            </label>
            <label className="field">
              <span>Personality</span>
              <select value={c.personality} onChange={(e) => set({ personality: e.target.value })}>
                <option value="professional">Professional</option>
                <option value="friendly">Friendly</option>
                <option value="concise">Concise</option>
              </select>
            </label>
            <label className="field">
              <span>Voice</span>
              <select value={c.voice_gender} onChange={(e) => set({ voice_gender: e.target.value })}>
                <option value="female">Female</option>
                <option value="male">Male</option>
              </select>
            </label>
            <label className="field">
              <span>Speaking speed: {c.speaking_rate}%</span>
              <input
                type="range"
                min={70}
                max={130}
                step={5}
                value={c.speaking_rate}
                onChange={(e) => set({ speaking_rate: Number(e.target.value) })}
              />
            </label>
          </div>
          <label className="field">
            <span>Greeting for incoming calls (optional)</span>
            <textarea
              rows={2}
              maxLength={600}
              value={c.greeting}
              placeholder="Hello! You've reached {company}. I'm {assistant}, an AI assistant. How can I help?"
              onChange={(e) => set({ greeting: e.target.value })}
            />
            <small className="muted">
              If your greeting does not say it is an AI (or that the call is recorded, when recording is on), that
              sentence is added automatically.
            </small>
          </label>
          <label className="field">
            <span>Speaking style (optional)</span>
            <input
              value={c.speaking_style}
              maxLength={200}
              placeholder="e.g. Use simple words; call customers 'ji'"
              onChange={(e) => set({ speaking_style: e.target.value })}
            />
          </label>
        </section>

        <section className="panel stack">
          <h3>What it should know and do</h3>
          <label className="field">
            <span>About your business</span>
            <textarea
              rows={4}
              maxLength={6000}
              value={c.business_info}
              placeholder="Opening hours, address, services, delivery areas, return policy…"
              onChange={(e) => set({ business_info: e.target.value })}
            />
          </label>
          <label className="field">
            <span>Instructions</span>
            <textarea
              rows={6}
              maxLength={6000}
              value={c.instructions}
              placeholder={EXAMPLE}
              onChange={(e) => set({ instructions: e.target.value })}
            />
          </label>
          <div className="stack">
            <span className="ca-label">Frequently asked questions</span>
            {c.faqs.map((f, i) => (
              <div key={i} className="ca-faq">
                <input
                  value={f.q}
                  placeholder="Question"
                  aria-label={`Question ${i + 1}`}
                  onChange={(e) => set({ faqs: c.faqs.map((x, j) => (j === i ? { ...x, q: e.target.value } : x)) })}
                />
                <textarea
                  rows={2}
                  value={f.a}
                  placeholder="Answer the assistant may give"
                  aria-label={`Answer ${i + 1}`}
                  onChange={(e) => set({ faqs: c.faqs.map((x, j) => (j === i ? { ...x, a: e.target.value } : x)) })}
                />
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Remove question ${i + 1}`}
                  onClick={() => set({ faqs: c.faqs.filter((_, j) => j !== i) })}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
            <div>
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => set({ faqs: [...c.faqs, { q: '', a: '' }] })}
              >
                <Plus size={14} /> Add a question
              </button>
            </div>
          </div>
          <label className="field">
            <span>Topics it must not discuss (one per line)</span>
            <ListArea
              rows={2}
              value={c.restricted_topics}
              placeholder={'competitor pricing\nlegal advice'}
              onChange={(v) => set({ restricted_topics: v })}
            />
          </label>
          <label className="field">
            <span>Closing line (optional)</span>
            <input
              value={c.closing_line}
              maxLength={300}
              placeholder="Thank you for calling. Have a good day!"
              onChange={(e) => set({ closing_line: e.target.value })}
            />
          </label>
        </section>

        <section className="panel stack">
          <h3>Call screening</h3>
          <p className="muted small" style={{ margin: 0 }}>
            What happens to each kind of caller. A caller counts as “potential spam” only when their number is on your
            blocked list — the assistant never guesses. Unknown callers can't be rejected automatically.
          </p>
          <div className="ca-rules">
            {Object.entries(c.categories).map(([key, label]) => (
              <label key={key} className="field">
                <span>{label}</span>
                <select
                  value={c.screening_rules[key] || 'ai'}
                  onChange={(e) => set({ screening_rules: { ...c.screening_rules, [key]: e.target.value } })}
                >
                  {Object.entries(c.actions)
                    .filter(([a]) => !(key === 'unknown' && a === 'reject'))
                    .map(([a, text]) => (
                      <option key={a} value={a}>
                        {text}
                      </option>
                    ))}
                </select>
              </label>
            ))}
          </div>
          <div className="form-grid">
            <label className="field">
              <span>VIP numbers (always “important”)</span>
              <ListArea
                rows={3}
                value={c.vip_numbers}
                placeholder={'+91 98…'}
                onChange={(v) => set({ vip_numbers: v })}
              />
            </label>
            <label className="field">
              <span>Blocked numbers</span>
              <ListArea
                rows={3}
                value={c.blocked_numbers}
                placeholder={'+91 90…'}
                onChange={(v) => set({ blocked_numbers: v })}
              />
            </label>
            <label className="field">
              <span>Forward number</span>
              <input
                value={c.forward_number}
                placeholder="+91 …"
                onChange={(e) => set({ forward_number: e.target.value })}
              />
              <small className="muted">Used by the “forward” rule and after hours.</small>
            </label>
          </div>
        </section>

        <section className="panel stack">
          <h3>Working hours</h3>
          <div className="ca-days" role="group" aria-label="Working days">
            {DAYS.map((d, i) => (
              <button
                key={d}
                type="button"
                className={c.working_days.includes(i) ? 'on' : ''}
                aria-pressed={c.working_days.includes(i)}
                onClick={() =>
                  set({
                    working_days: c.working_days.includes(i)
                      ? c.working_days.filter((x) => x !== i)
                      : [...c.working_days, i],
                  })
                }
              >
                {d}
              </button>
            ))}
          </div>
          <div className="form-grid">
            <label className="field">
              <span>From</span>
              <input type="time" value={c.hours_start} onChange={(e) => set({ hours_start: e.target.value })} />
            </label>
            <label className="field">
              <span>To</span>
              <input type="time" value={c.hours_end} onChange={(e) => set({ hours_end: e.target.value })} />
            </label>
            <label className="field">
              <span>Outside working hours</span>
              <select value={c.after_hours} onChange={(e) => set({ after_hours: e.target.value })}>
                <option value="ai">The AI answers</option>
                <option value="voicemail">Voicemail</option>
                <option value="forward">Forward to the forward number</option>
              </select>
            </label>
          </div>
          <small className="muted">Times use the time zone set in Support settings.</small>
        </section>

        <section className="panel stack">
          <h3>Recording, privacy and automation</h3>
          <label className="switch">
            <input
              type="checkbox"
              checked={c.recording_enabled}
              onChange={(e) => set({ recording_enabled: e.target.checked })}
            />
            <span>
              Record calls. Callers are told first, recording starts only after that, and “don't record” stops it.
            </span>
          </label>
          <div className="form-grid">
            <label className="field">
              <span>Delete recordings after (days, 0 = keep)</span>
              <input
                type="number"
                min={0}
                max={3650}
                value={c.recording_retention_days}
                onChange={(e) => set({ recording_retention_days: Number(e.target.value) })}
              />
            </label>
            <label className="field">
              <span>Delete transcripts after (days, 0 = keep)</span>
              <input
                type="number"
                min={0}
                max={3650}
                value={c.transcript_retention_days}
                onChange={(e) => set({ transcript_retention_days: Number(e.target.value) })}
              />
            </label>
          </div>
          <label className="switch">
            <input type="checkbox" checked={c.auto_ticket} onChange={(e) => set({ auto_ticket: e.target.checked })} />
            <span>Create a ticket for every new problem a caller reports</span>
          </label>
          <label className="switch">
            <input
              type="checkbox"
              checked={c.approve_external}
              onChange={(e) => set({ approve_external: e.target.checked })}
            />
            <span>Ask me before sending SMS or email to customers after a call</span>
          </label>
        </section>

        {error && <div className="alert">{error}</div>}
        <div className="ca-savebar">
          <button className="btn primary" disabled={busy}>
            {busy ? <Loader2 size={15} className="spin" /> : <Save size={15} />} Save instructions
          </button>
        </div>
      </form>
    </div>
  )
}

/** A one-item-per-line list. Keeps what is typed and hands back the parsed list when the field loses focus. */
function ListArea({ value, onChange, rows, placeholder }) {
  const [text, setText] = useState(value.join(NL))
  useEffect(() => setText(value.join(NL)), [value])
  return (
    <textarea
      rows={rows}
      value={text}
      placeholder={placeholder}
      onChange={(e) => setText(e.target.value)}
      onBlur={() =>
        onChange(
          text
            .split(/[\n,]/)
            .map((x) => x.trim())
            .filter(Boolean),
        )
      }
    />
  )
}

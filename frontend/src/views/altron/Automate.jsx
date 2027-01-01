// An automation made from one sentence: first the plan, then your yes, then it is created. Below it, the ones that run
// on this PC.
import { Loader2, Play, Trash2, Wand2, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'

const offset = () => -new Date().getTimezoneOffset()
const post = (path, text) =>
  api(`/api/altron/automations${path}`, { method: 'POST', json: { text: text.slice(0, 700), offset: offset() } })
export const planAutomation = (text) => post('/plan', text)
export const makeAutomation = (text) => post('', text)
/** The plan in words, for the voice and the conversation. */
export const planText = (p) => `${p.title}, ${p.when}. ${p.steps.join('. ')}. ${p.notes.join(' ')}`.trim()

const when = (iso) =>
  new Date(iso).toLocaleString([], {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })

export function Automate({ changed, onMade }) {
  const [text, setText] = useState('')
  const [plan, setPlan] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [jobs, setJobs] = useState([])
  const load = useCallback(
    () =>
      api('/api/altron/automations/pc').then(
        (r) => Array.isArray(r) && setJobs(r),
        () => {},
      ),
    [],
  )
  useEffect(() => void load(), [load, changed])
  const act = async (work) => {
    setBusy(true)
    setError('')
    try {
      await work()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  const change = (id, init) => api(`/api/altron/automations/pc/${id}`, init).then(setJobs, (e) => toast.err(e))
  return (
    <section className="al-card">
      <h3>Describe it, I build it</h3>
      <form
        className="al-find big"
        onSubmit={(e) => {
          e.preventDefault()
          void act(async () => setPlan(await planAutomation(text)))
        }}
      >
        <Wand2 size={18} aria-hidden="true" />
        <input
          value={text}
          onChange={(e) => (setText(e.target.value), setPlan(null))}
          placeholder="Organize my downloads every evening"
          aria-label="What should happen, and when"
          maxLength={700}
        />
        <button className="al-primary" disabled={busy || text.trim().length < 4}>
          {busy && !plan ? <Loader2 size={16} className="al-spin" /> : null} Show the plan
        </button>
      </form>
      {error && <p className="al-error">{error}</p>}
      {plan && (
        <div className="al-plan">
          <b>{plan.title}</b>
          <span>Runs {plan.when}</span>
          <ol>
            {plan.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
          {plan.notes.map((s) => (
            <p key={s}>{s}</p>
          ))}
          <div className="al-row">
            <button
              className="al-primary"
              disabled={busy}
              onClick={() =>
                act(async () => {
                  const r = await makeAutomation(text)
                  toast.ok(r.say)
                  setPlan(null)
                  setText('')
                  await load()
                  onMade()
                })
              }
            >
              <Play size={16} /> Create it
            </button>
            <button onClick={() => setPlan(null)}>
              <X size={16} /> Not now
            </button>
          </div>
        </div>
      )}
      {jobs.length > 0 && (
        <>
          <h3>On this PC</h3>
          <ul className="al-list">
            {jobs.map((j) => (
              <li key={j.id}>
                <span>
                  {j.label}
                  <small>{j.on ? `Next: ${when(j.next)}` : 'Switched off'}</small>
                  {j.said && (
                    <p>
                      {when(j.last)}: {j.said}
                    </p>
                  )}
                </span>
                <button
                  role="switch"
                  aria-checked={j.on}
                  aria-label={j.label}
                  onClick={() => change(j.id, { method: 'POST', json: { on: !j.on } })}
                >
                  {j.on ? 'On' : 'Off'}
                </button>
                <button onClick={() => change(j.id, { method: 'DELETE' })} aria-label={`Delete: ${j.label}`}>
                  <Trash2 size={14} />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

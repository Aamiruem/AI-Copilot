import {
  ArrowDown,
  ArrowUp,
  CalendarClock,
  Check,
  CircleDashed,
  Copy,
  Hand,
  Loader2,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  Square,
  Timer,
  Trash2,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { jiwaFlows } from '../../lib/desktopAgents'
import { toast } from '../../lib/toast'
import './jiwa-flows.css'

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const INTERVALS = [
  [15, 'Every 15 minutes'],
  [30, 'Every 30 minutes'],
  [60, 'Every hour'],
  [180, 'Every 3 hours'],
  [720, 'Every 12 hours'],
]
const KINDS = {
  command: ['Command', MessageSquare],
  wait: ['Wait', Timer],
  approve: ['Ask me first', Hand],
}
const STATUS = {
  running: 'Running',
  waiting: 'Waiting for you',
  done: 'Finished',
  failed: 'Did not finish',
  stopped: 'Stopped',
  interrupted: 'Interrupted',
  skipped: 'Skipped',
  pending: 'Next',
}
const blankStep = (kind = 'command') => ({
  kind,
  text: '',
  seconds_to_wait: 5,
  timeout: 90,
  retries: 0,
  on_fail: 'stop',
})
const blankFlow = () => ({
  name: '',
  steps: [blankStep()],
  inputs: {},
  trigger: 'manual',
  interval_minutes: 60,
  daily_time: '09:00',
  weekdays: [],
  enabled: true,
})

/** The {{inputs}} used in the steps, in order. The backend finds them the same way. */
export const inputNames = (steps) => [
  ...new Set(steps.flatMap((s) => [...s.text.matchAll(/\{\{\s*([a-z][a-z0-9_]{0,31})\s*\}\}/g)].map((m) => m[1]))),
]

export function whenText(f) {
  if (f.trigger === 'manual') return 'Runs when you start it'
  if (f.trigger === 'interval')
    return (INTERVALS.find(([m]) => m === f.interval_minutes) || [0, `Every ${f.interval_minutes} minutes`])[1]
  const d = f.weekdays
  if (!d.length || d.length === 7) return `Every day at ${f.daily_time}`
  if (d.join() === '0,1,2,3,4') return `Weekdays at ${f.daily_time}`
  return `${d.map((x) => DAYS[x]).join(', ')} at ${f.daily_time}`
}

const stepLabel = (s) =>
  s.kind === 'wait' ? `Wait ${s.seconds_to_wait} seconds` : s.text || (s.kind === 'approve' ? 'Wait for my OK' : '')

function StepIcon({ state }) {
  if (state === 'running') return <Loader2 size={16} className="spin" />
  if (state === 'done') return <Check size={16} />
  if (state === 'failed' || state === 'stopped') return <X size={16} />
  if (state === 'waiting') return <Hand size={16} />
  return <CircleDashed size={16} />
}

function Steps({ steps }) {
  return (
    <ol className="jf-steps">
      {steps.map((s, i) => (
        <li key={i} className={s.state}>
          <StepIcon state={s.state} />
          <span>
            {stepLabel(s)}
            {s.result && <small>{s.result}</small>}
          </span>
          <small>
            {s.state === 'pending' ? '' : s.seconds ? `${Math.round(s.seconds)} s` : STATUS[s.state]}
            {s.tries > 1 && ` · try ${s.tries}`}
          </small>
        </li>
      ))}
    </ol>
  )
}

function Editor({ draft, onClose, onSaved }) {
  const [f, setF] = useState(draft)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (patch) => setF((v) => ({ ...v, ...patch }))
  const setStep = (i, patch) => set({ steps: f.steps.map((s, n) => (n === i ? { ...s, ...patch } : s)) })
  const names = inputNames(f.steps)

  function move(i, by) {
    const steps = [...f.steps]
    ;[steps[i], steps[i + by]] = [steps[i + by], steps[i]]
    set({ steps })
  }

  async function save(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await jiwaFlows.save(f)
      toast.ok('Workflow saved')
      onSaved()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <form className="jf-editor" onSubmit={save}>
      <h1>{f.id ? 'Edit workflow' : 'New workflow'}</h1>
      <label className="jf-field">
        Name
        <input
          value={f.name}
          onChange={(e) => set({ name: e.target.value })}
          maxLength={80}
          required
          placeholder="Start my work day"
        />
      </label>

      <h3>Steps</h3>
      <p>
        Jiwa finishes one step before it starts the next. Write {'{{topic}}'} in a command to be asked for it when the
        workflow starts.
      </p>
      <ol className="jf-edit-steps">
        {f.steps.map((s, i) => {
          const [kindName, Icon] = KINDS[s.kind]
          return (
            <li key={i}>
              <div className="jf-row">
                <Icon size={17} aria-hidden="true" />
                <select
                  aria-label={`Step ${i + 1} type`}
                  value={s.kind}
                  onChange={(e) => setStep(i, { kind: e.target.value })}
                >
                  {Object.entries(KINDS).map(([k, [name]]) => (
                    <option key={k} value={k}>
                      {name}
                    </option>
                  ))}
                </select>
                <span className="jw-push" />
                <button type="button" aria-label={`Move step ${i + 1} up`} disabled={!i} onClick={() => move(i, -1)}>
                  <ArrowUp size={15} />
                </button>
                <button
                  type="button"
                  aria-label={`Move step ${i + 1} down`}
                  disabled={i === f.steps.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown size={15} />
                </button>
                <button
                  type="button"
                  aria-label={`Remove step ${i + 1}`}
                  disabled={f.steps.length === 1}
                  onClick={() => set({ steps: f.steps.filter((_, n) => n !== i) })}
                >
                  <Trash2 size={15} />
                </button>
              </div>
              {s.kind === 'wait' ? (
                <label className="jf-inline">
                  Seconds
                  <input
                    type="number"
                    min={1}
                    max={600}
                    required
                    value={s.seconds_to_wait}
                    onChange={(e) => setStep(i, { seconds_to_wait: e.target.valueAsNumber || '' })}
                  />
                </label>
              ) : (
                <input
                  aria-label={`Step ${i + 1} ${kindName}`}
                  value={s.text}
                  maxLength={2000}
                  required={s.kind === 'command'}
                  onChange={(e) => setStep(i, { text: e.target.value })}
                  placeholder={s.kind === 'command' ? 'Notepad kholo' : 'What should you check before it goes on?'}
                />
              )}
              {s.kind === 'command' && (
                <div className="jf-options">
                  <label className="jf-inline">
                    If it fails
                    <select value={s.on_fail} onChange={(e) => setStep(i, { on_fail: e.target.value })}>
                      <option value="stop">Stop the workflow</option>
                      <option value="continue">Go to the next step</option>
                    </select>
                  </label>
                  <label className="jf-inline">
                    Try again
                    <select value={s.retries} onChange={(e) => setStep(i, { retries: Number(e.target.value) })}>
                      <option value={0}>Never</option>
                      <option value={1}>Once</option>
                      <option value={2}>Twice</option>
                      <option value={3}>3 times</option>
                    </select>
                  </label>
                  <label className="jf-inline">
                    Time limit
                    <select value={s.timeout} onChange={(e) => setStep(i, { timeout: Number(e.target.value) })}>
                      {[...new Set([30, 90, 180, 300, 600, s.timeout])]
                        .sort((a, b) => a - b)
                        .map((n) => (
                          <option key={n} value={n}>
                            {n < 120 ? `${n} seconds` : `${n / 60} minutes`}
                          </option>
                        ))}
                    </select>
                  </label>
                </div>
              )}
            </li>
          )
        })}
      </ol>
      <div className="jf-row">
        {Object.entries(KINDS).map(([k, [name, Icon]]) => (
          <button
            key={k}
            type="button"
            disabled={f.steps.length >= 20}
            onClick={() => set({ steps: [...f.steps, blankStep(k)] })}
          >
            <Icon size={15} /> Add {name.toLowerCase()}
          </button>
        ))}
      </div>

      {names.length > 0 && (
        <>
          <h3>Usual values</h3>
          <p>
            {f.trigger === 'manual'
              ? 'You can change these each time you start it.'
              : 'A scheduled run uses these, because nobody is there to type them.'}
          </p>
          {names.map((n) => (
            <label key={n} className="jf-field">
              {n}
              <input
                value={f.inputs[n] || ''}
                maxLength={500}
                onChange={(e) => set({ inputs: { ...f.inputs, [n]: e.target.value } })}
              />
            </label>
          ))}
        </>
      )}

      <h3>When it runs</h3>
      <div className="jf-row">
        <select aria-label="When it runs" value={f.trigger} onChange={(e) => set({ trigger: e.target.value })}>
          <option value="manual">When I start it</option>
          <option value="daily">At a set time</option>
          <option value="interval">Again and again</option>
        </select>
        {f.trigger === 'daily' && (
          <input
            type="time"
            aria-label="Time"
            required
            value={f.daily_time}
            onChange={(e) => set({ daily_time: e.target.value })}
          />
        )}
        {f.trigger === 'interval' && (
          <select
            aria-label="How often"
            value={f.interval_minutes}
            onChange={(e) => set({ interval_minutes: Number(e.target.value) })}
          >
            {INTERVALS.map(([m, label]) => (
              <option key={m} value={m}>
                {label}
              </option>
            ))}
          </select>
        )}
      </div>
      {f.trigger === 'daily' && (
        <div className="jf-days" role="group" aria-label="Days">
          {DAYS.map((d, i) => {
            const on = !f.weekdays.length || f.weekdays.includes(i)
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  const now = f.weekdays.length ? f.weekdays : [0, 1, 2, 3, 4, 5, 6]
                  const next = on ? now.filter((x) => x !== i) : [...now, i].sort()
                  if (next.length) set({ weekdays: next.length === 7 ? [] : next })
                }}
              >
                {d}
              </button>
            )
          })}
        </div>
      )}
      {f.trigger !== 'manual' && (
        <p>Your PC must be on and unlocked. If it was off at that time, the run is skipped, not started later.</p>
      )}

      {error && (
        <div className="jf-error" role="alert">
          {error}
        </div>
      )}
      <div className="jf-row jf-end">
        <button type="button" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button className="jw-primary" disabled={busy}>
          {busy && <Loader2 size={15} className="spin" />} Save workflow
        </button>
      </div>
    </form>
  )
}

/** Jiwa workflows: saved steps that Jiwa carries out one after another, by hand or on a schedule. */
export function JiwaFlows() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null)
  const [asking, setAsking] = useState(null) // { flow, values }: inputs needed before a start
  const [confirming, setConfirming] = useState('')
  const [open, setOpen] = useState('')
  const [busy, setBusy] = useState('')
  const alive = useRef(true)

  const load = useCallback(async () => {
    try {
      const d = await jiwaFlows.list()
      if (alive.current) {
        setData(d)
        setError('')
      }
    } catch (err) {
      if (alive.current) setError(err.message)
    }
  }, [])

  const active = data?.active
  useEffect(() => {
    alive.current = true
    void load()
    const id = setInterval(() => !document.hidden && void load(), active ? 1200 : 8000)
    return () => {
      alive.current = false
      clearInterval(id)
    }
  }, [load, !!active]) // eslint-disable-line react-hooks/exhaustive-deps

  async function act(name, fn, message) {
    setBusy(name)
    try {
      await fn()
      if (message) toast.ok(message)
      setAsking(null)
      setConfirming('')
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy('')
      void load()
    }
  }

  const start = (flow, inputs = {}) =>
    act(`run-${flow.id}`, () => jiwaFlows.run(flow.id, inputs), `${flow.name} started`)

  if (editing)
    return (
      <section className="jw-section">
        <Editor
          draft={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            void load()
          }}
        />
      </section>
    )

  return (
    <section className="jw-section">
      <div className="jf-row">
        <h1>Workflows</h1>
        <span className="jw-push" />
        <button className="jw-primary" onClick={() => setEditing(blankFlow())}>
          <Plus size={16} /> New workflow
        </button>
      </div>
      <p>Save several commands as one. Jiwa does them in order and checks each one worked.</p>
      {error && (
        <div className="jf-error" role="alert">
          {error} <button onClick={() => void load()}>Try again</button>
        </div>
      )}
      {!data && !error && <div className="skeleton" style={{ height: 120 }} />}

      {active && (
        <article className="jf-active" aria-live="polite">
          <div className="jf-row">
            <h3>{active.name}</h3>
            <span className="jw-push" />
            <small className={`jf-status ${active.status}`}>{STATUS[active.status]}</small>
            <button onClick={() => void act('stop', () => jiwaFlows.stop(active.id))} disabled={busy === 'stop'}>
              <Square size={14} /> Stop
            </button>
          </div>
          <Steps steps={active.steps} />
          {active.status === 'waiting' && (
            <div className="jf-row jf-end">
              <button onClick={() => void act('answer', () => jiwaFlows.answer(active.id, false))} disabled={!!busy}>
                Stop here
              </button>
              <button
                className="jw-primary"
                onClick={() => void act('answer', () => jiwaFlows.answer(active.id, true))}
                disabled={!!busy}
              >
                <Check size={15} /> Continue
              </button>
            </div>
          )}
        </article>
      )}

      {data?.flows.map((f) => (
        <article key={f.id}>
          <div className="jf-row">
            <h3>{f.name}</h3>
            <span className="jw-push" />
            <button
              className="jw-primary"
              disabled={!!active || busy === `run-${f.id}`}
              onClick={() => (f.input_names.length ? setAsking({ flow: f, values: { ...f.inputs } }) : void start(f))}
            >
              <Play size={14} /> Run
            </button>
            <button aria-label={`Edit ${f.name}`} onClick={() => setEditing(f)}>
              <Pencil size={15} />
            </button>
            <button aria-label={`Delete ${f.name}`} onClick={() => setConfirming(f.id)}>
              <Trash2 size={15} />
            </button>
          </div>
          <p className="jf-meta">
            <CalendarClock size={14} aria-hidden="true" /> {whenText(f)}
            {f.trigger !== 'manual' && !f.enabled && ' · paused'}
            {f.next_run_at &&
              ` · next ${new Date(f.next_run_at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`}
            {` · ${f.steps.length} step${f.steps.length > 1 ? 's' : ''}`}
            {f.last_status && ` · last run: ${(STATUS[f.last_status] || f.last_status).toLowerCase()}`}
          </p>
          {f.trigger !== 'manual' && (
            <label className="jf-inline">
              <input
                type="checkbox"
                checked={f.enabled}
                onChange={() => void act('toggle', () => jiwaFlows.save({ ...f, enabled: !f.enabled }))}
              />
              Run on schedule
            </label>
          )}
          {asking?.flow.id === f.id && (
            <form
              className="jf-ask"
              onSubmit={(e) => {
                e.preventDefault()
                void start(f, asking.values)
              }}
            >
              {f.input_names.map((n, i) => (
                <label key={n} className="jf-field">
                  {n}
                  <input
                    value={asking.values[n] || ''}
                    maxLength={500}
                    required
                    autoFocus={!i}
                    onChange={(e) => setAsking({ ...asking, values: { ...asking.values, [n]: e.target.value } })}
                  />
                </label>
              ))}
              <div className="jf-row jf-end">
                <button type="button" onClick={() => setAsking(null)}>
                  Cancel
                </button>
                <button className="jw-primary" disabled={!!busy || !!active}>
                  <Play size={14} /> Start
                </button>
              </div>
            </form>
          )}
          {confirming === f.id && (
            <div className="jf-row jf-end">
              <span>Delete this workflow?</span>
              <button onClick={() => setConfirming('')}>Keep it</button>
              <button
                className="jf-danger"
                onClick={() => void act('delete', () => jiwaFlows.remove(f.id), 'Workflow deleted')}
              >
                Delete
              </button>
            </div>
          )}
        </article>
      ))}

      {data && (
        <>
          <h3 className="jf-head">{data.flows.length ? 'More ideas' : 'Start with an example'}</h3>
          <div className="jf-templates">
            {data.templates.map(({ id, description, ...t }) => (
              <button key={id} onClick={() => setEditing(t)}>
                <strong>
                  <Copy size={14} aria-hidden="true" /> {t.name}
                </strong>
                <small>{description}</small>
              </button>
            ))}
          </div>
        </>
      )}

      {data?.runs.some((r) => r.id !== active?.id) && (
        <>
          <h3 className="jf-head">Past runs</h3>
          <ul className="jf-runs">
            {data.runs
              .filter((r) => r.id !== active?.id)
              .map((r) => (
                <li key={r.id}>
                  <button aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? '' : r.id)}>
                    <span>
                      {r.name}
                      <small>{r.message}</small>
                    </span>
                    <small className={`jf-status ${r.status}`}>{STATUS[r.status] || r.status}</small>
                    <small>
                      {new Date(r.started_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                    </small>
                  </button>
                  {open === r.id && r.steps.length > 0 && <Steps steps={r.steps} />}
                </li>
              ))}
          </ul>
        </>
      )}
    </section>
  )
}

import { Check, Loader2, Mic, RefreshCw, X, XCircle } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import {
  freefallAnswer,
  freefallModels,
  freefallRun,
  freefallStop,
  freefallView,
  stepText,
  useDeskStatus,
} from '../../lib/desktopAgents'
import { toast } from '../../lib/toast'
import { useVoiceCommand } from '../../lib/useVoiceCommand'
import { DeskGate, KeyLine } from './DeskGate'
import './desktop.css'
import './freefall-look.css'

const MODE_KEY = 'copilot.freefall.live'
const CONFIRM_SECONDS = 60
const EXAMPLES = ['Open Notepad and type hello from Freefall', 'Open Calculator and work out 128 times 24']
const STATUS = {
  idle: ['Ready', 'idle'],
  running: ['Working', 'work'],
  waiting: ['Waiting for you', 'wait'],
  done: ['Done', 'done'],
  failed: ['Failed', 'err'],
  stopped: ['Stopped', 'err'],
  elsewhere: ['Busy in another window', 'work'],
}

function sttLang() {
  try {
    return localStorage.getItem('life.sttLang') || 'en-IN'
  } catch {
    return 'en-IN'
  }
}

function readMode() {
  try {
    return localStorage.getItem(MODE_KEY) !== '0'
  } catch {
    return true
  }
}

/** Freefall's drop. */
function Drop({ size = 26, state = 'idle' }) {
  return (
    <svg className={`ff-drop ${state}`} viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
      <path d="M4 4 L15.2 7.4 A10.5 10.5 0 1 1 7.4 15.2 Z" />
      <circle cx="14.5" cy="14.5" r="3" />
    </svg>
  )
}

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

/** The story of a run: what it heard, looked at and did, as steps a person reads. */
function toSteps(lines, running, waiting) {
  const steps = []
  for (const ln of lines) {
    let text = null
    if (ln.kind === 'cmd') text = stepText(ln.text)
    else if (ln.kind === 'turn') text = 'Looked at the screen'
    else if (ln.kind === 'error') text = ln.text
    else if (ln.kind === 'say' && /^(heard|you said):/i.test(ln.text))
      text = `Heard ${ln.text.split(':').slice(1).join(':').trim()}`
    else if (ln.kind === 'say' && ln.text.startsWith('say:')) text = ln.text.slice(4).trim().replace(/^"|"$/g, '')
    if (text) steps.push({ n: ln.n, text, t: ln.t, kind: ln.kind === 'error' ? 'err' : 'done' })
  }
  if (running && steps.length) {
    const last = steps.at(-1)
    last.kind = waiting ? 'wait' : 'now'
    if (last.text === 'Looked at the screen') last.text = 'Looking at the screen…'
  }
  return steps
}

/** Freefall inside Autopilot, in Freefall's own look: ask, watch each step, answer its questions, stop any time. */
export function FreefallPage({ go }) {
  const { status, error, refresh } = useDeskStatus(8000)
  const [task, setTask] = useState('')
  const [live, setLive] = useState(readMode)
  const [busy, setBusy] = useState('')
  const [run, setRun] = useState(null)
  const [lines, setLines] = useState([])
  const [details, setDetails] = useState(false)
  const [now, setNow] = useState(() => Date.now() / 1000)
  const last = useRef(0)
  const log = useRef(null)

  const access = status?.access
  const ff = status?.freefall
  const startRef = useRef(null)
  // The microphone is the browser's own speech recognition (English, Hindi and Hinglish, here and on the online
  // site): the words become a typed task. Freefall's own microphone only understands English command words and
  // listens until it hears one, so it is used only where the browser cannot listen.
  const ear = useVoiceCommand({
    onCommand: (said) => {
      const text = said?.trim()
      if (text) {
        setTask(text)
        void startRef.current?.(false, text)
      }
    },
    wakeWord: '',
    lang: sttLang(),
  })
  const hearing = ear.listening || ear.pushing

  const merge = useCallback((view, reset = false) => {
    if (!view) return
    setRun(view)
    if (reset) last.current = 0
    setLines((old) => {
      const base = reset ? [] : old
      const fresh = view.lines.filter((ln) => ln.n > (base.at(-1)?.n || 0))
      return fresh.length ? [...base, ...fresh].slice(-1500) : base
    })
    last.current = Math.max(last.current, view.last || 0)
  }, [])

  const enabled = access?.enabled
  useEffect(() => {
    if (!enabled) return
    freefallView(0)
      .then((r) => merge(r.run, true))
      .catch(() => {})
  }, [enabled, merge])

  const running = run?.state === 'running'
  useEffect(() => {
    if (!running) return
    const id = setInterval(() => {
      setNow(Date.now() / 1000)
      freefallView(last.current)
        .then((r) => {
          merge(r.run)
          if (r.run && r.run.state !== 'running') void refresh()
        })
        .catch(() => {})
    }, 700)
    return () => clearInterval(id)
  }, [running, merge, refresh])

  useEffect(() => {
    const el = log.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lines.length, details])

  function chooseMode(value) {
    setLive(value)
    try {
      localStorage.setItem(MODE_KEY, value ? '1' : '0')
    } catch {
      /* storage unavailable */
    }
  }

  async function act(name, fn, after) {
    setBusy(name)
    try {
      const r = await fn()
      after?.(r)
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy('')
    }
  }

  const start = (voice, text = task.trim()) =>
    act(
      voice ? 'voice' : 'run',
      () => freefallRun({ task: voice ? '' : text, live, voice }),
      (r) => {
        merge(r, true)
        if (!voice) setTask('')
        setNow(Date.now() / 1000)
        void refresh()
      },
    )
  startRef.current = start
  const speak = () => {
    if (!ear.sttSupported) return void start(true)
    if (hearing) ear.stopListening()
    else ear.listenOnce()
  }
  const answer = (yes) =>
    act(
      yes ? 'yes' : 'no',
      () => freefallAnswer(yes),
      (r) => merge(r),
    )
  const stop = () =>
    act('stop', freefallStop, (r) => {
      if (r?.lines) merge(r)
      else if (r?.stopped_elsewhere) toast.ok('Stopped the task started from the other window. Freefall is ready.')
      void refresh()
    })
  const recheck = () =>
    act('models', freefallModels, (m) => {
      toast.ok(`Freefall will use ${m.planner}`)
      void refresh()
    })

  const waiting = Boolean(run?.confirm)
  const steps = useMemo(() => toSteps(lines, running, waiting), [lines, running, waiting])
  const elsewhere = Boolean(ff?.elsewhere) && !running
  const state = elsewhere ? 'elsewhere' : !run ? 'idle' : waiting ? 'waiting' : run.state
  const [statusText, statusClass] = STATUS[state] || STATUS.idle
  const elapsed = run ? Math.max(0, (run.ended || (running ? now : run.started)) - run.started) : 0
  const left = waiting ? Math.max(0, Math.ceil(CONFIRM_SECONDS - (now - run.confirm.at))) : 0
  const ready = access?.enabled && ff?.installed
  const earlier = (ff?.history || []).filter((h) => h.id !== run?.id).slice(0, 5)
  const shown = details ? lines : lines.filter((ln) => ln.kind !== 'detail' && ln.kind !== 'post')

  return (
    <div className="dk">
      <PageHeader id="freefall" cards={false} />

      <DeskGate access={access} error={!status && error} page="freefall" onRetry={refresh} />
      {!status && !error && <div className="skeleton" style={{ height: 160 }} />}

      {access?.enabled && ff && !ff.installed && (
        <section className="panel dk-gate">
          <XCircle size={20} aria-hidden="true" />
          <div>
            <h3>Freefall is not installed on this PC</h3>
            <p className="muted">
              Autopilot looks for it in <code>{ff.dir}</code>. Clone github.com/walidboulanouar/freefall there, then run{' '}
              <code>py -3.12 -m venv .venv</code> and <code>.venv\Scripts\pip install -e .[voice]</code>, or set{' '}
              <code>FREEFALL_DIR</code> in backend/.env.
            </p>
          </div>
        </section>
      )}

      {ready && (
        <div className="ff-layout">
          <section className="ff-pop" aria-label="Freefall">
            <header className="ff-head">
              <Drop state={statusClass} />
              <b>Freefall</b>
              <span className="ff-push" />
              <span className={`ff-status ${statusClass}`}>
                <i aria-hidden="true" />
                {statusText}
              </span>
            </header>

            <form
              className="ff-ask"
              onSubmit={(e) => {
                e.preventDefault()
                if (task.trim()) void start(false)
              }}
            >
              <button
                type="button"
                className={`ff-mic ${hearing ? 'on' : ''}`}
                onClick={speak}
                disabled={running || elsewhere || !!busy || !ff.key}
                title={
                  hearing ? 'Listening: say the task, or click to stop' : 'Say the task (English, Hindi or Hinglish)'
                }
                aria-label={hearing ? 'Stop listening' : 'Speak task'}
                aria-pressed={hearing}
              >
                {busy === 'voice' ? <Loader2 size={18} className="spin" /> : <Mic size={18} />}
              </button>
              <input
                value={hearing && ear.interim ? ear.interim : task}
                onChange={(e) => setTask(e.target.value)}
                placeholder={hearing ? 'Listening… say the task' : 'Ask Freefall to do something'}
                aria-label="Task for Freefall"
                maxLength={2000}
                disabled={running}
              />
              <button
                className="ff-go"
                disabled={!task.trim() || running || elsewhere || !!busy || !ff.key}
                aria-label="Start"
                title="Start (Enter)"
              >
                {busy === 'run' ? <Loader2 size={15} className="spin" /> : 'Start'}
              </button>
            </form>

            {ear.error && <p className="ff-modehint ff-warn">{ear.error}</p>}
            {elsewhere && (
              <div className="ff-elsewhere" role="status">
                <p>
                  Freefall is still working on a task started from another Autopilot window (or the online site), so a
                  new task cannot start yet.
                </p>
                <button type="button" onClick={stop} disabled={!!busy}>
                  {busy === 'stop' ? <Loader2 size={14} className="spin" /> : <X size={14} />} Stop that task
                </button>
              </div>
            )}

            <div className="ff-seg" role="radiogroup" aria-label="Mode">
              <button
                type="button"
                role="radio"
                aria-checked={!live}
                className={!live ? 'on' : ''}
                onClick={() => chooseMode(false)}
                disabled={running}
              >
                Dry-run
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={live}
                className={live ? 'on' : ''}
                onClick={() => chooseMode(true)}
                disabled={running}
              >
                Drive
              </button>
            </div>
            <p className="ff-modehint">
              {live
                ? 'Uses your pointer and keyboard. Press Esc twice to stop it; moving the mouse pauses it.'
                : 'Plans every step and shows it. Nothing is clicked or typed.'}
            </p>
            {!run && (
              <div className="ff-examples" aria-label="Examples">
                {EXAMPLES.map((x) => (
                  <button key={x} type="button" onClick={() => setTask(x)}>
                    {x}
                  </button>
                ))}
              </div>
            )}

            {run && (
              <>
                <div className="ff-rule" />
                <div className="ff-label">{running ? 'Now' : 'Last task'}</div>
                <div className="ff-card">
                  <div className="ff-cardhead">
                    <b>{run.task}</b>
                    <span className="ff-time">{clock(elapsed)}</span>
                    {running ? (
                      <button className="ff-stop" onClick={() => void stop()} disabled={busy === 'stop'}>
                        <i aria-hidden="true" />
                        Stop
                      </button>
                    ) : (
                      <span className={`ff-badge ${statusClass}`}>{run.live ? 'Drive' : 'Dry-run'}</span>
                    )}
                  </div>
                  <ol className="ff-steps">
                    {steps.map((s) => (
                      <li key={s.n} className={s.kind}>
                        <span className="ff-dot" aria-hidden="true">
                          {s.kind === 'done' && <Check size={12} strokeWidth={3} />}
                          {s.kind === 'err' && <X size={12} strokeWidth={3} />}
                        </span>
                        <span className="ff-steptext">{s.text}</span>
                        <span className="ff-steptime">
                          {s.kind === 'wait' ? `in ${left} s` : s.t != null ? `${s.t.toFixed(1)} s` : ''}
                        </span>
                      </li>
                    ))}
                    {running && !steps.length && (
                      <li className="now">
                        <span className="ff-dot" aria-hidden="true" />
                        <span className="ff-steptext">Getting ready…</span>
                      </li>
                    )}
                  </ol>
                  {run.result && !running && <p className={`ff-result ${statusClass}`}>{run.result}</p>}
                </div>

                {waiting && (
                  <div className="ff-confirm" role="alertdialog" aria-labelledby="ff-confirm-text">
                    <span className="ff-ring" style={{ '--p': left / CONFIRM_SECONDS }} aria-hidden="true">
                      {left}
                    </span>
                    <span id="ff-confirm-text" className="ff-confirm-text">
                      <b>{run.confirm.text}</b>
                      <small>in {left} s counts as Cancel</small>
                    </span>
                    <button className="ff-cancel" onClick={() => void answer(false)} disabled={!!busy}>
                      Cancel
                    </button>
                    <button className="ff-now" onClick={() => void answer(true)} disabled={!!busy}>
                      Now
                    </button>
                  </div>
                )}

                <label className="ff-toggle">
                  <input type="checkbox" checked={details} onChange={(e) => setDetails(e.target.checked)} />
                  Show the full log
                </label>
                {details && (
                  <ol className="ff-log" ref={log}>
                    {shown.map((ln) => (
                      <li key={ln.n} className={`k-${ln.kind}`}>
                        {ln.text}
                      </li>
                    ))}
                  </ol>
                )}
              </>
            )}

            {earlier.length > 0 && (
              <>
                <div className="ff-label">Earlier</div>
                <ul className="ff-history">
                  {earlier.map((h) => (
                    <li key={h.id}>
                      <span className={`ff-mini ${STATUS[h.state]?.[1] || 'idle'}`} aria-hidden="true" />
                      <span className="ff-htask">{h.task}</span>
                      <small>
                        {h.live ? 'Drive' : 'Dry-run'} · {new Date(h.started * 1000).toLocaleTimeString()}
                      </small>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          <aside className="ff-side">
            <h3>Setup</h3>
            <KeyLine hasKey={ff.key} go={go} what="Freefall" />
            <dl>
              <dt>Screen model</dt>
              <dd>{ff.planner || 'picked at the first run'}</dd>
              <dt>Voice model</dt>
              <dd>{ff.stt || 'picked at the first run'}</dd>
            </dl>
            <button className="btn ghost sm" onClick={() => void recheck()} disabled={!!busy || !ff.key}>
              {busy === 'models' ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Check models again
            </button>
            <ul>
              <li>Freefall looks at the screen under your mouse, then clicks and types to finish the task.</li>
              <li>Before sending, deleting, paying or typing passwords it stops and asks you here.</li>
              <li>It cannot control windows that run as administrator.</li>
            </ul>
          </aside>
        </div>
      )}
    </div>
  )
}

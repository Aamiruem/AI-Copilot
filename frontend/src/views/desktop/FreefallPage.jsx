import { ArrowUp, Check, ListPlus, Loader2, Mic, Play, RefreshCw, Settings2, X, XCircle } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  deskVia,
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
import { RemoteLink } from './RemoteLink'
import './desktop.css'
import './freefall-page.css'

const MODE_KEY = 'copilot.freefall.live'
const QUEUE_KEY = 'copilot.freefall.queue'
const AUTO_KEY = 'copilot.freefall.autonext'
const CONFIRM_SECONDS = 60
const POLL_MS = { api: 700, bridge: 700, relay: 1200 }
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

function stored(key, fallback) {
  try {
    const v = localStorage.getItem(key)
    return v == null ? fallback : JSON.parse(v)
  } catch {
    return fallback
  }
}
function store(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage unavailable */
  }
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

/** Freefall's drop, animated for its state: idle, listen, think, work, wait, done, err. */
function Drop({ size = 26, state = 'idle' }) {
  return (
    <span className={`ffp-drop ${state}`} style={{ '--s': `${size}px` }} aria-hidden="true">
      <svg viewBox="0 0 32 32" width={size} height={size}>
        <path d="M4 4 L15.2 7.4 A10.5 10.5 0 1 1 7.4 15.2 Z" />
        <circle cx="14.5" cy="14.5" r="3" />
      </svg>
    </span>
  )
}

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

/** The story of a run: what it heard, looked at and did, as steps a person reads. */
function toSteps(lines, running, waiting) {
  const steps = []
  for (const ln of lines) {
    let text = null
    if (ln.text.startsWith('⚡ ')) text = 'Instant route: done on this PC, no AI planning'
    else if (/^instant \d+: /.test(ln.text)) text = ln.text.replace(/^instant \d+: /, '')
    else if (ln.kind === 'cmd') text = stepText(ln.text)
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

/** Freefall inside Autopilot, in Freefall's own look: ask or queue tasks, watch each step, answer, stop any time. */
export function FreefallPage({ go }) {
  const { status, error, refresh } = useDeskStatus(8000)
  const [task, setTask] = useState('')
  const [live, setLive] = useState(readMode)
  const [busy, setBusy] = useState('')
  const [run, setRun] = useState(null)
  const [lines, setLines] = useState([])
  const [details, setDetails] = useState(false)
  const [setup, setSetup] = useState(false)
  const [queue, setQueue] = useState(() => stored(QUEUE_KEY, []))
  const [autoNext, setAutoNext] = useState(() => stored(AUTO_KEY, true))
  const [paused, setPaused] = useState(false)
  const [now, setNow] = useState(() => Date.now() / 1000)
  const last = useRef(0)
  const log = useRef(null)
  const input = useRef(null)
  const userStopped = useRef(false)
  const advanced = useRef(null)
  const sawRunning = useRef(null)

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
    }, POLL_MS[deskVia()] || 700) // through the relay every look is a round trip via the online server
    return () => clearInterval(id)
  }, [running, merge, refresh])

  useEffect(() => {
    const el = log.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lines.length, details])

  useEffect(() => store(QUEUE_KEY, queue), [queue])
  useEffect(() => store(AUTO_KEY, autoNext), [autoNext])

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

  const start = (voice, text = task.trim(), mode = live) =>
    act(
      voice ? 'voice' : 'run',
      () => freefallRun({ task: voice ? '' : text, live: mode, voice }),
      (r) => {
        merge(r, true)
        if (!voice) setTask('')
        setNow(Date.now() / 1000)
        setPaused(false)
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
  const stop = () => {
    userStopped.current = true
    return act('stop', freefallStop, (r) => {
      if (r?.lines) merge(r)
      else if (r?.stopped_elsewhere) toast.ok('Stopped the task started from the other window. Freefall is ready.')
      void refresh()
    })
  }
  const recheck = () =>
    act('models', freefallModels, (m) => {
      toast.ok(`Freefall will use ${m.planner}`)
      void refresh()
    })

  const addToQueue = (text = task.trim()) => {
    if (!text) return
    setQueue((q) => [...q, { id: `${Date.now()}-${q.length}`, text, live }].slice(0, 20))
    setTask('')
    input.current?.focus()
  }
  const runItem = (item) => {
    setQueue((q) => q.filter((x) => x.id !== item.id))
    void start(false, item.text, item.live)
  }
  const moveUp = (i) =>
    setQueue((q) => {
      if (i < 1) return q
      const next = [...q]
      ;[next[i - 1], next[i]] = [next[i], next[i - 1]]
      return next
    })

  const waiting = Boolean(run?.confirm)
  const steps = useMemo(() => toSteps(lines, running, waiting), [lines, running, waiting])
  const elsewhere = Boolean(ff?.elsewhere) && !running
  const state = elsewhere ? 'elsewhere' : !run ? 'idle' : waiting ? 'waiting' : run.state
  const [statusText, statusClass] =
    status?.stale && state === 'idle' ? ['Connecting…', 'idle'] : STATUS[state] || STATUS.idle
  const elapsed = run ? Math.max(0, (run.ended || (running ? now : run.started)) - run.started) : 0
  const left = waiting ? Math.max(0, Math.ceil(CONFIRM_SECONDS - (now - run.confirm.at))) : 0
  const ready = access?.enabled && ff?.installed
  const canStart = Boolean(ready && ff?.key) && !running && !elsewhere && !busy
  const earlier = (ff?.history || []).filter((h) => h.id !== run?.id).slice(0, 6)
  const shown = details ? lines : lines.filter((ln) => ln.kind !== 'detail' && ln.kind !== 'post')
  const thinking = running && (!steps.length || steps.at(-1).text === 'Looking at the screen…')
  const look = hearing
    ? 'listen'
    : waiting
      ? 'wait'
      : thinking
        ? 'think'
        : running || elsewhere
          ? 'work'
          : statusClass === 'done'
            ? 'done'
            : statusClass === 'err'
              ? 'err'
              : 'idle'

  // a run that you stop pauses the queue; any other finished run hands over to the next task
  if (running) sawRunning.current = run.id
  // only a run watched here hands over: opening the page after an old run must not start the saved queue
  const finished = run && !running && sawRunning.current === run.id ? run.id : null
  useEffect(() => {
    if (!finished) return
    if (userStopped.current) {
      userStopped.current = false
      advanced.current = finished
      if (queue.length) setPaused(true)
    }
  }, [finished, queue.length])
  useEffect(() => {
    if (!finished || !autoNext || paused || !queue.length || !canStart || advanced.current === finished) return
    const t = setTimeout(() => {
      advanced.current = finished
      runItem(queue[0])
    }, 1200)
    return () => clearTimeout(t)
    // runItem is recreated every render; the inputs listed decide when to hand over
  }, [finished, autoNext, paused, queue, canStart])

  // Ctrl+Space talks, as in Freefall's own app
  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey && e.code === 'Space' && ready && ff?.key && !running && !elsewhere) {
        e.preventDefault()
        speak()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div className="ffp">
      <header className="ffp-top">
        <Drop size={34} state={look} />
        <div className="ffp-title">
          <h1>Freefall</h1>
          <p>Talk, it clicks. Say or type a task, and Freefall looks at your screen and does it.</p>
        </div>
        {status?.remote && (
          <span className="ffp-remote" title="Running on your linked PC through Autopilot's server">
            {status.remote.name}
          </span>
        )}
        {ready && (
          <span className={`ffp-status ${statusClass}`} role="status">
            <i aria-hidden="true" />
            {statusText}
          </span>
        )}
        {ready && (
          <button
            type="button"
            className={`ffp-gear ${setup ? 'on' : ''}`}
            onClick={() => setSetup(!setup)}
            aria-expanded={setup}
            aria-label="Setup"
            title="Setup"
          >
            <Settings2 size={18} />
          </button>
        )}
      </header>

      <DeskGate access={access} error={!status && error} page="freefall" onRetry={refresh} />
      {!status && !error && <div className="skeleton" style={{ height: 220, borderRadius: 20 }} />}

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

      {ready && setup && (
        <section className="ffp-setup" aria-label="Setup">
          <KeyLine hasKey={ff.key} go={go} what="Freefall" />
          <dl>
            <div>
              <dt>Screen model</dt>
              <dd>{ff.planner || 'chosen at the first run'}</dd>
            </div>
            <div>
              <dt>Voice model</dt>
              <dd>{ff.stt || 'chosen at the first run'}</dd>
            </div>
          </dl>
          <button className="ffp-btn" onClick={() => void recheck()} disabled={!!busy || !ff.key}>
            {busy === 'models' ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Check models again
          </button>
          <p>
            Freefall asks here before it sends, deletes, pays or types a password. It cannot control windows that run as
            administrator.
          </p>
          <RemoteLink page="freefall" onChange={refresh} />
        </section>
      )}
      {ready && !ff.key && !setup && (
        <div className="ffp-banner">
          <KeyLine hasKey={false} go={go} what="Freefall" />
        </div>
      )}

      {ready && (
        <div className="ffp-grid">
          <div className="ffp-main">
            <section className="ffp-card ffp-compose" aria-label="Freefall">
              <form
                className="ffp-ask"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!task.trim()) return
                  if (running || elsewhere) addToQueue()
                  else if (canStart) void start(false)
                }}
              >
                <button
                  type="button"
                  className={`ffp-mic ${hearing ? 'on' : ''}`}
                  onClick={speak}
                  disabled={running || elsewhere || !!busy || !ff.key}
                  title={
                    hearing
                      ? 'Listening: say the task, or click to stop'
                      : 'Say the task in English, Hindi or Hinglish (Ctrl+Space)'
                  }
                  aria-label={hearing ? 'Stop listening' : 'Speak task'}
                  aria-pressed={hearing}
                >
                  {busy === 'voice' ? <Loader2 size={20} className="spin" /> : <Mic size={20} />}
                </button>
                <input
                  ref={input}
                  value={hearing && ear.interim ? ear.interim : task}
                  onChange={(e) => setTask(e.target.value)}
                  placeholder={
                    hearing
                      ? 'Listening… say the task'
                      : running
                        ? 'Type the next task to queue it'
                        : 'Ask Freefall to do something'
                  }
                  aria-label="Task for Freefall"
                  maxLength={2000}
                />
                <button
                  type="button"
                  className="ffp-queue-btn"
                  onClick={() => addToQueue()}
                  disabled={!task.trim() || !ff.key}
                  title="Add to the queue: tasks run one after another"
                  aria-label="Add to queue"
                >
                  <ListPlus size={17} />
                </button>
                <button
                  className="ffp-go"
                  disabled={!task.trim() || !canStart}
                  aria-label="Start"
                  title="Start (Enter)"
                >
                  {busy === 'run' ? <Loader2 size={15} className="spin" /> : 'Start'}
                </button>
              </form>

              {ear.error && <p className="ffp-hint warn">{ear.error}</p>}
              {elsewhere && (
                <div className="ffp-elsewhere" role="status">
                  <p>
                    Freefall is finishing a task started from another Autopilot window or the online site. New tasks go
                    to the queue until it is free.
                  </p>
                  <button type="button" onClick={stop} disabled={!!busy}>
                    {busy === 'stop' ? <Loader2 size={14} className="spin" /> : <X size={14} />} Stop that task
                  </button>
                </div>
              )}

              <div className="ffp-moderow">
                <div className="ffp-seg" role="radiogroup" aria-label="Mode">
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
                <p className="ffp-hint">
                  {live
                    ? 'Uses your pointer and keyboard. Press Esc twice to stop it; moving the mouse pauses it.'
                    : 'Plans every step and shows it. Nothing is clicked or typed.'}
                </p>
              </div>

              {!run && !task && (
                <div className="ffp-examples" aria-label="Examples">
                  {EXAMPLES.map((x) => (
                    <button key={x} type="button" onClick={() => setTask(x)}>
                      {x}
                    </button>
                  ))}
                </div>
              )}
            </section>

            {run ? (
              <section className={`ffp-card ffp-now ${statusClass}`} aria-label={running ? 'Now' : 'Last task'}>
                <div className="ffp-label">{running ? 'Now' : 'Last task'}</div>
                <div className="ffp-nowhead">
                  <b>{run.task}</b>
                  <span className="ffp-time">{clock(elapsed)}</span>
                  {running ? (
                    <button className="ffp-stop" onClick={() => void stop()} disabled={busy === 'stop'}>
                      <i aria-hidden="true" />
                      Stop
                    </button>
                  ) : (
                    <span className={`ffp-badge ${statusClass}`}>{run.live ? 'Drive' : 'Dry-run'}</span>
                  )}
                </div>
                <ol className="ffp-steps">
                  {steps.map((s) => (
                    <li key={s.n} className={s.kind}>
                      <span className="ffp-dot" aria-hidden="true">
                        {s.kind === 'done' && <Check size={12} strokeWidth={3} />}
                        {s.kind === 'err' && <X size={12} strokeWidth={3} />}
                      </span>
                      <span className="ffp-steptext">{s.text}</span>
                      <span className="ffp-steptime">
                        {s.kind === 'wait' ? `in ${left} s` : s.t != null ? `${s.t.toFixed(1)} s` : ''}
                      </span>
                    </li>
                  ))}
                  {running && !steps.length && (
                    <li className="now">
                      <span className="ffp-dot" aria-hidden="true" />
                      <span className="ffp-steptext">Getting ready…</span>
                    </li>
                  )}
                </ol>
                {run.result && !running && <p className={`ffp-result ${statusClass}`}>{run.result}</p>}

                {waiting && (
                  <div className="ffp-confirm" role="alertdialog" aria-labelledby="ffp-confirm-text">
                    <span className="ffp-ring" style={{ '--p': left / CONFIRM_SECONDS }} aria-hidden="true">
                      {left}
                    </span>
                    <span id="ffp-confirm-text" className="ffp-confirm-text">
                      <b>{run.confirm.text}</b>
                      <small>No answer in {left} s counts as Cancel</small>
                    </span>
                    <button className="ffp-cancel" onClick={() => void answer(false)} disabled={!!busy}>
                      Cancel
                    </button>
                    <button className="ffp-yes" onClick={() => void answer(true)} disabled={!!busy}>
                      Now
                    </button>
                  </div>
                )}

                <label className="ffp-toggle">
                  <input type="checkbox" checked={details} onChange={(e) => setDetails(e.target.checked)} />
                  Show the full log
                </label>
                {details && (
                  <ol className="ffp-log" ref={log}>
                    {shown.map((ln) => (
                      <li key={ln.n} className={`k-${ln.kind}`}>
                        {ln.text}
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            ) : (
              <section className="ffp-card ffp-idle" aria-label="Waiting for a task">
                <Drop size={64} state={look} />
                <div>
                  <b>{hearing ? 'Listening…' : 'Waiting for a task'}</b>
                  <p>Try Dry-run first: it shows every step without touching anything.</p>
                  <div className="ffp-keys">
                    <span>
                      <kbd>Enter</kbd> start
                    </span>
                    <span>
                      <kbd>Ctrl</kbd> + <kbd>Space</kbd> talk
                    </span>
                    <span>
                      <kbd>Esc</kbd> <kbd>Esc</kbd> stops Drive
                    </span>
                  </div>
                </div>
              </section>
            )}
          </div>

          <aside className="ffp-side">
            <section className="ffp-card" aria-label="Up next">
              <div className="ffp-sidehead">
                <h2>Up next</h2>
                {queue.length > 0 && <span className="ffp-count">{queue.length}</span>}
                <span className="ffp-push" />
                {queue.length > 0 && (
                  <button type="button" className="ffp-link" onClick={() => setQueue([])}>
                    Clear
                  </button>
                )}
              </div>
              {queue.length === 0 ? (
                <p className="ffp-empty">
                  Add several tasks with the <ListPlus size={13} aria-label="queue" /> button. Freefall does them one
                  after another.
                </p>
              ) : (
                <ol className="ffp-queue">
                  {queue.map((q, i) => (
                    <li key={q.id}>
                      <span className="ffp-qn">{i + 1}</span>
                      <span className="ffp-qtext">
                        {q.text}
                        <small>{q.live ? 'Drive' : 'Dry-run'}</small>
                      </span>
                      {i > 0 && (
                        <button
                          type="button"
                          onClick={() => moveUp(i)}
                          aria-label={`Move up: ${q.text}`}
                          title="Move up"
                        >
                          <ArrowUp size={14} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => runItem(q)}
                        disabled={!canStart}
                        aria-label={`Run now: ${q.text}`}
                        title="Run now"
                      >
                        <Play size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setQueue((all) => all.filter((x) => x.id !== q.id))}
                        aria-label={`Remove: ${q.text}`}
                        title="Remove"
                      >
                        <X size={14} />
                      </button>
                    </li>
                  ))}
                </ol>
              )}
              {queue.length > 0 && (
                <div className="ffp-qfoot">
                  <label className="ffp-toggle">
                    <input type="checkbox" checked={autoNext} onChange={(e) => setAutoNext(e.target.checked)} />
                    Run one after another
                  </label>
                  {paused ? (
                    <button type="button" className="ffp-btn" onClick={() => runItem(queue[0])} disabled={!canStart}>
                      Resume queue
                    </button>
                  ) : (
                    !running && (
                      <button type="button" className="ffp-btn" onClick={() => runItem(queue[0])} disabled={!canStart}>
                        <Play size={13} /> Run queue
                      </button>
                    )
                  )}
                </div>
              )}
              {paused && queue.length > 0 && <p className="ffp-hint">Paused because you stopped the last task.</p>}
            </section>

            {earlier.length > 0 && (
              <section className="ffp-card" aria-label="Earlier">
                <div className="ffp-sidehead">
                  <h2>Earlier</h2>
                </div>
                <ul className="ffp-history">
                  {earlier.map((h) => (
                    <li key={h.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setTask(h.task)
                          input.current?.focus()
                        }}
                        title="Use this task again"
                      >
                        <span className={`ffp-mini ${STATUS[h.state]?.[1] || 'idle'}`} aria-hidden="true" />
                        <span className="ffp-htask">{h.task}</span>
                        <small>
                          {h.live ? 'Drive' : 'Dry-run'} · {new Date(h.started * 1000).toLocaleTimeString()}
                        </small>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </aside>
        </div>
      )}
    </div>
  )
}

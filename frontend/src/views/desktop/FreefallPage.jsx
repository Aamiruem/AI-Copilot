import {
  CheckCircle2,
  CircleStop,
  Eye,
  Loader2,
  Mic,
  MousePointerClick,
  Play,
  RefreshCw,
  ShieldQuestion,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import {
  freefallAnswer,
  freefallModels,
  freefallRun,
  freefallStop,
  freefallView,
  useDeskStatus,
} from '../../lib/desktopAgents'
import { toast } from '../../lib/toast'
import { DeskGate, KeyLine } from './DeskGate'
import './desktop.css'

const MODE_KEY = 'copilot.freefall.live'
const EXAMPLES = [
  'Open Notepad and type hello from Freefall',
  'Open Calculator and work out 128 times 24',
  'Scroll down this page',
]
const STATE_LABEL = { running: 'Working', done: 'Finished', failed: 'Failed', stopped: 'Stopped' }

function readMode() {
  try {
    return localStorage.getItem(MODE_KEY) !== '0'
  } catch {
    return true
  }
}

/** Freefall inside Autopilot: give it a task, watch each step, answer its safety questions, stop it any time. */
export function FreefallPage({ go }) {
  const { status, error, refresh } = useDeskStatus(8000)
  const [task, setTask] = useState('')
  const [live, setLive] = useState(readMode)
  const [busy, setBusy] = useState('')
  const [run, setRun] = useState(null)
  const [lines, setLines] = useState([])
  const [details, setDetails] = useState(false)
  const last = useRef(0)
  const feed = useRef(null)

  const access = status?.access
  const ff = status?.freefall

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

  // pick up a run that is already going (started from another tab, or before a reload)
  useEffect(() => {
    if (!access?.enabled) return
    freefallView(0)
      .then((r) => merge(r.run, true))
      .catch(() => {})
  }, [access?.enabled, merge])

  const running = run?.state === 'running'
  useEffect(() => {
    if (!running) return
    const id = setInterval(() => {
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
    const el = feed.current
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

  async function start(voice) {
    setBusy(voice ? 'voice' : 'run')
    try {
      merge(await freefallRun({ task: voice ? '' : task.trim(), live, voice }), true)
      if (!voice) setTask('')
      void refresh()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy('')
    }
  }

  async function answer(yes) {
    setBusy(yes ? 'yes' : 'no')
    try {
      merge(await freefallAnswer(yes))
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy('')
    }
  }

  async function stop() {
    setBusy('stop')
    try {
      merge(await freefallStop())
      void refresh()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy('')
    }
  }

  async function recheck() {
    setBusy('models')
    try {
      const m = await freefallModels()
      toast.ok(`Freefall will use ${m.planner}`)
      void refresh()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy('')
    }
  }

  const ready = access?.enabled && ff?.installed
  const shown = details ? lines : lines.filter((ln) => ln.kind !== 'detail' && ln.kind !== 'post')
  return (
    <div className="dk">
      <PageHeader id="freefall">
        {ready && (
          <span className={`state ${running ? 'on' : ''}`}>
            {running ? <Loader2 size={13} className="spin" /> : <CheckCircle2 size={13} />}
            {running ? `Working${run.live ? ' live' : ' (dry run)'}` : 'Ready'}
          </span>
        )}
        {running && (
          <button className="btn danger" onClick={() => void stop()} disabled={busy === 'stop'}>
            {busy === 'stop' ? <Loader2 size={15} className="spin" /> : <CircleStop size={15} />} Stop
          </button>
        )}
      </PageHeader>

      <DeskGate access={access} error={!status && error} />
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
        <div className="dk-grid">
          <div className="dk-col">
            <section className="panel dk-main" aria-labelledby="dk-ff-task">
              <h3 id="dk-ff-task">What should Freefall do on your screen?</h3>
              <form
                className="dk-ask"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (task.trim()) void start(false)
                }}
              >
                <input
                  value={task}
                  onChange={(e) => setTask(e.target.value)}
                  placeholder="e.g. Open Notepad and type a shopping list"
                  aria-label="Task for Freefall"
                  maxLength={2000}
                  disabled={running}
                />
                <button className="btn primary" disabled={!task.trim() || running || !!busy || !ff.key}>
                  {busy === 'run' ? <Loader2 size={15} className="spin" /> : <Play size={15} />} Start
                </button>
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => void start(true)}
                  disabled={running || !!busy || !ff.key}
                  title="Say the task into your microphone"
                >
                  {busy === 'voice' ? <Loader2 size={15} className="spin" /> : <Mic size={15} />} Speak task
                </button>
              </form>
              <div className="dk-modes" role="radiogroup" aria-label="Mode">
                <button
                  type="button"
                  role="radio"
                  aria-checked={live}
                  className={`dk-mode ${live ? 'on' : ''}`}
                  onClick={() => chooseMode(true)}
                  disabled={running}
                >
                  <MousePointerClick size={16} />
                  <span>
                    <b>Live</b>
                    <small>Moves the mouse and types for real</small>
                  </span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={!live}
                  className={`dk-mode ${!live ? 'on' : ''}`}
                  onClick={() => chooseMode(false)}
                  disabled={running}
                >
                  <Eye size={16} />
                  <span>
                    <b>Dry run</b>
                    <small>Only shows what it would do</small>
                  </span>
                </button>
              </div>
              {live && (
                <p className="dk-warn">
                  In live mode Freefall uses your mouse and keyboard. <b>Press Esc twice</b> to stop it, or press{' '}
                  <b>Stop</b> here. Moving your mouse pauses it.
                </p>
              )}
              <div className="dk-chips" aria-label="Examples">
                {EXAMPLES.map((x) => (
                  <button key={x} type="button" className="dk-chip" onClick={() => setTask(x)} disabled={running}>
                    {x}
                  </button>
                ))}
              </div>
            </section>

            {run?.confirm && (
              <section className="panel dk-confirm" role="alertdialog" aria-labelledby="dk-ff-confirm">
                <ShieldQuestion size={22} aria-hidden="true" />
                <div>
                  <h3 id="dk-ff-confirm">Freefall is asking before it continues</h3>
                  <p>{run.confirm.text}</p>
                  <small className="muted">No answer within a minute counts as No.</small>
                </div>
                <div className="dk-confirm-actions">
                  <button className="btn primary" onClick={() => void answer(true)} disabled={!!busy}>
                    Yes, do it
                  </button>
                  <button className="btn ghost" onClick={() => void answer(false)} disabled={!!busy}>
                    No, skip it
                  </button>
                </div>
              </section>
            )}

            {run && (
              <section className="panel dk-feedbox" aria-labelledby="dk-ff-feed">
                <div className="dk-feedhead">
                  <h3 id="dk-ff-feed">
                    {run.task} <span className={`dk-badge ${run.state}`}>{STATE_LABEL[run.state]}</span>
                  </h3>
                  <label className="dk-toggle">
                    <input type="checkbox" checked={details} onChange={(e) => setDetails(e.target.checked)} />
                    Technical details
                  </label>
                </div>
                <ol className="dk-feed" ref={feed} aria-live="polite">
                  {shown.map((ln) => (
                    <li key={ln.n} className={`k-${ln.kind}`}>
                      {ln.text}
                    </li>
                  ))}
                  {running && (
                    <li className="k-wait">
                      <Loader2 size={13} className="spin" /> working…
                    </li>
                  )}
                </ol>
                {run.result && !running && (
                  <p className={`dk-result ${run.state}`}>
                    {run.state === 'done' ? <CheckCircle2 size={16} /> : <XCircle size={16} />} {run.result}
                  </p>
                )}
              </section>
            )}
          </div>

          <aside className="panel dk-side">
            <h3>Setup</h3>
            <KeyLine hasKey={ff.key} go={go} what="Freefall" />
            <dl className="dk-facts">
              <dt>Screen model</dt>
              <dd>{ff.planner || 'chosen at the first run'}</dd>
              <dt>Voice model</dt>
              <dd>{ff.stt || 'chosen at the first run'}</dd>
            </dl>
            <button className="btn ghost sm" onClick={() => void recheck()} disabled={!!busy || !ff.key}>
              {busy === 'models' ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Check models again
            </button>
            <ul className="dk-notes">
              <li>Freefall looks at the screen under your mouse, then clicks and types to finish the task.</li>
              <li>It asks you here before sending, deleting, paying or typing passwords.</li>
              <li>It cannot control windows that run as administrator.</li>
            </ul>
            {ff.history?.length > 0 && (
              <>
                <h3>Recent tasks</h3>
                <ul className="dk-history">
                  {ff.history.map((h) => (
                    <li key={h.id}>
                      <span className={`dk-badge ${h.state}`}>{STATE_LABEL[h.state]}</span>
                      <span className="dk-htask">{h.task}</span>
                      <small className="muted">
                        {h.live ? 'live' : 'dry run'} · {new Date(h.started * 1000).toLocaleTimeString()}
                      </small>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </aside>
        </div>
      )}
    </div>
  )
}

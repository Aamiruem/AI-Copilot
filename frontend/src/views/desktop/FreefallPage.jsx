import {
  Check,
  Ear,
  ListPlus,
  Loader2,
  Mic,
  MonitorPlay,
  RefreshCw,
  Settings2,
  Volume2,
  VolumeX,
  X,
  XCircle,
  Zap,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  deskVia,
  freefallAnswer,
  freefallModels,
  freefallRun,
  freefallStop,
  freefallView,
  useDeskStatus,
} from '../../lib/desktopAgents'
import { quickPlan, stepLabel } from '../../lib/hands'
import { toast } from '../../lib/toast'
import { useHands } from '../jarvis/useHands'
import { useScreen } from '../jarvis/useScreen'
import { pageCommand } from '../skydive/skydiveBrain'
import { DidYouSay, useCarefulVoice } from '../skydive/useCarefulVoice'
import { useSpeaker } from '../skydive/useSkydive'
import { useUltronVoice } from '../ultron/ultronTalk'
import { DeskGate, KeyLine } from './DeskGate'
import {
  clock,
  CONFIRM_SECONDS,
  Drop,
  EXAMPLES,
  LiveScreen,
  Question,
  Queue,
  replyIn,
  STATUS,
  Steps,
  toSteps,
} from './FreefallParts'
import { outcome, ownCommand, queued, WAKE } from './freefallVoice'
import { RemoteLink } from './RemoteLink'
import './desktop.css'
import './freefall-page.css'

const MODE_KEY = 'copilot.freefall.live'
const QUEUE_KEY = 'copilot.freefall.queue'
const AUTO_KEY = 'copilot.freefall.autonext'
const POLL_MS = { api: 400, bridge: 400, relay: 1200 }
const HANDS_KIND = { now: 'now', done: 'done', ask: 'wait', failed: 'err', stopped: 'err', next: 'next' }
const ASK_BOX = { box: 'ffp-heard', row: 'ffp-heard-row', button: 'ffp-btn' }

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

function useStored(key, first) {
  const [value, set] = useState(() => stored(key, first))
  useEffect(() => store(key, value), [key, value])
  return [value, set]
}

/**
 * Freefall inside Autopilot: say or type a task and it is done on the PC. Steps that are understood (open, type, click,
 * scroll...) are done at once by the program on this PC; the rest goes to Freefall, which looks at the screen.
 */
export function FreefallPage({ go }) {
  const { status, error, refresh } = useDeskStatus(8000)
  const [task, setTask] = useState('')
  const [live, setLive] = useState(readMode)
  const [busy, setBusy] = useState('')
  const [run, setRun] = useState(null) // Freefall's own run, as the PC reports it
  const [lines, setLines] = useState([])
  const [job, setJob] = useState(null) // steps done at once, a plan, or a run that is being started
  const [pending, setPending] = useState(null) // a step done at once that needs a yes
  const [details, setDetails] = useState(false)
  const [setup, setSetup] = useState(false)
  const [queue, setQueue] = useStored(QUEUE_KEY, [])
  const [autoNext, setAutoNext] = useStored(AUTO_KEY, true)
  const [aloud, setAloud] = useStored('copilot.freefall.aloud', true)
  const [handsFree, setHandsFree] = useStored('copilot.freefall.handsfree', false)
  const [speed, setSpeed] = useStored('copilot.freefall.speed', 'fast')
  const [view, setView] = useStored('copilot.freefall.screen', 'auto') // auto: while it drives | on | off
  const [paused, setPaused] = useState(false)
  const [mine, setMine] = useState([]) // tasks done at once here; the PC only remembers Freefall's own runs
  const [now, setNow] = useState(() => Date.now() / 1000)
  const last = useRef(0)
  const log = useRef(null)
  const input = useRef(null)
  const userStopped = useRef(false)
  const cancelled = useRef(false)
  const advanced = useRef(null)
  const watched = useRef(null) // the task started or seen running here
  const plan = useRef(null)
  const agentRun = useRef({ id: '', title: '', before: [] })
  const lastTask = useRef(null)
  const bySpeech = useRef(false)

  const access = status?.access
  const ff = status?.freefall
  const ready = Boolean(access?.enabled && ff?.installed)
  const local = deskVia() !== 'relay' // the page is open on the PC itself
  const { jv } = useUltronVoice()
  const speaker = useSpeaker(jv)
  const say = (text) => (aloud && text ? speaker.say(text) : Promise.resolve())

  const merge = useCallback((next, reset = false) => {
    if (!next) return
    setRun(next)
    if (reset) last.current = 0
    setLines((old) => {
      const base = reset ? [] : old
      const fresh = next.lines.filter((ln) => ln.n > (base.at(-1)?.n || 0))
      return fresh.length ? [...base, ...fresh].slice(-1500) : base
    })
    last.current = Math.max(last.current, next.last || 0)
  }, [])

  const enabled = access?.enabled
  useEffect(() => {
    if (!enabled) return
    freefallView(0)
      .then((r) => merge(r.run, true))
      .catch(() => {})
  }, [enabled, merge])

  // ---- what is shown: one task, whoever does it
  const askConfirm = useCallback((text, yes) => setPending({ text, yes, at: Date.now() / 1000 }), [])
  const handsEnd = useRef(null)
  const hands = useHands({ askConfirm, pending, onEnd: (r) => handsEnd.current?.(r) })
  const shown = job
    ? { ...job, confirm: job.state === 'running' ? pending : null }
    : run && { ...run, task: agentRun.current.id === run.id ? agentRun.current.title : run.task }
  const running = shown?.state === 'running'
  const agentRunning = !job && run?.state === 'running'
  const waiting = Boolean(shown?.confirm)
  const steps = useMemo(() => {
    const plain = (list, kind) => list.map((text, i) => ({ n: `b${i}`, text, kind }))
    if (job?.kind === 'hands') {
      const states = hands.view.title === job.id ? hands.view.steps : []
      return job.steps.map((text, i) => ({ n: i, text, kind: HANDS_KIND[states[i]?.state] || 'next' }))
    }
    if (job?.kind === 'plan') return plain(job.steps, 'next')
    if (job) return [...plain(job.before, 'done'), { n: 'look', text: 'Looking at the screen…', kind: 'now' }]
    const before = run && agentRun.current.id === run.id ? agentRun.current.before : []
    return [...plain(before, 'done'), ...toSteps(lines, run?.state === 'running', Boolean(run?.confirm))]
  }, [job, run, lines, hands.view])

  useEffect(() => {
    if (!agentRunning) return
    const id = setInterval(() => {
      freefallView(last.current)
        .then((r) => {
          merge(r.run)
          if (r.run && r.run.state !== 'running') void refresh()
        })
        .catch(() => {})
    }, POLL_MS[deskVia()] || 400) // through the relay every look is a round trip via the online server
    return () => clearInterval(id)
  }, [agentRunning, merge, refresh])
  useEffect(() => {
    if (!running) return
    const id = setInterval(() => setNow(Date.now() / 1000), 250)
    return () => clearInterval(id)
  }, [running])
  useEffect(() => {
    const el = log.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lines.length, details])

  function chooseMode(value) {
    setLive(value)
    store(MODE_KEY, value ? 1 : 0)
  }

  async function act(name, fn, after) {
    setBusy(name)
    try {
      after?.(await fn())
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy('')
    }
  }

  // ---- doing a task
  const finish = (state, result) => setJob((j) => j && { ...j, state, result, ended: Date.now() / 1000 })
  const newJob = (kind, text, mode, more) => {
    const id = `here-${Date.now()}`
    watched.current = id
    setNow(Date.now() / 1000)
    setJob({ id, kind, task: text, live: mode, state: 'running', started: Date.now() / 1000, result: '', ...more })
    return id
  }
  /** Freefall itself: it looks at the screen, plans and does it. `before`: what was already done at once. */
  const askAgent = async (text, { mode = live, title = text, before = [], voice = false } = {}) => {
    newJob('start', title || 'Listening on the PC…', mode, { before })
    if (!ff?.key) return finish('failed', 'This task needs a look at the screen. Connect your Gemini key first.')
    try {
      const r = await freefallRun({ task: text, live: mode, voice, ...(speed === 'careful' && { speed }) })
      agentRun.current = { id: r.id, title: title || r.task, before }
      watched.current = r.id
      merge(r, true)
      setJob(null)
      if (cancelled.current) void stopAgent()
    } catch (e) {
      finish('failed', e.message)
    }
    return void refresh()
  }
  const start = (text, mode = live, voice = false) => {
    speaker.hush()
    cancelled.current = false
    userStopped.current = false
    setPaused(false)
    setPending(null)
    if (voice) return void askAgent('', { mode, title: '', voice })
    lastTask.current = { text, mode }
    const quick = local ? quickPlan(text) : null
    if (!quick || (!mode && quick.rest)) return void askAgent(text, { mode })
    const labels = quick.steps.map(stepLabel)
    if (!mode) {
      newJob('plan', text, false, { steps: labels, state: 'done', ended: Date.now() / 1000 })
      return finish('done', `I would do ${labels.length === 1 ? 'this' : `these ${labels.length} steps`} at once.`)
    }
    plan.current = { text, labels, rest: quick.rest }
    return void hands.start(quick.steps, newJob('hands', text, true, { steps: labels }))
  }
  handsEnd.current = ({ ok, said, at, status: code }) => {
    const p = plan.current
    if (!p || cancelled.current) return
    if (ok && p.rest) return void askAgent(p.rest, { mode: true, title: p.text, before: p.labels })
    if (ok) return finish('done', p.labels.length > 1 ? `Done: all ${p.labels.length} steps.` : said)
    // a button or app that can't be found by name: Freefall looks for it on the screen
    if (ff?.key && (code === 0 || (code === 404 && !said.startsWith('Which one')))) {
      const left = [...p.labels.slice(at), ...(p.rest ? [p.rest] : [])].join(', then ')
      return void askAgent(at ? left : p.text, { mode: true, title: p.text, before: p.labels.slice(0, at) })
    }
    return finish('failed', said)
  }

  const answer = (yes) => {
    if (!job)
      return act(
        yes ? 'yes' : 'no',
        () => freefallAnswer(yes),
        (r) => merge(r),
      )
    const p = pending
    if (!p) return undefined
    setPending(null)
    if (yes) return void p.yes()
    hands.stop()
    return finish('stopped', 'You said no, so I left it.')
  }
  const stopAgent = () =>
    act('stop', freefallStop, (r) => {
      if (r?.lines) merge(r)
      else if (r?.stopped_elsewhere) toast.ok('Stopped the task started from the other window. Freefall is ready.')
      void refresh()
    })
  const stop = () => {
    speaker.hush()
    userStopped.current = true
    if (!job) return stopAgent()
    cancelled.current = true
    hands.stop()
    setPending(null)
    return finish('stopped', '')
  }

  const elsewhere = Boolean(ff?.elsewhere) && !running
  const canStart = ready && !running && !elsewhere && !busy
  const addToQueue = (text) => {
    if (!text) return
    setQueue((q) => [...q, { id: `${Date.now()}-${q.length}`, text, live }].slice(0, 20))
    setTask('')
  }
  const runItem = (item) => {
    setQueue((q) => q.filter((x) => x.id !== item.id))
    start(item.text, item.live)
  }

  // ---- a finished task: say how it went, remember it, hand over to the next one
  const finished = shown && !running && watched.current === shown.id ? shown.id : null
  if (agentRunning) watched.current = run.id
  const result = shown && !running ? outcome(shown, job ? '' : replyIn(lines)) : ''
  const told = useRef(null)
  useEffect(() => {
    if (!finished || told.current === finished) return
    told.current = finished
    if (job) setMine((m) => [job, ...m].slice(0, 6))
    void say(result)
    if (userStopped.current) {
      userStopped.current = false
      advanced.current = finished
      if (queue.length) setPaused(true)
    }
  })
  useEffect(() => {
    if (!finished || !autoNext || paused || !queue.length || !canStart || advanced.current === finished) return
    const t = setTimeout(() => {
      advanced.current = finished
      runItem(queue[0])
    }, 900)
    return () => clearTimeout(t)
    // runItem is recreated every render; the inputs listed decide when to hand over
  }, [finished, autoNext, paused, queue, canStart]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- voice: "Hey Freefall, open Notepad", "yes", "stop"
  const planned = job?.kind === 'plan' || (!running && shown?.state === 'done' && !shown.live)
  const context = useRef({})
  context.current = { waiting, dryDone: planned }
  const env = useMemo(() => ({ own: (t) => ownCommand(t, context.current) }), [])
  const real = () => lastTask.current && start(lastTask.current.text, true)
  const handle = (raw, source = 'text') => {
    const q = String(raw || '')
      .replace(WAKE, '')
      .trim()
    if (!q || !ready) return undefined
    bySpeech.current = source === 'voice'
    const c = pageCommand(q, env)
    switch (c?.do) {
      case 'hush':
      case 'stopAll':
        setTask('')
        return running || elsewhere ? stop() : speaker.hush()
      case 'yes':
      case 'no':
        setTask('')
        return answer(c.do === 'yes')
      case 'real':
        setTask('')
        return real()
      case 'mode':
        if (running) break
        setTask('')
        chooseMode(c.value)
        return say(c.value ? 'Drive is on. I will really do it.' : 'Dry-run is on. I will only plan.')
      case 'screen':
        setTask('')
        return setView(c.value ? 'on' : 'off')
      case 'clearQueue':
        setTask('')
        setQueue([])
        return say('The queue is empty.')
      case 'runQueue':
        setTask('')
        return queue.length && canStart ? runItem(queue[0]) : say('There is nothing waiting.')
      case 'again':
        if (!lastTask.current || !canStart) break
        setTask('')
        return start(lastTask.current.text, lastTask.current.mode)
      case 'voiceOn':
      case 'voiceOff':
        setTask('')
        speaker.hush()
        return setAloud(c.do === 'voiceOn')
      case 'listen':
        setTask('')
        return setHandsFree(c.value !== 'push')
      default:
    }
    const next = queued(q)
    if (next || running || elsewhere) {
      addToQueue(next || q)
      return void (source === 'voice' && say('Added to the queue.'))
    }
    if (!canStart) return undefined
    setTask('')
    return start(q)
  }
  const handleRef = useRef(handle)
  handleRef.current = handle
  const {
    voice: ear,
    check,
    act: accept,
    dismiss,
    ignored,
    forget,
  } = useCarefulVoice({
    wake: 'freefall',
    listen: ready && handsFree ? 'wake' : 'push',
    lang: sttLang(),
    env,
    jv,
    speaker,
    aloud,
    onCommand: (q) => {
      forget()
      handleRef.current(q, 'voice')
    },
    quick: 'page',
  })
  const hearing = ear.pushing || Boolean(ear.interim)
  const talk = () => {
    jv.unlock()
    speaker.hush()
    // Freefall's own microphone only understands English command words, so it is used only where the browser can't listen
    if (!ear.sttSupported) return canStart ? start('', live, true) : undefined
    return ear.pushing ? ear.stopListening() : ear.listenOnce()
  }

  // a question is also asked aloud, and a spoken "yes" or "no" answers it: a click would take the PC's focus away
  const question = shown?.confirm?.text.replace(/\s*\([^)]*\)\.?$/, '')
  const askedAt = shown?.confirm?.at
  const waitingRef = useRef(false)
  waitingRef.current = waiting
  useEffect(() => {
    if (!askedAt) return
    if (handsFree) ear.engage(CONFIRM_SECONDS * 1000)
    void say(`${question}. Shall I?`).then(() => {
      if (waitingRef.current && bySpeech.current && !handsFree && ear.sttSupported) ear.listenOnce()
    })
  }, [askedAt]) // eslint-disable-line react-hooks/exhaustive-deps
  const left = waiting ? Math.max(0, Math.ceil(CONFIRM_SECONDS - (now - askedAt))) : 0
  const expired = Boolean(job && pending && left === 0)
  useEffect(() => {
    if (expired) void answer(false)
  }, [expired]) // eslint-disable-line react-hooks/exhaustive-deps

  // Ctrl+Space talks, as in Freefall's own app
  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey && e.code === 'Space' && ready) {
        e.preventDefault()
        talk()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const watch = local && ready && (view === 'on' || (view === 'auto' && running && shown.live))
  const { shot, error: shotError } = useScreen(watch, 600)
  const showScreen = local && view !== 'off' && (watch || Boolean(shot))

  const state = elsewhere ? 'elsewhere' : !shown ? 'idle' : waiting ? 'waiting' : shown.state
  const [statusText, statusClass] =
    status?.stale && state === 'idle' ? ['Connecting…', 'idle'] : STATUS[state] || STATUS.idle
  const elapsed = shown ? Math.max(0, (shown.ended || (running ? now : shown.started)) - shown.started) : 0
  const earlier = [...mine, ...(ff?.history || [])]
    .filter((h) => h.id !== shown?.id)
    .sort((a, b) => b.started - a.started)
    .slice(0, 6)
  const current = steps.findLast((s) => s.kind === 'now' || s.kind === 'wait')
  const thinking = running && (!current || current.text === 'Looking at the screen…')
  const look = hearing
    ? 'listen'
    : waiting
      ? 'wait'
      : thinking
        ? 'think'
        : running || elsewhere
          ? 'work'
          : ['done', 'err'].includes(statusClass)
            ? statusClass
            : 'idle'
  const headline = ear.interim
    ? `“${ear.interim}”`
    : hearing
      ? 'Listening…'
      : waiting
        ? `${question}?`
        : running
          ? current?.text || 'Getting ready…'
          : 'What should I do on your PC?'
  const recheck = () =>
    act('models', freefallModels, (m) => {
      toast.ok(`Freefall will use ${m.planner}`)
      void refresh()
    })

  return (
    <div className="ffp">
      <header className="ffp-top">
        <Drop size={34} state={look} />
        <div className="ffp-title">
          <h1>Freefall</h1>
          <p>Talk, it clicks. Say or type a task and watch it happen on your PC.</p>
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
              <dd>{(speed === 'careful' && ff.careful) || ff.planner || 'chosen at the first run'}</dd>
            </div>
            <div>
              <dt>Voice model</dt>
              <dd>{ff.stt || 'chosen at the first run'}</dd>
            </div>
          </dl>
          <button className="ffp-btn" onClick={() => void recheck()} disabled={!!busy || !ff.key}>
            {busy === 'models' ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Check models again
          </button>
          <div className="ffp-seg" role="radiogroup" aria-label="Speed">
            {[
              ['fast', 'Fast'],
              ['careful', 'Careful'],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={speed === id}
                className={speed === id ? 'on' : ''}
                onClick={() => setSpeed(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <p>
            Fast uses the quickest model that can read your screen. Careful takes longer for each step and makes fewer
            mistakes{ff.careful && ff.careful === ff.planner ? '; right now both are the same model' : ''}.
          </p>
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
            <section className={`ffp-hero is-${look}`} aria-label="Freefall">
              <div className="ffp-sky" aria-hidden="true">
                {Array.from({ length: 8 }, (_, i) => (
                  <i key={i} style={{ '--i': i }} />
                ))}
              </div>
              <button
                type="button"
                className={`ffp-orb ${hearing ? 'on' : ''}`}
                onClick={talk}
                title={ear.pushing ? 'Listening: click to end' : 'Say the task (Ctrl+Space)'}
                aria-label={ear.pushing ? 'End listening' : 'Speak task'}
                aria-pressed={ear.pushing}
              >
                <Drop size={92} state={look} />
                <span className="ffp-orb-mic">
                  <Mic size={17} />
                </span>
              </button>
              <div className="ffp-say">
                <h2 aria-live="polite">{headline}</h2>
                <p>
                  {running && shown.live && !waiting
                    ? 'Leave the mouse alone for a moment: moving it stops or pauses Freefall.'
                    : handsFree && !ear.blocked
                      ? 'Say “Hey Freefall” and the task. English, Hindi and Hinglish work.'
                      : 'Press the drop and talk, or type below. English, Hindi and Hinglish work.'}
                </p>
                <div className="ffp-switches">
                  <button
                    type="button"
                    className={handsFree ? 'on' : ''}
                    aria-pressed={handsFree}
                    onClick={() => {
                      jv.unlock()
                      setHandsFree(!handsFree)
                    }}
                    disabled={!ear.sttSupported}
                    title="Keeps the microphone open in this browser and waits for its name"
                  >
                    <Ear size={15} /> “Hey Freefall”
                  </button>
                  <button
                    type="button"
                    className={aloud ? 'on' : ''}
                    aria-pressed={aloud}
                    onClick={() => {
                      speaker.hush()
                      setAloud(!aloud)
                    }}
                  >
                    {aloud ? <Volume2 size={15} /> : <VolumeX size={15} />} Speak back
                  </button>
                  {local && (
                    <button
                      type="button"
                      className={showScreen ? 'on' : ''}
                      aria-pressed={showScreen}
                      onClick={() => setView(showScreen ? 'off' : 'on')}
                    >
                      <MonitorPlay size={15} /> My screen
                    </button>
                  )}
                </div>
              </div>

              <form
                className="ffp-ask"
                onSubmit={(e) => {
                  e.preventDefault()
                  jv.unlock()
                  handle(task)
                }}
              >
                <input
                  ref={input}
                  value={task}
                  onChange={(e) => setTask(e.target.value)}
                  placeholder={running ? 'Type the next task to queue it' : 'Ask Freefall to do something'}
                  aria-label="Task for Freefall"
                  maxLength={2000}
                />
                <button
                  type="button"
                  className="ffp-queue-btn"
                  onClick={() => {
                    addToQueue(task.trim())
                    input.current?.focus()
                  }}
                  disabled={!task.trim()}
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
                  Start
                </button>
              </form>

              <div className="ffp-moderow">
                <div className="ffp-seg" role="radiogroup" aria-label="Mode">
                  {[
                    [false, 'Dry-run'],
                    [true, 'Drive'],
                  ].map(([value, label]) => (
                    <button
                      key={label}
                      type="button"
                      role="radio"
                      aria-checked={live === value}
                      className={live === value ? 'on' : ''}
                      onClick={() => chooseMode(value)}
                      disabled={running}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <p className={`ffp-hint ${live ? '' : 'warn'}`}>
                  {live
                    ? 'Really does it with your mouse and keyboard. Say “stop” or press Esc twice to end it.'
                    : 'Only plans and shows the steps. Nothing is clicked or typed. Choose Drive to really do it.'}
                </p>
              </div>
              {ear.error && <p className="ffp-hint warn">{ear.error}</p>}
              {ignored && handsFree && (
                <p className="ffp-hint">I heard “{ignored}”. Start with “Hey Freefall” if that was for me.</p>
              )}
              <DidYouSay check={check} act={accept} dismiss={dismiss} cls={ASK_BOX} />
            </section>

            {elsewhere && (
              <div className="ffp-elsewhere" role="status">
                <p>
                  Freefall is finishing a task started from another Autopilot window or the online site. New tasks go to
                  the queue until it is free.
                </p>
                <button type="button" onClick={stopAgent} disabled={!!busy}>
                  {busy === 'stop' ? <Loader2 size={14} className="spin" /> : <X size={14} />} Stop that task
                </button>
              </div>
            )}

            {shown ? (
              <div className={`ffp-stage ${showScreen ? 'two' : ''}`}>
                <section
                  className={`ffp-card ffp-now ${waiting ? 'wait' : statusClass}`}
                  aria-label={running ? 'Now' : 'Last task'}
                >
                  <div className="ffp-label">
                    {running ? 'Now' : 'Last task'}
                    {job && job.kind !== 'start' && (
                      <span className="ffp-fast">
                        <Zap size={12} /> Instant
                      </span>
                    )}
                  </div>
                  <div className="ffp-nowhead">
                    <b>{shown.task}</b>
                    <span className="ffp-time">{elapsed < 10 ? `${elapsed.toFixed(1)} s` : clock(elapsed)}</span>
                    {running ? (
                      <button type="button" className="ffp-stop" onClick={() => void stop()} disabled={busy === 'stop'}>
                        <i aria-hidden="true" />
                        Stop
                      </button>
                    ) : (
                      <span className={`ffp-badge ${statusClass}`}>{shown.live ? 'Drive' : 'Dry-run'}</span>
                    )}
                  </div>
                  <Steps steps={steps} running={running} left={left} />
                  {waiting && (
                    <Question
                      text={shown.confirm.text}
                      left={left}
                      spoken={handsFree || bySpeech.current}
                      busy={!!busy}
                      onAnswer={(yes) => void answer(yes)}
                    />
                  )}
                  {result && <p className={`ffp-result ${statusClass}`}>{result}</p>}
                  {planned && lastTask.current && (
                    <button type="button" className="ffp-go ffp-real" onClick={real} disabled={!canStart}>
                      <Check size={16} /> Do it for real
                    </button>
                  )}
                  {!job && lines.length > 0 && (
                    <label className="ffp-toggle">
                      <input type="checkbox" checked={details} onChange={(e) => setDetails(e.target.checked)} />
                      Show the full log
                    </label>
                  )}
                  {!job && details && (
                    <ol className="ffp-log" ref={log}>
                      {lines.map((ln) => (
                        <li key={ln.n} className={`k-${ln.kind}`}>
                          {ln.text}
                        </li>
                      ))}
                    </ol>
                  )}
                </section>
                {showScreen && <LiveScreen shot={shot} error={shotError} live={watch} onHide={() => setView('off')} />}
              </div>
            ) : (
              showScreen && <LiveScreen shot={shot} error={shotError} live={watch} onHide={() => setView('off')} />
            )}

            {!running && (
              <section className="ffp-examples" aria-label="Examples">
                {EXAMPLES.map(([Icon, name, text]) => (
                  <button
                    key={text}
                    type="button"
                    disabled={!canStart}
                    onClick={() => {
                      jv.unlock()
                      handle(text)
                    }}
                  >
                    <Icon size={19} aria-hidden="true" />
                    <span>
                      <b>{name}</b>
                      <small>“{text}”</small>
                    </span>
                  </button>
                ))}
              </section>
            )}
          </div>

          <aside className="ffp-side">
            <Queue {...{ queue, setQueue, autoNext, setAutoNext, paused, running, canStart, runItem }} />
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
            <section className="ffp-card" aria-label="You can say">
              <div className="ffp-sidehead">
                <h2>You can say</h2>
              </div>
              <ul className="ffp-saylist">
                {[
                  ['Stop', 'ends the task at once'],
                  ['Yes / No', 'answers a question'],
                  ['Next, open Paint', 'queues a task'],
                  ['Do it again', 'repeats the last task'],
                  ['Show my screen', 'opens the live picture'],
                  ['Drive / Dry run', 'changes the mode'],
                ].map(([words, what]) => (
                  <li key={words}>
                    <b>“{words}”</b> {what}
                  </li>
                ))}
              </ul>
              <p className="ffp-keys">
                <kbd>Ctrl</kbd> + <kbd>Space</kbd> talk
              </p>
            </section>
          </aside>
        </div>
      )}
    </div>
  )
}

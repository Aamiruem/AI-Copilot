// Open Ultron: the red neural HUD of github.com/codeWithNitish01/OpenUltron, rebuilt on Autopilot's own voice, models, PC
// control and permissions. Talk or type; Pilot uses the mouse and keyboard for you and asks before anything risky.
import {
  AppWindow,
  Brain,
  Camera,
  Check,
  Crosshair,
  ExternalLink,
  Eye,
  Fingerprint,
  History,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  Repeat,
  Send,
  Settings2,
  Square,
  SwitchCamera,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { computerStatus, onPc } from '../../lib/computer'
import { handsStop } from '../../lib/hands'
import { pcGet } from '../../lib/pcSource'
import { toast } from '../../lib/toast'
import { useVoiceCommand } from '../../lib/useVoiceCommand'
import { usePcDesk } from '../jarvis/usePcDesk'
import { openClient, useUltronTalk, useUltronVoice } from '../ultron/ultronTalk'
import { Humanoid } from './humanoid'
import { NeuralOrb } from './neuralOrb'
import { OrbParams, PARAM_INDEX, resolveOrbState } from './orbStates'
import { runPilot } from './pilotRun'
import { ACCENTS, bare, control, dropRoutine, isOrder, routine, routines, stepsOf } from './ultronSay'
import { forgetVoice, learnVoice, likeOwner, LINES, listenTo, THRESHOLD, voiceprint } from './voiceId'
import './open-ultron.css'

const PREFS = 'ultron.open'
const TRY = ['What’s the weather?', 'Volume 40', 'Pilot mode. Open Calculator and add 12 and 30']
const SEE = [
  ['What is this?', 'What is this? Answer in two short sentences.'],
  ['Translate', 'Translate every text in this picture to English. Give only the translation.'],
  ['Calories', 'Which food is this and about how many calories does it have? Say that it is an estimate.'],
  ['Help me fix it', 'What is wrong here and how do I fix it? Give short steps.'],
]
const time = (s) =>
  s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.max(1, Math.round(s / 60))} min`
/** Pilot's list with one more line: reading and thinking are replaced, a question takes the place of its step. */
const addStep = (list, step) => [
  ...(list || [])
    .filter((x, i, l) => !['look', 'think'].includes(x.state) && !(step.state === 'ask' && i === l.length - 1))
    .map((x) => ({ ...x, was: true })),
  step,
]
const load = () => {
  try {
    return { look: 'orb', colour: 'red', aloud: true, wake: true, ...JSON.parse(localStorage.getItem(PREFS) || '{}') }
  } catch {
    return { look: 'orb', colour: 'red', aloud: true, wake: true }
  }
}

// ---------------------------------------------------------------- the core
/** The orb or the humanoid. `state()` tells what Ultron is doing and `levels()` how loud each voice is, every frame. */
function Core({ look, accent, state, levels, onTap, label }) {
  const ref = useRef(null)
  const [run, setRun] = useState(0)
  const [none, setNone] = useState(false)
  const now = useRef({})
  now.current = { accent, state, levels }
  useEffect(() => {
    const canvas = ref.current
    const human = look === 'humanoid'
    const art = (human ? Humanoid : NeuralOrb).create(canvas)
    setNone(!art)
    if (!art) return undefined
    const slow = matchMedia('(prefers-reduced-motion: reduce)').matches
    const params = new OrbParams()
    let [raf, last, moved, shown, since] = [0, 0, 0, '', 0]
    let [amp, listen] = [0, 0]
    const frame = (t) => {
      raf = requestAnimationFrame(frame)
      if (art.contextLost) {
        cancelAnimationFrame(raf)
        setRun((n) => n + 1)
        return
      }
      if (document.hidden || t - last < (document.hasFocus() ? 15 : 45)) return
      const dt = Math.min(0.1, last ? (t - last) / 1000 : 0)
      last = t
      const ratio = Math.min(devicePixelRatio || 1, 1.75)
      const [w, h] = [Math.round(canvas.clientWidth * ratio), Math.round(canvas.clientHeight * ratio)]
      if (!w || !h) return
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
      }
      const beat = now.current.state(t)
      const st = resolveOrbState({ ...beat, now: t })
      if (st !== shown) [shown, since] = [st, t]
      const l = now.current.levels()
      amp += (l.voice - amp) * 0.25
      listen += (l.mic - listen) * 0.25
      moved += dt * (slow ? 0.3 : 1)
      const row = params.step(st, dt)
      if (slow) row[PARAM_INDEX.glitch] = 0
      art.render({
        t: moved,
        dt,
        params: row,
        stateAge: (t - since) / 1000,
        amp: st === 'speak' ? amp : 0,
        listen: st === 'listen' ? listen : 0,
        work: ['easy', 'normal', 'hard', 'tool'].includes(st) ? 1 : 0,
        sinceWake: (t - beat.wakeAt) / 1000,
        sinceDone: (t - beat.doneAt) / 1000,
        accent: now.current.accent,
      })
    }
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      art.dispose()
    }
  }, [look, run])
  return (
    <button type="button" className={`ou-core ${look}`} onClick={onTap} aria-label={label}>
      {look === 'orb' && <i className="ou-rings" />}
      <canvas key={`${look}${run}`} ref={ref} aria-hidden="true" />
      {none && <i className="ou-plain" />}
    </button>
  )
}

// ---------------------------------------------------------------- the camera
function Vision({ onClose, ask, busy, asked }) {
  const video = useRef(null)
  const [side, setSide] = useState('environment')
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  useEffect(() => {
    let stream
    let on = true
    setError('')
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: side, width: { ideal: 1280 } } })
      .then((s) => {
        if (!on) return s.getTracks().forEach((t) => t.stop())
        stream = s
        if (video.current) video.current.srcObject = s
        return undefined
      })
      .catch(() => on && setError('The camera did not open. Allow it from the lock icon in the address bar.'))
    return () => {
      on = false
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [side])
  const look = useCallback(
    (question, logged) => {
      const v = video.current
      if (!v?.videoWidth) return toast.err('The camera has no picture yet.')
      const c = document.createElement('canvas')
      const k = Math.min(1, 1024 / v.videoWidth)
      c.width = v.videoWidth * k
      c.height = v.videoHeight * k
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height)
      return ask(c.toDataURL('image/jpeg', 0.85), question, logged)
    },
    [ask],
  )
  // a question spoken while the camera is open is about what it sees
  asked.current = look
  useEffect(() => () => void (asked.current = null), [asked])
  return (
    <section className="ou-vision" aria-label="Vision mode">
      <header>
        <b>Vision mode</b>
        <button
          type="button"
          onClick={() => setSide((s) => (s === 'user' ? 'environment' : 'user'))}
          aria-label="Use the other camera"
        >
          <SwitchCamera size={18} />
        </button>
        <button type="button" onClick={onClose} aria-label="Close the camera">
          <X size={18} />
        </button>
      </header>
      {error ? <p className="ou-bad">{error}</p> : <video ref={video} autoPlay playsInline muted className={side} />}
      <div className="ou-chips">
        {SEE.map(([name, question]) => (
          <button key={name} type="button" disabled={busy || Boolean(error)} onClick={() => look(question)}>
            {name}
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (q.trim()) look(q.trim())
          setQ('')
        }}
      >
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          maxLength={400}
          placeholder="Ask about what you show"
          aria-label="Question about the picture"
        />
        <button disabled={busy || !q.trim() || Boolean(error)}>{busy ? 'Looking…' : 'Ask'}</button>
      </form>
      <small>One picture goes to your AI model for each question. It is not saved.</small>
    </section>
  )
}

// ---------------------------------------------------------------- learning a voice
function Learn({ onDone, onClose }) {
  const [step, setStep] = useState(0)
  const [rec, setRec] = useState(false)
  const [text, setText] = useState('')
  const clips = useRef([])
  const ears = useRef(null)
  useEffect(() => () => ears.current?.stop(), [])
  const read = async () => {
    setText('')
    try {
      ears.current ??= await listenTo(8)
      setRec(true)
      await new Promise((r) => setTimeout(r, 5000))
      clips.current[step] = ears.current.last(5)
      setRec(false)
      if (step < 2) return setStep(step + 1)
      setText('Learning your voice. The first time this downloads a 26 MB model…')
      await learnVoice(clips.current)
      onDone()
    } catch (e) {
      setRec(false)
      setStep(0)
      clips.current = []
      setText(e.name === 'NotAllowedError' ? 'Allow the microphone first.' : e.message)
    }
    return undefined
  }
  return (
    <div className="ou-modal" role="dialog" aria-modal="true" aria-label="Learn my voice">
      <div>
        <h2>Learn my voice</h2>
        <p>Read this sentence aloud. {step + 1} of 3</p>
        <blockquote>{LINES[step]}</blockquote>
        {text && <p aria-live="polite">{text}</p>}
        <footer>
          <button type="button" className="ou-main" disabled={rec || text.startsWith('Learning')} onClick={read}>
            <Mic size={17} /> {rec ? 'Listening, 5 seconds…' : 'Start reading'}
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </footer>
        <small>
          Your voice stays in this browser. Only a small voiceprint is kept, and “forget my voice” deletes it.
        </small>
      </div>
    </div>
  )
}

const Bar = ({ name, value, note }) => (
  <li>
    <span>{name}</span>
    <i>
      <b style={{ width: `${Math.min(100, value || 0)}%` }} />
    </i>
    <em>{note ?? (value == null ? '–' : `${Math.round(value)}%`)}</em>
  </li>
)

// ---------------------------------------------------------------- the page
export function OpenUltron({ go }) {
  const [prefs, setPrefs] = useState(load)
  const { jv, prefs: voice, setVoice, catalog } = useUltronVoice()
  const [text, setText] = useState('')
  const [log, setLog] = useState([]) // { who, text }
  const [pending, setPending] = useState(null) // { label, yes, no }
  const [pilotOn, setPilotOn] = useState(false)
  const [steps, setSteps] = useState(null) // Pilot's list { text, state }[]
  const [working, setWorking] = useState(false)
  const [mic, setMic] = useState(false)
  const [camera, setCamera] = useState(false)
  const [panel, setPanel] = useState('')
  const [logOpen, setLogOpen] = useState(() => window.innerWidth > 1240)
  const [cpu, setCpu] = useState([]) // the newest 40 processor readings
  const [health, setHealth] = useState(null)
  const [speed, setSpeed] = useState(null) // seconds until the last answer began
  const asked = useRef(0)
  const [learn, setLearn] = useState(false)
  const [owner, setOwner] = useState(() => Boolean(voiceprint()))
  const [live, setLive] = useState(null)
  const [pc, setPc] = useState(null)
  const [engine, setEngine] = useState(null)
  const [use, setUse] = useState(null)
  const [saved, setSaved] = useState(routines)
  const [clock, setClock] = useState(() => new Date())
  const beat = useRef({ wakeAt: -Infinity, doneAt: -Infinity, errorAt: -Infinity })
  const run = useRef(null)
  const ears = useRef(null)
  const see = useRef(null)
  const root = useRef(null)
  const quietSince = useRef(Date.now())
  const accent = ACCENTS[prefs.colour]?.c || ACCENTS.red.c

  const set = useCallback((patch) => {
    setPrefs((p) => {
      const next = { ...p, ...patch }
      localStorage.setItem(PREFS, JSON.stringify(next))
      return next
    })
  }, [])
  const add = useCallback(
    (who, t) => t && setLog((l) => [...l.slice(-59), { who, text: t, id: `${Date.now()}${Math.random()}` }]),
    [],
  )
  const say = useCallback(
    (t) => {
      add('ultron', t)
      if (prefs.aloud) void jv.speak(t)
    },
    [add, jv, prefs.aloud],
  )

  // ---- a yes for something risky, from the button or by voice
  const askConfirm = useCallback((label, yes) => setPending({ label, yes }), [])
  const desk = usePcDesk({ open: () => {}, askConfirm, pending })
  const talk = useUltronTalk({
    focus: 'assistant',
    setFocus: () => {},
    jv,
    aloud: prefs.aloud,
    onDone: (r) => {
      add('ultron', r.reply)
      openClient(r.client || r.steps, go)
    },
  })
  const answer = async (yes) => {
    const p = pending
    setPending(null)
    if (!p) return
    if (p.decide) return void p.decide(yes)
    if (!yes) return say('Okay, I left it.')
    setWorking(true)
    try {
      say(await p.yes())
      beat.current.doneAt = performance.now()
    } catch (e) {
      beat.current.errorAt = performance.now()
      say(e.message)
    } finally {
      setWorking(false)
    }
  }

  const stop = useCallback(() => {
    run.current?.abort()
    run.current = null
    desk.halt()
    talk.stop()
    jv.stop()
    setPending((p) => (p?.decide?.(false), null))
    void handsStop().catch(() => {})
  }, [desk, talk, jv])

  const pilot = async (request) => {
    if (run.current) return say('I am already working on something. Say stop first.')
    const ctl = new AbortController()
    run.current = ctl
    setWorking(true)
    setSteps([])
    quietSince.current = Date.now()
    try {
      const out = await runPilot({
        request,
        signal: ctl.signal,
        say,
        onStep: (step) => setSteps((l) => addStep(l, step)),
        confirm: (q) =>
          new Promise((decide) => {
            setPending({ label: q, decide })
            if (prefs.aloud) void jv.speak(`${q}. Yes or no?`)
          }),
      })
      setSteps((l) => addStep(l, { text: out.text, state: out.ok ? 'done' : 'stopped' }))
      beat.current[out.ok ? 'doneAt' : 'errorAt'] = performance.now()
      say(out.text)
    } catch (e) {
      beat.current.errorAt = performance.now()
      setSteps((l) => addStep(l, { text: e.message, state: 'stopped' }))
      say(e.message)
    } finally {
      if (run.current === ctl) run.current = null
      setPending((p) => (p?.decide ? null : p))
      setWorking(false)
      quietSince.current = Date.now()
    }
    return undefined
  }

  const doSteps = async (list, title) => {
    setWorking(true)
    try {
      // the list's own "say yes" sentence is replaced by the question box
      const said = await desk.start(list, { title, aloud: true })
      beat.current.doneAt = performance.now()
      say(said)
    } catch (e) {
      beat.current.errorAt = performance.now()
      say(e.message)
    } finally {
      setWorking(false)
    }
  }

  const readUse = useCallback(
    () =>
      onPc('/usage').then((u) => {
        setUse(u)
        return u
      }),
    [],
  )

  const own = async ({ do: what, value, task }) => {
    switch (what) {
      case 'look':
        set({ look: value })
        return say(value === 'humanoid' ? 'Here I am.' : 'Back to the orb.')
      case 'colour':
        set({ colour: value })
        return say(`${ACCENTS[value].label}.`)
      case 'camera':
        setCamera(value)
        return say(value ? 'Show me, and ask.' : 'Camera off.')
      case 'pilot':
        if (value && !pc?.enabled)
          return say(pc?.bridgeReason || pc?.reason || 'Pilot works on your own Windows PC only.')
        setPilotOn(value)
        quietSince.current = Date.now()
        if (value && task) return pilot(task)
        return say(
          value
            ? 'Pilot mode on. Tell me what to do. Press Escape twice, or move the mouse, to stop me.'
            : 'Pilot mode off.',
        )
      case 'learn':
        return setLearn(true)
      case 'forget':
        forgetVoice()
        setOwner(false)
        return say('I forgot your voice. I now answer everybody.')
      case 'settings':
        return setPanel('settings')
      case 'usage': {
        const u = await readUse()
        if (!u.on && !u.apps.length)
          return say('I am not counting yet. Switch on “Count app use” in the settings and ask me later.')
        return say(
          u.apps.length
            ? `Today you used ${u.apps
                .slice(0, 4)
                .map((a) => `${a.name} for ${time(a.seconds)}`)
                .join(', ')}.`
            : 'Nothing is counted yet today.',
        )
      }
      case 'temp': {
        const r = await onPc('/temp', { method: 'POST', json: { sure: false }, timeout: 120000 })
        if (r.done) return say(r.say)
        askConfirm(
          r.ask,
          async () => (await onPc('/temp', { method: 'POST', json: { sure: true }, timeout: 300000 })).say,
        )
        return say(`${r.ask}. Yes or no?`)
      }
      default:
        return undefined
    }
  }

  const handle = async (raw, source = 'text') => {
    const said = bare(raw)
    if (!said) return
    jv.unlock()
    quietSince.current = Date.now()
    const c = control(said)
    if (c?.do === 'stop') return stop()
    add('you', said)
    if (pending) {
      if (/^(?:yes|yeah|yep|sure|ok|okay|do it|go ahead|haan|ha|confirm)$/i.test(said)) return answer(true)
      if (/^(?:no|nope|don't|do not|nahi|leave it)$/i.test(said)) return answer(false)
      if (pending.decide) return say('Please say yes or no first.')
      setPending(null)
    }
    try {
      if (c) return await own(c)
      const r = routine(said)
      if (r) {
        setSaved(routines())
        if (r.say) return say(r.say)
        return await doSteps(stepsOf(r.run) || [], said)
      }
      if (camera && see.current && !stepsOf(said)) return await see.current(said, true)
      if (run.current) return say('I am still working. Say stop to end it.')
      const list = stepsOf(said)
      if (list) return await doSteps(list, said)
      if (pilotOn && isOrder(said)) return await pilot(said)
      asked.current = performance.now()
      if (await talk.ask(said, source)) beat.current.doneAt = performance.now()
    } catch (e) {
      beat.current.errorAt = performance.now()
      say(e.message)
    }
    return undefined
  }
  const handleRef = useRef(handle)
  handleRef.current = handle

  // ---- ears
  const lang = localStorage.getItem('life.sttLang') || 'en-IN'
  const v = useVoiceCommand({
    onCommand: async (said) => {
      if (!said) {
        beat.current.wakeAt = performance.now()
        return jv.speak('Yes?')
      }
      beat.current.wakeAt = performance.now()
      if (control(said)?.do === 'stop') return stopRef.current()
      if (owner && ears.current) {
        const like = await likeOwner(ears.current.last(3.5)).catch(() => null) // a broken model must not make Ultron deaf
        if (like != null && like < THRESHOLD)
          return add('note', `Another voice said “${said.slice(0, 60)}”. I ignored it.`)
      }
      return handleRef.current(said, 'voice')
    },
    wakeWord: prefs.wake ? 'ultron' : '',
    name: 'ultron',
    lang,
    handsFree: mic,
    paused: jv.speaking,
    minWords: 1,
    followUpMs: 8000,
    onBargeIn: () => jv.stop(),
    isUser: jv.isUser,
    isEcho: jv.isEcho,
  })
  useEffect(() => {
    if (!mic) return undefined
    let on = true
    listenTo(6).then(
      (e) => (on ? (ears.current = e) : e.stop()),
      () => {},
    )
    return () => {
      on = false
      ears.current?.stop()
      ears.current = null
    }
  }, [mic])

  // ---- what the page shows on its own
  useEffect(() => {
    computerStatus().then(setPc, () => {})
    pcGet('/api/jarvis/pc/analyze').then(
      (a) => setHealth(a.score ?? null),
      () => {},
    )
    api('/api/jarvis/engines').then(setEngine, () => {})
    const read = () =>
      document.hidden ||
      pcGet('/api/jarvis/pc/overview').then(
        (o) => {
          setLive(o.live)
          setCpu((c) => [...c.slice(-39), o.live.cpu.percent])
        },
        () => {},
      )
    read()
    const a = setInterval(read, 4000)
    const b = setInterval(() => setClock(new Date()), 5000)
    return () => (clearInterval(a), clearInterval(b))
  }, [])
  useEffect(() => {
    // like the original: Pilot switches itself off after five quiet minutes, so stray sound can't drive
    if (!pilotOn) return undefined
    const t = setInterval(() => !run.current && Date.now() - quietSince.current > 300000 && setPilotOn(false), 10000)
    return () => clearInterval(t)
  }, [pilotOn])
  const stopRef = useRef(stop)
  stopRef.current = stop
  useEffect(() => () => run.current?.abort(), [])
  useEffect(() => {
    const key = (e) => {
      if (e.key === 'Escape') stopRef.current()
      if (e.code === 'Space' && !/^(?:INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(document.activeElement?.tagName || '')) {
        e.preventDefault()
        setMic((m) => !m)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  useEffect(() => {
    if (panel === 'settings' && pc?.enabled) readUse().catch(() => {})
  }, [panel, pc, readUse])

  useEffect(() => {
    if (!talk.answer || !asked.current) return
    setSpeed((performance.now() - asked.current) / 1000)
    asked.current = 0
  }, [talk.answer])

  const thinking = working || talk.busy
  const phase = jv.speaking ? 'speaking' : thinking ? 'thinking' : mic ? 'listening' : 'idle'
  const word = {
    speaking: 'Speaking',
    thinking: steps && run.current ? 'Pilot is working' : 'Thinking',
    listening: prefs.wake ? 'Say “Ultron”' : 'Listening',
    idle: 'Standby',
  }[phase]
  const phaseRef = useRef({})
  phaseRef.current = { phase, tools: run.current || desk.flow?.running ? 1 : 0 }
  const frameState = useCallback(() => ({ ...beat.current, ...phaseRef.current, effort: 'normal' }), [])
  const wave = useRef(null)
  const levels = useCallback(() => {
    const an = jv.analyser?.()
    let voiceLevel = 0
    if (an) {
      wave.current ??= new Uint8Array(an.fftSize)
      an.getByteTimeDomainData(wave.current)
      let s = 0
      for (const x of wave.current) s += ((x - 128) / 128) ** 2
      voiceLevel = Math.min(1, Math.sqrt(s / wave.current.length) * 5)
    }
    return { voice: voiceLevel, mic: Math.min(1, (ears.current?.level() || 0) * 8) }
  }, [jv])

  const askPicture = useCallback(
    async (image, question, logged) => {
      setWorking(true)
      if (!logged) add('you', question)
      try {
        const r = await api('/api/jarvis/vision/describe', {
          method: 'POST',
          timeout: 60000,
          json: { image, question },
        })
        say(r.text)
      } catch (e) {
        say(e.message)
      } finally {
        setWorking(false)
      }
    },
    [add, say],
  )
  const lastLine = [...log].reverse().find((l) => l.who === 'ultron')
  const caption =
    v.interim ||
    (working && steps?.length ? steps.at(-1).text : '') ||
    (talk.answer?.streaming ? talk.answer.reply : lastLine?.text) ||
    ''
  const flow =
    steps || desk.flow?.steps?.map((s) => ({ text: `${s.label}${s.note ? `: ${s.note}` : ''}`, state: s.state }))
  const hasBrain = Boolean(engine?.cloud?.available || engine?.local?.available)
  const brain = engine?.cloud?.available
    ? engine.cloud.model || engine.cloud.name
    : engine?.local?.available
      ? engine.local.selected || 'On this PC'
      : 'None. Add one'
  const send = (e) => {
    e.preventDefault()
    const t = text.trim()
    setText('')
    if (t) void handle(t)
  }

  return (
    <div className="ou-box">
      <div className={`ou ${prefs.look}`} ref={root} style={{ '--acc': accent }}>
        <Core
          look={prefs.look}
          accent={accent}
          state={frameState}
          levels={levels}
          label={
            phase === 'speaking' || thinking
              ? 'Stop Ultron'
              : mic
                ? 'Microphone on. Turn it off'
                : 'Turn the microphone on'
          }
          onTap={() => (phase === 'speaking' || thinking ? stop() : (jv.unlock(), setMic((m) => !m)))}
        />
        <header className="ou-top">
          <div>
            <h1 aria-label="Ultron">U·L·T·R·O·N</h1>
            <span>
              Neural interface · {!engine ? 'starting' : hasBrain ? 'online' : 'no AI model'}
              {pc && !pc.enabled && ' · PC control is off here'}
            </span>
          </div>
          <time>
            {clock.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            <small>{clock.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}</small>
          </time>
          <div className="ou-icons" role="group" aria-label="Ultron">
            <button
              type="button"
              aria-pressed={camera}
              onClick={() => setCamera((c) => !c)}
              title="Vision mode"
              aria-label="Vision mode"
            >
              <Camera size={19} />
            </button>
            <button
              type="button"
              aria-pressed={logOpen}
              onClick={() => setLogOpen((o) => !o)}
              title="Transcript"
              aria-label="Transcript"
            >
              <History size={19} />
            </button>
            <button
              type="button"
              aria-pressed={panel === 'settings'}
              onClick={() => setPanel((p) => (p === 'settings' ? '' : 'settings'))}
              title="Settings"
              aria-label="Settings"
            >
              <Settings2 size={19} />
            </button>
            <button
              type="button"
              title="Full screen"
              aria-label="Full screen"
              onClick={() =>
                void (
                  document.fullscreenElement ? document.exitFullscreen() : root.current.requestFullscreen?.()
                )?.catch?.(() => {})
              }
            >
              <Maximize2 size={18} />
            </button>
          </div>
        </header>

        {camera ? (
          <Vision onClose={() => setCamera(false)} ask={askPicture} busy={working} asked={see} />
        ) : (
          <div className="ou-left">
            {logOpen && (
              <section className="ou-panel" aria-label="Transcript">
                <h2>Transcript</h2>
                {log.length ? (
                  <ol className="ou-log" ref={(el) => el && (el.scrollTop = el.scrollHeight)}>
                    {log.map((l) => (
                      <li key={l.id} className={l.who}>
                        {l.text}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p>Press Space or tap the core, then speak. You can also type below.</p>
                )}
              </section>
            )}
            {flow?.length > 0 && (
              <section className="ou-steps" aria-label="Steps">
                <ol aria-live="polite">
                  {flow.slice(-7).map((s, i) => (
                    <li key={`${i}${s.text}`} className={s.was ? 'done' : s.state}>
                      {s.was || s.state === 'done' ? (
                        <Check size={15} />
                      ) : ['look', 'think', 'act', 'now'].includes(s.state) ? (
                        <Loader2 size={15} className="ou-spin" />
                      ) : (
                        <Crosshair size={15} />
                      )}
                      <span>{s.text}</span>
                    </li>
                  ))}
                </ol>
                {!working && (
                  <button type="button" onClick={() => (setSteps(null), desk.clearFlow())} aria-label="Close the steps">
                    <X size={15} />
                  </button>
                )}
              </section>
            )}
          </div>
        )}

        <aside className="ou-system" aria-label="System">
          <h2>System</h2>
          <ul>
            <Bar name="Processor" value={live?.cpu.percent} />
            {cpu.length > 1 && (
              <li className="ou-graph" aria-hidden="true">
                <svg viewBox="0 0 39 20" preserveAspectRatio="none">
                  <polyline points={cpu.map((c, i) => `${39 - cpu.length + 1 + i},${19.5 - c * 0.19}`).join(' ')} />
                </svg>
              </li>
            )}
            <Bar
              name="Memory"
              value={live?.mem.percent}
              note={live?.mem.total_gb ? `${live.mem.used_gb} / ${live.mem.total_gb} GB` : undefined}
            />
            {live?.gpu?.util != null && <Bar name="Graphics" value={live.gpu.util} />}
            <Bar name="Drive" value={live?.system_disk?.percent} />
            {live?.battery && <Bar name="Battery" value={live.battery.percent} />}
          </ul>
          {health != null && (
            <button
              type="button"
              className="ou-health"
              onClick={() => go('jarvis')}
              title="Open PC Intelligence in JARVIS"
            >
              <svg viewBox="0 0 36 36" aria-hidden="true">
                <circle cx="18" cy="18" r="15" />
                <circle cx="18" cy="18" r="15" pathLength="100" strokeDasharray={`${health} 100`} />
              </svg>
              <b>{health}</b>
              <span>PC health out of 100</span>
            </button>
          )}
          <dl>
            {[
              ['Model', engine ? brain : '…'],
              ['Speed', speed == null ? 'Not measured yet' : `${speed.toFixed(1)} s to first word`],
              ['Ears', v.sttSupported === false ? 'Not in this browser' : `Browser · ${lang}`],
              ['Voice', catalog?.personas.find((p) => p.id === voice.persona)?.label.split(' (')[0] || 'Ultron'],
              ['Voice ID', owner ? 'Only you' : 'Everybody'],
              ['Uptime', live?.uptime_h == null ? '…' : time(live.uptime_h * 3600)],
            ].map(([k, x]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{x}</dd>
              </div>
            ))}
          </dl>
        </aside>

        <main className="ou-talk">
          <p className="ou-state">
            <i data-on={phase} /> {word}
          </p>
          {!camera && !pending && phase === 'idle' && (
            <button type="button" className="ou-pill" onClick={() => setCamera(true)}>
              <Eye size={17} /> Vision mode
            </button>
          )}
          {!pending && (
            <p className={`ou-caption ${caption.length > 140 ? 'long' : ''}`} aria-live="polite">
              {caption || 'Tap the core and speak, or type below.'}
            </p>
          )}
          {pending && (
            <div className="ou-ask" role="alertdialog" aria-label="Ultron needs your yes">
              <b>{pending.label}?</b>
              <button type="button" className="ou-main" onClick={() => void answer(true)}>
                Yes
              </button>
              <button type="button" onClick={() => void answer(false)}>
                No
              </button>
            </div>
          )}
          {!log.length && !pending && (
            <div className="ou-chips">
              {TRY.map((t) => (
                <button key={t} type="button" onClick={() => void handle(t)}>
                  {t}
                </button>
              ))}
            </div>
          )}
          <form className="ou-bar" onSubmit={send}>
            <button
              type="button"
              aria-pressed={mic}
              onClick={() => (jv.unlock(), setMic((m) => !m))}
              aria-label={mic ? 'Turn the microphone off' : 'Turn the microphone on'}
            >
              {mic ? <Mic size={20} /> : <MicOff size={20} />}
            </button>
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={1000}
              placeholder={pilotOn ? 'What should Pilot do?' : 'Ask Ultron'}
              aria-label="Message to Ultron"
            />
            <button
              type="button"
              className="ou-pilot"
              aria-pressed={pilotOn}
              onClick={() => void own({ do: 'pilot', value: !pilotOn })}
              title="Pilot uses the mouse and keyboard for you"
            >
              <Crosshair size={18} /> Pilot
            </button>
            {thinking || jv.speaking ? (
              <button type="button" className="ou-main" onClick={stop} aria-label="Stop">
                <Square size={17} fill="currentColor" />
              </button>
            ) : (
              <button className="ou-main" disabled={!text.trim()} aria-label="Send">
                <Send size={18} />
              </button>
            )}
          </form>
          {(v.error || jv.notice) && <p className="ou-bad">{v.error || jv.notice}</p>}
        </main>

        {panel === 'settings' && (
          <section className="ou-drawer" aria-label="Settings">
            <header>
              <h2>Settings</h2>
              <button type="button" onClick={() => setPanel('')} aria-label="Close">
                <X size={18} />
              </button>
            </header>
            <h3>Look</h3>
            <div className="ou-two">
              {[
                ['orb', 'Neural orb'],
                ['humanoid', 'Humanoid'],
              ].map(([id, name]) => (
                <button key={id} type="button" aria-pressed={prefs.look === id} onClick={() => set({ look: id })}>
                  {name}
                </button>
              ))}
            </div>
            <div className="ou-colours" role="group" aria-label="Colour">
              {Object.entries(ACCENTS).map(([id, a]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={prefs.colour === id}
                  aria-label={a.label}
                  title={a.label}
                  style={{ '--c': a.c }}
                  onClick={() => set({ colour: id })}
                />
              ))}
            </div>
            <h3>Voice</h3>
            <button
              type="button"
              className="ou-row"
              aria-pressed={prefs.aloud}
              onClick={() => set({ aloud: !prefs.aloud })}
            >
              {prefs.aloud ? <Volume2 size={18} /> : <VolumeX size={18} />} Speak the answers{' '}
              <em>{prefs.aloud ? 'On' : 'Off'}</em>
            </button>
            <button
              type="button"
              className="ou-row"
              aria-pressed={prefs.wake}
              onClick={() => set({ wake: !prefs.wake })}
            >
              <Mic size={18} /> Wait for the word “Ultron” <em>{prefs.wake ? 'On' : 'Off'}</em>
            </button>
            {catalog?.personas && (
              <label className="ou-row">
                <Volume2 size={18} /> Voice
                <select value={voice.persona} onChange={(e) => setVoice({ persona: e.target.value })}>
                  {catalog.personas.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              type="button"
              className="ou-row"
              onClick={() => (owner ? void own({ do: 'forget' }) : setLearn(true))}
            >
              <Fingerprint size={18} /> {owner ? 'Forget my voice' : 'Learn my voice'}{' '}
              <em>{owner ? 'Only you' : 'Everybody'}</em>
            </button>
            <h3>This PC</h3>
            <button
              type="button"
              className="ou-row"
              aria-pressed={Boolean(use?.on)}
              disabled={!pc?.enabled}
              onClick={() => onPc('/usage', { method: 'POST', json: { on: !use?.on } }).then(setUse, toast.err)}
            >
              <AppWindow size={18} /> Count app use <em>{use?.on ? 'On' : 'Off'}</em>
            </button>
            {use?.apps.length > 0 && (
              <ul className="ou-use">
                {use.apps.slice(0, 6).map((a) => (
                  <li key={a.name}>
                    {a.name} <em>{time(a.seconds)}</em>
                  </li>
                ))}
              </ul>
            )}
            <button
              type="button"
              className="ou-row"
              disabled={!pc?.enabled}
              onClick={() => (setPanel(''), void handle('clean temp files'))}
            >
              <Trash2 size={18} /> Clear old temporary files
            </button>
            <button type="button" className="ou-row" onClick={() => go('jarvis')}>
              <Crosshair size={18} /> Permissions and activity <ExternalLink size={15} />
            </button>
            <button type="button" className="ou-row" onClick={() => go('models')}>
              <Brain size={18} /> AI models and keys <ExternalLink size={15} />
            </button>
            <h3>Routines</h3>
            {saved.length ? (
              <ul className="ou-routines">
                {saved.map((r) => (
                  <li key={r.say}>
                    <button type="button" onClick={() => void handle(r.say)}>
                      <Repeat size={16} />
                      <span>
                        <b>{r.say}</b>
                        {r.what}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => (dropRoutine(r.say), setSaved(routines()))}
                      aria-label={`Delete the routine ${r.say}`}
                    >
                      <Trash2 size={16} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p>Say “When I say movie time, volume 40 and open YouTube”. Then just say “movie time”.</p>
            )}
            <p className="ou-credit">
              Based on Open Ultron by Nitish and OpenJarvis (Apache 2.0). Voice model by WeSpeaker (CC BY 4.0). Not
              affiliated with them.
            </p>
          </section>
        )}
        {learn && (
          <Learn
            onClose={() => setLearn(false)}
            onDone={() => {
              setLearn(false)
              setOwner(true)
              say('I know your voice now. I will answer only you.')
            }}
          />
        )}
      </div>
    </div>
  )
}

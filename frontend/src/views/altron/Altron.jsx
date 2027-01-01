// ALTRON: the proactive personal intelligence page. On open it boots (real checks: core, AI model, microphone,
// speaker, PC control, Gmail, social accounts), greets you by voice, tells you about new mail, and asks what to do.
// Plain orders (this PC, Pilot, the camera, routines) are done at once by useSkills.js, also while an answer is written.
// Everything else runs the solution-first pipeline: understand -> investigate (live data) -> suggest (the JARVIS brain
// in Advisor or Commander mode) -> approval -> execute -> verify -> report (screen + voice).
import {
  BookOpen,
  Bot,
  CalendarCheck,
  Check,
  Code2,
  Eye,
  Gauge,
  Globe2,
  Mail,
  Paperclip,
  Repeat,
  Network,
  Mic,
  MicOff,
  Monitor,
  MousePointerClick,
  Search,
  Send,
  Settings2,
  Share2,
  ShieldCheck,
  Square,
  Volume2,
  X,
} from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, apiStream, currentUser } from '../../lib/api'
import {
  closeProgram,
  computerStatus,
  describeFolder,
  diagnosePc,
  launchOnPc,
  pcViaBridge,
  searchFiles,
} from '../../lib/computer'
import { useJarvisVoice } from '../../lib/jarvisVoice'
import { toast } from '../../lib/toast'
import { useVoiceCommand } from '../../lib/useVoiceCommand'
import { Markdown } from '../../components/Markdown'
import { DEFAULT_VOICE } from '../jarvis/VoiceCenter'
import { emergencyStop, queueCreatorStart, stopAllPublishing } from '../../lib/jarvisCommands'
import { probeBridge, setPcBridge } from '../../lib/pcSource'
import { Learn } from '../open-ultron/Learn'
import { routines } from '../open-ultron/ultronSay'
import { forgetVoice, likeOwner, listenTo, THRESHOLD, voiceprint } from '../open-ultron/voiceId'
import { AltronMail } from './AltronMail'
import { AltronSocial } from './AltronSocial'
import {
  STEPS,
  SUPPORTED,
  browserNote,
  closeOffers,
  currentBrowserExe,
  TOPIC_LABEL,
  classify,
  describeAction,
  evidenceText,
  greeting,
  mailSentence,
  needsApproval,
  AGENT_TOPICS,
  DOC_LIMIT,
  TEXT_DOC,
  docContext,
  historyFor,
  nextStep,
  withoutNextStep,
  looksMulti,
  wantsResearch,
  needsConfirm,
  taskSummary,
  socialOrder,
} from './logic'
import { Speed, useSpeed } from './Speed'
import { Doing, Sight, Stage, Systems } from './Stage'
import { HeardCheck, TaskBoard } from './TaskBoard'
import { NO, useSkills, YES } from './useSkills'
import './altron.css'

const loadEyes = () => import('../jarvis/EyesView')
const EyesView = lazy(() => loadEyes().then((m) => ({ default: m.EyesView })))
// whole short orders start before the browser ends the phrase
const EARLY = /^(?:stop|cancel|mute|unmute|volume (?:up|down)|what (?:do|can) you see|look around)$/i

const store = {
  get: (k, d) => {
    try {
      return localStorage.getItem(k) ?? d
    } catch {
      return d
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(k, v)
    } catch {
      /* per-device preference only */
    }
  },
}

/** Suggestion chips. Each asks a follow-up question with concrete options, so ALTRON leads the conversation. */
const CHIPS = [
  {
    id: 'pc',
    label: 'Control my PC',
    about: 'Apps, files, performance, Wi-Fi and Windows problems',
    icon: Monitor,
    ask: 'What is happening with your computer?',
    options: [
      { label: 'My computer is running slowly', prompt: 'My computer is running slowly. Find the cause and fix it.' },
      { label: 'Internet or Wi-Fi problem', prompt: 'My internet or Wi-Fi is not working properly. Diagnose it.' },
      { label: 'Open an app', apps: true },
      { label: 'Find a file', prompt: 'Search my files for ', fill: true },
      { label: 'Explain an error message', prompt: 'Explain this error and how to fix it: ', fill: true },
      {
        label: 'Windows update or driver help',
        prompt: 'Help me with a Windows update or driver problem: ',
        fill: true,
      },
    ],
  },
  {
    id: 'speed',
    label: 'Speed up my PC',
    about: 'Live readings, heavy programs and safe clean-up',
    icon: Gauge,
    tab: 'speed',
  },
  {
    id: 'eyes',
    label: 'Look with my camera',
    about: 'Objects, people, your expression, and what is wrong',
    icon: Eye,
    tab: 'eyes',
  },
  {
    id: 'pilot',
    label: 'Do it for me',
    about: 'Uses the mouse and keyboard, asks before anything risky',
    icon: MousePointerClick,
    ask: 'What should I do on your PC?',
    options: [
      { label: 'Tell me a job', prompt: 'Pilot, ', fill: true },
      { label: 'Add 12 and 30 in Calculator', prompt: 'Pilot, open Calculator and add 12 and 30' },
      { label: 'Write a note in Notepad', prompt: 'Pilot, open Notepad and write ', fill: true },
    ],
  },
  {
    id: 'auto',
    label: 'My automations',
    about: 'One phrase, several steps',
    icon: Repeat,
    ask: 'Which automation should I run?',
    options: [
      { routines: true },
      { label: 'Make a new one', prompt: 'When I say movie time, volume 40 and open YouTube', fill: true },
      { label: 'Daily automations', view: 'life-automations' },
    ],
  },
  {
    id: 'social',
    label: 'Social media',
    about: 'One order: posts written, checked and scheduled on every channel',
    icon: Share2,
    tab: 'social',
  },
  {
    id: 'mail',
    label: 'Check my Gmail',
    about: 'What needs a reply, with better drafts to approve',
    icon: Mail,
    tab: 'mail',
  },
  {
    id: 'build',
    label: 'Build software',
    about: 'Plan, code, debug and test apps and websites',
    icon: Code2,
    ask: 'What would you like to build?',
    options: [
      { label: 'Plan an app or website', prompt: 'Help me plan and build this app: ', fill: true },
      { label: 'Fix a bug in my code', prompt: 'Help me fix this bug: ', fill: true },
      { label: 'Open the Autopilot builder', view: 'autopilot' },
      { label: 'Open VS Code', launch: 'vscode', name: 'VS Code' },
    ],
  },
  {
    id: 'research',
    label: 'Research online',
    about: 'Web research with sources, comparisons and reports',
    icon: Globe2,
    ask: 'What should I research for you?',
    options: [
      { label: 'Research a topic', prompt: 'Research and summarise: ', fill: true },
      { label: 'Compare options', prompt: 'Compare these options and recommend one: ', fill: true },
      { label: 'Latest news', prompt: "What's the latest news?" },
    ],
  },
  {
    id: 'docs',
    label: 'Analyze documents',
    about: 'Summaries, data, comparisons and presentations',
    icon: BookOpen,
    ask: 'Which document should I work with?',
    options: [
      { label: 'Attach a file to analyze', attach: true },
      { label: 'PDF or Word: use the Knowledge Base', view: 'knowledge' },
      { label: 'Make a presentation', prompt: 'Make a presentation about ', fill: true },
      { label: 'Summarize pasted text', prompt: 'Summarize this text: ', fill: true },
    ],
  },
  {
    id: 'day',
    label: 'Manage my day',
    about: 'Plans, priorities, reminders and tasks',
    icon: CalendarCheck,
    ask: 'How can I help you organise today?',
    options: [
      { label: 'Plan my day', prompt: 'Help me plan my day. Ask me what I need to get done.' },
      { label: 'Set a reminder', prompt: 'Remind me to ', fill: true },
      { label: 'Open my tasks', view: 'tasks' },
    ],
  },
]

const blankSteps = () => Object.fromEntries(STEPS.map(([id]) => [id, { state: 'idle', detail: '' }]))
const isDesktop = typeof window !== 'undefined' && Boolean(window.copilotDesktop?.launchApp)

export function Altron({ go }) {
  const me = currentUser()
  const [tab, setTab] = useState(() => {
    const t = sessionStorage.getItem('altron.tab')
    sessionStorage.removeItem('altron.tab')
    return ['mail', 'social', 'eyes', 'speed'].includes(t) ? t : 'home'
  })
  const [mode, setModeState] = useState(() =>
    store.get('altron.mode', 'advisor') === 'commander' ? 'commander' : 'advisor',
  )
  const [skin, setSkin] = useState(() => (store.get('altron.look', 'blue') === 'red' ? 'red' : 'blue'))
  const setLook = (v) => {
    setSkin(v)
    store.set('altron.look', v)
  }
  const red = skin === 'red'
  const [greetOn, setGreetOn] = useState(() => store.get('altron.greet', '1') === '1')
  const [prefs, setPrefs] = useState(DEFAULT_VOICE)
  const [prefsReady, setPrefsReady] = useState(false)
  const [checks, setChecks] = useState([])
  const [booted, setBooted] = useState(false)
  const [hello, setHello] = useState('')
  const [mailStatus, setMailStatus] = useState(null)
  const [inbox, setInbox] = useState(null)
  const [socialOrd, setSocialOrd] = useState(null) // { id, topic, platforms } handed to the social room
  const [socialCounts, setSocialCounts] = useState(null)
  const [pcStatus, setPcStatus] = useState(null)
  const [accounts, setAccounts] = useState(null)
  const mainRef = useRef(null)
  const [chip, setChip] = useState(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [heard, setHeard] = useState(null) // speech the recogniser was unsure about, waiting for "yes"
  const [steps, setSteps] = useState(blankSteps)
  // what ALTRON is doing right now, shown on the pictured screen while a request runs
  const activeStep = STEPS.find(([id]) => steps[id]?.state === 'active')
  const activity =
    busy && activeStep
      ? `${activeStep[1]}${steps[activeStep[0]].detail ? ` · ${steps[activeStep[0]].detail}` : ''}`.toUpperCase()
      : ''
  const [log, setLog] = useState([]) // [{q, topic, reply, results, approval}]
  const [approval, setApproval] = useState(null) // {actions, resolve}
  const [handsFree, setHandsFreeState] = useState(() => store.get('altron.always', '0') === '1')
  const setHandsFree = (v) => {
    setHandsFreeState(v)
    store.set('altron.always', v ? '1' : '0')
  }
  const [owner, setOwner] = useState(() => Boolean(voiceprint()))
  const [learning, setLearning] = useState(false)
  const [queue, setQueue] = useState([]) // requests given while another one is being answered
  const [flash, setFlash] = useState(null)
  const [recheck, setRecheck] = useState(0)
  const ring = useRef(null) // the microphone's last seconds, for Voice ID
  const [showVoice, setShowVoice] = useState(false)
  const [doc, setDoc] = useState(null) // {name, text}
  const fileRef = useRef(null)
  const abortRef = useRef(null)
  const inputRef = useRef(null)
  const saveTimer = useRef(null)
  const jv = useJarvisVoice(prefs)

  const setMode = (m) => {
    setModeState(m)
    store.set('altron.mode', m)
  }
  const speak = useCallback((t) => jv.speak(t), [jv])
  const act = useRef({}) // the newest listen, stop and answer, for gestures
  const skills = useSkills({
    pc: pcStatus,
    say: speak,
    openEyes: useCallback(() => setTab('eyes'), []),
    speedUp: () => {
      setTab('speed')
      return speed.check()
    },
    setLook,
    learn: () => setLearning(true),
    forget: () => {
      forgetVoice()
      setOwner(false)
    },
    onGesture: (command, gesture) => {
      setFlash({ gesture, command, t: Date.now() })
      if (command === 'listen') act.current.listen()
      else if (command === 'stop') act.current.stop()
      else if (command === 'confirm') act.current.answer(true)
      else if (command === 'cancel') act.current.answer(false)
      else if (command === 'greet') void speak('Hello! How can I help?')
      else if (command === 'describe') void speak(skills.eyes.describeNow())
      else if (command === 'zoom_in') skills.eyes.zoomBy(1.25)
      else if (command === 'zoom_out') skills.eyes.zoomBy(0.8)
    },
    onAlert: ({ rule, text }) => {
      if (rule.toast) toast.ok(text)
      if (rule.voice) void speak(text)
    },
  })
  const { eyes, look, desk } = skills
  const speed = useSpeed(skills.askConfirm)

  // voice prefs are shared with JARVIS (one voice, one set of settings)
  useEffect(() => {
    api('/api/jarvis/settings')
      .then((s) => s?.voice && setPrefs({ ...DEFAULT_VOICE, ...s.voice }))
      .catch(() => {})
      .finally(() => setPrefsReady(true))
  }, [])
  const updatePrefs = (patch) =>
    setPrefs((cur) => {
      const next = { ...cur, ...patch }
      clearTimeout(saveTimer.current)
      saveTimer.current = setTimeout(
        () => api('/api/jarvis/settings', { method: 'PUT', json: { voice: next } }).catch((e) => toast.err(e)),
        600,
      )
      return next
    })

  // ---- boot: every check is a real call; a failure is shown, not hidden
  useEffect(() => {
    let live = true
    const set = (id, patch) => live && setChecks((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c)))
    const list = [
      { id: 'core', label: 'AI core', state: 'run' },
      { id: 'model', label: 'Language model', state: 'run' },
      { id: 'mic', label: 'Microphone', state: 'run' },
      { id: 'speaker', label: 'Speaker', state: 'run' },
      { id: 'pc', label: 'PC control', state: 'run' },
      { id: 'mail', label: 'Gmail', state: 'run' },
      { id: 'social', label: 'Social accounts', state: 'run' },
    ]
    setChecks((cs) => (cs.length ? cs : list)) // a later check changes the list without a flicker
    // where the AI core runs: on a hosted server its OS is the cloud machine's, never the user's PC
    const where = api('/api/jarvis/pc/status').catch(() => null)
    const bridge = where.then((w) => (w?.hosted ? probeBridge() : null))
    const hud = Promise.all([api('/api/jarvis/hud'), where, bridge])
      .then(([h, w, b]) => {
        setPcBridge(w?.hosted && b?.enabled) // the Speed tab reads this PC the same way
        set('core', {
          state: 'ok',
          detail: w?.hosted
            ? b?.enabled
              ? 'online, and this PC is connected'
              : 'online, but not connected to this PC'
            : w?.local
              ? `on this PC (${h.host?.os || 'online'})`
              : 'online',
        })
        const m = h.engines?.cloud?.ok ? 'connected' : h.engines?.local?.ok ? 'running on this PC' : ''
        set('model', m ? { state: 'ok', detail: m } : { state: 'fail', detail: 'not connected' })
      })
      .catch((e) => {
        set('core', { state: 'fail', detail: e.message })
        set('model', { state: 'fail', detail: 'unreachable' })
      })
    const devices = navigator.mediaDevices?.enumerateDevices?.() || Promise.resolve([])
    const media = devices
      .then((ds) => {
        const stt = Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)
        const mics = ds.filter((d) => d.kind === 'audioinput').length
        set('mic', {
          state: stt && mics ? 'ok' : stt ? 'warn' : 'fail',
          detail: !stt ? 'speech input needs Chrome or Edge' : mics ? 'voice input ready' : 'no microphone found',
        })
        const outs = ds.filter((d) => d.kind === 'audiooutput').length
        const audio = Boolean(window.AudioContext || window.webkitAudioContext || window.speechSynthesis)
        set('speaker', {
          state: audio ? 'ok' : 'fail',
          detail: audio ? (outs ? `${outs} output(s)` : 'default output') : 'no audio',
        })
      })
      .catch(() => set('mic', { state: 'warn', detail: 'device list blocked' }))
    const pc = Promise.all([computerStatus(), bridge])
      .then(([s, b]) => {
        if (!live) return
        setPcStatus(s)
        set(
          'pc',
          s.enabled
            ? {
                state: 'ok',
                detail: `${s.apps.length} apps, files, diagnosis${pcViaBridge() ? ' (through the PC bridge)' : ''}`,
              }
            : {
                state: 'warn',
                detail: s.local
                  ? 'switched off'
                  : s.bridgeReason ||
                    (b?.enabled
                      ? 'PC bridge needs an update: restart it on this PC'
                      : 'start the PC bridge on this PC'),
              },
        )
      })
      .catch(() => set('pc', { state: 'warn', detail: 'unavailable' }))
    const mail = api('/api/jarvis/mail/status')
      .then(async (s) => {
        if (!live) return null
        setMailStatus(s)
        if (!s.enabled) {
          set('mail', { state: 'warn', detail: s.configured ? 'not your mailbox' : 'not connected' })
          return null
        }
        const box = await api('/api/jarvis/mail/inbox?unread=true&limit=15')
        if (!live) return null
        setInbox(box)
        set('mail', {
          state: 'ok',
          detail: box.total ? `${box.total} unread, ${box.needs_reply} need a reply` : 'inbox clear',
        })
        return box
      })
      .catch((e) => {
        set('mail', { state: 'fail', detail: e.message })
        return null
      })
    const social = api('/api/social/accounts')
      .then((rows) => {
        if (!live) return
        setAccounts(rows)
        set(
          'social',
          rows.length
            ? { state: 'ok', detail: `${rows.length} connected` }
            : { state: 'warn', detail: 'none connected' },
        )
      })
      .catch(() => set('social', { state: 'warn', detail: 'unavailable' }))
    Promise.allSettled([hud, media, pc, mail, social]).then(() => live && setBooted(true))
    return () => {
      live = false
    }
  }, [recheck])
  // something was missing: look again when you come back to the page, so a fixed system turns green by itself
  const missing = booted && checks.some((c) => c.state === 'warn' || c.state === 'fail')
  useEffect(() => {
    if (!missing) return undefined
    let last = Date.now()
    const again = () => {
      if (document.hidden || Date.now() - last < 8000) return
      last = Date.now()
      setRecheck((n) => n + 1)
    }
    window.addEventListener('focus', again)
    document.addEventListener('visibilitychange', again)
    return () => {
      window.removeEventListener('focus', again)
      document.removeEventListener('visibilitychange', again)
    }
  }, [missing])

  // the eyes are fetched while nothing else happens, so the tab opens at once
  useEffect(() => {
    if (!booted) return undefined
    const t = setTimeout(() => void loadEyes().catch(() => {}), 2500)
    return () => clearTimeout(t)
  }, [booted])

  // ---- greeting: once the checks are in (and voice prefs loaded), say hello and ask the question
  const greeted = useRef(false)
  useEffect(() => {
    if (!booted || !prefsReady || greeted.current) return
    greeted.current = true
    const line = greeting({ name: me?.name || me?.email, checks, inbox })
    setHello(line)
    if (greetOn) void speak(line)
  }, [booted, prefsReady, checks, inbox, greetOn, me, speak])

  // ---- the solution-first pipeline
  const curStep = useRef('understand')
  const step = (id, state, detail = '') => {
    if (state === 'active') curStep.current = id
    setSteps((s) => ({ ...s, [id]: { state, detail } }))
  }

  const investigate = async (topic) => {
    const ev = {}
    const notes = []
    if (topic === 'pc' || topic === 'network') {
      if (pcStatus?.enabled) {
        try {
          ev.diag = await diagnosePc()
          notes.push(`measured CPU ${ev.diag.cpu}%, memory ${ev.diag.mem.percent}%, ${ev.diag.processes} programs`)
        } catch (e) {
          notes.push(`diagnosis failed: ${e.message}`)
        }
      }
      if (!ev.diag) {
        try {
          ev.host = (await api('/api/jarvis/hud')).host
          notes.push(`basic telemetry: CPU ${Math.round(ev.host.cpu)}%, memory ${Math.round(ev.host.mem.percent)}%`)
        } catch {
          notes.push('no telemetry available')
        }
      }
    }
    if (topic === 'mail' && mailStatus?.enabled) {
      try {
        ev.inbox = await api('/api/jarvis/mail/inbox?unread=true&limit=10')
        setInbox(ev.inbox)
        notes.push(mailSentence(ev.inbox))
      } catch (e) {
        notes.push(`mailbox error: ${e.message}`)
      }
    }
    if (topic === 'social') {
      ev.accounts = accounts || []
      notes.push(ev.accounts.length ? `${ev.accounts.length} connected account(s)` : 'no accounts connected')
    }
    return { ev, notes }
  }

  const execute = async (a) => {
    try {
      if (a.type === 'open_url') {
        const w = window.open(a.url, '_blank', 'noopener')
        return w
          ? { ok: true, text: `Opened ${a.url}` }
          : { ok: false, text: 'The browser blocked the new tab — allow pop-ups.' }
      }
      if (a.type === 'emergency_stop') {
        const r = await emergencyStop()
        return { ok: true, text: r.summary }
      }
      if (a.type === 'publishing_stop') {
        await stopAllPublishing()
        return { ok: true, text: 'All publishing stopped. Resume it in Creator Studio, Publishing.' }
      }
      if (a.type === 'creator_start') {
        queueCreatorStart(a)
        setTimeout(() => go('creator'), 2500)
        return { ok: true, text: `Preparing “${a.topic}” in Creator Studio (waits for your approval)…` }
      }
      if (a.type === 'navigate') {
        if (a.tab) sessionStorage.setItem(`${a.view}.tab`, a.tab)
        if (a.command) sessionStorage.setItem(`${a.view}.command`, a.command)
        if (a.view === 'altron') {
          if (a.tab === 'mail') setTab('mail')
          return { ok: true, text: 'Opened the inbox tab.' }
        }
        setTimeout(() => go(a.view), 2500) // after the report is on screen
        return { ok: true, text: `Opening ${a.view.replace(/-/g, ' ')}…` }
      }
      if (a.type === 'close_program') {
        const r = await closeProgram(a.name)
        return { ok: Boolean(r.closed), text: r.text }
      }
      if (a.type === 'launch_app') {
        if (isDesktop) {
          const r = await window.copilotDesktop.launchApp(a.app)
          return r?.ok
            ? { ok: true, text: `${a.label} is open.` }
            : { ok: false, text: r?.error || `Could not open ${a.label}.` }
        }
        await launchOnPc(a.app)
        return { ok: true, text: `${a.label} is open on this PC.` }
      }
      if (a.type === 'timer') {
        setTimeout(() => {
          const say = a.label === 'Timer' ? 'Your timer is done.' : `Reminder: ${a.label}.`
          toast.ok(say)
          void speak(say)
        }, a.seconds * 1000)
        return { ok: true, text: `Timer set for ${Math.round(a.seconds / 60) || 1} min.` }
      }
      if (a.type === 'list_files' || a.type === 'search_files') {
        const r = a.type === 'list_files' ? await describeFolder(a.folder) : await searchFiles(a.q)
        return { ok: true, text: r.text, items: r.items }
      }
      return { ok: false, text: `“${a.type}” runs in the JARVIS console.` }
    } catch (e) {
      return { ok: false, text: e.message }
    }
  }

  /** A yes or no to whatever is waiting: the pipeline's approval first, then a step on this PC. */
  const answerYes = async (yes) => {
    if (approval) return approval.resolve(yes)
    try {
      const say = await skills.decide(yes)
      if (!say) return
      setLog((l) => [
        ...l.slice(-19),
        { id: `${Date.now()}`, q: yes ? 'Yes' : 'No', topic: 'pc', quick: 0, reply: say, results: [], done: true },
      ])
      void speak(say)
    } catch (e) {
      toast.err(e)
      void speak(e.message)
    }
  }

  /** Something ALTRON does itself at once: no model, no waiting, also while another request is running. */
  const runQuick = async (q, work, at) => {
    jv.stop()
    setText('')
    setChip(null)
    const id = `${Date.now()}-${Math.random()}`
    setLog((l) => [...l.slice(-19), { id, q, topic: classify(q), quick: 0, reply: '', results: [], done: false }])
    const end = (p) => setLog((l) => l.map((x) => (x.id === id ? { ...x, done: true, ...p } : x)))
    try {
      const r = await work
      end({ reply: r.reply, quick: performance.now() - at })
      void speak(r.reply)
    } catch (e) {
      end({ reply: e.message, quick: performance.now() - at, bad: true })
      void speak(e.message)
    }
  }

  const run = async (raw) => {
    const q = String(raw || '').trim()
    if (!q) return
    if (approval || skills.pending) {
      if (YES.test(q)) return setText(''), answerYes(true)
      if (NO.test(q)) return setText(''), answerYes(false)
    }
    const at = performance.now()
    const now = doc ? null : skills.quick(q)
    if (now) return runQuick(q, now, at)
    const order = busy ? null : socialOrder(q)
    if (busy) {
      setText('')
      setQueue((l) => [...l, q].slice(0, 5))
      return
    }
    if (order) {
      // "post about X on Instagram and LinkedIn": the social room researches, writes, checks and waits for an OK
      jv.stop()
      setText('')
      setChip(null)
      setTab('social')
      setSocialOrd({ ...order, id: `${Date.now()}` })
      void speak(
        `Making ${order.platforms.length ? 'the' : 'your'} posts${order.topic ? ` about ${order.topic}` : ''}. They will wait for your OK.`,
      )
      return
    }
    setTab((t) => (t === 'social' ? 'home' : t))
    jv.stop()
    setText('')
    setChip(null)
    setBusy(true)
    setSteps(blankSteps())
    const ctl = new AbortController()
    abortRef.current = ctl
    // every stage races the Stop button, so a slow check or tool can never hold the pipeline hostage
    const stopped = new Promise((_, reject) =>
      ctl.signal.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')), { once: true }),
    )
    stopped.catch(() => {})
    const until = (p) => Promise.race([p, stopped])
    const topic = doc ? 'docs' : classify(q)
    const attached = doc
    setDoc(null)
    const entry = {
      id: `${Date.now()}-${Math.random()}`,
      q,
      topic,
      reply: '',
      results: [],
      sources: [],
      investigated: [],
      doc: attached?.name || '',
      done: false,
    }
    setLog((l) => [...l.slice(-19), { ...entry }])
    const update = (p) => {
      Object.assign(entry, p)
      setLog((l) => l.map((x) => (x.id === entry.id ? { ...entry } : x)))
    }
    curStep.current = 'understand'
    let said = null // the voice, already speaking while the answer is written
    try {
      // 1 understand
      step('understand', 'done', TOPIC_LABEL[topic])
      if (topic === 'mail' && mailStatus?.enabled && /\b(check|read|show|open|reply|draft|inbox|unread)\b/i.test(q)) {
        step('investigate', 'active', 'opening the inbox')
        setTab('mail')
        const say = inbox
          ? `${mailSentence(inbox)} I have opened your inbox. I can draft a better reply to each one for you to approve.`
          : 'Opening your inbox.'
        STEPS.slice(1).forEach(([id]) =>
          step(id, id === 'report' ? 'done' : 'skip', id === 'report' ? 'inbox opened' : ''),
        )
        update({ reply: say })
        void speak(say)
        return
      }
      // 2 investigate
      step('investigate', 'active')
      const { ev, notes } = await until(investigate(topic))
      if (attached) notes.push(`read ${attached.name} (${attached.text.length.toLocaleString()} characters)`)
      if (ctl.signal.aborted) throw new DOMException('cancelled', 'AbortError')
      update({ investigated: notes })
      step('investigate', notes.length ? 'done' : 'skip', notes.join(' · ') || 'no live data needed')
      // 3 suggest
      step('suggest', 'active', mode === 'advisor' ? 'Advisor mode' : 'Commander mode')
      const history = historyFor(log, topic) // same area only, so an old topic can't leak into this answer
      let r = null
      if (topic === 'research' && wantsResearch(q) && !looksMulti(q)) {
        // real web research: search, read the pages, answer with numbered citations
        step('suggest', 'active', 'searching the web and reading sources')
        const res = await api('/api/jarvis/research', {
          method: 'POST',
          json: { question: q.slice(0, 500) },
          signal: ctl.signal,
        }).catch((e) => {
          if (e.name === 'AbortError') throw e
          return null
        })
        if (res?.sources?.length && res.engine !== 'none') {
          update({ investigated: [...notes, `read ${res.sources.length} web sources`] })
          r = { reply: res.answer, actions: [], trace: { model: res.model, engine: res.engine }, sources: res.sources }
        } else update({ investigated: [...notes, 'web search unavailable — answered from the model'] })
      }
      if (!r) {
        const context = [evidenceText(topic, ev).trim(), docContext(attached)].filter(Boolean).join('\n\n')
        const body = {
          text: q,
          context,
          topic,
          history,
          mode,
          vision: eyes.contextText(),
          hands: Boolean(pcStatus?.enabled),
        }
        r = await until(
          apiStream('/api/jarvis/ask/stream', body, {
            signal: ctl.signal,
            fallback: () => api('/api/jarvis/ask', { method: 'POST', json: body, signal: ctl.signal }),
            onEvent: (ev) => {
              if (ctl.signal.aborted) return
              if (ev.type === 'reset') {
                said?.cancel()
                said = null
                update({ reply: '' })
              } else if (ev.type === 'delta') {
                update({ reply: entry.reply + ev.text })
                said ??= jv.speakStream()
                said.push(ev.text)
              }
            },
          }),
        )
        // the model understood an order for this PC: do it here and say what really happened
        const cmd = r.actions?.find((a) => a.type === 'command')
        const work = cmd && skills.quick(cmd.text)
        if (work) {
          said?.cancel()
          said = null
          const did = await until(work)
          STEPS.slice(2).forEach(([id]) => step(id, id === 'execute' || id === 'report' ? 'done' : 'skip'))
          update({ reply: did.reply, quick: performance.now() - at, done: true })
          void speak(did.reply)
          return
        }
      }
      step(
        'suggest',
        r.tasks?.length && r.summary?.done < r.summary?.total ? 'fail' : 'done',
        r.tasks?.length
          ? taskSummary(r.summary)
          : r.trace?.engine === 'builtin'
            ? 'instant skill'
            : `${r.trace?.model || r.trace?.engine || 'model'}`,
      )
      // a slow PC: offer to close the heaviest programs (they wait for Approve); the browser in use is only mentioned
      const offer = topic === 'pc' ? closeOffers(ev.diag, currentBrowserExe()) : { actions: [], browser: null }
      if (offer.actions.length && !(r.actions || []).some((a) => SUPPORTED.has(a.type))) {
        const names = offer.actions.map(describeAction).join(' and ')
        r = {
          ...r,
          actions: [...(r.actions || []), ...offer.actions],
          reply:
            `${r.reply || ''}\n\nI can fix this now: ${names}. They close the normal way, so they can still ask you to save your work. Press Approve to go ahead.`.trim(),
        }
      }
      if (offer.browser) r = { ...r, reply: `${r.reply || ''}\n\n${browserNote(offer.browser)}`.trim() }
      update({ reply: r.reply, sources: r.sources || [], tasks: r.tasks || null, summary: r.summary || null })
      // 4 approve
      const acts = (r.actions || []).filter((a) => SUPPORTED.has(a.type))
      let spoken = false // the answer was read out together with the question
      const other = (r.actions || []).filter((a) => !SUPPORTED.has(a.type) && a.type !== 'link')
      let approved = acts
      if (!acts.length) {
        step('approve', 'skip', other.length ? 'handled in the JARVIS console' : 'no action needed')
      } else if (needsApproval(acts, mode)) {
        step('approve', 'active', 'waiting for you')
        const say = 'I need your approval before I act.'
        const ok = await new Promise((resolve) => {
          ctl.signal.addEventListener('abort', () => resolve(false), { once: true })
          setApproval({ actions: acts, resolve })
          if (said) {
            said.push(` ${say}`)
            said.end()
          } else void speak(`${r.reply || ''} ${say}`)
          spoken = true
        })
        setApproval(null)
        if (ctl.signal.aborted) throw new DOMException('cancelled', 'AbortError')
        approved = ok ? acts : []
        step('approve', ok ? 'done' : 'fail', ok ? 'approved' : 'declined — nothing was changed')
      } else {
        step('approve', 'done', 'Commander mode: safe actions run directly')
      }
      // 5 execute + 6 verify
      if (approved.length) {
        step('execute', 'active', approved.map(describeAction).join(', '))
        const results = []
        for (const a of approved) results.push({ action: describeAction(a), ...(await until(execute(a))) })
        update({ results })
        const failed = results.filter((x) => !x.ok)
        step('execute', 'done', `${results.length} action(s) run`)
        step(
          'verify',
          failed.length ? 'fail' : 'done',
          failed.length ? `${failed.length} failed: ${failed[0].text}` : 'all succeeded',
        )
      } else {
        step('execute', 'skip')
        step('verify', 'skip')
      }
      // 7 report
      update({ done: true })
      step('report', 'done', prefs.muted ? 'on screen (voice muted)' : 'on screen and by voice')
      const tail = entry.results.length
        ? ' ' + entry.results.map((x) => (x.ok ? x.text : `That failed: ${x.text}`)).join(' ')
        : ''
      if (spoken) void (tail && speak(tail))
      else if (said) {
        said.push(tail)
        said.end()
      } else void speak((r.reply || '') + tail)
    } catch (e) {
      if (e.name === 'AbortError' || ctl.signal.aborted) {
        step(curStep.current, 'fail', 'cancelled by you')
        update({ reply: entry.reply || 'Cancelled. Nothing else was done.', done: true })
        jv.stop()
      } else {
        step(curStep.current, 'fail', e.message)
        update({ reply: `I couldn't complete that: ${e.message}`, done: true })
        void speak(`I couldn't complete that. ${e.message}`)
      }
    } finally {
      if (abortRef.current === ctl) abortRef.current = null
      setBusy(false)
    }
  }
  const cancel = () => {
    abortRef.current?.abort()
    setQueue([])
    skills.halt()
    jv.stop()
  }
  // the next waiting request starts as soon as the one before it is finished
  useEffect(() => {
    if (busy || !queue.length) return
    setQueue((l) => l.slice(1))
    void runRef.current(queue[0])
  }, [busy, queue])

  // hand a request to the multi-agent team: the orchestrator plans it and assigns specialists (progress, pause,
  // cancel and retry live in Agent Control)
  const toAgents = async (x) => {
    try {
      const t = await api('/api/fleet/tasks', {
        method: 'POST',
        json: { agent: 'ma-orchestrator', prompt: x.q, title: x.q.slice(0, 80) },
      })
      setLog((l) => l.map((y) => (y.id === x.id ? { ...y, agentTask: t.id || true } : y)))
      toast.ok('The agent team accepted it — follow progress in Agent Control')
      void speak(
        'Understood. I have assigned this to the specialist agents. I will verify the result before reporting.',
      )
    } catch (e) {
      toast.err(e)
    }
  }

  const attach = async (file) => {
    if (!file) return
    if (!TEXT_DOC.test(file.name)) {
      toast.err('PDF, Word and Excel files go through the Knowledge Base, which extracts their text.')
      return go('knowledge')
    }
    if (file.size > 2 * 1024 * 1024) return toast.err('That file is larger than 2 MB.')
    const text = await file.text()
    setDoc({ name: file.name, text })
    if (text.length > DOC_LIMIT)
      toast.ok(`Attached. ALTRON will read the first ${DOC_LIMIT.toLocaleString()} characters.`)
    if (!textRef.current.trim()) setText(`Analyze ${file.name}: summarise it and point out anything important.`)
    inputRef.current?.focus()
  }
  const textRef = useRef(text)
  textRef.current = text
  const runRef = useRef(run)
  runRef.current = run

  const wake = useMemo(() => {
    const w = (prefs.wake_word || 'jarvis').toLowerCase()
    return w.includes('altron') ? prefs.wake_word : `${prefs.wake_word || 'jarvis'}, altron`
  }, [prefs.wake_word])
  const voice = useVoiceCommand({
    onCommand: async (cmd, _source, conf) => {
      if (!cmd) return jv.speak('Yes?')
      if (/^(?:please )?(?:stop|stop it|cancel|quiet|be quiet|ruko|bas)$/i.test(cmd.trim())) return act.current.stop()
      if (owner && ring.current) {
        const like = await likeOwner(ring.current.last(3.5)).catch(() => null) // a broken model must not make it deaf
        if (like != null && like < THRESHOLD) return toast.ok('Another voice spoke. ALTRON answers only you.')
      }
      if (heard && (YES.test(cmd) || NO.test(cmd))) {
        const t = heard.text
        setHeard(null)
        return YES.test(cmd) ? runRef.current(t) : undefined
      }
      if (needsConfirm(conf)) {
        setHeard({ text: cmd, conf }) // never act on a guess: confirm unclear speech first
        return jv.speak(`I may have misheard. Did you say: ${cmd}?`)
      }
      setHeard(null)
      return runRef.current(cmd)
    },
    wakeWord: wake,
    lang: prefs.lang === 'auto' ? 'en-IN' : prefs.lang,
    handsFree,
    paused: jv.speaking,
    followUpMs: 9000, // after an answer you can go on without the name
    onBargeIn: jv.stop,
    isUser: jv.isUser,
    isEcho: jv.isEcho, // its own voice coming back through the speakers is never the user
    early: (t) => EARLY.test(t),
  })
  act.current = { listen: voice.listenOnce, stop: cancel, answer: answerYes }
  useEffect(() => {
    if (!owner || !handsFree) return undefined
    let on = true
    listenTo(5).then(
      (e) => (on ? (ring.current = e) : e.stop()),
      () => {},
    )
    return () => {
      on = false
      ring.current?.stop()
      ring.current = null
    }
  }, [owner, handsFree])

  const pickChip = (c) => {
    if (c.tab) {
      setTab(c.tab)
      if (c.tab === 'mail' && inbox) void speak(mailSentence(inbox))
      return
    }
    setChip(c)
    void speak(c.ask)
  }
  const pickOption = async (o) => {
    if (o.view) return go(o.view)
    if (o.attach) return fileRef.current?.click()
    if (o.launch) {
      const r = await execute({ type: 'launch_app', app: o.launch, label: o.name })
      return r.ok ? toast.ok(r.text) : toast.err(r.text)
    }
    if (o.fill) {
      setText(o.prompt)
      setChip(null)
      setTimeout(() => {
        inputRef.current?.focus()
        inputRef.current?.setSelectionRange(o.prompt.length, o.prompt.length)
      }, 0)
      return
    }
    void run(o.prompt)
  }

  const state = jv.speaking
    ? 'speaking'
    : busy || skills.pilot?.running || desk.flow?.running
      ? 'thinking'
      : voice.listening && (!handsFree || voice.interim)
        ? 'listening'
        : 'online'
  // what to press for a system that is not ready yet
  const fixes = {
    model: <button onClick={() => go('models')}>Connect</button>,
    mail: (
      <button
        onClick={() => {
          setTab('mail')
          mainRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
        }}
      >
        {mailStatus?.enabled ? 'Open' : 'Connect'}
      </button>
    ),
    social: <button onClick={() => setTab('social')}>Connect</button>,
    pc: pcStatus && !pcStatus.local && (
      <a href="http://127.0.0.1:5173/app/altron" target="_blank" rel="noreferrer">
        Open on this PC
      </a>
    ),
  }
  const last = log[log.length - 1] // shown at the left while another tab is open
  const flow = skills.pilot
    ? { title: `Pilot: ${skills.pilot.task}`, steps: skills.pilot.steps, running: skills.pilot.running }
    : desk.flow && {
        title: desk.flow.title,
        running: desk.flow.running,
        steps: desk.flow.steps.map((x) => ({ text: x.note ? `${x.label}: ${x.note}` : x.label, state: x.state })),
      }

  return (
    <div className={`al al-${state} ${red ? 'al-red' : ''}`} onPointerDown={jv.unlock}>
      <header className="al-top">
        <div className="al-brand">
          <AltronMark />
          <div>
            <h1>ALTRON</h1>
            <small>{handsFree ? 'Say “Altron” and your request' : 'Tap the microphone, or type'}</small>
          </div>
        </div>
        <div className="al-looks" role="radiogroup" aria-label="Page">
          {[
            ['blue', 'altron-owner-800', 'Blue'],
            ['red', 'altron-desk-480', 'Red'],
          ].map(([id, img, name]) => (
            <button key={id} role="radio" aria-checked={skin === id} onClick={() => setLook(id)}>
              <img src={`/images/${img}.webp`} alt="" width="44" height="34" /> {name}
            </button>
          ))}
        </div>
        <div className="al-modes" role="radiogroup" aria-label="Operating mode">
          <button
            role="radio"
            aria-checked={mode === 'advisor'}
            className={mode === 'advisor' ? 'on' : ''}
            onClick={() => setMode('advisor')}
            title="Diagnoses first and asks before it acts. Plain orders such as “volume 40” are done at once"
          >
            <ShieldCheck size={15} /> Advisor
          </button>
          <button
            role="radio"
            aria-checked={mode === 'commander'}
            className={mode === 'commander' ? 'on' : ''}
            onClick={() => setMode('commander')}
            title="You give direct instructions; safe actions run straight away"
          >
            <Bot size={15} /> Commander
          </button>
        </div>
        <div className="al-tabs">
          <button className={tab === 'home' ? 'on' : ''} onClick={() => setTab('home')}>
            Command
          </button>
          <button className={tab === 'eyes' ? 'on' : ''} onClick={() => setTab('eyes')}>
            <Eye size={15} /> Eyes
          </button>
          <button className={tab === 'speed' ? 'on' : ''} onClick={() => setTab('speed')}>
            <Gauge size={15} /> Speed
          </button>
          <button className={tab === 'mail' ? 'on' : ''} onClick={() => setTab('mail')}>
            <Mail size={14} /> Inbox{inbox?.total ? <b>{inbox.total}</b> : null}
          </button>
          <button className={tab === 'social' ? 'on' : ''} onClick={() => setTab('social')}>
            <Share2 size={14} /> Social{socialCounts?.waiting ? <b>{socialCounts.waiting}</b> : null}
          </button>
          <button onClick={() => setShowVoice((v) => !v)} aria-expanded={showVoice} aria-label="Voice settings">
            <Settings2 size={15} />
          </button>
        </div>
      </header>

      {showVoice && (
        <VoicePanel
          prefs={prefs}
          update={updatePrefs}
          greetOn={greetOn}
          setGreetOn={(v) => {
            setGreetOn(v)
            store.set('altron.greet', v ? '1' : '0')
          }}
          handsFree={handsFree}
          setHandsFree={setHandsFree}
          sttSupported={voice.sttSupported}
          onTest={() => speak('ALTRON voice check. Volume, speed and pitch are applied.')}
          jv={jv}
          owner={owner}
          onOwner={() => (owner ? (forgetVoice(), setOwner(false)) : setLearning(true))}
        />
      )}

      <div className="al-grid">
        <Stage
          state={state}
          activity={activity}
          booted={booted}
          jv={jv}
          voice={voice}
          always={handsFree}
          setAlways={setHandsFree}
          onStop={jv.stop}
          red={red}
        >
          {tab !== 'eyes' && <Sight eyes={eyes} onOpen={() => setTab('eyes')} />}
          {flow && (
            <Doing
              {...flow}
              onClose={() => {
                skills.clearPilot()
                desk.clearFlow()
              }}
            />
          )}
          {tab !== 'home' && last && !flow && (
            <div className="al-latest" aria-live="polite">
              <b>{last.q}</b>
              {last.reply ? <Markdown text={withoutNextStep(last.reply)} /> : <span>Working on it…</span>}
              <button onClick={() => setTab('home')}>Open the conversation</button>
            </div>
          )}
          <Systems red={red} checks={checks} booted={booted} fixes={fixes} onAgain={() => setRecheck((n) => n + 1)} />
        </Stage>

        <section className={`al-main ${log.length ? 'al-talking' : ''}`} ref={mainRef}>
          {skills.pending && tab !== 'eyes' && (
            <div className="al-approve" role="alertdialog" aria-label="ALTRON needs your yes">
              <b>{skills.pending.label}?</b>
              <div>
                <button className="al-primary" onClick={() => void answerYes(true)}>
                  <Check size={14} /> Yes
                </button>
                <button onClick={() => void answerYes(false)}>
                  <X size={14} /> No
                </button>
              </div>
            </div>
          )}
          {tab === 'eyes' ? (
            <Suspense fallback={<p className="al-dim">Opening the eyes…</p>}>
              <EyesView
                eyes={eyes}
                desk={look}
                vision={skills.vision}
                updateVision={skills.updateVision}
                ask={(q) => void run(q)}
                speak={speak}
                flash={flash}
                pending={skills.pending}
                confirmPending={() => void answerYes(true)}
                cancelPending={() => void answerYes(false)}
              />
            </Suspense>
          ) : tab === 'speed' ? (
            <Speed
              speed={speed}
              enabled={Boolean(pcStatus?.enabled)}
              reason={pcStatus ? pcStatus.bridgeReason || pcStatus.reason : 'Checking this PC…'}
              speak={speak}
            />
          ) : tab === 'mail' ? (
            <AltronMail
              status={mailStatus}
              onSpeak={speak}
              onInbox={setInbox}
              onStatus={(s) => {
                setMailStatus(s)
                const now = s.enabled
                  ? { state: 'ok', detail: 'connected' }
                  : { state: 'warn', detail: 'not connected' }
                setChecks((cs) => cs.map((c) => (c.id === 'mail' ? { ...c, ...now } : c)))
              }}
            />
          ) : tab === 'social' ? (
            <AltronSocial
              go={go}
              mailStatus={mailStatus}
              onOpenMail={() => setTab('mail')}
              order={socialOrd}
              onSpeak={speak}
              voice={voice}
              onCounts={setSocialCounts}
            />
          ) : (
            <>
              <div className="al-greet">
                <h2>{hello ? hello.split('. ')[0] + '.' : 'Initializing…'}</h2>
                <p>{hello ? hello.split('. ').slice(1).join('. ') : 'Running system checks.'}</p>
                <div className="al-greet-actions">
                  <button onClick={() => speak(hello)} disabled={!hello}>
                    <Volume2 size={14} /> Speak
                  </button>
                  {jv.speaking && (
                    <button onClick={jv.stop}>
                      <Square size={13} /> Stop
                    </button>
                  )}
                </div>
              </div>

              <h3 className="al-q">{chip ? chip.ask : 'What can I help you with?'}</h3>
              {!chip && <p className="al-sub">Speak or type. I plan it, do it and check that it worked.</p>}
              {chip ? (
                <div className="al-options">
                  {chip.options.map((o) =>
                    o.routines ? (
                      routines().map((x) => (
                        <button key={x.say} title={x.what} onClick={() => void run(x.say)}>
                          <Repeat size={14} /> {x.say}
                        </button>
                      ))
                    ) : o.apps ? (
                      (pcStatus?.enabled || isDesktop) && pcStatus?.apps?.length ? (
                        (pcStatus?.apps || []).map((app) => (
                          <button key={app} onClick={() => pickOption({ launch: app, name: app })}>
                            Open {app}
                          </button>
                        ))
                      ) : (
                        <button key="apps" disabled title={pcStatus?.reason}>
                          Open an app — needs PC control
                        </button>
                      )
                    ) : (
                      <button key={o.label} onClick={() => pickOption(o)}>
                        {o.label}
                      </button>
                    ),
                  )}
                  <button className="al-ghost" onClick={() => setChip(null)}>
                    Back
                  </button>
                </div>
              ) : (
                <div className="al-chips">
                  {CHIPS.map((c) => (
                    <button key={c.id} onClick={() => pickChip(c)}>
                      <c.icon size={20} />
                      <span>
                        {c.label}
                        <small>{c.about}</small>
                      </span>
                      {c.id === 'mail' && inbox?.needs_reply ? <b>{inbox.needs_reply}</b> : null}
                    </button>
                  ))}
                </div>
              )}

              <form
                className="al-ask"
                onSubmit={(e) => {
                  e.preventDefault()
                  void run(text)
                }}
              >
                <button
                  type="button"
                  className={`al-mic ${voice.listening ? 'on' : ''}`}
                  onClick={() => (voice.listening ? voice.stopListening() : voice.listenOnce())}
                  disabled={!voice.sttSupported}
                  aria-label={voice.listening ? 'Stop listening' : 'Speak to ALTRON'}
                  title={voice.sttSupported ? 'Push to talk' : 'Voice input needs Chrome or Edge'}
                >
                  {voice.listening ? <MicOff size={18} /> : <Mic size={18} />}
                </button>
                <button
                  type="button"
                  className={`al-mic ${doc ? 'on-doc' : ''}`}
                  onClick={() => fileRef.current?.click()}
                  aria-label="Attach a document"
                  title="Attach a text, CSV, JSON or code file to analyze"
                  disabled={busy}
                >
                  <Paperclip size={18} />
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  hidden
                  onChange={(e) => {
                    void attach(e.target.files?.[0])
                    e.target.value = ''
                  }}
                />
                <input
                  ref={inputRef}
                  value={voice.listening && voice.interim ? voice.interim : text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder={
                    mode === 'advisor'
                      ? 'Describe a problem — I will diagnose it and propose the best fix'
                      : 'Give an order — e.g. “open VS Code”, “set a timer for 10 minutes”'
                  }
                  maxLength={4000}
                />
                {busy ? (
                  <>
                    {text.trim() && (
                      <button type="submit" className="al-send" aria-label="Do this next">
                        <Send size={18} />
                      </button>
                    )}
                    <button type="button" className="al-send al-stop" onClick={cancel} aria-label="Stop">
                      <Square size={16} />
                    </button>
                  </>
                ) : (
                  <button type="submit" className="al-send" disabled={!text.trim()} aria-label="Send">
                    <Send size={18} />
                  </button>
                )}
              </form>
              {doc && (
                <div className="al-doc">
                  <Paperclip size={13} /> {doc.name} <small>{doc.text.length.toLocaleString()} characters</small>
                  <button onClick={() => setDoc(null)} aria-label="Remove the attachment">
                    <X size={13} />
                  </button>
                </div>
              )}
              {queue.length > 0 && (
                <p className="al-queue">
                  Next: {queue.join(' · ')} <button onClick={() => setQueue([])}>Clear</button>
                </p>
              )}
              {voice.error && <div className="al-error">{voice.error}</div>}

              {(busy || (last && last.quick === undefined)) && (
                <ol className="al-steps" aria-label="Solution pipeline">
                  {STEPS.map(([id, label, hint], i) => (
                    <li key={id} className={steps[id].state} title={hint}>
                      <i>{String(i + 1).padStart(2, '0')}</i>
                      <b>{label}</b>
                      <span>{steps[id].detail || hint}</span>
                    </li>
                  ))}
                </ol>
              )}

              <HeardCheck
                heard={heard}
                onYes={() => {
                  const t = heard.text
                  setHeard(null)
                  void run(t)
                }}
                onEdit={() => {
                  setText(heard.text)
                  setHeard(null)
                  setTimeout(() => inputRef.current?.focus(), 0)
                }}
                onCancel={() => setHeard(null)}
              />

              {approval && (
                <div className="al-approve" role="alertdialog" aria-label="Approve actions">
                  <b>ALTRON wants to:</b>
                  <ul>
                    {approval.actions.map((a, i) => (
                      <li key={i}>{describeAction(a)}</li>
                    ))}
                  </ul>
                  <div>
                    <button className="al-primary" onClick={() => approval.resolve(true)}>
                      <Check size={14} /> Approve
                    </button>
                    <button onClick={() => approval.resolve(false)}>
                      <X size={14} /> Decline
                    </button>
                  </div>
                </div>
              )}

              <div className="al-log">
                {/* the newest is on top, right under the box */}
                {[...log].reverse().map((x) => (
                  <div key={x.id} className="al-turn">
                    <div className="al-you">
                      <Search size={13} /> {x.q}
                      <small>{x.quick ? `${(x.quick / 1000).toFixed(1)} s` : TOPIC_LABEL[x.topic]}</small>
                    </div>
                    <div className={`al-reply ${x.bad ? 'bad' : ''}`}>
                      {x.reply ? (
                        <Markdown text={x.tasks?.length ? x.reply.split('\n')[0] : withoutNextStep(x.reply)} />
                      ) : (
                        <span className="al-dim">Working on it…</span>
                      )}
                      <TaskBoard tasks={x.tasks} summary={x.summary} />
                      {x.sources?.length ? (
                        <ol className="al-sources">
                          {x.sources.map((src) => (
                            <li key={src.n}>
                              <a href={src.url} target="_blank" rel="noreferrer">
                                [{src.n}] {src.title}
                              </a>
                            </li>
                          ))}
                        </ol>
                      ) : null}
                      {x.results.map((r, j) => (
                        <div key={j} className={`al-result ${r.ok ? 'ok' : 'bad'}`}>
                          {r.ok ? <Check size={13} /> : <X size={13} />} {r.action}: {r.text}
                          {r.items?.length ? (
                            <ul>
                              {r.items.map((it) => (
                                <li key={it.name}>
                                  {it.name} <small>{it.meta}</small>
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </div>
                      ))}
                      {x.done && x.quick === undefined && <Report x={x} onAgents={() => toAgents(x)} />}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      </div>
      {learning && (
        <Learn
          p="al-learn"
          onClose={() => setLearning(false)}
          onDone={() => {
            setLearning(false)
            setOwner(true)
            void speak('I know your voice now. I will answer only you.')
          }}
        />
      )}
      <footer className="al-foot">
        ALTRON asks before it sends, publishes or changes anything, and reports failures instead of pretending.{' '}
        {pcStatus?.local && !pcStatus.enabled && pcStatus.reason ? <span>PC control: {pcStatus.reason}</span> : null}
      </footer>
    </div>
  )
}

/** The closing report: what was asked, investigated and done, what failed, and the next step. */
function Report({ x, onAgents }) {
  const ok = x.results.filter((r) => r.ok).length
  const failed = x.results.length - ok
  const next = nextStep(x.reply)
  return (
    <dl className="al-report">
      <dt>Requested</dt>
      <dd>
        {x.q}
        {x.doc ? ` (with ${x.doc})` : ''}
      </dd>
      <dt>Investigated</dt>
      <dd>{x.investigated.length ? x.investigated.join(' · ') : 'Nothing needed: answered from knowledge'}</dd>
      <dt>Actions</dt>
      <dd>
        {x.results.length
          ? `${ok} succeeded${failed ? `, ${failed} failed` : ''}`
          : 'None performed — nothing was changed on your PC or accounts'}
      </dd>
      {next && (
        <>
          <dt>Next step</dt>
          <dd className="al-next">{next}</dd>
        </>
      )}
      {AGENT_TOPICS.has(x.topic) && (
        <dd className="al-report-actions">
          {x.agentTask ? (
            <span>
              <Check size={13} /> Assigned to the agent team
            </span>
          ) : (
            <button onClick={onAgents}>
              <Network size={14} /> Hand this to the agent team
            </button>
          )}
        </dd>
      )}
    </dl>
  )
}

const VOICES = [
  ['professional', 'Professional'],
  ['deep', 'Deep & powerful'],
  ['command', 'Commander'],
  ['calm', 'Calm'],
  ['natural', 'Natural (Indian English)'],
]

function VoicePanel({ prefs, update, greetOn, setGreetOn, handsFree, setHandsFree, sttSupported, onTest, jv, ...id }) {
  const [voices, setVoices] = useState(VOICES)
  useEffect(() => {
    api('/api/jarvis/voices').then(
      (v) => v?.personas && setVoices(v.personas.map((p) => [p.id, p.label])),
      () => {},
    )
  }, [])
  return (
    <div className="al-voice">
      <label>
        Volume <b>{prefs.volume}%</b>
        <input
          type="range"
          min="0"
          max="100"
          value={prefs.volume}
          onChange={(e) => update({ volume: +e.target.value })}
        />
      </label>
      <label>
        Speed{' '}
        <b>
          {prefs.rate > 0 ? '+' : ''}
          {prefs.rate}%
        </b>
        <input type="range" min="-50" max="50" value={prefs.rate} onChange={(e) => update({ rate: +e.target.value })} />
      </label>
      <label>
        Pitch{' '}
        <b>
          {prefs.pitch > 0 ? '+' : ''}
          {prefs.pitch}
        </b>
        <input
          type="range"
          min="-20"
          max="20"
          value={prefs.pitch}
          onChange={(e) => update({ pitch: +e.target.value })}
        />
      </label>
      <label>
        Voice
        <select value={prefs.persona} onChange={(e) => update({ persona: e.target.value })}>
          {voices.map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Loudness boost
        <select value={prefs.boost} onChange={(e) => update({ boost: e.target.value })}>
          <option value="normal">Normal</option>
          <option value="loud">Loud</option>
          <option value="max">Maximum (limited, no clipping)</option>
        </select>
      </label>
      <label>
        Language
        <select value={prefs.lang} onChange={(e) => update({ lang: e.target.value })}>
          <option value="auto">Auto (English / Hindi / Hinglish)</option>
          <option value="en-IN">English (India)</option>
          <option value="en-GB">English (UK)</option>
          <option value="en-US">English (US)</option>
          <option value="hi-IN">Hindi</option>
        </select>
      </label>
      <label className="al-toggle">
        <input type="checkbox" checked={greetOn} onChange={(e) => setGreetOn(e.target.checked)} /> Spoken greeting on
        startup
      </label>
      <label className="al-toggle">
        <input type="checkbox" checked={!prefs.muted} onChange={(e) => update({ muted: !e.target.checked })} /> Voice
        replies
      </label>
      <label className="al-toggle" title={sttSupported ? '' : 'Needs Chrome or Edge'}>
        <input
          type="checkbox"
          checked={handsFree}
          disabled={!sttSupported}
          onChange={(e) => setHandsFree(e.target.checked)}
        />{' '}
        Always listen for the name “Altron”
      </label>
      <div className="al-voice-actions">
        <button onClick={onTest}>
          <Volume2 size={14} /> Test voice
        </button>
        <button onClick={id.onOwner}>
          <Mic size={14} /> {id.owner ? 'Forget my voice' : 'Answer only my voice'}
        </button>
        <button onClick={jv.stop} disabled={!jv.speaking}>
          <Square size={13} /> Stop speaking
        </button>
        {jv.notice && <small>{jv.notice}</small>}
      </div>
    </div>
  )
}

function AltronMark() {
  return (
    <svg viewBox="-50 -50 100 100" className="al-mark" aria-hidden>
      <circle r="44" />
      <circle r="30" className="thin" />
      <path d="M-18 22L0-26L18 22M-10 6H10" />
    </svg>
  )
}

// ALTRON: the proactive personal intelligence page. On open it boots (real checks: core, AI model, microphone,
// speaker, PC control, Gmail, social accounts), greets you by voice, tells you about new mail, and asks what to do.
// Plain orders (this PC, Pilot, the camera, routines) are done at once by useSkills.js, also while an answer is written.
// Its pages (sections.js) each have an address, /app/altron/<page>; conversations, memory and the log are its own.
// Everything else runs the solution-first pipeline: understand -> investigate (live data) -> suggest (the JARVIS brain
// in Advisor or Commander mode) -> approval -> execute -> verify -> report (screen + voice).
import {
  BookOpen,
  Bot,
  CalendarCheck,
  ChevronDown,
  Check,
  Code2,
  Eye,
  Gauge,
  Globe2,
  Mail,
  Paperclip,
  Repeat,
  Mic,
  MicOff,
  Monitor,
  MousePointerClick,
  Send,
  Settings2,
  Share2,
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
import { navigate } from '../../lib/router'
import { useVoiceCommand } from '../../lib/useVoiceCommand'
import { Markdown } from '../../components/Markdown'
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
  DOC_LIMIT,
  docContext,
  historyFor,
  withoutNextStep,
  looksMulti,
  wantsResearch,
  needsConfirm,
  phaseOf,
  STOP_ALL,
  taskSummary,
  socialOrder,
} from './logic'
import { Boundary } from './Boundary'
import { Face } from './Core'
import { GROUPS, PAGES, sectionId, SECTIONS } from './sections'
import { Guide } from './Guide'
import { hideNumbers, pageVoice } from './pageVoice'
import { useLive, LivePanel } from './Live'
import { useSpeed } from './Speed'
import { Doing, Portrait, Sight, Systems, TalkBar } from './Stage'
import { note, useChats, useSettings } from './store'
import { ACCEPT, readFile } from './attach'
import { HeardCheck } from './TaskBoard'
import { ChatList, Turn } from './Turn'
import { NO, useSkills, YES } from './useSkills'
import './altron.css'

const loadEyes = () => import('../jarvis/EyesView')
const EyesView = lazy(() => loadEyes().then((m) => ({ default: m.EyesView })))
const room = (load, name) => lazy(() => load().then((m) => ({ default: m[name] })))
const pcRooms = () => import('./PcRooms')
const rooms = () => import('./Rooms')
const PcRoom = room(pcRooms, 'PcRoom')
const AppsRoom = room(pcRooms, 'AppsRoom')
const FilesRoom = room(pcRooms, 'FilesRoom')
const BrowserRoom = room(pcRooms, 'BrowserRoom')
const VoiceRoom = room(rooms, 'VoiceRoom')
const Routines = room(rooms, 'Routines')
const MemoryRoom = room(rooms, 'MemoryRoom')
const MonitorRoom = room(rooms, 'MonitorRoom')
const LogRoom = room(rooms, 'LogRoom')
const SecurityRoom = room(rooms, 'SecurityRoom')
const SettingsRoom = room(rooms, 'SettingsRoom')
const brain = () => import('./Brain')
const BrainRoom = room(brain, 'BrainRoom')
const Team = room(brain, 'Team')
const Automate = room(() => import('./Automate'), 'Automate')
const Workflows = room(() => import('../Workflows'), 'Workflows')
const Jobs = room(() => import('../Jobs'), 'Jobs')
const FleetCenter = room(() => import('../fleet/FleetCenter'), 'FleetCenter')
const Knowledge = room(() => import('../Knowledge'), 'Knowledge')
const BANNERS = new Set(['brain', 'voice', 'pc', 'agents']) // these pages carry their picture and name themselves
const WITH_LIVE = new Set(['core', 'chat', 'brain', 'agents'])
const KEEP = 99 // turns shown at once
const OFF = 'I am switched off. Switch me on in the Security Center.'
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
const MAIN_PAGES = new Set(['core', 'chat', 'pc', 'automation', 'mail', 'social'])
const MAIN_TASKS = new Set(['pc', 'pilot', 'mail', 'social'])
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
    tab: 'monitor',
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
      { label: 'Scheduled automations', section: 'automation' },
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
      { label: 'Search inside my documents', section: 'knowledge' },
      { label: 'Convert a file', section: 'files' },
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

export function Altron({ go, section = '', agents = [], openConversation }) {
  const me = currentUser()
  const [tab, setTabState] = useState(() => {
    const t = sessionStorage.getItem('altron.tab')
    sessionStorage.removeItem('altron.tab')
    return sectionId(t || section)
  })
  // the address follows the page, and Back and Forward move through ALTRON's pages
  const setTab = useCallback((t) => {
    setTabState(t)
    if (window.location.pathname.startsWith('/app/altron')) navigate(t === 'core' ? '/app/altron' : `/app/altron/${t}`)
  }, [])
  const shownFor = useRef(section)
  useEffect(() => {
    if (shownFor.current === section) return
    shownFor.current = section
    setTabState(sectionId(section))
  }, [section])
  const [mode, setModeState] = useState(() =>
    store.get('altron.mode', 'advisor') === 'commander' ? 'commander' : 'advisor',
  )
  // a calm page: the everyday pages and tasks are shown, everything else is one press (or one sentence) away
  const [allPages, setAllPages] = useState(() => store.get('altron.pages', '') === 'all')
  const toggleAllPages = () => {
    store.set('altron.pages', allPages ? '' : 'all')
    setAllPages(!allPages)
  }
  const [allTasks, setAllTasks] = useState(false)
  const [skin, setSkin] = useState(() => (store.get('altron.look', 'red') === 'blue' ? 'blue' : 'red'))
  const setLook = (v) => {
    setSkin(v)
    store.set('altron.look', v)
  }
  const red = skin === 'red'
  const [greetOn, setGreetOn] = useState(() => store.get('altron.greet', '1') === '1')
  const core = useSettings((e) => toast.err(e))
  const { voice: prefs, ready: prefsReady, updateVoice: updatePrefs } = core
  const [checks, setChecks] = useState([])
  const [booted, setBooted] = useState(false)
  const [hello, setHello] = useState('')
  const [mailStatus, setMailStatus] = useState(null)
  const [inbox, setInbox] = useState(null)
  const [socialOrd, setSocialOrd] = useState(null) // { id, topic, platforms } handed to the social room
  const [socialCounts, setSocialCounts] = useState(null)
  const [pcStatus, setPcStatus] = useState(null)
  // a new site without an owner: PC control is refused until the owner enters the private code in Profile
  const roleRefused = /role/i.test(pcStatus?.bridgeReason || '')
  const [ownerless, setOwnerless] = useState(false)
  useEffect(() => {
    if (!roleRefused) return
    api('/api/auth/config')
      .then((c) => setOwnerless(Boolean(c?.setup_code_needed)))
      .catch(() => {})
  }, [roleRefused])
  const [accounts, setAccounts] = useState(null)
  const mainRef = useRef(null)
  const rootRef = useRef(null)
  const [guide, setGuide] = useState(false)
  const closeGuide = useCallback(() => setGuide(false), [])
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
  const logRef = useRef(log)
  logRef.current = log
  const chats = useChats({ log, setLog, keep: core.keep_history })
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
  const [ended, setEnded] = useState(null) // { ok, text }: how the last work ended, shown for a few seconds
  useEffect(() => {
    if (!ended) return undefined
    const t = setTimeout(() => setEnded(null), ended.ok ? 4000 : 7000)
    return () => clearTimeout(t)
  }, [ended])
  const { live, error: liveError, load: loadLive } = useLive(log.filter((x) => x.done).length)
  const [made, setMade] = useState(0) // automations made here, so the list reads itself again
  const [hidden, setHidden] = useState('') // the answer closed above the command bar
  const [models, setModels] = useState([])
  const [engine, setEngineState] = useState(() => store.get('altron.engine', ''))
  const setEngine = (v) => {
    setEngineState(v)
    store.set('altron.engine', v)
  }
  const [recheck, setRecheck] = useState(0)
  const ring = useRef(null) // the microphone's last seconds, for Voice ID
  const [doc, setDoc] = useState(null) // {name, text}
  const docRef = useRef(null) // a web page handed over by the Browser page
  const scrollRef = useRef(null)
  const fileRef = useRef(null)
  const abortRef = useRef(null)
  const inputRef = useRef(null)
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
    openEyes: useCallback(() => setTab('eyes'), [setTab]),
    openRoom: setTab,
    speedUp: () => {
      setTab('monitor')
      return speed.check()
    },
    setLook,
    onMade: () => setMade((n) => n + 1),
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
      { id: 'auto', label: 'Automation', state: 'run' },
      { id: 'store', label: 'Database', state: 'run' },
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
    api('/api/jarvis/engines')
      .then((r) => live && Array.isArray(r?.brains) && setModels(r.brains))
      .catch(() => {}) // the automatic choice needs no list
    const own = api('/api/altron/status')
      .then((s) => {
        set('store', { state: 'ok', detail: `${s.counts.chats} conversations, ${s.counts.memories} notes` })
        set('auto', {
          state: s.automation.ok ? 'ok' : 'warn',
          detail: s.automation.ok
            ? `${s.automation.active} on, ${s.automation.scheduled} scheduled`
            : s.automation.detail.toLowerCase(),
        })
      })
      .catch(() => ['store', 'auto'].forEach((id) => set(id, { state: 'fail', detail: 'unreachable' })))
    Promise.allSettled([hud, media, pc, mail, social, own]).then(() => live && setBooted(true))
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
    const t = setTimeout(() => [loadEyes, rooms, pcRooms].forEach((f) => void f().catch(() => {})), 2500)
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
  const pageControls = {
    ask: skills.askConfirm,
    openUrl: pcStatus?.enabled
      ? (url) =>
          void desk.start([{ do: 'hands', step: { kind: 'url', url } }], { title: 'Open the link' }).catch(toast.err)
      : null,
    room: setTab,
    mode: setMode,
    always: setHandsFree,
    mute: (muted) => updatePrefs({ muted }),
    newChat: () => (setTab('chat'), chats.fresh()),
    recheck: () => (setTab('core'), setRecheck((n) => n + 1)),
    guide: setGuide,
    step: (by) => {
      const next = SECTIONS[(SECTIONS.findIndex((x) => x.id === tab) + by + SECTIONS.length) % SECTIONS.length]
      setTab(next.id)
      return next.name
    },
  }
  /** An order for the page itself: a button, a box, a switch, scrolling. It is not part of the conversation. */
  const runPage = async (work) => {
    jv.stop()
    setText('')
    try {
      const r = await work
      setEnded({ ok: r.ok !== false, text: r.say })
      if (!r.quiet) void speak(r.say)
    } catch (e) {
      setEnded({ ok: false, text: e.message })
      void speak(e.message)
    }
  }
  useEffect(() => {
    // an answer that was read on one page does not follow to the next; one still being written does
    const x = logRef.current.at(-1)
    if (x?.done) setHidden(x.id)
    // on a phone the menu is one row: bring the open page into it
    const nav = rootRef.current?.querySelector('.al-nav')
    const on = nav?.querySelector('[aria-current]')
    if (on && nav.scrollWidth > nav.clientWidth) {
      const [a, b] = [nav.getBoundingClientRect(), on.getBoundingClientRect()]
      nav.scrollLeft += b.left - a.left - (a.width - b.width) / 2
    }
    return hideNumbers
  }, [tab])

  const answerYes = async (yes) => {
    if (approval) return approval.resolve(yes)
    if (skills.pending) void note('approval', skills.pending.label, { detail: yes ? 'You said yes.' : 'You said no.' })
    try {
      const say = await skills.decide(yes)
      if (!say) return
      setEnded({ ok: true, text: say })
      setLog((l) => [
        ...l.slice(-KEEP),
        { id: `${Date.now()}`, q: yes ? 'Yes' : 'No', topic: 'pc', quick: 0, reply: say, results: [], done: true },
      ])
      void speak(say)
    } catch (e) {
      setEnded({ ok: false, text: e.message })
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
    setLog((l) => [...l.slice(-KEEP), { id, q, topic: classify(q), quick: 0, reply: '', results: [], done: false }])
    const end = (p) => setLog((l) => l.map((x) => (x.id === id ? { ...x, done: true, ...p } : x)))
    try {
      const r = await work
      end({ reply: r.reply, quick: performance.now() - at, bad: r.ok === false })
      setEnded(r.ok === false ? { ok: false, text: 'That did not work' } : { ok: true, text: 'Done' })
      void speak(r.reply)
    } catch (e) {
      end({ reply: e.message, quick: performance.now() - at, bad: true })
      setEnded({ ok: false, text: 'That did not work' })
      void speak(e.message)
    }
  }

  /** Everything that runs for this person: on this page, on this PC, and the background tasks. */
  const stopAll = async () => {
    cancel()
    if (approval) approval.resolve(false)
    const r = await api('/api/altron/stop', { method: 'POST' })
    void loadLive()
    const n = r.stopped
    return { reply: `Everything is stopped${n ? `, with ${n} background task${n === 1 ? '' : 's'}` : ''}.`, ok: true }
  }

  const run = async (raw) => {
    const q = String(raw || '').trim()
    if (!q) return
    if (STOP_ALL.test(q.replace(/^(?:hey |ok )?altron[\s,]+/i, ''))) return runQuick(q, stopAll(), performance.now())
    if (core.paused) {
      toast.err(OFF)
      return void speak(OFF)
    }
    if (approval || skills.pending) {
      if (YES.test(q)) return setText(''), answerYes(true)
      if (NO.test(q)) return setText(''), answerYes(false)
    }
    const at = performance.now()
    const given = docRef.current || doc
    docRef.current = null
    if (given?.image) {
      setDoc(null)
      const look = api('/api/jarvis/vision/describe', {
        method: 'POST',
        json: { image: given.image, question: q.slice(0, 500) },
      })
      return runQuick(
        q,
        look.then((r) => ({ reply: r.text, ok: true })),
        at,
      )
    }
    const page = given ? null : pageVoice(q, rootRef.current, pageControls)
    if (page) return runPage(page)
    const now = given ? null : skills.quick(q)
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
    if (tab === 'social') setTab('chat')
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
    const topic = given ? 'docs' : classify(q)
    const attached = given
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
    setLog((l) => [...l.slice(-KEEP), { ...entry }])
    const update = (p) => {
      Object.assign(entry, p)
      setLog((l) => l.map((x) => (x.id === entry.id ? { ...entry } : x)))
    }
    const began = performance.now()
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
        update({ reply: say, done: true })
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
          ...(engine && models.some((m) => m.id === engine) ? { engine } : {}),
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
      update({
        reply: r.reply,
        sources: r.sources || [],
        tasks: r.tasks || null,
        summary: r.summary || null,
        reading: r.reading,
        model: r.trace?.engine === 'builtin' ? 'instant skill' : r.trace?.model || '',
      })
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
        void note('approval', acts.map(describeAction).join(', '), { detail: ok ? 'You said yes.' : 'You said no.' })
        if (ctl.signal.aborted) throw new DOMException('cancelled', 'AbortError')
        approved = ok ? acts : []
        update({ allowed: ok })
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
        setEnded(
          failed.length
            ? { ok: false, text: `${failed.length} of ${results.length} did not work` }
            : { ok: true, text: 'Task completed and verified' },
        )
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
      update({ done: true, ms: performance.now() - began })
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
        update({ reply: entry.reply || 'Cancelled. Nothing else was done.', done: true, bad: true })
        jv.stop()
      } else {
        step(curStep.current, 'fail', e.message)
        update({ reply: `I couldn't complete that: ${e.message}`, done: true, bad: true })
        setEnded({ ok: false, text: 'That did not work' })
        void speak(`I couldn't complete that. ${e.message}`)
      }
    } finally {
      if (abortRef.current === ctl) abortRef.current = null
      setBusy(false)
    }
  }
  const cancel = () => {
    if (busy || skills.pilot?.running || desk.flow?.running) void note('stop', 'You stopped ALTRON')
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
    let got
    try {
      got = await readFile(file)
    } catch (e) {
      return toast.err(e)
    }
    setDoc(got)
    if (got.image) {
      if (!textRef.current.trim()) setText('What is in this picture?')
      return inputRef.current?.focus()
    }
    if (got.text.length > DOC_LIMIT)
      toast.ok(`Attached. ALTRON will read the first ${DOC_LIMIT.toLocaleString()} characters.`)
    if (!textRef.current.trim()) setText(`Analyze ${file.name}: summarise it and point out anything important.`)
    inputRef.current?.focus()
  }
  const textRef = useRef(text)
  textRef.current = text
  const runRef = useRef(run)
  runRef.current = run

  const wake = useMemo(() => {
    const w = (prefs.wake_word || 'altron').toLowerCase()
    return w.includes('altron') ? prefs.wake_word : `${w}, altron`
  }, [prefs.wake_word])
  const voice = useVoiceCommand({
    onCommand: async (cmd, _source, conf) => {
      if (!cmd) return jv.speak('Yes?')
      if (/^(?:please )?(?:stop|stop it|cancel|quiet|be quiet|ruko|bas)$/i.test(cmd.trim())) return act.current.stop()
      if (STOP_ALL.test(cmd.trim())) return runRef.current(cmd) // stopping never waits for a voice check
      if (owner && ring.current) {
        const like = await likeOwner(ring.current.last(3.5)).catch(() => null) // a broken model must not make it deaf
        if (like != null && like < THRESHOLD) {
          void note('voice', 'Another voice spoke', { ok: false, detail: 'ALTRON answers only its owner.' })
          return toast.ok('Another voice spoke. ALTRON answers only you.')
        }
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
    if (o.section) return setTab(o.section)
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
  const phase = phaseOf({
    waiting: Boolean(approval || skills.pending),
    ended,
    working: busy || skills.pilot?.running || desk.flow?.running,
    executing: skills.pilot?.running || desk.flow?.running || steps.execute.state === 'active',
    writing: Boolean(log.at(-1)?.reply && !log.at(-1).done),
    speaking: jv.speaking,
    listening: state === 'listening',
  })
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
    pc:
      roleRefused && ownerless ? (
        <button onClick={() => go('profile')}>Become the owner</button>
      ) : pcStatus && !pcStatus.local ? (
        <a href="http://127.0.0.1:5173/app/altron" target="_blank" rel="noreferrer">
          Open on this PC
        </a>
      ) : null,
  }
  // a conversation opens at its newest answer and follows it while it is written
  useEffect(() => {
    if (tab === 'chat' && scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [tab, log])
  const last = log[log.length - 1] // shown at the left while another tab is open
  const flow = skills.pilot
    ? { title: `Pilot: ${skills.pilot.task}`, steps: skills.pilot.steps, running: skills.pilot.running }
    : desk.flow && {
        title: desk.flow.title,
        running: desk.flow.running,
        steps: desk.flow.steps.map((x) => ({ text: x.note ? `${x.label}: ${x.note}` : x.label, state: x.state })),
      }

  // steps that all worked need no reading: the card leaves by itself
  const flowDone = Boolean(
    flow && !flow.running && flow.steps?.length && flow.steps.every((x) => x.was || x.state === 'done'),
  )
  useEffect(() => {
    if (!flowDone) return undefined
    const t = setTimeout(() => (skills.clearPilot(), desk.clearFlow()), 6000)
    return () => clearTimeout(t)
  }, [flowDone]) // eslint-disable-line react-hooks/exhaustive-deps
  const send = (q) => void run(q)
  /** Put a beginning in the box for the person to finish. */
  const fill = (t) => {
    setText(t)
    setTimeout(() => {
      inputRef.current?.focus()
      inputRef.current?.setSelectionRange(t.length, t.length)
      inputRef.current?.scrollIntoView?.({ block: 'center' })
    }, 0)
  }
  const askPage = (page, q) => {
    docRef.current = { name: page.title || page.url, text: page.text }
    setTab('chat')
    void run(q)
  }
  const again = async (x) => {
    try {
      await chats.removeTurn(x)
    } catch (e) {
      return toast.err(e)
    }
    void runRef.current(x.q)
  }
  const pcOn = Boolean(pcStatus?.enabled)
  const reason = pcStatus ? pcStatus.bridgeReason || pcStatus.reason : 'Checking this PC…'
  const section_ = SECTIONS.find((x) => x.id === tab)
  const talks = tab === 'core' || tab === 'chat' // the answer is on the page itself
  const working = busy || skills.pilot?.running || desk.flow?.running
  const turns = (list, remove) =>
    list.map((x) => (
      <Turn
        key={x.id}
        x={x}
        busy={busy}
        onAgents={toAgents}
        onAgain={again}
        onRemove={remove && ((y) => void chats.removeTurn(y).catch((e) => toast.err(e)))}
      />
    ))
  const composer = (
    <div className="al-compose">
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
          onClick={() => (jv.speaking ? jv.stop() : voice.listening ? voice.stopListening() : voice.listenOnce())}
          disabled={!voice.sttSupported && !jv.speaking}
          aria-label={jv.speaking ? 'Stop speaking' : voice.listening ? 'Stop listening' : 'Speak to ALTRON'}
          title={voice.sttSupported ? 'Push to talk' : 'Voice input needs Chrome or Edge'}
        >
          {jv.speaking ? <Square size={18} /> : voice.listening ? <MicOff size={22} /> : <Mic size={22} />}
        </button>
        <button
          type="button"
          className={`al-mic ${doc ? 'on-doc' : ''}`}
          onClick={() => fileRef.current?.click()}
          aria-label="Attach a document"
          title="Attach a PDF, Word, Excel, text or picture file"
          disabled={busy}
        >
          <Paperclip size={18} />
        </button>
        <input
          ref={fileRef}
          type="file"
          hidden
          accept={ACCEPT}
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
            mode === 'advisor' ? 'Command ALTRON, or describe a problem' : 'Command ALTRON, for example: open VS Code'
          }
          maxLength={4000}
        />
        {models.length > 1 && (
          <select
            className="al-model"
            value={models.some((m) => m.id === engine) ? engine : ''}
            onChange={(e) => setEngine(e.target.value)}
            aria-label="AI model for the answers"
          >
            <option value="">Best model</option>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        )}
        <button type="submit" className="al-send" disabled={!text.trim()} aria-label={busy ? 'Do this next' : 'Send'}>
          <Send size={18} />
        </button>
        <button
          type="button"
          className="al-send al-stop"
          onClick={cancel}
          disabled={!working && !jv.speaking && !voice.listening}
          aria-label="Stop"
        >
          <Square size={16} />
        </button>
      </form>
      {doc && (
        <div className="al-doc">
          {doc.image ? <img src={doc.image} alt="" /> : <Paperclip size={13} />} {doc.name}{' '}
          {!doc.image && <small>{doc.text.length.toLocaleString()} characters</small>}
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
    </div>
  )
  const pipeline = (busy ||
    (last && last.quick === undefined && last.investigated && steps.understand.state !== 'idle')) && (
    <ol className="al-steps" aria-label="Solution pipeline">
      {STEPS.map(([id, label, hint], i) => (
        <li key={id} className={steps[id].state} title={hint}>
          <i>{String(i + 1).padStart(2, '0')}</i>
          <b>{label}</b>
          <span>{steps[id].detail || hint}</span>
        </li>
      ))}
    </ol>
  )

  const chooser = (
    <>
      <h3 className="al-q">{chip ? chip.ask : 'What can I help you with?'}</h3>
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
          {CHIPS.filter((c) => allTasks || MAIN_TASKS.has(c.id)).map((c) => (
            <button key={c.id} onClick={() => pickChip(c)}>
              <c.icon size={20} />
              <span>
                {c.label}
                <small>{c.about}</small>
              </span>
              {c.id === 'mail' && inbox?.needs_reply ? <b>{inbox.needs_reply}</b> : null}
            </button>
          ))}
          <button className="al-chips-more" aria-expanded={allTasks} onClick={() => setAllTasks(!allTasks)}>
            <ChevronDown size={17} aria-hidden="true" />
            {allTasks ? 'Show less' : 'Show everything I can do'}
          </button>
        </div>
      )}
    </>
  )

  const roomNow = () => {
    switch (tab) {
      case 'chat':
        return (
          <div className="al-chat">
            <ChatList chats={chats} busy={busy} keep={core.keep_history} />
            <div className="al-chat-main">
              <div className="al-log" ref={scrollRef}>
                {log.length ? (
                  turns(log, true)
                ) : (
                  <p className="al-sub">
                    Ask anything. I remember this conversation, and you can come back to it later.
                  </p>
                )}
                {busy && pipeline}
              </div>
            </div>
          </div>
        )
      case 'brain':
        return <BrainRoom last={last} keep={core.keep_history} fill={fill} send={send} />
      case 'voice':
        return (
          <VoiceRoom
            jv={jv}
            prefs={prefs}
            updatePrefs={updatePrefs}
            status={{ listening: voice.listening, handsFree, busy }}
            handsFree={handsFree}
            setHandsFree={setHandsFree}
            stt={voice.sttSupported}
            owner={owner}
            onOwner={() => (owner ? (forgetVoice(), setOwner(false)) : setLearning(true))}
          />
        )
      case 'pc':
        return <PcRoom desk={desk} enabled={pcOn} reason={reason} send={send} fill={fill} />
      case 'apps':
        return <AppsRoom desk={desk} enabled={pcOn} reason={reason} confirm={skills.askConfirm} />
      case 'files':
        return (
          <FilesRoom
            desk={desk}
            enabled={pcOn}
            reason={reason}
            send={send}
            attach={() => fileRef.current?.click()}
            openKnowledge={() => setTab('knowledge')}
          />
        )
      case 'browser':
        return (
          <BrowserRoom
            desk={desk}
            enabled={pcOn}
            send={(q) => (setTab('chat'), send(q))}
            ask={askPage}
            speak={speak}
            openResearch={() => (sessionStorage.setItem('jarvis.tab', 'research'), go('jarvis'))}
          />
        )
      case 'monitor':
        return (
          <MonitorRoom
            speed={speed}
            enabled={pcOn}
            reason={reason}
            speak={speak}
            listening={voice.listening}
            pc={pcStatus}
          />
        )
      case 'automation':
        return (
          <div className="al-stack">
            <Automate changed={made} onMade={() => setMade((n) => n + 1)} />
            <Routines run={send} fill={fill} changed={log.length} />
            <Workflows key={made} agents={agents} go={go} />
            <Jobs agents={agents} openConversation={openConversation} />
          </div>
        )
      case 'agents':
        return (
          <div className="al-stack">
            <Team open={setTab} onTask={() => void loadLive()} />
            <FleetCenter go={go} user={me} visible />
          </div>
        )
      case 'knowledge':
        return <Knowledge />
      case 'memory':
        return <MemoryRoom prefs={prefs} updatePrefs={updatePrefs} openGraph={() => go('memory-center')} />
      case 'log':
        return <LogRoom openAudit={() => go('audit')} />
      case 'security':
        return (
          <SecurityRoom
            core={core}
            desk={desk}
            enabled={pcOn}
            reason={reason}
            handsFree={handsFree}
            setHandsFree={setHandsFree}
            stopNow={cancel}
            open={setTab}
            go={go}
          />
        )
      case 'settings':
        return (
          <SettingsRoom
            core={core}
            skin={skin}
            setLook={setLook}
            mode={mode}
            setMode={setMode}
            greetOn={greetOn}
            setGreetOn={(v) => {
              setGreetOn(v)
              store.set('altron.greet', v ? '1' : '0')
            }}
            open={setTab}
            go={go}
          />
        )
      case 'eyes':
        return (
          <EyesView
            eyes={eyes}
            desk={look}
            vision={skills.vision}
            updateVision={skills.updateVision}
            ask={send}
            speak={speak}
            flash={flash}
            pending={skills.pending}
            confirmPending={() => void answerYes(true)}
            cancelPending={() => void answerYes(false)}
          />
        )
      case 'mail':
        return (
          <AltronMail
            status={mailStatus}
            onSpeak={speak}
            onInbox={setInbox}
            onStatus={(s) => {
              setMailStatus(s)
              const now = s.enabled ? { state: 'ok', detail: 'connected' } : { state: 'warn', detail: 'not connected' }
              setChecks((cs) => cs.map((c) => (c.id === 'mail' ? { ...c, ...now } : c)))
            }}
          />
        )
      case 'social':
        return (
          <AltronSocial
            go={go}
            mailStatus={mailStatus}
            onOpenMail={() => setTab('mail')}
            order={socialOrd}
            onSpeak={speak}
            voice={voice}
            onCounts={setSocialCounts}
          />
        )
      default:
        return (
          <>
            <div className={`al-hello ${log.length ? '' : 'al-hello-start'}`}>
              <Portrait red={red} state={state} activity={activity} booted={booted} jv={jv} />
              {log.length > 0 ? (
                <div className="al-log">
                  {turns(log.slice(-4).reverse())}
                  <button className="al-more" onClick={() => setTab('chat')}>
                    Open the whole conversation
                  </button>
                </div>
              ) : (
                <div className="al-stack">{chooser}</div>
              )}
            </div>
            {log.length > 0 && chooser}
          </>
        )
    }
  }

  return (
    <div ref={rootRef} className={`al al-${state} ${red ? 'al-red' : ''}`} onPointerDown={jv.unlock}>
      <header className="al-top">
        <div className="al-brand">
          <AltronMark />
          <div>
            <h1>ALTRON</h1>
            <small>ONE INTELLIGENCE. COMPLETE CONTROL. LIMITLESS POSSIBILITIES.</small>
          </div>
        </div>
        <div className="al-looks" role="radiogroup" aria-label="Page">
          {[
            ['red', 'altron-desk-480', 'Red'],
            ['blue', 'altron-owner-800', 'Blue'],
          ].map(([id, img, name]) => (
            <button key={id} role="radio" aria-checked={skin === id} onClick={() => setLook(id)}>
              <img src={`/images/${img}.webp`} alt="" width="44" height="34" /> {name}
            </button>
          ))}
        </div>
        {mode === 'commander' && (
          <button
            className="al-mode-on"
            onClick={() => setTab('settings')}
            title="Safe actions run straight away. Press to change"
          >
            <Bot size={15} /> Commander is on
          </button>
        )}
        <button
          className="al-halt"
          onClick={() =>
            void stopAll().then(
              (r) => toast.ok(r.reply),
              (e) => toast.err(e),
            )
          }
          disabled={!working && !jv.speaking && !voice.listening && !live?.task_count}
        >
          <Square size={14} /> Stop everything
        </button>
      </header>

      <div className="al-shell">
        <div className="al-nav" role="navigation" aria-label="ALTRON pages">
          {(allPages
            ? GROUPS
            : [{ name: 'ALTRON', items: SECTIONS.filter((x) => MAIN_PAGES.has(x.id) || x.id === tab) }]
          ).map((g) => (
            <div key={g.name}>
              <b>{g.name}</b>
              {g.items.map((x) => {
                const n = { mail: inbox?.total, social: socialCounts?.waiting }[x.id]
                return (
                  <button key={x.id} aria-current={tab === x.id ? 'page' : undefined} onClick={() => setTab(x.id)}>
                    <x.icon size={17} aria-hidden="true" /> {x.short}
                    {n ? <em>{n}</em> : null}
                  </button>
                )
              })}
            </div>
          ))}
          <button className="al-nav-more" aria-expanded={allPages} onClick={toggleAllPages}>
            <ChevronDown size={17} aria-hidden="true" /> {allPages ? 'Fewer pages' : 'More pages'}
          </button>
        </div>

        <div className="al-body" ref={mainRef}>
          {core.paused && (
            <div className="al-approve" role="status">
              <b>ALTRON is switched off. It answers nothing and does nothing.</b>
              <div>
                <button className="al-primary" onClick={() => core.change({ paused: false })}>
                  Switch on
                </button>
              </div>
            </div>
          )}
          {tab === 'core' ? (
            <div className="al-core">
              <div className="al-greet">
                <small>
                  Advanced Intelligence Core ·{' '}
                  {booted
                    ? checks.find((c) => c.id === 'core')?.state === 'ok'
                      ? 'Core ready'
                      : 'Core not reachable'
                    : 'Starting'}
                </small>
                <h2>{hello ? hello.split('. ')[0] + '.' : 'Initializing…'}</h2>
                <p>{hello ? 'Speak or type. I plan it, do it and check that it worked.' : 'Running system checks.'}</p>
                <div className="al-greet-actions">
                  <button onClick={() => speak(hello)} disabled={!hello}>
                    <Volume2 size={14} /> Tell me my status
                  </button>
                </div>
              </div>
              <Face
                state={state}
                jv={jv}
                colour={{ success: '#3ddc97', error: '#ffb84a' }[phase[0]] || (red ? '#ff3b30' : '#4d8dff')}
                picture={red ? '/images/altron-core.webp' : ''}
              />
            </div>
          ) : (
            !BANNERS.has(tab) && (
              <header className="al-head">
                <img src={`/images/altron-page-${tab}.webp`} alt="" width="720" height="300" />
                <div>
                  <h2 className="al-title">{section_.name}</h2>
                  <p>{PAGES[tab].about}</p>
                </div>
              </header>
            )
          )}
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
          {tab === 'core' && pipeline}
          <div className={`al-main al-room al-room-${tab} ${log.length ? 'al-talking' : ''}`}>
            <Boundary key={tab}>
              <Suspense fallback={<p className="al-sub">Opening {section_.name}…</p>}>{roomNow()}</Suspense>
            </Boundary>
          </div>
          {/* always in reach: what waits for a yes, the newest answer, and the command bar */}
          <div className="al-dock">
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
            {!talks && last && !flow && hidden !== last.id && (
              <div className="al-latest" aria-live="polite">
                <button onClick={() => setHidden(last.id)} aria-label="Close this answer">
                  <X size={16} />
                </button>
                <b>{last.q}</b>
                {last.reply ? <Markdown text={withoutNextStep(last.reply)} /> : <span>Working on it…</span>}
                <button onClick={() => setTab('chat')}>Open the conversation</button>
              </div>
            )}
            <TalkBar
              state={state}
              phase={phase}
              activity={activity}
              ended={ended?.text}
              booted={booted}
              jv={jv}
              voice={voice}
              always={handsFree}
              setAlways={setHandsFree}
              say={PAGES[tab].say}
              onSay={send}
              onGuide={() => setGuide(true)}
            />
            {composer}
          </div>
        </div>
        {WITH_LIVE.has(tab) && (
          <LivePanel live={live} error={liveError} open={setTab} go={go}>
            {tab === 'core' && (
              <Systems checks={checks} booted={booted} fixes={fixes} onAgain={() => setRecheck((n) => n + 1)} />
            )}
          </LivePanel>
        )}
      </div>
      {guide && <Guide onRun={send} onClose={closeGuide} />}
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

function AltronMark() {
  return (
    <svg viewBox="-50 -50 100 100" className="al-mark" aria-hidden>
      <circle r="44" />
      <circle r="30" className="thin" />
      <path d="M-18 22L0-26L18 22M-10 6H10" />
    </svg>
  )
}

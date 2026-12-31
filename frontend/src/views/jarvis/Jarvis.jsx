// JARVIS — a local-first personal assistant. Combines OpenJarvis's ideas (local-first engines, learning from traces,
// SKILL.md skills, digest / deep-research / monitor agents, doctor) with the instant voice skills popular across the
// open-source Jarvis projects. All answers, telemetry and statuses come from /api/jarvis.
import {
  Activity,
  AudioLines,
  BookOpen,
  Brain,
  Cpu,
  ExternalLink,
  Eye,
  Gauge,
  Hand,
  ListChecks,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  OctagonX,
  Orbit,
  Monitor,
  Newspaper,
  Plus,
  RefreshCw,
  ScanEye,
  Search,
  Send,
  Settings2,
  Sparkles,
  Stethoscope,
  ThumbsDown,
  ThumbsUp,
  Undo2,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { TaskList } from './TaskList'
import { BrainTrace } from './BrainTrace'
import { api, apiStream, currentUser } from '../../lib/api'
import { useClapWake } from '../../lib/useClapWake'
import {
  applyOrganize,
  describeFolder,
  duplicateFiles,
  largestFiles,
  launchOnPc,
  planOrganize,
  searchFiles,
  undoOrganize,
} from '../../lib/computer'
import { toast } from '../../lib/toast'
import {
  JARVIS_GROUPS,
  downloadPresentation,
  emergencyStop,
  queueCreatorStart,
  stopAllPublishing,
} from '../../lib/jarvisCommands'
import { useVoiceCommand, wakeLabel } from '../../lib/useVoiceCommand'
import { useJarvisVoice } from '../../lib/jarvisVoice'
import { VoiceCenter, Waveform, DEFAULT_VOICE } from './VoiceCenter'
import { useVisionEngine } from '../../lib/vision/engine'
import { asksExpression, friendly, needsLook } from '../../lib/vision/scene'
import { COMMANDS, DEFAULT_VISION, Eyes, EyesCanvas, beep } from './Eyes'
import './jarvis.css'
import './commandCenter.css'
import { CommandCenter } from './CommandCenter'
import { PrivacyPanel, ShortcutsDialog } from './CommandDeck'
import { PRIVACY, approvalText, deckCommand, sayNow } from './deckVoice'
import { useControl } from './useControl'
import { useHands } from './useHands'
import { HandsPanel } from './HandsPanel'
import { asksScreen, isStop, openOnPc, parseHands, screenTask, wantsScreen } from '../../lib/hands'
import { asksDev, explainScreen, fileOrder, prepareDev, writeFile } from './errands'
import { VoiceInterface } from './VoiceInterface'
import { PcIntel } from './PcIntel'
import { ASK_FIRST, Capabilities, ConnectGuide, ConversationPanel, GreetingCard, SafetyPanel } from './Behaviour'
import { BOARD_TABS, LiveBoard } from './LiveBoards'
import { unclear } from './listenSettings'
import { tidy, understand, whatElse } from './understand'
import './controls.css'
import { JarvisBrand, JarvisTabs } from './JarvisHead'

// artwork that has no 800px copy in /images
const NO_SMALL = new Set(['life-robot'])
// [id, label, icon, colour, artwork in /images (without -800), banner text]
/** What this browser still needs before JARVIS can hear you (checked on the page: the server can't see it). */
async function clientNeeds() {
  const out = []
  if (!(window.SpeechRecognition || window.webkitSpeechRecognition))
    out.push('voice input needs Chrome or Edge; in this browser you can type to me')
  try {
    const p = await navigator.permissions?.query({ name: 'microphone' })
    if (p?.state === 'denied') out.push('the microphone is blocked: allow it from the lock icon in the address bar')
  } catch {
    /* the permission can't be queried here */
  }
  return out
}
/** Put this browser's needs into the briefing, before its closing question. */
function withClientNeeds(body, extra) {
  if (!extra?.length) return body
  const line = `In this browser, ${extra.join('; and ')}.`
  const i = body.search(/(What would you like me to do\?|Before we start, what should I call you\?)/)
  return i < 0 ? `${body} ${line}` : `${body.slice(0, i)}${line} ${body.slice(i)}`
}
function partOfDay(d = new Date()) {
  const h = d.getHours()
  return h < 5 ? 'Hello' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}
const GREET_COOLDOWN = 10 * 60 * 1000 // reopening JARVIS within 10 minutes does not repeat the briefing
const TABS = [
  [
    'hud',
    'Dashboard',
    Gauge,
    '#22d3ee',
    'workflow-command-center',
    'Live system health, tasks, agent activity and alerts at a glance. Speak or type a command in the centre.',
  ],
  [
    'pc',
    'PC Intelligence',
    Monitor,
    '#3b82f6',
    'life-computer',
    'Live CPU, memory, disk and app insight from this computer, explained in plain language.',
  ],
  [
    'interface',
    'Voice HUD',
    Orbit,
    '#06b6d4',
    'voice-assistant',
    'Full-screen voice mode: tap the core and speak, and JARVIS answers out loud.',
  ],
  [
    'console',
    'Console',
    Sparkles,
    '#38bdf8',
    'life-robot',
    'Talk or type to JARVIS, with push-to-talk, the hands-free wake word, clap to wake and one-tap actions.',
  ],
  [
    'eyes',
    'Eyes',
    ScanEye,
    '#a855f7',
    'command-hub',
    'On-device vision: objects, gestures and text. Everything is processed in this browser; frames never leave it.',
  ],
  [
    'voice',
    'Voice center',
    AudioLines,
    '#ec4899',
    'life-voice',
    "JARVIS's voice, loudness and clarity, plus checks for your microphone and speakers.",
  ],
  [
    'briefing',
    'Briefing',
    Newspaper,
    '#f59e0b',
    'life-calendar',
    'News, weather and your day in one briefing, read aloud on request.',
  ],
  [
    'research',
    'Deep research',
    Search,
    '#10b981',
    'knowledge-rag',
    'Multi-source research with cited sources; verified facts are kept apart from assumptions.',
  ],
  [
    'monitors',
    'Monitors',
    Eye,
    '#f97316',
    'agent-metrics',
    'Watch pages and topics in the background and get an alert when something changes.',
  ],
  [
    'skills',
    'Skills',
    BookOpen,
    '#8b5cf6',
    'life-agents',
    'Instructions JARVIS follows for particular kinds of requests. A skill is text, never code.',
  ],
  [
    'engines',
    'Engines & learning',
    Cpu,
    '#6366f1',
    'agent-control-panel',
    'Which AI model answered, how fast and at what cost, and what JARVIS learned from your feedback.',
  ],
  [
    'doctor',
    'Doctor',
    Stethoscope,
    '#22c55e',
    'agentic-orchestration',
    'A live check of every dependency JARVIS uses, each problem with its fix.',
  ],
  [
    'settings',
    'Settings',
    Settings2,
    '#94a3b8',
    'life-assistant',
    'Autonomy level, privacy and memory, the start-up greeting, the emergency stop, routing and the briefing.',
  ],
  [
    'abilities',
    'Capabilities',
    ListChecks,
    '#14b8a6',
    'automation-platform',
    'What JARVIS can do today, what needs setup and what is not built yet, with a link to each feature.',
  ],
]
const isDesktop = typeof window !== 'undefined' && Boolean(window.copilotDesktop?.launchApp)
const STATE_COLOR = {
  listening: 'var(--jv-green)',
  thinking: 'var(--jv-amber)',
  processing: '#a78bfa',
  executing: '#4285f4',
  completed: 'var(--jv-green)',
  error: 'var(--jv-red)',
}
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
/** What JARVIS says aloud after a multi-task command: the outcome, then the first sentence of each answer. */
const spokenSummary = (r) =>
  [firstLine(r.reply), ...r.tasks.map((t) => `${t.text}: ${String(t.reply || '').split(/(?<=[.!?])\s/)[0]}`)].join(' ')
const firstLine = (text) => String(text || '').split('\n')[0]

/** The coloured banner at the top of each tab; its artwork opens full size. */
export function TabBanner({ tab }) {
  const [open, setOpen] = useState(false)
  const [, label, Icon, hue, img, blurb] = TABS.find(([id]) => id === tab) || []
  useEffect(() => setOpen(false), [tab])
  if (!blurb) return null
  const small = `/images/${img}${NO_SMALL.has(img) ? '' : '-800'}.webp`
  const full = `/images/${img}.webp`
  return (
    <header className="jv-hero" style={{ '--h': hue }}>
      <div className="jv-hero-text">
        <h2>
          <span className="jv-ti" aria-hidden="true">
            <Icon size={18} />
          </span>
          {label}
        </h2>
        <p>{blurb}</p>
      </div>
      <button
        type="button"
        className="jv-hero-art"
        onClick={() => setOpen(true)}
        aria-label={`View the ${label} picture full size`}
      >
        <img className="jv-hero-blur" src={small} alt="" aria-hidden="true" loading="lazy" />
        <img src={small} alt="" loading="lazy" />
        <span className="jv-hero-zoom" aria-hidden="true">
          <Maximize2 size={14} /> View
        </span>
      </button>
      {open && (
        <ImageViewer
          src={full}
          title={label}
          onClose={() => setOpen(false)}
          onLive={
            BOARD_TABS.has(tab)
              ? () => {
                  setOpen(false)
                  setTimeout(() => document.getElementById('jv-live')?.scrollIntoView({ behavior: 'smooth' }), 0)
                }
              : null
          }
        />
      )}
    </header>
  )
}

/** Full-screen picture viewer: Escape, the close button or a click outside the picture closes it. */
function ImageViewer({ src, title, onClose, onLive }) {
  const closeRef = useRef(null)
  useEffect(() => {
    const back = document.activeElement
    closeRef.current?.focus()
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      back?.focus?.()
    }
  }, [onClose])
  return (
    <div className="jv-viewer" role="dialog" aria-modal="true" aria-label={`${title} picture`} onClick={onClose}>
      <figure onClick={(e) => e.stopPropagation()}>
        <img src={src} alt={`${title} artwork`} />
        <figcaption>
          <span>{title}</span>
          {onLive && (
            <button type="button" className="jv-btn sm" onClick={onLive}>
              <Gauge size={13} aria-hidden="true" /> See it live
            </button>
          )}
          <a className="jv-btn sm ghost" href={src} target="_blank" rel="noreferrer">
            <ExternalLink size={13} aria-hidden="true" /> Open original
          </a>
          <button ref={closeRef} type="button" className="jv-btn sm" onClick={onClose}>
            <X size={13} aria-hidden="true" /> Close
          </button>
        </figcaption>
      </figure>
    </div>
  )
}

function useLoad(path, deps = []) {
  const [data, setData] = useState(null)
  const load = useCallback(async () => {
    try {
      setData(await api(path))
    } catch (e) {
      toast.err(e)
    }
  }, [path])
  useEffect(() => {
    void load()
  }, [load, ...deps]) // eslint-disable-line react-hooks/exhaustive-deps
  return [data, load, setData]
}

export function Jarvis({ go }) {
  // another page can open a tab directly (the home page's "Voice Assistant" opens the voice center)
  const [tab, setTab] = useState(() => {
    const asked = sessionStorage.getItem('jarvis.tab')
    return TABS.some(([id]) => id === asked) ? asked : 'hud'
  })
  useEffect(() => sessionStorage.removeItem('jarvis.tab'), [])
  const [lastExchange, setLastExchange] = useState(null)
  const [transcript, setTranscript] = useState([]) // this session's exchanges, for the Voice HUD
  const onExchange = useCallback((x) => {
    setLastExchange(x)
    setTranscript((t) => [...t.slice(-59), x])
  }, [])
  const [phase, setPhase] = useState('idle') // the console's 8-state machine, mirrored on the Command Center // latest command + reply, mirrored on the Command Center
  const [prefs, setPrefs] = useState(DEFAULT_VOICE)
  const [status, setStatus] = useState({ listening: false, busy: false, handsFree: false })
  const saveTimer = useRef(null)
  const visionTimer = useRef(null)
  const handsRef = useRef(null) // the mouse and keyboard steps, for the Stop button
  const jv = useJarvisVoice(prefs)
  const [system, setSystem] = useState(null) // which AI model is connected, for the header chip
  const [connectOpen, setConnectOpen] = useState(false)
  useEffect(() => {
    api('/api/system')
      .then(setSystem)
      .catch(() => {})
  }, [])
  const [vision, setVision] = useState(DEFAULT_VISION)
  const [pending, setPending] = useState(null) // {label, run, expires}: actions that wait for 👍 / "yes"
  const [flash, setFlash] = useState(null) // last gesture -> command, shown over the video
  const bridge = useRef({}) // Console registers listen() / send() here so gestures can use them
  const eyesRef = useRef(null)
  const [prefsLoaded, setPrefsLoaded] = useState(false)
  const [help, setHelp] = useState(false) // the shortcuts window
  const [layoutAsk, setLayoutAsk] = useState(null)
  const [privacy, setPrivacyState] = useState('')
  useEffect(() => {
    api('/api/jarvis/settings')
      .then((s) => {
        if (s?.voice) setPrefs({ ...DEFAULT_VOICE, ...s.voice })
        if (s?.policy) setPrivacyState(s.policy)
        if (s?.vision) setVision({ ...DEFAULT_VISION, ...s.vision })
      })
      .catch(() => {})
      .finally(() => setPrefsLoaded(true))
  }, [])
  // ---- start-up briefing: every time JARVIS opens (at most once in GREET_COOLDOWN), it checks every system and this
  // PC, fixes what is safe to fix, says what is good, what it fixed and what needs you, then listens for your answer
  // without the wake word. Spoken at once when the browser allows audio, otherwise at the first click or key press.
  const [greeting, setGreeting] = useState(null)
  // the short spoken greeting for a quick return (the full briefing ran a few minutes ago)
  const welcomeBack = () => {
    const first = (currentUser()?.name || '').trim().split(/\s+/)[0]
    const text = `${partOfDay()}${first ? `, ${first}` : ''}. Welcome back. What would you like me to do?`
    const say = () => {
      setGreeting((cur) => (cur?.short ? { ...cur, waitingForSound: false } : cur))
      bridge.current.engage?.(15000)
      void jv.speak(text)
    }
    setGreeting({ text, short: true })
    if (navigator.userActivation?.hasBeenActive) return say()
    setGreeting({ text, short: true, waitingForSound: true })
    const once = () => {
      window.removeEventListener('pointerdown', once)
      window.removeEventListener('keydown', once)
      say()
    }
    window.addEventListener('pointerdown', once)
    window.addEventListener('keydown', once)
  }
  const greet = useCallback(
    async (speakNow = false) => {
      setGreeting({ loading: true, text: 'JARVIS is starting: checking every system and your PC…' })
      const audible = () => speakNow || navigator.userActivation?.hasBeenActive
      const first = (currentUser()?.name || '').trim().split(/\s+/)[0]
      const polite = `${partOfDay()}${first ? `, ${first}` : ''}.`
      // the checks take a few seconds: say hello at once so JARVIS is never silent while it works
      let hello = null
      const helloTimer = setTimeout(() => {
        if (audible()) hello = jv.speak(`${polite} JARVIS is online. One moment while I check everything for you.`)
      }, 1200)
      const speakOut = (g, extra) => {
        const say = async () => {
          setGreeting((cur) => (cur ? { ...cur, waitingForSound: false } : cur))
          if (hello) await Promise.resolve(hello).catch(() => {}) // let the hello finish, then the briefing
          bridge.current.engage?.(g.ask_name ? 30000 : 15000) // just answer: no "Hey Jarvis" needed
          const body = withClientNeeds(g.body || g.text, extra)
          void jv.speak(hello ? body : `${g.opening || polite} ${body}`)
        }
        if (audible()) return void say()
        // the browser keeps a new page silent until the first click or key press (its rule, not ours): say so
        setGreeting((cur) => (cur ? { ...cur, waitingForSound: true } : cur))
        const once = () => {
          window.removeEventListener('pointerdown', once)
          window.removeEventListener('keydown', once)
          void say()
        }
        window.addEventListener('pointerdown', once)
        window.addEventListener('keydown', once)
      }
      const extra = await clientNeeds()
      try {
        const g = await api('/api/jarvis/startup', { method: 'POST' })
        clearTimeout(helloTimer)
        setGreeting({ ...g, client: extra })
        speakOut(g, extra)
      } catch (e) {
        // the checks could not run: still greet politely and say why, never stay silent
        clearTimeout(helloTimer)
        const g = {
          opening: `${polite} JARVIS is online and at your service.`,
          body: `I couldn't run my start-up checks just now (${e.message}). Everything else still works. What would you like me to do?`,
        }
        setGreeting({ text: `${g.opening} ${g.body}`, client: extra, offline: true })
        speakOut(g, extra)
      }
    },
    [jv],
  )
  useEffect(() => {
    if (!prefsLoaded || prefs.greet === false) return
    let last = 0
    try {
      last = Number(localStorage.getItem('jarvis.greetedAt')) || 0
    } catch {
      /* storage unavailable */
    }
    // opened again within a few minutes: no repeat of the full briefing, but JARVIS still greets you out loud
    if (Date.now() - last < GREET_COOLDOWN) return welcomeBack()
    try {
      localStorage.setItem('jarvis.greetedAt', String(Date.now()))
    } catch {
      /* storage unavailable */
    }
    void greet()
  }, [prefsLoaded]) // eslint-disable-line react-hooks/exhaustive-deps
  // ---- the red Stop button: speech, listening, the request in flight and anything waiting for a "yes"
  const stopAll = useCallback(() => {
    handsRef.current?.stop()
    jv.stop()
    bridge.current.stop?.()
    setPending(null)
    toast.ok('JARVIS stopped.')
  }, [jv])
  const updateVision = useCallback((patch) => {
    setVision((cur) => {
      const next = { ...cur, ...patch }
      clearTimeout(visionTimer.current)
      visionTimer.current = setTimeout(() => {
        api('/api/jarvis/settings', { method: 'PUT', json: { vision: next } }).catch((e) => toast.err(e))
      }, 600)
      return next
    })
  }, [])
  // ---- actions that need confirmation (thumbs up, "yes", or the Confirm button)
  const pendingRef = useRef(null)
  pendingRef.current = pending
  const askConfirm = useCallback((label, run) => setPending({ label, run, expires: Date.now() + 60000 }), [])
  const confirmPending = useCallback(async () => {
    const p = pendingRef.current
    setPending(null)
    if (!p || Date.now() > p.expires) return void jv.speak('There is nothing waiting for confirmation.')
    try {
      const msg = await p.run()
      jv.speak(msg || 'Done.')
    } catch (e) {
      toast.err(e)
    }
  }, [jv])
  const cancelPending = useCallback(() => {
    if (!pendingRef.current) return
    setPending(null)
    jv.speak('Cancelled.')
  }, [jv])
  const hands = useHands({ askConfirm, pending })
  const stopHands = hands.stop
  handsRef.current = hands
  // ---- take control, emergency stop, privacy and the page's own voice commands
  const { held, heldRef, takeControl, stopEverything, resumeEverything } = useControl({
    quiet: () => {
      stopHands()
      jv.stop()
      bridge.current.drop?.()
      setPending(null)
    },
  })
  const setPrivacy = useCallback(async (policy) => {
    await api('/api/jarvis/settings', { method: 'PUT', json: { policy } })
    setPrivacyState(policy)
    return `Privacy mode: ${PRIVACY.find(([id]) => id === policy)[1]}.`
  }, [])
  const runDeck = async ({ do: what, value }) => {
    switch (what) {
      case 'estop':
        return stopEverything()
      case 'resume':
        return resumeEverything()
      case 'hold':
        await takeControl(true)
        return 'You have control. I will wait. Say “give back control” when you are done.'
      case 'release':
        if (!heldRef.current) return 'I was not paused. Ready when you are.'
        await takeControl(false)
        return 'Thank you. I am back.'
      case 'waiting':
      case 'decide': {
        const list = await api('/api/approvals?status=pending')
        if (!list.length) return 'Nothing is waiting for your approval.'
        const first = approvalText(list[0])
        if (list.length > 1 || what === 'waiting' || (value && !first.complete)) {
          setTab('hud')
          const names = list.slice(0, 3).map((a) => approvalText(a).title)
          return `${plural(list.length, 'action')} waiting: ${names.join(', ')}. ${
            list.length > 1
              ? 'Choose on the command center.'
              : first.complete
                ? first.detail
                : 'Read it on the Approvals page first.'
          }`
        }
        const label = `${value ? 'Approve' : 'Decline'}: ${first.title}`
        askConfirm(`${label} (${first.detail})`, async () => {
          const r = await api(`/api/approvals/${list[0].id}/decision`, { method: 'POST', json: { approved: value } })
          return r.status === 'failed' ? `It failed: ${r.result}` : value ? 'Approved.' : 'Declined.'
        })
        return `${label}. ${first.detail}. Say yes to go ahead.`
      }
      case 'help':
        setHelp(true)
        return 'Here is what you can say.'
      case 'tab':
        setTab(value)
        return `Opening ${TABS.find(([id]) => id === value)[1]}.`
      case 'layout':
        setTab('hud')
        setLayoutAsk({ view: value, n: Date.now() })
        return 'Here you are.'
      case 'auto':
        updatePrefs({ autonomy: value ? 2 : 1 })
        return value
          ? 'Auto-approve is on. I still ask before sending, publishing or moving files.'
          : 'Auto-approve is off. I will ask before I open anything.'
      case 'free':
        bridge.current.setWakeNeeded?.(value)
        if (value) bridge.current.setHandsFree?.(true)
        return value
          ? 'Free hand is on. Start with my name.'
          : 'Free hand is off. I take every clear sentence while the mic is on.'
      case 'doze':
        bridge.current.setWakeNeeded?.(value)
        bridge.current.setHandsFree?.(true)
        return value ? 'Sleeping. Say “Jarvis, wake up” when you need me.' : 'I am listening.'
      case 'repeat': {
        const last = transcript.at(-1)
        return last?.r?.reply || 'I have not said anything yet.'
      }
      case 'clear':
        setTimeout(() => setTranscript([]), 0)
        return 'Cleared.'
      case 'forme':
        return bridge.current.sendIgnored?.() ? 'Sorry, on it.' : 'What would you like me to do?'
      case 'pace': {
        const [[key, by]] = Object.entries(value)
        const [min, max] = key === 'rate' ? [-50, 50] : [10, 100]
        const next = Math.max(min, Math.min(max, (prefs[key] ?? 0) + by))
        if (next === prefs[key]) return `That is the ${by > 0 ? 'highest' : 'lowest'} setting.`
        updatePrefs({ [key]: next })
        return key === 'rate' ? `Speaking ${by > 0 ? 'faster' : 'slower'}.` : `My volume is ${next} percent.`
      }
      case 'hear':
        updatePrefs({ lang: value })
        return value === 'hi-IN' ? 'अब मैं हिन्दी में सुन रहा हूँ।' : 'I am listening in English.'
      case 'speak':
        updatePrefs({ muted: !value })
        if (!value) jv.stop()
        return value ? 'I will read my answers aloud.' : 'I will answer on screen only.'
      case 'privacy':
        return setPrivacy(value)
      default:
        return null
    }
  }
  useEffect(() => {
    const onKey = (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable
      const key = e.key.toLowerCase()
      if (e.ctrlKey && e.altKey && e.shiftKey && e.code === 'KeyJ') {
        e.preventDefault()
        stopEverything().then(toast.ok, toast.err)
      } else if (e.altKey && !e.ctrlKey && !e.shiftKey && e.code === 'KeyJ') {
        e.preventDefault()
        if (!heldRef.current) bridge.current.listen?.()
      } else if (((e.ctrlKey || e.metaKey) && key === '/') || (key === '?' && !typing)) {
        e.preventDefault()
        setHelp((x) => !x)
      } else if (key === 'escape') setHelp(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [stopEverything, heldRef])
  // ---- gestures -> JARVIS commands
  const tabRef = useRef(tab)
  tabRef.current = tab
  const onVisionCommand = useCallback(
    (cmd, gesture) => {
      if (heldRef.current) return // you have control
      const eyes = eyesRef.current
      setFlash({ gesture, command: cmd, t: Date.now() })
      const ids = TABS.map((t) => t[0])
      const step = (d) => setTab(ids[(ids.indexOf(tabRef.current) + d + ids.length) % ids.length])
      const scroller = document.querySelector('main.main') || document.scrollingElement
      switch (cmd) {
        case 'listen':
          beep()
          bridge.current.listen?.()
          break
        case 'stop':
          if (jv.speaking) jv.stop()
          else if (pendingRef.current) cancelPending()
          break
        case 'confirm':
          if (pendingRef.current) void confirmPending()
          break
        case 'cancel':
          cancelPending()
          break
        case 'select': {
          const o = eyes?.selectTarget()
          jv.speak(o ? `Tracking the ${friendly(o.label)}.` : "I don't see an object there.")
          break
        }
        case 'describe':
          jv.speak(eyes?.describeNow() || '')
          break
        case 'describe_detail':
          bridge.current.send?.('describe this in detail')
          break
        case 'read_text':
          bridge.current.send?.('read this')
          break
        case 'next_tab':
          step(1)
          break
        case 'prev_tab':
          step(-1)
          break
        case 'scroll_down':
          scroller?.scrollBy({ top: 420, behavior: 'smooth' })
          break
        case 'scroll_up':
          scroller?.scrollBy({ top: -420, behavior: 'smooth' })
          break
        case 'zoom_in':
          eyes?.zoomBy(1.25)
          break
        case 'zoom_out':
          eyes?.zoomBy(0.8)
          break
        case 'greet':
          jv.speak('Hello! JARVIS online and watching. How can I help?')
          break
        case 'snapshot':
          eyes?.snapshot(true)
          break
        case 'toggle_detection':
          eyes?.toggleDetection()
          break
        case 'pause_camera':
          if (eyes?.ui.status === 'paused') eyes.resume()
          else eyes?.pause()
          break
        case 'volume_up':
          updatePrefs({ volume: Math.min(100, prefs.volume + 10) })
          break
        case 'volume_down':
          updatePrefs({ volume: Math.max(0, prefs.volume - 10) })
          break
        case 'command_center':
          go?.('command')
          break
        default:
      }
      eyes?.log('command', `${COMMANDS[cmd] || cmd} (by gesture).`)
    },
    [jv, confirmPending, cancelPending, go, prefs.volume], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const onVisionAlert = useCallback(
    ({ rule, text }) => {
      if (rule.toast) toast.ok(`👁 ${text}`)
      if (rule.sound) beep()
      if (rule.voice && vision.announce) jv.speak(text)
      if (rule.notify && 'Notification' in window && Notification.permission === 'granted') {
        try {
          new Notification('JARVIS EYES', { body: text })
        } catch {
          /* not allowed here */
        }
      }
    },
    [jv, vision.announce],
  )
  const eyes = useVisionEngine({ prefs: vision, onCommand: onVisionCommand, onAlert: onVisionAlert })
  eyesRef.current = eyes
  // changes apply instantly; saving to the server is debounced (sliders fire many events)
  const updatePrefs = useCallback((patch) => {
    setPrefs((cur) => {
      const next = { ...cur, ...patch }
      clearTimeout(saveTimer.current)
      saveTimer.current = setTimeout(() => {
        api('/api/jarvis/settings', { method: 'PUT', json: { voice: next } }).catch((e) => toast.err(e))
      }, 600)
      return next
    })
  }, [])
  return (
    <div className="jv" onPointerDown={jv.unlock}>
      <header className="jv-head">
        <JarvisBrand
          state={
            jv.speaking
              ? 'speaking'
              : status.busy
                ? 'thinking'
                : status.listening
                  ? 'listening'
                  : phase === 'error'
                    ? 'error'
                    : 'idle'
          }
        />
        <div className="jv-hchips">
          {system && !system.model_available ? (
            <button
              type="button"
              className="jv-hchip warn"
              onClick={() => setConnectOpen(true)}
              title="No AI model on this server: JARVIS runs instant skills only. Click to see how to connect it."
            >
              <Cpu size={13} aria-hidden="true" />
              Connect AI model
            </button>
          ) : (
            <span className="jv-hchip ok" title="AI model connected">
              <Cpu size={13} aria-hidden="true" />
              {system ? system.model : 'Checking model'}
            </span>
          )}
          <button
            type="button"
            className={`jv-hchip mic ${status.blocked ? 'warn' : status.handsFree ? 'on' : ''}`}
            onClick={() =>
              status.blocked ? bridge.current.listen?.() : bridge.current.setHandsFree?.(!status.handsFree)
            }
            aria-pressed={status.handsFree && !status.blocked}
            title={
              status.blocked
                ? `${status.blocked} Click to try again.`
                : status.handsFree
                  ? 'Microphone on: listening on every JARVIS tab. Click to mute.'
                  : 'Microphone off. Click to listen hands-free for the wake word.'
            }
          >
            {status.handsFree && !status.blocked ? (
              <Mic size={13} aria-hidden="true" />
            ) : (
              <MicOff size={13} aria-hidden="true" />
            )}
            {status.blocked ? 'Mic blocked' : status.handsFree ? 'Mic on' : 'Mic off'}
          </button>
          <span
            className={`jv-hchip live s-${jv.speaking ? 'speak' : status.busy ? 'busy' : status.listening ? 'listen' : 'ready'}`}
          >
            <i aria-hidden="true" />
            {jv.speaking ? 'Speaking' : status.busy ? 'Thinking' : status.listening ? 'Listening' : 'Ready'}
          </span>
          <button
            type="button"
            className="jv-stop"
            onClick={stopAll}
            title="Stop speaking, listening and the current request"
          >
            <OctagonX size={14} aria-hidden="true" /> Stop
          </button>
        </div>
      </header>
      <JarvisTabs tabs={TABS} tab={tab} setTab={setTab} />
      <HandsPanel
        view={hands.view}
        onStop={() => {
          hands.stop()
          setPending(null)
        }}
        onClose={() => hands.show(false)}
        pending={pending}
        onYes={() => void confirmPending()}
        onNo={cancelPending}
      />
      {help && <ShortcutsDialog onClose={() => setHelp(false)} send={(q) => bridge.current.send?.(q)} />}
      {connectOpen && <ConnectGuide system={system} onClose={() => setConnectOpen(false)} onConnected={setSystem} />}
      {greeting && tab !== 'interface' && (
        <GreetingCard
          greeting={greeting}
          compact
          onClose={() => setGreeting(null)}
          onSpeak={() => void jv.speak(greeting.text)}
          openDoctor={() => setTab('doctor')}
          openTab={setTab}
          go={go}
          muted={prefs.muted}
          onUnmute={() => {
            updatePrefs({ muted: false })
            setTimeout(() => void jv.speak(greeting.text), 50)
          }}
        />
      )}
      {/* the dashboard tab is the JARVIS mainframe alone: no banner or extra boards around it */}
      {tab === 'hud' && (
        <CommandCenter
          jv={jv}
          status={{ ...status, state: phase }}
          lastExchange={lastExchange}
          send={(q) => bridge.current.send?.(q)}
          listen={() => bridge.current.listen?.()}
          go={go}
          openTab={setTab}
          onConnect={() => setConnectOpen(true)}
          setWakeNeeded={(on) => bridge.current.setWakeNeeded?.(on)}
          onMic={() => bridge.current.setHandsFree?.((on) => !on)}
          {...{ prefs, updatePrefs, held, takeControl, layoutAsk, pending, greeting, stopAll }}
          tabs={TABS}
          onYes={() => void confirmPending()}
          onNo={cancelPending}
          onHelp={() => setHelp(true)}
        />
      )}
      {!['hud', 'pc', 'interface'].includes(tab) && <TabBanner tab={tab} />}
      {tab !== 'hud' && <LiveBoard tab={tab} go={go} openTab={setTab} onConnect={() => setConnectOpen(true)} />}
      <div hidden={tab !== 'console'}>
        <Console
          go={go}
          onSpecial={(t) => setTab(t)}
          onExchange={onExchange}
          onPhase={setPhase}
          jv={jv}
          prefs={prefs}
          updatePrefs={updatePrefs}
          onStatus={setStatus}
          eyes={eyes}
          updateVision={updateVision}
          bridge={bridge}
          pending={pending}
          askConfirm={askConfirm}
          confirmPending={confirmPending}
          cancelPending={cancelPending}
          runDeck={runDeck}
          hands={hands}
          autonomy={prefs.autonomy}
          privacy={privacy}
          heldRef={heldRef}
        />
      </div>
      {tab === 'interface' && (
        <VoiceInterface
          jv={jv}
          prefs={prefs}
          updatePrefs={updatePrefs}
          status={status}
          phase={phase}
          transcript={transcript}
          bridge={bridge}
          greeting={greeting}
          pending={hands.view.open ? null : pending}
          onYes={() => void confirmPending()}
          onNo={cancelPending}
          onStop={() => {
            // this one ends the work under way and keeps listening; the red Stop at the top also turns the mic off
            hands.stop()
            jv.stop()
            bridge.current.drop?.()
            setPending(null)
          }}
          onClear={() => setTranscript([])}
          onHelp={() => setHelp(true)}
          onSettings={() => setTab('voice')}
        />
      )}
      {tab === 'eyes' && (
        <Eyes
          eyes={eyes}
          vision={vision}
          updateVision={updateVision}
          ask={(q) => bridge.current.send?.(q)}
          pending={pending}
          confirmPending={confirmPending}
          cancelPending={cancelPending}
          flash={flash && Date.now() - flash.t < 2500 ? flash : null}
          speak={(t) => jv.speak(t)}
        />
      )}
      {tab === 'pc' && <PcIntel jv={jv} />}
      {tab === 'voice' && (
        <div className="jv-vc">
          <VoiceCenter jv={jv} prefs={prefs} updatePrefs={updatePrefs} status={status} />
          <ConversationPanel prefs={prefs} updatePrefs={updatePrefs} />
        </div>
      )}
      {tab === 'briefing' && <Briefing jv={jv} />}
      {tab === 'research' && <Research />}
      {tab === 'monitors' && <Monitors />}
      {tab === 'skills' && <Skills />}
      {tab === 'engines' && <Engines />}
      {tab === 'doctor' && <Doctor />}
      {tab === 'settings' && (
        <div className="jv-vc">
          <SafetyPanel prefs={prefs} updatePrefs={updatePrefs} go={go} onGreet={() => void greet(true)} />
          <PrivacyPanel privacy={privacy} setPrivacy={(p) => setPrivacy(p).then(toast.ok, toast.err)} />
          <SettingsTab key={privacy} onPolicy={setPrivacyState} />
        </div>
      )}
      {tab === 'abilities' && <Capabilities go={go} openTab={setTab} />}
      <footer className="jv-credit">Inspired by OpenJarvis (Apache-2.0) and the open-source Jarvis community</footer>
    </div>
  )
}

// ------------------------------------------------------------------ console
// one colour per command group, so the buttons are easy to tell apart
const GROUP_HUE = {
  Info: '#38bdf8',
  'My PC': '#818cf8',
  Creator: '#f472b6',
  Productivity: '#fbbf24',
  Knowledge: '#34d399',
  'Apps & web': '#fb7185',
  Fun: '#c084fc',
}
const STARTERS = [
  ['What can you do?', Sparkles, 'What can you do?'],
  ['How is my PC?', Activity, "What's slowing down my PC?"],
  ["Today's headlines", BookOpen, 'Give me the top news headlines'],
]
function Core({ state, onClick }) {
  const color = {
    idle: '#3fd0ff',
    listening: '#2ef2a0',
    thinking: '#ffb547',
    processing: '#a78bfa',
    executing: '#4285f4',
    speaking: '#3fd0ff',
    completed: '#34d399',
    error: '#ff5470',
  }[state]
  return (
    <button
      className={`jv-core ${state}`}
      onClick={onClick}
      aria-label={state === 'listening' ? 'Stop listening' : 'Talk to JARVIS'}
    >
      <svg viewBox="0 0 300 300" aria-hidden="true">
        <defs>
          <radialGradient id="jv-core" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity=".95" />
            <stop offset="35%" stopColor={color} stopOpacity=".9" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </radialGradient>
          <filter id="jv-glow">
            <feGaussianBlur stdDeviation="4" result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        <g className="r1" filter="url(#jv-glow)">
          <circle
            cx="150"
            cy="150"
            r="138"
            fill="none"
            stroke={color}
            strokeOpacity=".35"
            strokeWidth="1.5"
            strokeDasharray="2 6"
          />
          {Array.from({ length: 36 }, (_, i) => (
            <line
              key={i}
              x1="150"
              y1="14"
              x2="150"
              y2={i % 3 ? 22 : 30}
              stroke={color}
              strokeOpacity=".6"
              strokeWidth="2"
              transform={`rotate(${i * 10} 150 150)`}
            />
          ))}
        </g>
        <g className="r2" filter="url(#jv-glow)">
          <circle
            cx="150"
            cy="150"
            r="108"
            fill="none"
            stroke={color}
            strokeWidth="6"
            strokeDasharray="120 50 30 50"
            strokeOpacity=".75"
          />
        </g>
        <g className="r3">
          <circle
            cx="150"
            cy="150"
            r="82"
            fill="none"
            stroke={color}
            strokeWidth="2"
            strokeDasharray="8 10"
            strokeOpacity=".9"
          />
          {Array.from({ length: 8 }, (_, i) => (
            <rect
              key={i}
              x="146"
              y="62"
              width="8"
              height="18"
              rx="2"
              fill={color}
              opacity=".8"
              transform={`rotate(${i * 45} 150 150)`}
            />
          ))}
        </g>
        <g className="pulse">
          <circle cx="150" cy="150" r="60" fill="url(#jv-core)" />
          <circle cx="150" cy="150" r="34" fill="none" stroke="#fff" strokeOpacity=".7" strokeWidth="2" />
        </g>
      </svg>
    </button>
  )
}

/** A phrase as the page's own commands match it: lower case, without "hey Jarvis" and the final punctuation. */
const plainWords = (q) =>
  q
    .toLowerCase()
    .replace(/^(hey |ok |okay )?jarvis[,!.]?\s*/, '')
    .replace(/[?!.]+$/, '')
    .trim()

const TALK_MS = 15000 // how long after a reply an answer needs no name and no order

const VISUAL_RX =
  /^(what (can|do) you see|(detect|show|list|count) (all )?(the )?objects|find my |describe (the room|what you see)|how many (people|persons)|count .*|where('s| is| are) (my|the) |what am i (holding|showing)|identify (this|that)|read (this|that|the text)|what is (this|that)|track |follow my hand|describe (this|the scene|everything)|scan (the )?qr)/

function Console({
  go,
  onSpecial,
  jv,
  prefs,
  updatePrefs,
  onStatus,
  eyes,
  updateVision,
  bridge,
  pending,
  askConfirm,
  confirmPending,
  cancelPending,
  onExchange,
  onPhase,
  runDeck,
  hands,
  autonomy,
  privacy,
  heldRef,
}) {
  const inputRef = useRef(null)
  const [msgs, setMsgs] = useState([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [phase, setPhase] = useState(null) // processing | executing | completed | error (see the state below)
  const phaseTimer = useRef(null)
  const showPhase = useCallback((p, ms = 1800) => {
    setPhase(p)
    if (p === 'completed' || p === 'error') {
      clearTimeout(phaseTimer.current)
      phaseTimer.current = setTimeout(() => setPhase(null), ms)
    }
  }, [])
  useEffect(() => () => clearTimeout(phaseTimer.current), [])
  // the microphone is on by default so JARVIS can be answered right after it greets; the choice is remembered
  const [handsFree, setHandsFreeState] = useState(() => {
    try {
      return localStorage.getItem('jarvis.mic') !== 'off'
    } catch {
      return true
    }
  })
  const setHandsFree = useCallback((v) => {
    setHandsFreeState((cur) => {
      const next = typeof v === 'function' ? v(cur) : v
      try {
        localStorage.setItem('jarvis.mic', next ? 'on' : 'off')
      } catch {
        /* storage unavailable */
      }
      return next
    })
  }, [])
  // wake word: off (default) = open mic, every clear phrase is a command; on = only phrases that start with "Jarvis"
  const [wakeNeeded, setWakeNeededState] = useState(() => {
    try {
      return localStorage.getItem('jarvis.wake') === 'on'
    } catch {
      return false
    }
  })
  const setWakeNeeded = useCallback((on) => {
    setWakeNeededState(on)
    try {
      localStorage.setItem('jarvis.wake', on ? 'on' : 'off')
    } catch {
      /* storage unavailable */
    }
  }, [])
  const [ignored, setIgnored] = useState('') // last phrase JARVIS heard and did not act on
  const ignoredAt = useRef({ text: '', at: 0 }) // the same phrase, still there for “that was for you”
  const half = useRef({ text: '', timer: 0 }) // the start of a sentence that was cut off ("remind me to …")
  const [waitingFor, setWaitingFor] = useState('')
  const talkUntil = useRef(0) // until then a phrase is an answer in the conversation, not talk in the room
  const noisyRef = useRef(false) // a loud room, measured by the Voice HUD
  const dropHalf = () => {
    clearTimeout(half.current.timer)
    half.current.text = ''
    setWaitingFor('')
  }
  useEffect(() => () => clearTimeout(half.current.timer), [])
  const queueRef = useRef([]) // commands said or typed while JARVIS was still busy: they run next, in order
  const [queued, setQueued] = useState(0)
  const [clapWake, setClapWake] = useState(() => {
    try {
      return localStorage.getItem('jarvis.clapWake') === '1'
    } catch {
      return false
    }
  })
  const [timers, setTimers] = useState([])
  const chatRef = useRef(null)
  const sendRef = useRef(null)
  const asked = useRef('') // the request being answered, for the dashboard
  const voiceOut = !prefs.muted
  const voice = useVoiceCommand({
    onCommand: (said, _source, conf, readings) => {
      // which guess makes sense, is it meant for JARVIS, and is the sentence complete?
      const got = understand(readings || [said], {
        direct: wakeNeeded || pushingRef.current,
        asked: Boolean(pending),
        talking: Date.now() < talkUntil.current,
        noisy: noisyRef.current,
        half: half.current.text,
      })
      const cmd = got.text
      if (got.do === 'ignore') {
        if (!cmd || heldRef?.current) return
        ignoredAt.current = { text: cmd, at: Date.now() }
        return setIgnored(cmd)
      }
      // while you have control JARVIS stays silent, whatever it hears, until you give control back
      if (heldRef?.current && !['release', 'estop'].includes(deckCommand(plainWords(cmd))?.do)) return
      setIgnored('')
      dropHalf()
      talkUntil.current = Date.now() + TALK_MS
      if (!cmd) return jv.speak('Yes, sir?')
      if (got.do === 'wait') {
        half.current.text = cmd
        setWaitingFor(cmd)
        half.current.timer = setTimeout(() => {
          talkUntil.current = Date.now() + TALK_MS
          void jv.speak(whatElse(cmd))
          half.current.timer = setTimeout(dropHalf, 10000)
        }, 3500)
        return
      }
      if (unclear(conf, prefs)) {
        // never act on a guess: unclear speech is confirmed first ("yes" or the Confirm button runs it)
        askConfirm(`Did you say: “${cmd}”?`, async () => {
          sendRef.current?.(cmd)
          return 'Right away.'
        })
        return jv.speak(`Sorry, I may have misheard. Did you say: ${cmd}?`)
      }
      sendRef.current?.(cmd)
    },
    early: (cmd) => sayNow(plainWords(tidy(cmd))), // whole commands start at once, not when the browser ends the phrase
    wakeWord: wakeNeeded ? prefs.wake_word || 'jarvis' : '',
    name: prefs.wake_word || 'jarvis', // saying the name always interrupts JARVIS, also with an open mic
    onIgnored: (heard) => {
      ignoredAt.current = { text: heard, at: Date.now() }
      setIgnored(heard)
    },
    exactWake: prefs.wake_match === 'exact',
    lang: prefs.lang === 'auto' ? 'en-IN' : prefs.lang,
    handsFree, // on every JARVIS tab: changing the tab by voice must not leave you unheard
    onBargeIn: prefs.interrupt === false ? undefined : jv.stop,
    isUser: prefs.interrupt === false ? undefined : jv.isUser, // just talk over JARVIS and it listens
    isEcho: jv.isEcho, // its own voice through the speakers is never the user (nor the wake word)
    paused: jv.speaking, // never act on JARVIS's own voice (while it only thinks, new commands queue up)
    followUpMs: 8000, // "Hey JARVIS" once, then keep talking: no wake word until 8 s of silence
  })
  const pushingRef = useRef(false)
  pushingRef.current = voice.pushing
  // after JARVIS answers (or greets), the next sentence is most likely for it
  const spoke = useRef(false)
  useEffect(() => {
    if (spoke.current && !jv.speaking && !busy) talkUntil.current = Math.max(talkUntil.current, Date.now() + TALK_MS)
    spoke.current = jv.speaking || busy
  }, [jv.speaking, busy])
  // Clap to wake (from JARVIS-MARK5): a double clap starts one push-to-talk turn. Paused while JARVIS talks or works.
  const clap = useClapWake({
    enabled: clapWake && voice.sttSupported,
    paused: jv.speaking || busy || voice.listening,
    onDoubleClap: () => {
      beep()
      setTimeout(() => voice.listenOnce(), 350)
    },
  })
  const toggleClap = () =>
    setClapWake((on) => {
      try {
        localStorage.setItem('jarvis.clapWake', on ? '0' : '1')
      } catch {
        /* storage unavailable */
      }
      return !on
    })
  useEffect(() => {
    onStatus?.({
      listening: voice.listening,
      pushing: voice.pushing,
      blocked: voice.blocked ? voice.error : '',
      busy,
      handsFree,
      interim: voice.interim,
      wakeNeeded,
      wakeWord: wakeLabel(prefs.wake_word),
      ignored,
      waitingFor,
      queued,
      supported: voice.sttSupported,
    })
  }, [
    voice.listening,
    voice.pushing,
    voice.blocked,
    voice.error,
    busy,
    handsFree,
    voice.interim,
    wakeNeeded,
    prefs.wake_word,
    ignored,
    waitingFor,
    queued,
    voice.sttSupported,
    onStatus,
  ])
  // run the next queued command as soon as the current one has finished
  useEffect(() => {
    if (busy || !queueRef.current.length) return undefined
    const t = setTimeout(() => {
      const next = queueRef.current.shift()
      setQueued(queueRef.current.length)
      if (next) sendRef.current?.(next)
    }, 60)
    return () => clearTimeout(t)
  }, [busy])
  useEffect(() => {
    chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight, behavior: 'smooth' })
  }, [msgs.length])

  // Presentation maker (from JARVIS-MARK5's Powerpointer): the server writes the .pptx, the browser saves it.
  const makePresentation = async (topic) => {
    try {
      const { name, seconds } = await downloadPresentation(topic)
      say(
        `Your presentation on ${topic} is ready (${name}, ${seconds} s). Open it in PowerPoint, Keynote or Google Slides.`,
      )
    } catch (e) {
      say(`I couldn't make the presentation: ${e.message}`)
    }
  }

  const runActions = (acts, idx) => {
    for (const a of acts || []) {
      if (a.type === 'prefs')
        updatePrefs(a.patch) // "quick mode", "speak in Hindi": already saved on the server
      else if (prefs.autonomy === 1 && ASK_FIRST[a.type]) {
        // Level 1 (assisted): nothing that leaves this page runs until the owner says yes
        askConfirm(ASK_FIRST[a.type](a), async () => {
          runAction(a, idx)
          return 'Done.'
        })
      } else runAction(a, idx)
    }
  }
  const runAction = (a, idx) => {
    if (a.type === 'open_url') {
      // with "noopener" the browser returns no window even when it opened one: open first, then cut the tie
      const w = window.open('about:blank', '_blank')
      if (w) {
        w.opener = null
        w.location.replace(a.url)
      } else {
        // after a spoken command the browser may block a new tab: the PC opens it instead, or a link stays here
        const link = () =>
          setMsgs((m) => m.map((x, i) => (i === idx ? { ...x, blocked: [...(x.blocked || []), a.url] } : x)))
        if (/^https:/.test(a.url)) openOnPc(a.url).catch(link)
        else link()
      }
    } else if (a.type === 'creator_start') {
      queueCreatorStart(a)
      go('creator')
    } else if (a.type === 'emergency_stop') {
      emergencyStop().then(
        (r) => toast.ok(r.summary),
        (e) => say(`The emergency stop failed: ${e.message}`),
      )
    } else if (a.type === 'publishing_stop') {
      stopAllPublishing().then(
        () => toast.ok('All publishing stopped.'),
        (e) => say(`I couldn't stop publishing: ${e.message}`),
      )
    } else if (a.type === 'navigate') {
      if (a.view === 'jarvis' && a.tab && onSpecial)
        onSpecial(a.tab) // already here: just switch the tab
      else {
        if (a.tab) sessionStorage.setItem(`${a.view}.tab`, a.tab)
        if (a.command) sessionStorage.setItem(`${a.view}.command`, a.command)
        go(a.view)
      }
    } else if (a.type === 'timer') {
      const id = `${Date.now()}`
      const ends = Date.now() + a.seconds * 1000
      setTimers((t) => [...t, { id, label: a.label, ends }])
      setTimeout(() => {
        setTimers((t) => t.filter((x) => x.id !== id))
        const say = `${a.label === 'Timer' ? 'Your timer is done' : `Reminder: ${a.label}`}.`
        toast.ok(say)
        jv.speak(say)
        try {
          if ('Notification' in window && Notification.permission === 'granted')
            new Notification('JARVIS', { body: say })
        } catch {
          /* ignore */
        }
      }, a.seconds * 1000)
      try {
        if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission()
      } catch {
        /* ignore */
      }
    } else if (a.type === 'presentation') {
      void makePresentation(a.topic)
    } else if (a.type === 'launch_app') {
      if (isDesktop) {
        window.copilotDesktop.launchApp(a.app).then((r) => !r?.ok && toast.err(r?.error || 'Could not open the app'))
      } else {
        // browsers cannot start programs; a backend running on this PC with computer control on can
        launchOnPc(a.app).catch((e) =>
          say(
            e.status === 403
              ? `I can't open ${a.label} from the browser: ${e.message} The Autopilot desktop app can open it too.`
              : `I couldn't open ${a.label}: ${e.message}`,
          ),
        )
      }
    } else if (a.type === 'organize') void organize(a.folder)
    else if (a.type === 'list_files') void fileReport(() => describeFolder(a.folder))
    else if (a.type === 'largest_files') void fileReport(() => largestFiles(a.folder))
    else if (a.type === 'duplicates_files') void fileReport(() => duplicateFiles(a.folder))
    else if (a.type === 'search_files') void fileReport(() => searchFiles(a.q))
  }

  // ---- computer control (phase 5): list / search folders, organize Downloads with confirmation and undo
  const lastRun = useRef(null)
  const pcError = (e) => say(e.status === 403 ? e.message : `That didn't work: ${e.message}`)
  const fileReport = async (load) => {
    try {
      const r = await load()
      say(r.text, { files: r.items })
    } catch (e) {
      pcError(e)
    }
  }
  const organize = async (folder = 'downloads') => {
    try {
      const { plan, text } = await planOrganize(folder)
      say(text)
      if (!plan.count) return
      const apply = async () => {
        const msg = await applyOrganize(plan.id)
        lastRun.current = plan.id
        setMsgs((m) => [...m, { role: 'bot', text: msg, undo: plan.id }])
        return msg
      }
      if (prefs.autonomy === 3) {
        // Level 3 (advanced): reversible tidy-ups run without the preview step; Undo stays available
        jv.speak(await apply())
        return
      }
      askConfirm(
        `Move ${plan.count} files in ${folder === 'desktop' ? 'Desktop' : 'Downloads'} into sub-folders`,
        apply,
      )
    } catch (e) {
      pcError(e)
    }
  }
  const undo = async (id = lastRun.current) => {
    if (!id) return say('There is nothing to undo.')
    try {
      const msg = await undoOrganize(id)
      if (lastRun.current === id) lastRun.current = null
      setMsgs((m) => m.map((x) => (x.undo === id ? { ...x, undo: null } : x)))
      say(msg)
    } catch (e) {
      pcError(e)
    }
  }

  // ---- JARVIS EYES: answers from what the camera sees, camera control, confirmations
  const say = (reply, extra = {}) => {
    onExchange?.({ q: asked.current, r: { reply, files: extra.files }, at: Date.now(), ms: extra.local })
    setMsgs((m) => [...m, { role: 'bot', text: reply, ...extra }])
    if (voiceOut && !extra.quiet) void jv.speak(reply.length > 700 ? `${reply.slice(0, 700)}…` : reply)
  }
  const saveText = (content) => async () => {
    await api('/api/knowledge', {
      method: 'POST',
      json: { title: `Scanned text ${new Date().toLocaleString()}`, content, source: 'jarvis-eyes' },
    })
    return 'Saved to your knowledge base.'
  }
  const runVisionActions = async (actions, q, t0) => {
    for (const a of actions || []) {
      if (a.type === 'track') eyes.select(a.id)
      else if (a.type === 'untrack') eyes.select(null)
      else if (a.type === 'ocr') {
        const o = await eyes.runOcr()
        if (o?.text) {
          say(`Here's what I can read (${o.confidence}% confidence):\n${o.text}`, {
            local: Math.round(performance.now() - t0),
            kind: 'OCR',
          })
          askConfirm('Save the scanned text to your knowledge base', saveText(o.text))
        } else
          say(
            o?.error
              ? `OCR failed: ${o.error}`
              : "I couldn't find readable text. Hold it closer and flatter, with good light.",
          )
      } else if (a.type === 'qr') {
        const r = await eyes.scanQr()
        if (!r) say("I don't see a QR code. Hold it steady and closer to the camera.")
        else if (r.isUrl) {
          say(`The QR code links to ${r.text}. Shall I open it?`)
          askConfirm(`Open ${r.text}`, async () => (window.open(r.text, '_blank', 'noopener'), 'Opening it.'))
        } else say(`The QR code says: ${r.text}`)
      } else if (a.type === 'face') {
        // the face model loads on first use (a few seconds); the setting stays on until it is switched off in Eyes
        updateVision({ detect_face: true })
        let r = null
        for (let i = 0; i < 60 && !r && eyes.isLive(); i++) {
          await new Promise((ok) => setTimeout(ok, 250))
          const now = eyes.answer(q)
          if (now && !now.actions.length) r = now
        }
        say(r?.reply || "I can't see your face. Face the camera, with light on your face, and ask me again.", {
          kind: 'on-device vision',
        })
      } else if (a.type === 'lookup') {
        try {
          const r = await eyes.lookUp(q)
          say(r.text, { local: r.latency_ms, kind: r.model, sources: r.sources })
          if (r.query)
            askConfirm(`Search the web for “${r.query}”`, async () => {
              window.open(`https://www.google.com/search?q=${encodeURIComponent(r.query)}`, '_blank', 'noopener')
              return 'Opening the search.'
            })
        } catch (e) {
          say(`I couldn't look that up: ${e.message}`)
        }
      } else if (a.type === 'describe_detail') {
        try {
          const r = await eyes.describeDetail(q)
          say(r.text, { local: r.latency_ms, kind: r.model })
        } catch (e) {
          say(`I can't take a detailed look: ${e.message}`)
        }
      }
    }
  }
  const handleLocal = async (q) => {
    const low = plainWords(q)
    const t0 = performance.now()
    const local = (reply, extra) => (say(reply, { local: Math.round(performance.now() - t0), ...extra }), true)
    const deck = runDeck ? deckCommand(low) : null
    if (heldRef?.current && !['release', 'estop'].includes(deck?.do)) {
      toast.ok('You have control. Press “Give back control” to let JARVIS work again.')
      return true
    }
    if (pending) {
      if (/^(yes|yeah|yep|confirm|do it|go ahead|haan|han|ha|ok|okay|sure)\b/.test(low))
        return void confirmPending(), true
      if (/^(no|nope|cancel|stop|don'?t|nahi|mat)\b/.test(low)) {
        if (isStop(low)) hands?.stop() // "stop" at a question ends the whole task, "no" only that step
        return cancelPending(), true
      }
    }
    if (deck) {
      let reply
      try {
        reply = await runDeck(deck)
      } catch (e) {
        reply = `That didn't work: ${e.message}`
      }
      return local(reply)
    }
    if (hands) {
      const show = wantsScreen(low)
      if (show !== null) {
        hands.show(show)
        return local(show ? 'Here is your screen. It stays on this computer.' : 'The live screen is closed.')
      }
      if (isStop(low) && hands.working()) {
        hands.stop()
        return local('Stopped.')
      }
      const task = screenTask(q)
      if (task) {
        if (!privacy)
          return local('I could not read your privacy setting yet, so I did not start. Try again in a moment.')
        if (privacy === 'local_only')
          return local(
            '“This computer only” is on. That task needs an online AI to look at your screen, so I did not start.',
          )
        // it can take minutes and ask questions, so the page stays free to hear "yes" and "stop"
        const go = async () => {
          void hands.agent(task).then((reply) => say(reply))
          return 'I am looking at your screen. Say stop at any time.'
        }
        if ((autonomy || 2) < 2) {
          askConfirm(`On your screen: ${task}`, go)
          return local(`On your screen: ${task}. Shall I start? Say yes to go ahead.`)
        }
        return local(await go())
      }
      if (asksDev(low)) {
        const r = await prepareDev().catch((e) => ({ text: `I could not get it ready: ${e.message}` }))
        return local(r.text, { files: r.items })
      }
      if (asksScreen(low)) {
        try {
          const r = await explainScreen(q)
          return local(r.text, { kind: r.model })
        } catch (e) {
          return local(`I could not look at your screen: ${e.message}`)
        }
      }
      const file = fileOrder(q)
      if (file) {
        if (!file.what) return local(`What should the ${file.lang} file do? Say “create a ${file.lang} file that …”.`)
        return local(await writeFile(file, privacy).catch((e) => `I could not write the file: ${e.message}`))
      }
      const steps = parseHands(q, { active: hands.active() })
      if (steps?.unknown)
        return local(
          `I don't know how to do “${steps.unknown}” step by step. Say “on my screen” and then the whole task.`,
        )
      if (steps) {
        const reply = await hands.start(steps, q)
        const small = steps.length === 1 && ['move', 'goto', 'scroll', 'click'].includes(steps[0].kind)
        return local(reply, { quiet: small && /^(Moved|The arrow is|Scrolled|Clicked)/.test(reply) })
      }
    }
    if (/^undo( that| it| the organi[sz](e|ing)| organi[sz](e|ing)( my downloads)?)?$/.test(low) && lastRun.current) {
      await undo()
      return true
    }
    if (
      /^((open|turn on|start|activate|switch on|enable) (your |the )?(eyes|camera|vision)|(camera|vision) on|look at me|can you see me)$/.test(
        low,
      )
    ) {
      const ok = await eyes.start({ kind: 'camera' })
      return local(
        ok ? 'Eyes online. I can see now.' : 'I could not open the camera. Check the camera permission for this site.',
      )
    }
    if (/^(look at|watch|read|share) (my |the )?screen$/.test(low)) {
      const ok = await eyes.start({ kind: 'screen' })
      return local(ok ? "I'm looking at your screen. Ask me to read it." : 'Screen sharing was not started.')
    }
    if (
      /^((close|turn off|stop|deactivate|switch off|disable) (your |the )?(eyes|camera|vision)|(camera|vision) off)$/.test(
        low,
      )
    ) {
      eyes.stop()
      return local('Eyes closed. The camera is off.')
    }
    if (/^save (the )?(scanned |read )?text( i scanned)? to (my )?knowledge( base)?$/.test(low)) {
      const txt = eyes.ui.ocr?.text
      if (!txt) return local('There is no scanned text yet. Say “read this” first.')
      askConfirm('Save the scanned text to your knowledge base', saveText(txt))
      return local('Shall I save the scanned text to your knowledge base? Show a thumbs up or say yes.')
    }
    if (/^open (this|that|it)$/.test(low)) {
      if (!eyes.isLive()) return local('My eyes are closed. Say “open your eyes” first.')
      const qr = eyes.ui.qr
      if (qr?.isUrl && Date.now() - qr.at < 120000) {
        askConfirm(`Open ${qr.text}`, async () => (window.open(qr.text, '_blank', 'noopener'), 'Opening it.'))
        return local(`That QR code links to ${qr.text}. Confirm and I'll open it.`)
      }
      const o = eyes.selectTarget()
      if (!o) return local("I can't tell what you mean. Point at the object or hold it up to the camera.")
      const name = friendly(o.label)
      askConfirm(
        `Search the web for “${name}”`,
        async () => (
          window.open(`https://www.google.com/search?q=${encodeURIComponent(name)}`, '_blank', 'noopener'),
          `Searching for ${name}.`
        ),
      )
      return local(
        `That's ${/^[aeiou]/.test(name) ? 'an' : 'a'} ${name}. Shall I look it up on the web? Thumbs up or say yes.`,
      )
    }
    if (eyes.isLive()) {
      const r = eyes.answer(q)
      if (r) {
        local(r.reply, { kind: 'on-device vision' })
        await runVisionActions(r.actions, q, t0)
        return true
      }
    } else if (VISUAL_RX.test(low) || needsLook(low) || asksExpression(low)) {
      // a question about what is in front of the camera is a request to look: open the camera (the browser asks for
      // permission and the live indicator shows), wait for the first analysed frames, then answer from them
      const ok = await eyes.start({ kind: 'camera' })
      if (!ok) return local('I could not open the camera. Check the camera permission for this site.')
      const ready = await eyes.waitForFrame()
      const r = ready ? eyes.answer(q) : null
      if (ready && !r) return false // not about the picture after all: the brain answers
      if (!r) return local('Camera on. I am still starting the detectors; ask me again in a moment.')
      local(`Camera on. ${r.reply}`, { kind: 'on-device vision' })
      await runVisionActions(r.actions, q, t0)
      return true
    }
    return false
  }
  const abortRef = useRef(null)
  useEffect(() => {
    bridge.current = {
      listen: () => voice.listenOnce(),
      send: (q) => sendRef.current?.(q),
      setHandsFree,
      setWakeNeeded,
      engage: (ms) => {
        talkUntil.current = Date.now() + ms
        voice.engage(ms)
      },
      setNoisy: (on) => (noisyRef.current = on),
      sendIgnored: () => {
        const { text: heard, at } = ignoredAt.current
        const q = Date.now() - at < 60000 ? heard : ''
        ignoredAt.current = { text: '', at: 0 }
        setIgnored('')
        if (q) setTimeout(() => sendRef.current?.(q), 0)
        return q
      },
      dropIgnored: () => setIgnored(''),
      // stop the current request and forget the queue, but keep the microphone as it is
      drop: () => {
        queueRef.current = []
        setQueued(0)
        abortRef.current?.abort()
      },
      stop: () => {
        queueRef.current = []
        setQueued(0)
        abortRef.current?.abort()
        voice.stopListening()
        setHandsFreeState(false) // Stop silences this visit only; the saved mic choice stays
      },
    }
  })

  const send = async (value = text) => {
    const q = value.trim()
    if (!q) return
    // "stop" with nothing else to stop: end the speech and the answer under way, no AI needed
    if (isStop(plainWords(q)) && !pending && !hands?.working()) {
      setText('')
      dropHalf()
      jv.stop()
      bridge.current.drop()
      return
    }
    // taking control and stopping never wait behind the request they interrupt
    const urgent =
      ['hold', 'release', 'estop'].includes(deckCommand(plainWords(q))?.do) ||
      (isStop(plainWords(q)) && Boolean(hands?.working()))
    if (urgent && busy) {
      setText('')
      setMsgs((m) => [...m, { role: 'user', text: q }])
      return void handleLocal(q)
    }
    if (busy) {
      // never drop a command: it runs right after the current one
      if (queueRef.current.length < 5) {
        queueRef.current.push(q)
        setQueued(queueRef.current.length)
        setText('')
        toast.ok(`Queued: ${q}`)
      } else toast.err('Five commands are already waiting. Let JARVIS finish, or press Stop.')
      return
    }
    setIgnored('')
    setText('')
    asked.current = q
    showPhase(null)
    clearTimeout(phaseTimer.current)
    phaseTimer.current = setTimeout(() => setPhase('processing'), 1200) // a long answer: show it is working
    const history = msgs.slice(-8).map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text }))
    setMsgs((m) => [...m, { role: 'user', text: q }])
    setBusy(true)
    const t0 = performance.now()
    try {
      if (await handleLocal(q)) return
      const body = { text: q, history, vision: eyes.contextText() }
      // the answer streams in word by word and JARVIS starts speaking after its first sentence
      let live = false
      let said = null
      let full = ''
      const ctl = new AbortController()
      abortRef.current = ctl
      const r = await apiStream('/api/jarvis/ask/stream', body, {
        signal: ctl.signal,
        fallback: () => api('/api/jarvis/ask', { method: 'POST', json: body }),
        onEvent: (ev) => {
          if (ev.type === 'reset') {
            said?.cancel()
            said = null
            full = ''
            if (live) setMsgs((m) => m.slice(0, -1))
            live = false
            return
          }
          full += ev.text
          if (!live) {
            live = true
            clearTimeout(phaseTimer.current)
            setPhase('thinking')
            setMsgs((m) => [...m, { role: 'bot', text: full, streaming: true }])
          } else setMsgs((m) => [...m.slice(0, -1), { ...m[m.length - 1], text: full }])
          if (voiceOut) {
            said = said || jv.speakStream()
            said.push(ev.text)
          }
        },
      })
      const idx = msgs.length + 1 // after the user's message appended above
      const multi = Array.isArray(r.tasks)
      const final = {
        role: 'bot',
        text: multi ? firstLine(r.reply) : r.reply,
        trace: r.trace,
        sources: r.sources,
        actions: r.actions,
        skills: r.skills,
        tasks: r.tasks,
        brain: r.brain,
      }
      setMsgs((m) => (live ? [...m.slice(0, -1), final] : [...m, final]))
      onExchange?.({ q, r, at: Date.now(), ms: Math.round(performance.now() - t0) })
      clearTimeout(phaseTimer.current)
      const acts = (r.actions || []).filter((a) => a.type !== 'link')
      if (acts.length || r.tasks) {
        setPhase('executing')
        phaseTimer.current = setTimeout(() => showPhase('completed'), 900)
      } else showPhase('completed')
      runActions(r.actions, idx)
      if (said)
        said.end() // already speaking while it streamed
      else if (voiceOut) void jv.speak(multi ? spokenSummary(r) : r.reply, { lang: r.lang })
    } catch (e) {
      clearTimeout(phaseTimer.current)
      if (abortRef.current?.signal.aborted) {
        showPhase(null)
        setMsgs((m) => [...m.filter((x) => !x.streaming), { role: 'bot', text: 'Stopped.' }])
        return
      }
      onExchange?.({ q, error: e.message, at: Date.now() })
      showPhase('error', 3500)
      setMsgs((m) => [...m, { role: 'bot', text: `⚠ ${e.message}` }])
    } finally {
      abortRef.current = null
      setBusy(false)
    }
  }
  sendRef.current = send

  const rate = async (i, value) => {
    const m = msgs[i]
    const v = m.trace.feedback === value ? 0 : value
    try {
      const r = await api(`/api/jarvis/traces/${m.trace.id}/feedback`, { method: 'POST', json: { value: v } })
      setMsgs((all) => all.map((x, k) => (k === i ? { ...x, trace: { ...x.trace, feedback: r.feedback } } : x)))
      const route = r.routes?.[m.trace.category]
      if (v === -1 && route?.prefer_cloud)
        toast.ok(`Learned: “${m.trace.category}” questions will go to the cloud engine first.`)
    } catch (e) {
      toast.err(e)
    }
  }
  const state = busy
    ? phase === 'processing'
      ? 'processing'
      : 'thinking'
    : phase === 'executing'
      ? 'executing'
      : jv.speaking
        ? 'speaking'
        : voice.listening
          ? 'listening'
          : phase || 'idle'
  useEffect(() => {
    onPhase?.(state)
  }, [state, onPhase])
  const press = (item) => {
    if (item.special === 'briefing') return onSpecial?.('briefing')
    if (item.fill) {
      setText(item.fill)
      setTimeout(() => inputRef.current?.focus(), 0)
      return
    }
    void send(item.send)
  }
  return (
    <div className="jv-grid">
      <section className="jv-panel">
        <div className="jv-core-wrap">
          <Core state={state} onClick={voice.listenOnce} />
          <div className="jv-core-state" style={{ color: STATE_COLOR[state] || 'var(--jv-cyan)' }}>
            {state === 'idle'
              ? handsFree
                ? wakeNeeded
                  ? `say “${wakeLabel(prefs.wake_word)}”`
                  : 'listening · just speak'
                : 'online'
              : state}
          </div>
          <div className="jv-interim">{voice.interim}</div>
          <Waveform jv={jv} height={46} />
          {eyes.ui.status === 'live' && (
            <button className="jv-mini-eyes" onClick={() => onSpecial?.('eyes')} title="Open JARVIS EYES">
              <EyesCanvas eyes={eyes} height={150} />
              <small>
                👁 {plural(eyes.ui.people || 0, 'person', 'people')} ·{' '}
                {plural((eyes.ui.objects || []).filter((o) => o.label !== 'person').length, 'object')}
                {eyes.ui.lastGesture ? ` · ${eyes.ui.lastGesture.gesture.replace(/_/g, ' ')}` : ''}
              </small>
            </button>
          )}
          {pending && (
            <div className="jv-pending">
              <b>Confirm?</b> {pending.label}
              <button className="jv-btn sm primary" onClick={confirmPending}>
                Yes
              </button>
              <button className="jv-btn sm" onClick={cancelPending}>
                No
              </button>
            </div>
          )}
          {timers.length > 0 && (
            <div className="jv-timers">
              {timers.map((t) => (
                <TimerChip key={t.id} t={t} />
              ))}
            </div>
          )}
        </div>
        {clap.error && clapWake && (
          <div className="jv-small" style={{ color: 'var(--jv-red)', textAlign: 'center' }}>
            {clap.error}
          </div>
        )}
        {voice.error && (
          <div className="jv-small" style={{ color: 'var(--jv-red)', textAlign: 'center' }}>
            {voice.error}
          </div>
        )}
        <div className="jv-row" style={{ justifyContent: 'center' }}>
          {voice.sttSupported ? (
            <>
              <button
                className={`jv-btn ${voice.pushing ? 'on' : ''}`}
                onClick={() => (voice.pushing ? voice.stopListening() : voice.listenOnce())}
              >
                {voice.pushing ? <MicOff size={15} /> : <Mic size={15} />} {voice.pushing ? 'Stop' : 'Push to talk'}
              </button>
              <button className={`jv-btn ${handsFree ? 'on' : ''}`} onClick={() => setHandsFree((h) => !h)}>
                <Activity size={15} /> Hands-free “{wakeLabel(prefs.wake_word)}” {handsFree ? 'on' : 'off'}
              </button>
              <button
                className={`jv-btn ${clapWake ? 'on' : ''}`}
                onClick={toggleClap}
                title="Clap twice to start listening (audio stays on this device)"
              >
                <Hand size={15} /> Clap to wake {clapWake ? (clap.active ? 'on' : '…') : 'off'}
              </button>
            </>
          ) : (
            <span className="jv-dim jv-small">Voice input needs Chrome or Edge.</span>
          )}
          <button
            className={`jv-btn ${voiceOut ? 'on' : ''}`}
            onClick={() => (voiceOut ? (jv.stop(), updatePrefs({ muted: true })) : updatePrefs({ muted: false }))}
          >
            {voiceOut ? <Volume2 size={15} /> : <VolumeX size={15} />} Voice replies
          </button>
          {jv.speaking && (
            <button className="jv-btn on" onClick={jv.stop}>
              <VolumeX size={15} /> Interrupt
            </button>
          )}
        </div>
        <div className="jv-vol" title="Master volume (more options in Voice center)">
          <Volume2 size={14} />
          <input
            type="range"
            min="0"
            max="100"
            value={prefs.volume}
            onChange={(e) => updatePrefs({ volume: Number(e.target.value) })}
            aria-label="JARVIS volume"
          />
          <span>{prefs.volume}%</span>
          <select
            value={prefs.boost}
            onChange={(e) => updatePrefs({ boost: e.target.value })}
            aria-label="Loudness boost"
          >
            <option value="normal">Normal</option>
            <option value="loud">Loud</option>
            <option value="max">Max</option>
          </select>
        </div>
        {jv.notice && (
          <div className="jv-small jv-dim" style={{ textAlign: 'center' }}>
            {jv.notice}
          </div>
        )}
        <form
          className="jv-ask"
          onSubmit={(e) => {
            e.preventDefault()
            void send()
          }}
        >
          <input
            ref={inputRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Ask JARVIS anything…"
            aria-label="Message JARVIS"
          />
          <button className="jv-btn primary" disabled={busy || !text.trim()} aria-label="Send">
            {busy ? <Loader2 size={15} className="spin" /> : <Send size={15} />}
          </button>
        </form>
        <div className="jv-groups">
          {JARVIS_GROUPS.map((g) => (
            <div key={g.title} className="jv-group" style={{ '--h': GROUP_HUE[g.title] }}>
              <div className="jv-group-title">{g.title}</div>
              <div className="jv-row">
                {g.items.map((item) => {
                  const Icon = item.icon
                  return (
                    <button
                      key={item.label}
                      className="jv-cmd"
                      onClick={() => press(item)}
                      disabled={busy && !item.fill}
                      title={item.send || item.fill || 'Open the briefing'}
                    >
                      <span className="ic" aria-hidden="true">
                        <Icon size={16} />
                      </span>
                      {item.label}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      </section>
      <section className="jv-panel jv-convo">
        <div className="jv-ph">
          <Brain size={15} className="jv-dim" />
          <h3>Conversation</h3>
          <span className="sp" />
          {msgs.length > 0 && (
            <button className="jv-btn sm ghost" onClick={() => setMsgs([])}>
              Clear
            </button>
          )}
        </div>
        <div className="jv-chat" ref={chatRef} aria-live="polite">
          {msgs.length === 0 && (
            <div className="jv-empty jv-convo-empty">
              <span className="jv-convo-ico" aria-hidden="true">
                <Sparkles size={22} />
              </span>
              <b>How can I help?</b>
              <p>
                Say “{wakeLabel(prefs.wake_word)}” (hands-free) or type a message. Instant skills answer offline;
                everything else goes to your AI model.
              </p>
              <div className="jv-starters">
                {STARTERS.map(([label, Icon, q]) => (
                  <button key={label} type="button" className="jv-btn" disabled={busy} onClick={() => void send(q)}>
                    <Icon size={14} aria-hidden="true" /> {label}
                  </button>
                ))}
              </div>
            </div>
          )}
          {msgs.map((m, i) => (
            <div key={i} className={`jv-msg ${m.role}`}>
              {m.text}
              {m.tasks && <TaskList tasks={m.tasks} />}
              {m.brain && <BrainTrace brain={m.brain} />}
              {m.files?.length > 0 && (
                <ul className="jv-files">
                  {m.files.map((f, k) => (
                    <li key={k}>
                      <span>{f.name}</span>
                      <small>{f.meta}</small>
                    </li>
                  ))}
                </ul>
              )}
              {m.undo && (
                <button className="jv-btn sm" style={{ marginTop: 8, display: 'flex' }} onClick={() => undo(m.undo)}>
                  <Undo2 size={13} /> Undo
                </button>
              )}
              {m.blocked?.map((u) => (
                <div key={u}>
                  <a href={u} target="_blank" rel="noreferrer">
                    <ExternalLink size={12} /> Open {u}
                  </a>
                </div>
              ))}
              {m.actions
                ?.filter((a) => a.type === 'link')
                .map((a) => (
                  <div key={a.url}>
                    <a href={a.url} target="_blank" rel="noreferrer">
                      <ExternalLink size={12} /> {a.label}
                    </a>
                  </div>
                ))}
              {m.sources?.length > 0 && (
                <div className="jv-srcs">
                  {m.sources.slice(0, 5).map((s, k) =>
                    s.url ? (
                      <a key={k} href={s.url} target="_blank" rel="noreferrer">
                        [{k + 1}] {s.title}
                      </a>
                    ) : (
                      <span key={k}>
                        [{k + 1}] {s.title}
                      </span>
                    ),
                  )}
                </div>
              )}
              {m.local != null && (
                <div className="jv-tele">
                  <span className="jv-chip builtin">{m.kind || 'instant'}</span>
                  <span className="jv-chip">{m.local} ms</span>
                </div>
              )}
              {m.trace && (
                <div className="jv-tele">
                  <span className={`jv-chip ${m.trace.engine}`}>
                    {m.trace.engine === 'builtin' ? 'instant skill' : m.trace.engine}
                  </span>
                  {m.trace.model && m.trace.engine !== 'builtin' && <span className="jv-chip">{m.trace.model}</span>}
                  <span className="jv-chip">{m.trace.latency_ms} ms</span>
                  {m.trace.prompt_tokens + m.trace.completion_tokens > 0 && (
                    <span className="jv-chip">{m.trace.prompt_tokens + m.trace.completion_tokens} tok</span>
                  )}
                  {m.trace.engine === 'cloud' && (
                    <span className="jv-chip">
                      {m.trace.cost_known === false ? 'cost n/a' : `$${m.trace.cost_usd.toFixed(5)}`}
                    </span>
                  )}
                  {m.trace.engine === 'local' && <span className="jv-chip">$0 · on-device</span>}
                  {m.skills?.map((s) => (
                    <span key={s} className="jv-chip">
                      skill: {s}
                    </span>
                  ))}
                  {m.trace.routed_by && m.trace.engine !== 'builtin' && (
                    <span className="jv-chip" title="Why this engine">
                      {m.trace.routed_by}
                    </span>
                  )}
                  <button
                    className={`jv-fb up ${m.trace.feedback === 1 ? 'on' : ''}`}
                    onClick={() => rate(i, 1)}
                    aria-label="Good answer"
                  >
                    <ThumbsUp size={11} />
                  </button>
                  <button
                    className={`jv-fb down ${m.trace.feedback === -1 ? 'on' : ''}`}
                    onClick={() => rate(i, -1)}
                    aria-label="Bad answer"
                  >
                    <ThumbsDown size={11} />
                  </button>
                </div>
              )}
            </div>
          ))}
          {busy && (
            <div className="jv-msg bot">
              <Loader2 size={14} className="spin" /> thinking…
            </div>
          )}
        </div>
      </section>
    </div>
  )
}

function TimerChip({ t }) {
  const [, tick] = useState(0)
  useEffect(() => {
    const i = setInterval(() => tick((x) => x + 1), 1000)
    return () => clearInterval(i)
  }, [])
  const left = Math.max(0, Math.round((t.ends - Date.now()) / 1000))
  return (
    <span className="jv-timer">
      ⏱ {t.label}: {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
    </span>
  )
}

// ------------------------------------------------------------------ briefing
function Briefing({ jv }) {
  const [d, setD] = useState(null)
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    try {
      setD(await api('/api/jarvis/digest', { method: 'POST' }))
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="jv-panel">
      <div className="jv-ph">
        <Newspaper size={15} className="jv-dim" />
        <h3>Morning briefing (OpenJarvis “morning_digest”)</h3>
        <span className="sp" />
        <button className="jv-btn primary" onClick={run} disabled={busy}>
          {busy ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Generate now
        </button>
        {d && (
          <button className="jv-btn" onClick={() => (jv.speaking ? jv.stop() : void jv.speak(d.spoken))}>
            {jv.speaking ? <VolumeX size={14} /> : <Volume2 size={14} />} {jv.speaking ? 'Stop' : 'Read aloud'}
          </button>
        )}
      </div>
      <p className="jv-dim jv-small">
        Date, weather for your city, open reminders, security findings, monitors and headlines. Schedule it daily in
        Settings — it arrives as a notification.
      </p>
      {!d ? (
        <div className="jv-empty">Press “Generate now”.</div>
      ) : (
        <>
          <h2 style={{ fontSize: 20, margin: '6px 0 10px' }}>{d.greeting}.</h2>
          {d.sections.map((s) => (
            <div key={s.title} className="jv-item">
              <div className="g">
                <b>{s.title}</b>
                <div style={{ whiteSpace: 'pre-wrap', fontSize: 13.5 }}>{s.text}</div>
                {s.sources?.map((x) => (
                  <a
                    key={x.url}
                    href={x.url}
                    target="_blank"
                    rel="noreferrer"
                    className="jv-small"
                    style={{ display: 'block' }}
                  >
                    <ExternalLink size={11} /> {x.title}
                  </a>
                ))}
              </div>
            </div>
          ))}
        </>
      )}
    </section>
  )
}

// ------------------------------------------------------------------ research
function Research() {
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [r, setR] = useState(null)
  const run = async (e) => {
    e.preventDefault()
    setBusy(true)
    setR(null)
    try {
      setR(await api('/api/jarvis/research', { method: 'POST', json: { question: q }, timeout: 180000 }))
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="jv-panel">
      <div className="jv-ph">
        <Search size={15} className="jv-dim" />
        <h3>Deep research with citations (OpenJarvis “deep_research”)</h3>
      </div>
      <form className="jv-row" onSubmit={run}>
        <input
          style={{ flex: 1 }}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="e.g. Is RISC-V ready for laptops in 2026?"
          minLength={3}
        />
        <button className="jv-btn primary" disabled={busy || q.trim().length < 3}>
          {busy ? <Loader2 size={14} className="spin" /> : <Search size={14} />} Research
        </button>
      </form>
      <p className="jv-dim jv-small">
        Searches the web three ways, reads the top pages, then answers only from them with [n] citations.
      </p>
      {busy && <div className="jv-empty">Searching and reading sources… this can take up to a minute.</div>}
      {r && (
        <>
          <div className="jv-msg bot" style={{ maxWidth: '100%' }}>
            {r.answer}
          </div>
          <div className="jv-tele">
            <span className={`jv-chip ${r.engine}`}>{r.engine}</span>
            {r.model && <span className="jv-chip">{r.model}</span>}
            {r.latency_ms ? <span className="jv-chip">{r.latency_ms} ms</span> : null}
          </div>
          <div style={{ marginTop: 10 }}>
            {r.sources.map((s) => (
              <div key={s.n} className="jv-item">
                <b className="jv-dim">[{s.n}]</b>
                <div className="g">
                  <a href={s.url} target="_blank" rel="noreferrer">
                    {s.title}
                  </a>
                  <div className="jv-dim jv-small">{s.snippet}</div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  )
}

// ------------------------------------------------------------------ monitors
function Monitors() {
  const [list, reload] = useLoad('/api/jarvis/monitors')
  const [f, setF] = useState({ name: '', url: 'https://', kind: 'change', keyword: '', interval_min: 60 })
  const [busy, setBusy] = useState('')
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const add = async (e) => {
    e.preventDefault()
    setBusy('add')
    try {
      await api('/api/jarvis/monitors', { method: 'POST', json: { ...f, interval_min: Number(f.interval_min) } })
      toast.ok('Monitor added — baseline recorded')
      setF({ name: '', url: 'https://', kind: 'change', keyword: '', interval_min: 60 })
      void reload()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy('')
    }
  }
  const act = async (m, op) => {
    setBusy(m.id + op)
    try {
      if (op === 'check') {
        const r = await api(`/api/jarvis/monitors/${m.id}/check`, { method: 'POST' })
        toast.ok(r.alert ? `Alert: ${r.last_status}` : r.last_status)
      } else if (op === 'toggle')
        await api(`/api/jarvis/monitors/${m.id}`, { method: 'PATCH', json: { enabled: !m.enabled } })
      else await api(`/api/jarvis/monitors/${m.id}`, { method: 'DELETE' })
      void reload()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy('')
    }
  }
  return (
    <div className="jv-grid">
      <section className="jv-panel">
        <div className="jv-ph">
          <Eye size={15} className="jv-dim" />
          <h3>Monitors (OpenJarvis “monitor_operative”)</h3>
        </div>
        {!list ? (
          <div className="jv-empty">Loading…</div>
        ) : list.length === 0 ? (
          <div className="jv-empty">
            No monitors yet. Watch a page for changes, a keyword (price drop, “in stock”) or uptime.
          </div>
        ) : (
          list.map((m) => (
            <div key={m.id} className="jv-item">
              <span className={`jv-st ${m.last_changed ? 'warn' : 'ok'}`}>{m.kind}</span>
              <div className="g">
                <b>{m.name}</b> {!m.enabled && <span className="jv-dim jv-small">(paused)</span>}
                <div className="jv-small">
                  <a href={m.url} target="_blank" rel="noreferrer">
                    {m.url}
                  </a>
                </div>
                <div className="jv-dim jv-small">
                  {m.last_status || '—'} · every {m.interval_min} min · checked{' '}
                  {m.last_checked ? new Date(m.last_checked).toLocaleString() : 'never'}
                  {m.last_changed && ` · last alert ${new Date(m.last_changed).toLocaleString()}`}
                </div>
              </div>
              <button className="jv-btn sm" disabled={!!busy} onClick={() => act(m, 'check')}>
                {busy === m.id + 'check' ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />} Check
              </button>
              <button className="jv-btn sm ghost" onClick={() => act(m, 'toggle')}>
                {m.enabled ? 'Pause' : 'Resume'}
              </button>
              <button className="jv-btn sm red" onClick={() => act(m, 'delete')} aria-label="Delete monitor">
                <Trash2 size={12} />
              </button>
            </div>
          ))
        )}
      </section>
      <section className="jv-panel">
        <div className="jv-ph">
          <Plus size={15} className="jv-dim" />
          <h3>Add monitor</h3>
        </div>
        <form className="jv-form" onSubmit={add}>
          <label className="f">
            Name
            <input required minLength={2} value={f.name} onChange={set('name')} placeholder="iPhone price" />
          </label>
          <label className="f">
            Public URL
            <input required value={f.url} onChange={set('url')} />
          </label>
          <div className="jv-row">
            <label className="f" style={{ flex: 1 }}>
              Watch for
              <select value={f.kind} onChange={set('kind')}>
                <option value="change">any content change</option>
                <option value="keyword">a keyword appearing</option>
                <option value="uptime">site up / down</option>
              </select>
            </label>
            <label className="f" style={{ flex: 1 }}>
              Every (minutes)
              <input type="number" min={5} max={10080} value={f.interval_min} onChange={set('interval_min')} />
            </label>
          </div>
          {f.kind === 'keyword' && (
            <label className="f">
              Keyword
              <input required value={f.keyword} onChange={set('keyword')} placeholder="in stock" />
            </label>
          )}
          <button className="jv-btn primary" disabled={busy === 'add'}>
            {busy === 'add' ? <Loader2 size={14} className="spin" /> : <Plus size={14} />} Add monitor
          </button>
          <span className="jv-dim jv-small">
            Alerts arrive in your notifications. Private/internal addresses are refused.
          </span>
        </form>
      </section>
    </div>
  )
}

// ------------------------------------------------------------------ skills
function Skills() {
  const [list, reload] = useLoad('/api/jarvis/skills')
  const [url, setUrl] = useState('')
  const [md, setMd] = useState('')
  const [open, setOpen] = useState(null)
  const [busy, setBusy] = useState(false)
  const install = async (body) => {
    setBusy(true)
    try {
      const s = await api('/api/jarvis/skills', { method: 'POST', json: body })
      toast.ok(`Installed skill “${s.name}”`)
      setUrl('')
      setMd('')
      void reload()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="jv-grid">
      <section className="jv-panel">
        <div className="jv-ph">
          <BookOpen size={15} className="jv-dim" />
          <h3>Installed skills ({list?.length ?? 0})</h3>
        </div>
        <p className="jv-dim jv-small">
          JARVIS adds a skill’s instructions to its prompt when your request matches its description. Skills are
          instructions only — bundled scripts are never run.
        </p>
        {(list || []).map((s) => (
          <div key={s.id} className="jv-item">
            <span className={`jv-st ${s.enabled ? 'ok' : 'warn'}`}>{s.enabled ? 'on' : 'off'}</span>
            <div className="g">
              <b>{s.name}</b> <span className="jv-dim jv-small">· used {s.uses}×</span>
              <div className="jv-small">{s.description}</div>
              <div className="jv-dim jv-small">{s.source}</div>
              {open === s.id && <pre>{s.body}</pre>}
            </div>
            <button className="jv-btn sm ghost" onClick={() => setOpen(open === s.id ? null : s.id)}>
              {open === s.id ? 'Hide' : 'View'}
            </button>
            <button
              className="jv-btn sm"
              onClick={() =>
                api(`/api/jarvis/skills/${s.id}`, { method: 'PATCH', json: { enabled: !s.enabled } }).then(
                  reload,
                  toast.err,
                )
              }
            >
              {s.enabled ? 'Disable' : 'Enable'}
            </button>
            <button
              className="jv-btn sm red"
              aria-label="Delete skill"
              onClick={() => api(`/api/jarvis/skills/${s.id}`, { method: 'DELETE' }).then(reload, toast.err)}
            >
              <Trash2 size={12} />
            </button>
          </div>
        ))}
      </section>
      <section className="jv-panel">
        <div className="jv-ph">
          <Plus size={15} className="jv-dim" />
          <h3>Install a skill</h3>
        </div>
        <form
          className="jv-form"
          onSubmit={(e) => {
            e.preventDefault()
            void install({ url })
          }}
        >
          <label className="f">
            From GitHub (agentskills.io SKILL.md — folder or file URL)
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://github.com/owner/repo/tree/main/skills/my-skill"
            />
          </label>
          <button className="jv-btn primary" disabled={busy || !url.startsWith('https://')}>
            {busy ? <Loader2 size={14} className="spin" /> : <Plus size={14} />} Install from GitHub
          </button>
        </form>
        <form
          className="jv-form"
          style={{ marginTop: 14 }}
          onSubmit={(e) => {
            e.preventDefault()
            void install({ markdown: md })
          }}
        >
          <label className="f">
            …or paste a SKILL.md
            <textarea
              value={md}
              onChange={(e) => setMd(e.target.value)}
              placeholder={'---\nname: my-skill\ndescription: when to use it (keywords)\n---\nInstructions for JARVIS…'}
            />
          </label>
          <button className="jv-btn" disabled={busy || md.length < 20}>
            Add pasted skill
          </button>
        </form>
      </section>
    </div>
  )
}

// ------------------------------------------------------------------ engines & learning
function Engines() {
  const [d, reload] = useLoad('/api/jarvis/engines')
  const [traces, reloadT] = useLoad('/api/jarvis/traces?limit=40')
  if (!d) return <div className="jv-empty">Loading…</div>
  const u = d.usage
  return (
    <div className="jv-grid">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <section className="jv-panel">
          <div className="jv-ph">
            <Cpu size={15} className="jv-dim" />
            <h3>Engines — policy: {d.policy.replace('_', ' ')}</h3>
            <span className="sp" />
            <button
              className="jv-btn sm"
              onClick={() => api('/api/jarvis/engines?refresh=true').then(() => reload(), toast.err)}
            >
              <RefreshCw size={12} /> Re-detect
            </button>
          </div>
          <div className="jv-item">
            <span className={`jv-st ${d.local.available ? 'ok' : 'fail'}`}>local</span>
            <div className="g">
              <b>Ollama (on this machine)</b>
              <div className="jv-small">
                {d.local.available
                  ? d.local.models.map((m) => `${m.name}${m.params ? ` (${m.params})` : ''}`).join(', ')
                  : d.local.error}
              </div>
            </div>
          </div>
          <div className="jv-item">
            <span className={`jv-st ${d.cloud.available ? 'ok' : 'warn'}`}>cloud</span>
            <div className="g">
              <b>Platform model</b>
              <div className="jv-small">
                {d.cloud.available
                  ? `${d.cloud.name} · ${d.cloud.model}`
                  : 'not configured — optional fallback (AI Models page)'}
              </div>
            </div>
          </div>
          <div className="jv-kpis" style={{ marginTop: 10 }}>
            {['local', 'cloud'].map((k) => (
              <div className="jv-kpi" key={k}>
                <small>{k} answers</small>
                <b>{u[k]?.answers ?? 0}</b>
                <small>
                  avg {u[k]?.avg_latency_ms ?? 0} ms · {u[k]?.tokens ?? 0} tok · ${(u[k]?.cost_usd ?? 0).toFixed(4)} ·
                  👍{u[k]?.up ?? 0} 👎{u[k]?.down ?? 0}
                </small>
              </div>
            ))}
            <div className="jv-kpi">
              <small>instant skills</small>
              <b>{d.instant_answers}</b>
              <small>no model needed · $0</small>
            </div>
          </div>
          <p className="jv-dim jv-small">
            Energy is not shown: measuring it needs hardware power counters, and JARVIS does not guess.
          </p>
        </section>
        <section className="jv-panel">
          <div className="jv-ph">
            <Brain size={15} className="jv-dim" />
            <h3>Learning loop {d.learn_routing ? '' : '(off)'}</h3>
          </div>
          <p className="jv-dim jv-small">
            Rate answers 👍/👎. When at least 3 rated local answers in a category are mostly 👎 and a cloud engine
            exists, that category is routed to the cloud first. Good ratings route it back.
          </p>
          {Object.keys(d.routes).length === 0 ? (
            <div className="jv-empty">No rated answers yet.</div>
          ) : (
            Object.entries(d.routes).map(([cat, r]) => (
              <div key={cat} className="jv-item">
                <span className={`jv-st ${r.prefer_cloud ? 'warn' : 'ok'}`}>
                  {r.prefer_cloud ? 'cloud first' : 'local first'}
                </span>
                <div className="g">
                  <b>{cat}</b>
                  <div className="jv-dim jv-small">
                    local 👍{r.local_up} 👎{r.local_down} · cloud 👍{r.cloud_up} 👎{r.cloud_down}
                  </div>
                </div>
              </div>
            ))
          )}
        </section>
      </div>
      <section className="jv-panel">
        <div className="jv-ph">
          <Activity size={15} className="jv-dim" />
          <h3>Recent traces</h3>
          <span className="sp" />
          <button
            className="jv-btn sm red"
            onClick={() => api('/api/jarvis/traces', { method: 'DELETE' }).then(() => (reloadT(), reload()), toast.err)}
          >
            <Trash2 size={12} /> Clear
          </button>
        </div>
        <div style={{ maxHeight: 700, overflow: 'auto' }}>
          {(traces || []).map((t) => (
            <div key={t.id} className="jv-item">
              <span className={`jv-chip ${t.engine}`}>{t.engine}</span>
              <div className="g">
                <div style={{ fontWeight: 600, fontSize: 13 }}>{t.query}</div>
                <div className="jv-dim jv-small">
                  {t.intent}/{t.category} · {t.model || '—'} · {t.latency_ms} ms · {t.routed_by}
                  {t.feedback ? ` · ${t.feedback > 0 ? '👍' : '👎'}` : ''}
                </div>
              </div>
            </div>
          ))}
          {traces?.length === 0 && <div className="jv-empty">No traces yet.</div>}
        </div>
      </section>
    </div>
  )
}

// ------------------------------------------------------------------ doctor & settings
function Doctor() {
  const [d, reload] = useLoad('/api/jarvis/doctor')
  return (
    <section className="jv-panel">
      <div className="jv-ph">
        <Stethoscope size={15} className="jv-dim" />
        <h3>jarvis doctor</h3>
        <span className="sp" />
        <button className="jv-btn sm" onClick={reload}>
          <RefreshCw size={12} /> Re-run
        </button>
      </div>
      {!d ? (
        <div className="jv-empty">Running checks…</div>
      ) : (
        d.checks.map((c) => (
          <div key={c.check} className="jv-item">
            <span className={`jv-st ${c.status}`}>{c.status}</span>
            <div className="g">
              <b>{c.check}</b>
              <div className="jv-small">{c.detail}</div>
              {c.fix && <div className="jv-dim jv-small">Fix: {c.fix}</div>}
            </div>
          </div>
        ))
      )}
    </section>
  )
}

function SettingsTab({ onPolicy }) {
  const [s, , setS] = useLoad('/api/jarvis/settings')
  const [eng] = useLoad('/api/jarvis/engines')
  const [busy, setBusy] = useState(false)
  if (!s) return <div className="jv-empty">Loading…</div>
  const set = (k) => (e) => setS({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const save = async () => {
    setBusy(true)
    try {
      const { last_digest, voice, ...body } = s // eslint-disable-line no-unused-vars
      setS(
        await api('/api/jarvis/settings', {
          method: 'PUT',
          json: { ...body, tz_offset_min: Number(body.tz_offset_min) },
        }),
      )
      onPolicy?.(body.policy)
      toast.ok('JARVIS settings saved')
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="jv-panel">
      <div className="jv-ph">
        <Settings2 size={15} className="jv-dim" />
        <h3>Settings</h3>
      </div>
      <div className="jv-form">
        <label className="f">
          Assistant name
          <input value={s.persona} onChange={set('persona')} maxLength={40} />
        </label>
        <label className="f">
          Engine policy
          <select value={s.policy} onChange={set('policy')}>
            <option value="cloud_first">Cloud first — fastest, best answers; local engine as backup (default)</option>
            <option value="local_first">Local first — private, slower on small PCs (OpenJarvis style)</option>
            <option value="local_only">Local only — never use the cloud</option>
            <option value="cloud_only">Cloud only</option>
            <option value="redacted">Cloud first, with passwords and keys removed</option>
          </select>
        </label>
        <label className="f">
          Local model
          <select value={s.local_model} onChange={set('local_model')}>
            <option value="">first installed model</option>
            {(eng?.local.models || []).map((m) => (
              <option key={m.name}>{m.name}</option>
            ))}
          </select>
        </label>
        <label className="jv-row jv-small">
          <input type="checkbox" checked={s.learn_routing} onChange={set('learn_routing')} style={{ width: 'auto' }} />{' '}
          Learn routing from my 👍/👎
        </label>
        <label className="jv-row jv-small">
          <input type="checkbox" checked={s.smart_routing} onChange={set('smart_routing')} style={{ width: 'auto' }} />{' '}
          Smart routing — send complex tasks (plans, analysis, code, long requests) to the stronger cloud model when one
          is configured
        </label>
        <div className="jv-row">
          <label className="f" style={{ flex: 1 }}>
            City (weather)
            <input value={s.location} onChange={set('location')} placeholder="Pune" />
          </label>
          <label className="f" style={{ flex: 1 }}>
            News topic for the briefing
            <input value={s.news_topic} onChange={set('news_topic')} placeholder="technology" />
          </label>
        </div>
        <div className="jv-row">
          <label className="jv-row jv-small" style={{ flex: 1 }}>
            <input
              type="checkbox"
              checked={s.digest_enabled}
              onChange={set('digest_enabled')}
              style={{ width: 'auto' }}
            />{' '}
            Daily briefing as a notification
          </label>
          <label className="f" style={{ flex: 1 }}>
            at (local time)
            <input type="time" value={s.digest_time} onChange={set('digest_time')} />
          </label>
          <label className="f" style={{ flex: 1 }}>
            UTC offset (minutes)
            <input type="number" value={s.tz_offset_min} onChange={set('tz_offset_min')} />
          </label>
        </div>
        <button
          className="jv-btn sm ghost"
          style={{ justifySelf: 'start' }}
          onClick={() => setS({ ...s, tz_offset_min: -new Date().getTimezoneOffset() })}
        >
          Use this browser’s time zone ({-new Date().getTimezoneOffset()} min)
        </button>
        <button className="jv-btn primary" onClick={save} disabled={busy} style={{ justifySelf: 'start' }}>
          {busy ? <Loader2 size={14} className="spin" /> : null} Save
        </button>
      </div>
      <ComputerControlCard />
    </section>
  )
}

function ComputerControlCard() {
  const [pc, reload] = useLoad('/api/jarvis/computer/status')
  if (!pc) return null
  return (
    <div className="jv-panel" style={{ marginTop: 16 }}>
      <div className="jv-ph">
        <Monitor size={15} className="jv-dim" />
        <h3>Computer control</h3>
        <span className="sp" />
        <b className={pc.enabled ? 'jv-pc-on' : 'jv-pc-off'}>{pc.enabled ? 'ON' : 'OFF'}</b>
        <button className="jv-btn sm ghost" onClick={reload} aria-label="Refresh status">
          <RefreshCw size={13} />
        </button>
      </div>
      {pc.enabled ? (
        <div className="jv-small">
          JARVIS may open allow-listed apps ({pc.apps.join(', ')}), list and search{' '}
          {Object.values(pc.folders).join(', ') || 'your folders'}, and tidy Downloads into sub-folders after you
          confirm (with undo; nothing is ever deleted). Try “organize my downloads” or “find invoice on my computer”.
        </div>
      ) : (
        <div className="jv-small">
          {pc.reason} When it's on, JARVIS can open apps, list and search Downloads, Documents and Desktop, and tidy
          Downloads after you confirm. It never deletes files or runs commands.
        </div>
      )}
    </div>
  )
}

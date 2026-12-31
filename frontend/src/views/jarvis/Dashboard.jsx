// The JARVIS dashboard: the whole assistant on one holographic screen. Every number is measured, every button does the
// real thing through the same console as a spoken order, and what can't be measured says so.
import {
  Activity,
  AppWindow,
  AudioLines,
  BarChart3,
  Bot,
  Brain,
  BriefcaseBusiness,
  Camera,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Clock,
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Code2,
  FolderOpen,
  Gauge,
  Globe,
  House,
  LayoutDashboard,
  Loader2,
  LogOut,
  MapPin,
  Maximize2,
  MessageSquareText,
  Mic,
  Minimize2,
  Music,
  OctagonX,
  Play,
  PlayCircle,
  Power,
  Rocket,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Star,
  Sun,
  UserRound,
  Wifi,
  Workflow,
  Wrench,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, logout } from '../../lib/api'
import { BRIDGE, bridgeGet, probeBridge } from '../../lib/pcSource'
import { ArmorHead } from './ArmorHead'
import { useOnline } from './CoreDeck'
import { JarvisEmblem } from './JarvisHead'
import { useMicSignal } from './LiveWave'
import { TaskList } from './TaskList'
import { healthScore } from './deckVoice'
import './dashboard.css'

const KEEP = 40 // readings on the network graph
const STATE = {
  idle: 'Online',
  listening: 'Listening…',
  thinking: 'Thinking…',
  processing: 'Working…',
  executing: 'Working…',
  speaking: 'Speaking…',
  completed: 'Done',
  error: 'Needs attention',
}
const store = (key, value) => {
  try {
    if (value === undefined) return localStorage.getItem(key)
    localStorage.setItem(key, value)
  } catch {
    /* storage unavailable */
  }
  return null
}

/** Bits a second in words; "—" until there are two readings to compare. */
export function speed(bits) {
  if (!Number.isFinite(bits)) return '—'
  return bits >= 1e6 ? `${(bits / 1e6).toFixed(1)} Mbps` : `${Math.round(bits / 1e3)} kbps`
}
export function since(iso, now = Date.now()) {
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000)
  if (!Number.isFinite(s)) return ''
  if (s < 60) return 'Just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  return s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} d ago`
}
/** What is shown on the four rings and the network graph: the server's reading, or this PC's through the bridge. */
export function readings(host, pc) {
  if (pc)
    return {
      cpu: pc.cpu.percent,
      ram: pc.mem.percent,
      disk: pc.system_disk?.percent ?? null,
      gpu: pc.gpu?.util ?? null,
      down: pc.net.rx_kbps == null ? null : pc.net.rx_kbps * 1000,
      up: pc.net.tx_kbps == null ? null : pc.net.tx_kbps * 1000,
    }
  if (!host) return { cpu: null, ram: null, disk: null, gpu: null, down: null, up: null }
  return {
    cpu: host.cpu,
    ram: host.mem.percent,
    disk: host.disk.percent,
    gpu: host.gpu?.util ?? null,
    down: host.down ?? null,
    up: host.up ?? null,
  }
}

/** What happened and what waits for you, the urgent things first. */
export function activityRows(hud, insights) {
  if (!hud) return []
  const rows = []
  if (hud.halt?.on) rows.push({ tone: 'bad', text: 'Emergency stop is on' })
  if (hud.approvals)
    rows.push({
      tone: 'warn',
      text: `${hud.approvals} action${hud.approvals === 1 ? ' is' : 's are'} waiting for your yes`,
      go: 'approvals',
    })
  for (const a of (insights?.alerts || []).slice(0, 1)) rows.push({ tone: 'warn', text: a.title })
  for (const n of (hud.notifications || []).slice(0, 2))
    if (!rows.some((r) => r.text === n.title)) rows.push({ tone: 'info', text: n.title, go: 'notifications' })
  for (const t of hud.activity || [])
    rows.push({ tone: t.engine === 'none' ? 'bad' : 'ok', text: t.query, at: t.created_at })
  return rows.slice(0, 5)
}

const SKY = [
  [/thunder/, CloudLightning],
  [/snow|sleet/, CloudSnow],
  [/rain|drizzle|shower/, CloudRain],
  [/fog|mist/, CloudFog],
  [/partly|mainly/, CloudSun],
  [/clear|sun/, Sun],
]

/** On the online site the server's own load says nothing about your PC: read this PC through the bridge if it runs. */
function useThisPc(hosted) {
  const [pc, setPc] = useState(null)
  useEffect(() => {
    if (!hosted) return undefined
    let off = false
    let found = false
    const read = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        found = found || Boolean(await probeBridge())
        const v = found ? await bridgeGet('/bridge/pc/live', 6000) : null
        if (!off) setPc(v)
      } catch {
        found = false
        if (!off) setPc(null)
      }
    }
    void read()
    const id = setInterval(read, 5000)
    return () => {
      off = true
      clearInterval(id)
    }
  }, [hosted])
  return pc
}

function Panel({ title, icon: Icon, right, area, children, className = '' }) {
  return (
    <section className={`jd-panel ${className}`} style={{ gridArea: area }} aria-label={title}>
      <header>
        <Icon size={17} aria-hidden="true" />
        <h3>{title}</h3>
        {right && <span className="right">{right}</span>}
      </header>
      {children}
    </section>
  )
}

function Ring({ label, value, tone, big, title }) {
  const C = 2 * Math.PI * 42
  const known = Number.isFinite(value)
  const v = known ? Math.max(0, Math.min(100, value)) : 0
  return (
    <div
      className={`jd-ring ${tone} ${known && v >= 90 && !big ? 'hot' : ''}`}
      title={title}
      {...(known
        ? { role: 'meter', 'aria-valuenow': Math.round(v), 'aria-valuemin': 0, 'aria-valuemax': 100 }
        : { role: 'img' })}
      aria-label={known ? label : `${label}: not measured`}
    >
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="42" className="tr" />
        <circle
          cx="50"
          cy="50"
          r="42"
          className="vl"
          strokeDasharray={`${(v / 100) * C} ${C}`}
          transform="rotate(-90 50 50)"
        />
      </svg>
      <b>{known ? `${Math.round(v)}%` : '—'}</b>
      {!big && <span>{label}</span>}
    </div>
  )
}

function NetGraph({ points }) {
  const max = Math.max(1, ...points.map((p) => Math.max(p.down, p.up)))
  const line = (key) =>
    points.map((p, i) => `${((i + KEEP - points.length) / (KEEP - 1)) * 300},${66 - (p[key] / max) * 60}`).join(' ')
  const from = ((KEEP - points.length) / (KEEP - 1)) * 300
  return (
    <svg className="jd-graph" viewBox="0 0 300 70" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="jdNet" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1ea7ff" stopOpacity="0.75" />
          <stop offset="1" stopColor="#0a4fc0" stopOpacity="0.05" />
        </linearGradient>
      </defs>
      {points.length > 1 && (
        <>
          <polygon points={`${from},70 ${line('down')} 300,70`} fill="url(#jdNet)" />
          <polyline points={line('down')} className="down" />
          <polyline points={line('up')} className="up" />
        </>
      )}
    </svg>
  )
}

/** Bars of the real sound: your microphone while it listens, JARVIS's voice while it speaks, still otherwise. */
function VoiceBars({ jv, listening }) {
  const ref = useRef(null)
  const { micRef } = useMicSignal(listening)
  const speaking = useRef(false)
  speaking.current = jv.speaking
  useEffect(() => {
    const canvas = ref.current
    const g = canvas?.getContext?.('2d')
    if (!g) return undefined
    const data = new Uint8Array(1024)
    let raf = 0
    const draw = () => {
      raf = requestAnimationFrame(draw)
      const k = window.devicePixelRatio || 1
      const w = (canvas.width = canvas.clientWidth * k)
      const h = (canvas.height = canvas.clientHeight * k)
      const an = speaking.current ? jv.analyser?.() || micRef.current?.an : micRef.current?.an
      if (an) an.getByteTimeDomainData(data)
      const step = 5 * k
      const n = Math.floor(w / step)
      g.fillStyle = '#35b6ff'
      for (let i = 0; i < n; i++) {
        let peak = 0
        if (an) {
          const from = Math.floor((i / n) * data.length)
          for (let j = from; j < from + 8 && j < data.length; j++) peak = Math.max(peak, Math.abs(data[j] - 128) / 128)
        }
        const bar = Math.max(2 * k, Math.min(1, peak * 2.6) * h)
        g.globalAlpha = 0.35 + 0.65 * Math.sin((i / n) * Math.PI)
        g.fillRect(i * step, (h - bar) / 2, 2.4 * k, bar)
      }
    }
    draw()
    return () => cancelAnimationFrame(raf)
  }, [jv, micRef])
  return <canvas ref={ref} className="jd-bars" aria-hidden="true" />
}

const GOOGLE = (
  <svg viewBox="0 0 48 48" aria-hidden="true">
    <path
      fill="#EA4335"
      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
    />
    <path
      fill="#4285F4"
      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
    />
    <path
      fill="#FBBC05"
      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
    />
    <path
      fill="#34A853"
      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
    />
  </svg>
)
const SITES = [
  ['ChatGPT', 'AI chat', 'https://chatgpt.com', <Bot key="i" style={{ color: '#7ee2c4' }} />],
  [
    'YouTube',
    'Media',
    'https://www.youtube.com',
    <span key="i" className="yt">
      <Play fill="currentColor" />
    </span>,
  ],
  ['Google', 'Search', 'https://www.google.com', GOOGLE],
  ['GitHub', 'Code', 'https://github.com', <Code2 key="i" />],
]

export function Dashboard({
  hud,
  error,
  state,
  status,
  jv,
  lastExchange,
  insights,
  clock,
  user,
  tabs,
  pending,
  greeting,
  onYes,
  onNo,
  send,
  listen,
  go,
  openTab,
  onConnect,
  onMic,
  halt,
  acting,
  stopAll,
  held,
  takeControl,
  setView,
  canControl,
}) {
  const hosted = Boolean(hud?.engines.local.hosted)
  const pc = useThisPc(hosted)
  const now = readings(hosted ? pc && hud.host : hud?.host, pc)
  const net = useOnline()
  const [points, setPoints] = useState([])
  useEffect(() => {
    if (now.down == null) return
    setPoints((p) => [...p, { down: now.down, up: now.up }].slice(-KEEP))
  }, [hud, pc]) // eslint-disable-line react-hooks/exhaustive-deps -- one point for each reading

  // like the design, it fills the window; the app's own menu is one press away
  const [cover, setCoverState] = useState(() => store('jarvis.cover') !== 'off')
  const setCover = (on) => {
    setCoverState(on)
    store('jarvis.cover', on ? 'on' : 'off')
  }
  const [full, setFull] = useState(() => Boolean(document.fullscreenElement))
  useEffect(() => {
    const upd = () => setFull(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', upd)
    return () => document.removeEventListener('fullscreenchange', upd)
  }, [])
  const toggleFull = () => {
    if (full) return void document.exitFullscreen?.().catch(() => {})
    setCover(true)
    document.documentElement.requestFullscreen?.().catch(() => {})
  }

  const [weather, setWeather] = useState(null)
  const [me, setMe] = useState(null)
  useEffect(() => {
    const load = () =>
      api('/api/jarvis/weather')
        .then((w) => setWeather(w && 'ok' in w ? w : null))
        .catch(() => {})
    load()
    api('/api/me/profile')
      .then(setMe)
      .catch(() => {})
    const id = setInterval(load, 15 * 60 * 1000)
    return () => clearInterval(id)
  }, [])
  const photo = me?.data?.site?.image || me?.data?.github?.avatar
  const [badPhoto, setBadPhoto] = useState(false)
  const name = user?.name || user?.email?.split('@')[0] || 'Account'

  const [open, setOpen] = useState('') // '' | 'me' | 'tools'
  const menu = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const close = (e) => {
      if (e.type === 'keydown' ? e.key === 'Escape' : open === 'me' && !menu.current?.contains(e.target)) setOpen('')
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])
  const pick = (fn) => () => {
    setOpen('')
    fn()
  }

  const [text, setText] = useState('')
  const [web, setWeb] = useState(false) // the bar searches the web instead of giving JARVIS an order
  const box = useRef(null)
  const submit = (e) => {
    e.preventDefault()
    const q = text.trim()
    if (!q) return
    setText('')
    send(web ? `search the web for ${q}` : q)
  }

  const NAV = [
    ['Home', House, null],
    ['AI Chat', MessageSquareText, () => go('workspace')],
    ['Control', SlidersHorizontal, () => setView('command')],
    ['Projects', BriefcaseBusiness, () => go('projects')],
    ['Analytics', BarChart3, () => go('analytics')],
    ['Settings', Settings, () => openTab('settings')],
  ]
  const SIDE = [
    ['Dashboard', LayoutDashboard, null],
    ['AI Assistant', Bot, () => openTab('console')],
    [
      'Web Search',
      Search,
      () => {
        setWeb(true)
        box.current?.focus()
      },
    ],
    ['Automation', Workflow, () => go('jobs')],
    ['Multimedia', PlayCircle, () => go('creator')],
    ['Files & Docs', FolderOpen, () => go('knowledge')],
    ['Tools', Wrench, () => setOpen('tools')],
    ['Settings', Settings, () => openTab('settings')],
  ]
  const QUICK = [
    ['Open Browser', Globe, () => send('Open browser')],
    ['Play Music', Music, () => send('Play music')],
    ['Take Screenshot', Camera, () => send('Take a screenshot')],
    ['Speak to Me', Mic, listen],
    ['Open VS Code', Code2, () => send('Open VS Code')],
    ['Shutdown PC', Power, () => send('Shut down my computer')],
  ]

  const halted = Boolean(hud?.halt?.on)
  const health = healthScore(hud && pc ? { ...hud, host: { ...hud.host, ...asHost(now) } } : hud, net.online)
  const engine = hud && (hud.engines.cloud.ok ? hud.engines.cloud.model : hud.engines.local.models[0])
  const counts = hud?.tasks.counts || {}
  const working = (counts.running || 0) + (counts.queued || 0)
  const agents = insights?.agents || []
  const active = agents.filter((a) => (a.spark || []).some(Boolean)).length
  const core = [
    engine
      ? [true, 'AI Engine', `Online · ${engine}`]
      : [false, 'AI Engine', hud ? 'Not connected' : 'Checking…', hud && onConnect],
    status.blocked
      ? [false, 'Voice Assistant', 'Microphone blocked', listen]
      : [Boolean(status.handsFree), 'Voice Assistant', status.handsFree ? 'Active' : 'Microphone off', onMic],
    halted
      ? [false, 'All Systems', 'Emergency stop is on']
      : [Boolean(hud) && !error && !health.why.length, 'All Systems', sysWord(hud, error, health.why)],
    [true, 'Agents', agents.length ? `${active} of ${agents.length} used this week` : 'Checking…', () => go('agents')],
    [true, 'Tasks', working ? `${working} running or waiting` : 'None running', () => go('jobs')],
  ]
  const Sky = SKY.find(([rx]) => rx.test((weather?.sky || '').toLowerCase()))?.[1] || Cloud
  const r = lastExchange?.r
  const reply = lastExchange?.error || r?.reply
  const rows = activityRows(hud, insights)

  return (
    <div className={`jd ${cover ? 'cover' : ''} s-${state}`}>
      <header className="jd-top">
        <div className="jd-brand">
          <JarvisEmblem state={state} size={54} />
          <div>
            <h1 aria-label="JARVIS">J.A.R.V.I.S.</h1>
            <p>Just A Rather Very Intelligent System</p>
          </div>
        </div>
        <nav aria-label="JARVIS sections">
          {NAV.map(([label, Icon, run]) => (
            <button key={label} type="button" aria-current={run ? undefined : 'page'} onClick={run || undefined}>
              <Icon size={24} aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>
        <div className="jd-me" ref={menu}>
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={open === 'me'}
            onClick={() => setOpen((o) => (o === 'me' ? '' : 'me'))}
          >
            <span className="pic" aria-hidden="true">
              {photo && !badPhoto ? (
                <img src={photo} alt="" onError={() => setBadPhoto(true)} />
              ) : (
                name[0].toUpperCase()
              )}
            </span>
            <span className="who">
              <b>{name}</b>
              <small>{me?.data?.site?.headline || user?.role_label || 'Your account'}</small>
              <em className={net.online && !error ? '' : 'off'}>
                {!net.online ? 'Offline' : error ? 'Server not reached' : 'Online'}
              </em>
            </span>
            <ChevronDown size={18} aria-hidden="true" />
          </button>
          {open === 'me' && (
            <div className="jd-menu" role="menu">
              <button type="button" role="menuitem" onClick={pick(() => go('profile'))}>
                <UserRound size={16} /> Profile and security
              </button>
              <button type="button" role="menuitem" onClick={pick(toggleFull)}>
                {full ? <Minimize2 size={16} /> : <Maximize2 size={16} />} {full ? 'Leave full screen' : 'Full screen'}
              </button>
              <button type="button" role="menuitem" className="wide" onClick={pick(() => setCover(!cover))}>
                <AppWindow size={16} /> {cover ? 'Show the app menu' : 'Fill the window'}
              </button>
              {[
                ['command', 'Command Center', Gauge],
                ['mainframe', 'Mainframe', Activity],
                ['core', 'AI Core', Brain],
              ].map(([id, label, Icon]) => (
                <button key={id} type="button" role="menuitem" onClick={pick(() => setView(id))}>
                  <Icon size={16} /> {label} view
                </button>
              ))}
              <button type="button" role="menuitem" className="bad" onClick={pick(() => void logout())}>
                <LogOut size={16} /> Log out
              </button>
            </div>
          )}
        </div>
      </header>

      <div className="jd-grid">
        <nav className="jd-side" aria-label="JARVIS menu">
          {SIDE.map(([label, Icon, run]) => (
            <button
              key={label}
              type="button"
              title={label}
              aria-current={run ? undefined : 'page'}
              onClick={run || undefined}
            >
              <Icon size={20} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
          <button type="button" title="Home of the app" onClick={() => go('home')}>
            <AppWindow size={20} aria-hidden="true" />
            <span>All apps</span>
          </button>
          <button type="button" title="Log out" className="bad" onClick={() => void logout()}>
            <Power size={20} aria-hidden="true" />
            <span>Logout</span>
          </button>
        </nav>

        <div className="jd-col left">
          <Panel title="System status" icon={Activity} area="sys">
            <div className="jd-rings">
              <Ring label="CPU" value={now.cpu} tone="cyan" />
              <Ring label="RAM" value={now.ram} tone="green" />
              <Ring label="DISK" value={now.disk} tone="violet" />
              <Ring
                label="GPU"
                value={now.gpu}
                tone="gold"
                title={
                  now.gpu == null ? 'This PC has not reported its graphics load yet' : 'Measured about once a minute'
                }
              />
            </div>
            {hosted && !pc && (
              <p className="jd-note">
                This is the online site: it can read your PC when the PC bridge ({BRIDGE.slice(7)}) runs here.
              </p>
            )}
          </Panel>

          <Panel title="Network monitor" icon={Wifi} area="net">
            <p className="jd-net">
              <span className="down">
                ↓ <b>{speed(now.down)}</b>
                <span className="sr-only"> download</span>
              </span>
              <span className="up">
                ↑ <b>{speed(now.up)}</b>
                <span className="sr-only"> upload</span>
              </span>
            </p>
            <NetGraph points={points} />
          </Panel>

          <Panel title="Quick actions" icon={Rocket} area="quick">
            <div className="jd-quick">
              {QUICK.map(([label, Icon, run]) => (
                <button key={label} type="button" onClick={run} disabled={Boolean(held)}>
                  <Icon size={24} aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>
          </Panel>

          <Panel title="AI voice assistant" icon={AudioLines} area="voice">
            <div className="jd-voice">
              <button
                type="button"
                className={status.listening ? 'on' : ''}
                onClick={status.handsFree && !status.blocked ? listen : onMic}
                aria-label="Talk to JARVIS"
              >
                <Mic size={32} aria-hidden="true" />
              </button>
              <div>
                <b aria-live="polite">{status.blocked ? 'Microphone blocked' : voiceWord(state, status)}</b>
                <VoiceBars jv={jv} listening={Boolean(status.listening)} />
                <small>
                  {status.interim ||
                    status.blocked ||
                    (!status.handsFree
                      ? 'Press the microphone to start'
                      : status.wakeNeeded
                        ? `Say “${status.wakeWord || 'Hey Jarvis'}” to start`
                        : 'Just speak: no wake word needed')}
                </small>
              </div>
            </div>
          </Panel>
        </div>

        <section className="jd-center" aria-label="JARVIS">
          <ArmorHead state={state} onClick={listen} label="Talk to JARVIS" />
          <div className="jd-talk" aria-live="polite">
            {held ? (
              <div className="jd-ask">
                <p>You have control. JARVIS waits.</p>
                <button type="button" className="yes" onClick={() => takeControl(false)}>
                  Give back control
                </button>
              </div>
            ) : pending ? (
              <div className="jd-ask">
                <p>{/\?$/.test(pending.label) ? pending.label : `${pending.label}?`}</p>
                <button type="button" className="yes" onClick={onYes}>
                  Yes
                </button>
                <button type="button" onClick={onNo}>
                  No
                </button>
              </div>
            ) : null}
            {lastExchange ? (
              <div className="jd-reply">
                {lastExchange.q && <small>“{lastExchange.q}”</small>}
                <p className={lastExchange.error ? 'bad' : ''}>{r?.tasks ? reply.split('\n')[0] : reply}</p>
                {r?.tasks && <TaskList tasks={r.tasks} />}
                {r?.files?.length > 0 && (
                  <ul>
                    {r.files.slice(0, 5).map((f, i) => (
                      <li key={i}>
                        <span>{f.name}</span> <em>{f.meta}</em>
                      </li>
                    ))}
                  </ul>
                )}
                <button type="button" className="jd-link" onClick={() => openTab('console')}>
                  Open the whole conversation
                </button>
              </div>
            ) : (
              !pending && (
                <>
                  <h2>Hello, I’m J.A.R.V.I.S.</h2>
                  <p>Your Personal AI Assistant</p>
                  {greeting && !greeting.short ? (
                    <div className="jd-reply">
                      <p>{greeting.text}</p>
                    </div>
                  ) : (
                    <p className="how">How can I help you today?</p>
                  )}
                </>
              )
            )}
          </div>
          <form className="jd-search" onSubmit={submit} role="search">
            <button
              type="button"
              className={web ? 'web' : ''}
              aria-pressed={web}
              onClick={() => setWeb((w) => !w)}
              title={web ? 'Searching the web. Press to give JARVIS orders again.' : 'Press to search only the web'}
            >
              {web ? <Globe size={20} aria-hidden="true" /> : <Search size={20} aria-hidden="true" />}
              <span className="sr-only">Search only the web</span>
            </button>
            <input
              ref={box}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={web ? 'Search the web…' : 'Search anything, or tell me what to do…'}
              aria-label={web ? 'Search the web' : 'Ask or tell JARVIS'}
            />
            <button type="submit" className="go" disabled={!text.trim()}>
              {status.busy ? (
                <Loader2 size={18} className="jv-spin" aria-hidden="true" />
              ) : (
                <Rocket size={18} aria-hidden="true" />
              )}
              {web ? 'Search' : 'Go'}
            </button>
          </form>
        </section>

        <div className="jd-col right">
          <section className="jd-panel jd-time" style={{ gridArea: 'time' }} aria-label="Time and weather">
            <div>
              <b>{clock.toLocaleTimeString('en-GB')}</b>
              <span>
                {clock.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
              </span>
            </div>
            {weather?.ok ? (
              <button
                type="button"
                onClick={() => send('Weather')}
                title={`Humidity ${weather.humidity}%. ${weather.credit}`}
              >
                <Sky size={50} className="sky" aria-hidden="true" />
                <span>
                  <b>{weather.temp}°C</b>
                  <span>{weather.sky}</span>
                  <small>
                    <MapPin size={13} aria-hidden="true" /> {weather.place}
                  </small>
                </span>
              </button>
            ) : (
              <button type="button" onClick={() => openTab('settings')}>
                <Cloud size={34} aria-hidden="true" />
                <small>{weather ? weather.reason : 'Getting the weather…'}</small>
              </button>
            )}
          </section>

          <Panel
            title="Recent activities"
            icon={Clock}
            area="act"
            right={
              <button type="button" className="jd-link" onClick={() => openTab('engines')}>
                View all →
              </button>
            }
          >
            <ul className="jd-acts">
              {rows.map((x, i) => (
                <li key={i} className={x.tone}>
                  {x.go ? (
                    <button type="button" onClick={() => go(x.go)}>
                      {x.text}
                    </button>
                  ) : (
                    <span>{x.text}</span>
                  )}
                  {x.at && <time>{since(x.at)}</time>}
                </li>
              ))}
              {!rows.length && <li className="ok">{hud ? 'Nothing yet. Ask me something.' : error || 'Loading…'}</li>}
            </ul>
          </Panel>

          <Panel
            title="Popular tools"
            icon={Star}
            area="tools"
            className="stars"
            right={
              <button type="button" className="jd-link" onClick={() => setOpen('tools')}>
                View all →
              </button>
            }
          >
            <div className="jd-sites">
              {SITES.map(([label, what, url, icon]) => (
                <a key={label} href={url} target="_blank" rel="noreferrer">
                  {icon}
                  <b>{label}</b>
                  <small>{what}</small>
                </a>
              ))}
            </div>
          </Panel>

          <Panel title="JARVIS core" icon={Brain} area="core">
            <div className="jd-core">
              <ul>
                {core.map(([ok, label, value, run]) => (
                  <li key={label} className={ok ? 'ok' : 'warn'}>
                    {ok ? <CircleCheck size={17} aria-hidden="true" /> : <CircleAlert size={17} aria-hidden="true" />}
                    {run ? (
                      <button type="button" onClick={run}>
                        {label}: {value}
                      </button>
                    ) : (
                      <span>
                        {label}: {value}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              <Ring
                big
                label="Health"
                value={health.score}
                tone={health.score == null || health.score >= 85 ? 'green' : health.score >= 60 ? 'gold' : 'red'}
                title={health.why.length ? `Lowered by: ${health.why.join(', ')}` : 'Nothing measured is overloaded'}
              />
            </div>
            <div className="jd-stops">
              <button type="button" onClick={stopAll} title="Stop speaking, listening and the current request">
                <X size={15} aria-hidden="true" /> Stop JARVIS
              </button>
              {canControl && hud && (
                <button
                  type="button"
                  className={halted ? 'resume' : 'bad'}
                  disabled={acting === 'halt'}
                  onClick={() => halt(!halted)}
                >
                  {halted ? <Play size={15} aria-hidden="true" /> : <OctagonX size={15} aria-hidden="true" />}
                  {halted ? 'Resume operations' : 'Emergency stop'}
                </button>
              )}
            </div>
          </Panel>
        </div>
      </div>

      <footer className="jd-foot">
        {STATE[state] || state} · every value on this page is measured
        {error && <b role="alert"> · Server not reached: {error}</b>}
      </footer>

      {open === 'tools' && (
        <div className="jd-over" onClick={(e) => e.target === e.currentTarget && setOpen('')}>
          <section role="dialog" aria-modal="true" aria-label="All JARVIS tools">
            <header>
              <Sparkles size={18} aria-hidden="true" />
              <h3>All JARVIS tools</h3>
              <button type="button" aria-label="Close" autoFocus onClick={() => setOpen('')}>
                <X size={18} />
              </button>
            </header>
            <div>
              {tabs
                .filter(([id]) => id !== 'hud')
                .map(([id, label, Icon, , , about]) => (
                  <button key={id} type="button" onClick={() => openTab(id)}>
                    <Icon size={20} aria-hidden="true" />
                    <span>
                      <b>{label}</b>
                      <small>{about}</small>
                    </span>
                  </button>
                ))}
            </div>
          </section>
        </div>
      )}
    </div>
  )
}

const asHost = (v) => ({ cpu: v.cpu, mem: { percent: v.ram }, disk: { percent: v.disk ?? 0 }, battery: null })
function sysWord(hud, error, why) {
  if (error) return 'Server not reached'
  if (!hud) return 'Checking…'
  return why.length ? why[0] : 'Operational'
}
function voiceWord(state, status) {
  if (['idle', 'completed', 'listening'].includes(state)) return status.listening ? 'Listening…' : 'Ready'
  return STATE[state] || 'Ready'
}

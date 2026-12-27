// ULTRON main dashboard, laid out like the owner's ULTRON AI concept: header with live clock, section menu, system
// status rings, the robot hero with a listening bar, ULTRON chat, quick actions, tools, automation control, projects,
// quick info and features. Every number is measured and every button does something real (or opens the page that does).
// ULTRON listens all the time on this page (open mic, wake word or tap to talk, the same setting as the Command deck),
// answers aloud and runs several orders at once through the task queue (ultronTasks.js).
import {
  ArrowRight,
  Bell,
  Bot,
  CheckCircle2,
  CircleDashed,
  Clapperboard,
  Crown,
  Gauge,
  Globe,
  Home,
  Info,
  Laptop,
  ListChecks,
  LayoutGrid,
  Lock,
  MessageCircle,
  MessageSquare,
  MessagesSquare,
  Mic,
  MicOff,
  Monitor,
  Rocket,
  Search,
  Send,
  Settings,
  Square,
  Share2,
  Sparkle,
  Sparkles,
  Star,
  Trophy,
  Wand2,
  Wifi,
  WifiOff,
  XCircle,
  Workflow,
  Youtube,
  Zap,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, currentUser } from '../../lib/api'
import { toast } from '../../lib/toast'
import { useVoiceCommand } from '../../lib/useVoiceCommand'
import './dashboard.css'
import { SystemRings } from './SystemRings'
import { sfx } from './ultronSfx'
import { useUltronTalk, useUltronVoice } from './ultronTalk'
import { MAX_AT_ONCE, useUltronTasks } from './ultronTasks'

// section menu: [label, icon, where] — ULTRON's own views switch tabs, others open pages
const VIEWS = ['dashboard', 'deck', 'automation', 'core']
const MENU = [
  ['Home', Home, 'dashboard'],
  ['Voice Control', Mic, 'deck'],
  ['Automation', Workflow, 'automation'],
  ['PC Control', Monitor, 'jiwa'],
  ['Apps & Tools', LayoutGrid, 'integrations'],
  ['Social Media', Share2, 'social'],
  ['Multimedia', Clapperboard, 'creator'],
  ['Productivity', CheckCircle2, 'tasks'],
  ['AI Assistant', MessageSquare, 'workspace'],
  ['Web & Search', Globe, 'agents'],
  ['Settings', Settings, 'settings'],
  ['About', Info, 'help'],
]
// launchers: open the real service in a new tab
const TOOLS = [
  ['YouTube', Youtube, '#ff0033', 'https://www.youtube.com/'],
  ['Google', Search, '#4285f4', 'https://www.google.com/'],
  ['WhatsApp', MessageCircle, '#25d366', 'https://web.whatsapp.com/'],
  ['Discord', MessagesSquare, '#5865f2', 'https://discord.com/app'],
  ['ChatGPT', Bot, '#10a37f', 'https://chatgpt.com/'],
  ['Claude', Sparkle, '#d97757', 'https://claude.ai/'],
  ['Gemini', Sparkles, '#8ab4f8', 'https://gemini.google.com/'],
  ['Copilot', Wand2, '#c084fc', 'https://copilot.microsoft.com/'],
]
// how ULTRON hears you; shared with the Command deck (localStorage ultron.listen)
const LISTEN = [
  ['always', 'Always on', 'Just talk: every phrase is an order'],
  ['wake', 'Hey ULTRON', 'Only phrases that start with “Hey ULTRON”'],
  ['push', 'Tap to talk', 'Only when you tap the mic'],
]
const LISTEN_KEY = 'ultron.listen'
const TASK_LABEL = { queued: 'Waiting', running: 'Working', done: 'Done', attention: 'Needs you', failed: 'Not done' }
const FEATURES = [
  ['Complete PC control', 'jiwa'],
  ['Advanced AI chatbot', 'workspace'],
  ['Auto social media', 'social'],
  ['Smart web search', 'agents'],
  ['Multimedia studio', 'creator'],
  ['And much more…', 'core'],
]

export function clockParts(d) {
  return {
    time: d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    date: d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
  }
}

function useClock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(t)
  }, [])
  return clockParts(now)
}

/**
 * `here` is the ULTRON view this dashboard sits in ('dashboard' or 'automation'); a link to that view calls `onHere`
 * (AI Automation scrolls to its console). `children` render under the grid, inside the same frame.
 */
export function UltronDashboard({ go, onView, switcher, here = 'dashboard', onHere, onHalt, children }) {
  const clock = useClock()
  const user = currentUser()
  const first = (user?.name || user?.email || 'there').split(/[\s@]/)[0]
  const [health, setHealth] = useState(null)
  const [online, setOnline] = useState(null)
  const [version, setVersion] = useState('')
  const [hub, setHub] = useState(null)
  const [projects, setProjects] = useState(null)
  const [flows, setFlows] = useState(null)
  const [stats, setStats] = useState(null)
  const [busyStop, setBusyStop] = useState(false)

  const loadHealth = useCallback(
    () =>
      api('/api/control/health')
        .then(setHealth)
        .catch(() => {}),
    [],
  )
  const loadHub = useCallback(
    () =>
      api('/api/ultron/automation')
        .then(setHub)
        .catch(() => {}),
    [],
  )
  useEffect(() => {
    api('/health')
      .then((h) => {
        setOnline(true)
        setVersion(h.version || '')
      })
      .catch(() => setOnline(false))
    loadHealth()
    loadHub()
    api('/api/autopilot/projects')
      .then(setProjects)
      .catch(() => setProjects([]))
    api('/api/workflows')
      .then(setFlows)
      .catch(() => setFlows([]))
    api('/api/jobs-stats')
      .then(setStats)
      .catch(() => {})
    const t = setInterval(() => !document.hidden && loadHealth(), 15000)
    return () => clearInterval(t)
  }, [loadHealth, loadHub])

  // ULTRON's voice and conversation engine (the same one as the Command deck)
  const { jv } = useUltronVoice()
  const [msgs, setMsgs] = useState([])
  const [draft, setDraft] = useState('')
  const talk = useUltronTalk({ focus: 'assistant', setFocus: () => {}, jv, aloud: true })
  const halted = Boolean(hub?.halted ?? health?.halt?.on)
  const work = useUltronTasks({
    talk,
    jv,
    go,
    halted,
    onReply: (_t, r) => setMsgs((m) => [...m, { who: 'ultron', text: r.reply || '' }]),
  })
  const send = useCallback(
    (text, source = 'text') => {
      const t = text.trim()
      if (!t) return
      setMsgs((m) => [...m, { who: 'you', text: t }])
      setDraft('')
      work.add(t, source)
    },
    [work],
  )

  // listening: open mic by default, so you just talk; never while ULTRON himself is speaking
  const [listenMode, setListenMode] = useState(() => localStorage.getItem(LISTEN_KEY) || 'always')
  const [micOff, setMicOff] = useState(false) // mute the open mic for this visit only
  useEffect(() => localStorage.setItem(LISTEN_KEY, listenMode), [listenMode])
  const sendRef = useRef(send)
  sendRef.current = send
  const voice = useVoiceCommand({
    onCommand: (c) => {
      if (c) sendRef.current(c, 'voice')
      else void jv.speak('Yes, Sir?') // the wake word alone
    },
    wakeWord: listenMode === 'wake' ? 'ultron' : '',
    lang: localStorage.getItem('life.sttLang') || 'en-IN',
    handsFree: listenMode !== 'push' && !micOff,
    paused: jv.speaking, // never obey its own voice coming back through the microphone
    minWords: listenMode === 'always' ? 2 : 1,
    onBargeIn: () => jv.stop(),
    name: 'ultron',
    isUser: jv.isUser, // talking over him interrupts him
    isEcho: jv.isEcho,
  })
  const listen = () => {
    if (!voice.sttSupported) return toast.err('This browser cannot listen. Use Chrome or Edge, or type your order.')
    jv.unlock?.()
    sfx.tick()
    if (listenMode === 'push') return voice.pushing ? voice.stopListening() : voice.listenOnce()
    setMicOff((off) => !off)
  }

  // greet the owner once per visit (shared with the Command deck), as soon as the browser allows sound
  const greeted = useRef(sessionStorage.getItem('ultron.greeted') === '1')
  useEffect(() => {
    if (greeted.current) return undefined
    let greeting = ''
    let live = true
    const say = () => {
      if (greeted.current || !greeting) return
      greeted.current = true
      sessionStorage.setItem('ultron.greeted', '1')
      jv.unlock?.()
      if (localStorage.getItem('ultron.speak') !== 'off') void jv.speak(greeting)
    }
    const opts = { once: true, capture: true }
    api('/api/ultron/boot?check=false')
      .then((b) => {
        if (!live || !b?.greeting) return
        greeting = b.greeting
        if (navigator.userActivation?.hasBeenActive) say()
        else {
          window.addEventListener('pointerdown', say, opts)
          window.addEventListener('keydown', say, opts)
        }
      })
      .catch(() => {})
    return () => {
      live = false
      window.removeEventListener('pointerdown', say, opts)
      window.removeEventListener('keydown', say, opts)
    }
  }, [jv])
  const chatEnd = useRef(null)
  useEffect(() => {
    chatEnd.current?.scrollIntoView?.({ block: 'nearest' })
  }, [msgs, talk.answer])

  const act = (where) => {
    if (!where) return
    if (where === here) onHere?.()
    else if (VIEWS.includes(where)) onView?.(where)
    else go?.(where)
  }
  const lockPc = () => {
    if (!window.confirm('Lock this PC now?')) return
    send('lock the pc', 'button')
  }

  const toggleAutomation = async () => {
    if (!health?.can_control) return toast.err('Only an administrator can stop or resume automation.')
    if (!halted && !window.confirm('Turn automation OFF? Every agent and scheduled job stops until you turn it on.'))
      return
    setBusyStop(true)
    try {
      if (halted) await api('/api/control/resume', { method: 'POST' })
      else
        await api('/api/control/emergency-stop', {
          method: 'POST',
          json: { reason: 'Automation switched off on the ULTRON dashboard' },
        })
      halted ? sfx.engage() : sfx.alarm()
      await Promise.all([loadHub(), loadHealth()])
      onHalt?.()
    } catch (e) {
      toast.err(e.message)
    } finally {
      setBusyStop(false)
    }
  }

  const agent = (id) => hub?.agents?.find((a) => a.id === id)
  const ok = (id) => agent(id)?.state === 'online'
  const workers = (health?.workers || []).filter((w) => w.state !== 'disabled')
  const autoRows = [
    ['Auto reply (WhatsApp)', ok('whatsapp'), agent('whatsapp')?.fix],
    ['Email triage', ok('email'), agent('email')?.fix],
    ['Task scheduler', ok('scheduling'), agent('scheduling')?.detail],
    [
      'System monitor',
      workers.length > 0 && workers.every((w) => w.state === 'running'),
      `${workers.filter((w) => w.state === 'running').length} of ${workers.length} workers running`,
    ],
  ]
  const done = stats?.by_status?.completed || 0
  const failed = stats?.by_status?.failed || 0
  const success = done + failed ? Math.round((done / (done + failed)) * 100) : null
  const readyPct = hub ? Math.round((hub.ready / hub.total) * 100) : 0
  const caps = [
    ['Voice activated', ok('voice')],
    ['Smart automation', ok('scheduling')],
    ['Multi-tasking AI', Boolean(hub?.model)],
    ['Your personal assistant', ok('text')],
  ]
  const state = jv.speaking
    ? 'speaking'
    : talk.busy || work.busy
      ? 'thinking'
      : voice.listening || voice.pushing
        ? 'listening'
        : 'idle'
  const hearing = voice.listening || voice.pushing
  const sayLine =
    state === 'speaking'
      ? 'Speaking… talk over me to interrupt'
      : hearing && voice.interim
        ? `“${voice.interim}”`
        : state === 'thinking'
          ? hearing
            ? 'Working on it… you can give the next order'
            : 'Working on it…'
          : hearing
            ? listenMode === 'wake'
              ? 'Say “Hey ULTRON” and your order'
              : 'Listening… just talk'
            : voice.blocked
              ? 'Allow the microphone to talk to me'
              : micOff
                ? 'Microphone muted. Tap to listen again'
                : 'Tap the mic and speak'
  const pcLine = !work.pc
    ? 'Checking your PC…'
    : work.pc.via === 'relay'
      ? `PC orders go to ${work.pc.name || 'your linked PC'}`
      : work.pc.via === 'bridge'
        ? 'PC orders run on this computer'
        : work.pc.ok
          ? 'PC orders run on this computer'
          : 'PC not connected yet: tap to fix'

  return (
    <div className={`udb udb-${state}`}>
      <header className="udb-head">
        <div className="udb-brand">
          <span className="udb-logo" aria-hidden="true">
            U
          </span>
          <div>
            <h1>
              ULTRON <span>AI</span>
            </h1>
            <small>Ultimate AI Command Center</small>
          </div>
        </div>
        <div className="udb-motto">
          <b>
            I am <span>ULTRON</span> — your personal AI assistant
          </b>
          <small>Always online • Always ready • Always with you</small>
        </div>
        <div className="udb-head-right">
          <span
            className={`udb-ic ${online ? 'ok' : online === false ? 'bad' : ''}`}
            title={online ? 'Server online' : 'Server not reachable'}
          >
            {online === false ? <WifiOff size={18} /> : <Wifi size={18} />}
          </span>
          <button
            className={`udb-ic${hearing ? ' live' : ''}`}
            onClick={listen}
            aria-label={hearing && listenMode !== 'push' ? 'Mute the microphone' : 'Talk to ULTRON'}
          >
            {micOff ? <MicOff size={18} /> : <Mic size={18} />}
          </button>
          <button className="udb-ic" onClick={() => go?.('notifications')} aria-label="Notifications">
            <Bell size={18} />
          </button>
          <div className="udb-clock" aria-live="off">
            <b>{clock.time}</b>
            <small>{clock.date}</small>
          </div>
        </div>
      </header>
      {switcher && <div className="udb-switch">{switcher}</div>}

      <div className="udb-body">
        <aside className="udb-side">
          <nav aria-label="ULTRON sections">
            {MENU.map(([label, Icon, where]) => (
              <button
                key={label}
                className={where === here ? 'on' : ''}
                aria-current={where === here ? 'page' : undefined}
                onClick={() => act(where)}
              >
                <Icon size={17} /> {label}
              </button>
            ))}
          </nav>
          <div className="udb-me">
            <span className="udb-avatar" aria-hidden="true">
              {first.charAt(0).toUpperCase()}
            </span>
            <div>
              <b>{user?.name || first}</b>
              <small>
                <i /> {user?.role ? user.role.replace(/_/g, ' ') : 'Signed in'}
              </small>
            </div>
          </div>
          <div className="udb-pro">
            <Crown size={18} />
            <b>ULTRON {version ? `v${version}` : ''}</b>
            <small>Smarter • Faster • Stronger</small>
          </div>
        </aside>

        <main className="udb-main">
          <section className="udb-card udb-status">
            <h3>
              <CheckCircle2 size={17} className="udb-ok" /> System status
            </h3>
            <SystemRings health={health} />
            {health?.resources?.process_count ? (
              <p className="udb-mini">{health.resources.process_count} processes running</p>
            ) : null}
          </section>

          <section className="udb-hero" aria-label="ULTRON">
            <div className="udb-robot">
              <img src="/images/ultron-hero.webp" alt="ULTRON robot holding a glowing globe" />
              <i className="udb-eyes" aria-hidden="true" />
            </div>
            <div className="udb-title">
              <h2>
                ULTRON <span>AI</span>
              </h2>
              <p>Think • Act • Automate</p>
              <ul>
                {caps.map(([label, yes]) => (
                  <li key={label} className={yes ? 'ok' : 'off'}>
                    {yes ? <CheckCircle2 size={17} /> : <CircleDashed size={17} />} {label}
                  </li>
                ))}
              </ul>
            </div>
            <div className="udb-listen">
              <div className="udb-wave left" aria-hidden="true">
                {Array.from({ length: 14 }, (_, i) => (
                  <i key={i} style={{ '--i': i }} />
                ))}
              </div>
              <button
                className={`udb-mic${micOff ? ' muted' : ''}`}
                onClick={listen}
                aria-label={
                  listenMode === 'push'
                    ? voice.pushing
                      ? 'Stop listening'
                      : 'Speak to ULTRON'
                    : micOff
                      ? 'Unmute the microphone'
                      : 'Mute the microphone'
                }
              >
                {micOff ? <MicOff size={30} /> : <Mic size={30} />}
              </button>
              <div className="udb-wave right" aria-hidden="true">
                {Array.from({ length: 14 }, (_, i) => (
                  <i key={i} style={{ '--i': i }} />
                ))}
              </div>
              <div className="udb-say">
                <b aria-live="polite">{sayLine}</b>
                <small>
                  Say: <button onClick={() => send('status report')}>“Status report”</button> or{' '}
                  <button onClick={() => send('what are my tasks today')}>“What are my tasks today?”</button>
                </small>
              </div>
            </div>
          </section>

          <section className="udb-card udb-tasks" aria-label="Live tasks">
            <h3>
              <ListChecks size={17} className="udb-cyan" /> Live tasks
              <small className="udb-tasks-note">up to {MAX_AT_ONCE} at once</small>
              {work.busy ? (
                <button className="udb-more udb-stopall" onClick={work.stopAll}>
                  <Square size={12} /> Stop all
                </button>
              ) : work.tasks.length ? (
                <button className="udb-more" onClick={work.clear}>
                  Clear
                </button>
              ) : null}
            </h3>
            <div className="udb-tasks-bar">
              <div className="udb-seg" role="radiogroup" aria-label="How ULTRON listens">
                {LISTEN.map(([id, label, hint]) => (
                  <button
                    key={id}
                    role="radio"
                    aria-checked={listenMode === id}
                    className={listenMode === id ? 'on' : ''}
                    title={hint}
                    onClick={() => {
                      setListenMode(id)
                      setMicOff(false)
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {work.pc && !work.pc.ok ? (
                <button className="udb-pc" onClick={() => go?.('jiwa')} title="Open PC Control to connect your PC">
                  <Laptop size={14} /> {pcLine}
                </button>
              ) : (
                <span className={`udb-pc${work.pc?.ok ? ' ok' : ''}`}>
                  <Laptop size={14} /> {pcLine}
                </span>
              )}
            </div>
            {work.tasks.length === 0 ? (
              <p className="udb-mini">
                Give several orders in one go, like <i>“set volume to 40 and open YouTube”</i>, or a new order while one
                is still running. Each one shows here with how it ended.
              </p>
            ) : (
              <ol className="udb-tlist">
                {work.tasks.map((t) => (
                  <li key={t.id} className={`t-${t.state}`}>
                    <span className="udb-tstate">
                      {t.state === 'done' ? (
                        <CheckCircle2 size={15} />
                      ) : t.state === 'failed' ? (
                        <XCircle size={15} />
                      ) : (
                        <CircleDashed size={15} />
                      )}
                      {TASK_LABEL[t.state]}
                    </span>
                    <b title={t.text}>{t.text}</b>
                    {t.reply ? <small title={t.reply}>{t.reply.split('\n')[0]}</small> : null}
                    <em>
                      {t.how === 'pc' ? 'on your PC' : ''}
                      {t.ms != null
                        ? `${t.how === 'pc' ? ' · ' : ''}${t.ms < 1000 ? `${t.ms} ms` : `${(t.ms / 1000).toFixed(1)} s`}`
                        : ''}
                    </em>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section className="udb-card udb-quick">
            <h3>
              <Zap size={17} className="udb-amber" /> Quick actions
              <button className="udb-more" onClick={() => onView?.('deck')}>
                More <ArrowRight size={14} />
              </button>
            </h3>
            <div className="udb-qgrid">
              <button style={{ '--h': '#38bdf8' }} onClick={listen}>
                <Mic size={26} /> Voice command
              </button>
              <button style={{ '--h': '#60a5fa' }} onClick={() => go?.('jiwa')}>
                <Rocket size={26} /> Open apps
              </button>
              <button style={{ '--h': '#f59e0b' }} onClick={lockPc}>
                <Lock size={26} /> Lock PC
              </button>
              <button style={{ '--h': '#22c55e' }} onClick={() => send('status report')}>
                <Gauge size={26} /> Status report
              </button>
              <button style={{ '--h': '#ef4444' }} onClick={() => act('automation')}>
                <Workflow size={26} /> Automations
              </button>
              <button style={{ '--h': '#3b82f6' }} onClick={() => go?.('settings')}>
                <Settings size={26} /> Settings
              </button>
            </div>
          </section>

          <section className="udb-card udb-chat">
            <h3>
              <MessageSquare size={17} className="udb-cyan" /> AI assistant chat
            </h3>
            <div className="udb-msgs">
              <div className="udb-msg ultron">
                <span className="udb-av" aria-hidden="true">
                  <img src="/images/ultron-prime.webp" alt="" />
                </span>
                <p>
                  Hello {first}! 👋
                  <br />I am ULTRON. How can I help you today?
                </p>
              </div>
              {msgs.slice(-8).map((m, i) => (
                <div key={i} className={`udb-msg ${m.who}`}>
                  {m.who === 'ultron' && (
                    <span className="udb-av" aria-hidden="true">
                      <img src="/images/ultron-prime.webp" alt="" />
                    </span>
                  )}
                  <p>{m.text}</p>
                  {m.who === 'you' && (
                    <span className="udb-av you" aria-hidden="true">
                      {first.charAt(0).toUpperCase()}
                    </span>
                  )}
                </div>
              ))}
              {talk.busy && (
                <div className="udb-msg ultron">
                  <span className="udb-av" aria-hidden="true">
                    <img src="/images/ultron-prime.webp" alt="" />
                  </span>
                  <p>{talk.answer?.reply || '…'}</p>
                </div>
              )}
              <span ref={chatEnd} />
            </div>
            <form
              className="udb-input"
              onSubmit={(e) => {
                e.preventDefault()
                send(draft)
              }}
            >
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Type a message…"
                aria-label="Message ULTRON"
                maxLength={2000}
              />
              <button type="submit" aria-label="Send" disabled={!draft.trim()}>
                <Send size={16} />
              </button>
            </form>
          </section>

          <section className="udb-card udb-tools">
            <h3>
              <LayoutGrid size={17} className="udb-cyan" /> Active tools &amp; integrations
              <button className="udb-more" onClick={() => go?.('integrations')}>
                All tools <ArrowRight size={14} />
              </button>
            </h3>
            <div className="udb-tgrid">
              {TOOLS.map(([name, Icon, hue, url]) => (
                <a
                  key={name}
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ '--h': hue }}
                  title={`Open ${name} in a new tab`}
                >
                  <Icon size={26} />
                  {name}
                </a>
              ))}
            </div>
          </section>

          <div className="udb-bottom">
            <section className="udb-card">
              <h3>
                <Settings size={16} className="udb-cyan" /> Automation control
                <button
                  className={`udb-toggle${halted ? '' : ' on'}`}
                  onClick={toggleAutomation}
                  disabled={busyStop || !hub}
                  aria-pressed={!halted}
                  aria-label="Automation on or off"
                >
                  <span>{halted ? 'OFF' : 'ON'}</span>
                  <i />
                </button>
              </h3>
              <ul className="udb-checks">
                {autoRows.map(([label, yes, why]) => (
                  <li key={label} className={yes ? 'ok' : 'off'} title={why || ''}>
                    {yes ? <CheckCircle2 size={16} /> : <CircleDashed size={16} />} {label}
                  </li>
                ))}
              </ul>
              <button className="udb-manage" onClick={() => act('automation')}>
                Manage <ArrowRight size={14} />
              </button>
            </section>

            <section className="udb-card">
              <h3>
                <Star size={16} className="udb-cyan" /> My projects
                <button className="udb-more" onClick={() => go?.('projects')}>
                  View all <ArrowRight size={14} />
                </button>
              </h3>
              {!projects ? (
                <div className="udb-skel" />
              ) : projects.length === 0 ? (
                <p className="udb-mini">
                  No projects yet.{' '}
                  <button className="udb-link" onClick={() => go?.('autopilot')}>
                    Build one
                  </button>
                </p>
              ) : (
                <ul className="udb-list">
                  {projects.slice(0, 5).map((p) => (
                    <li key={p.id}>
                      <span className="udb-pdot" style={{ '--p': `${Math.min(100, p.progress || 0)}%` }} />
                      {p.name}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="udb-card">
              <h3>
                <Gauge size={16} className="udb-cyan" /> Quick info
              </h3>
              <dl className="udb-info">
                <div>
                  <dt>Total projects</dt>
                  <dd className="amber">{projects ? projects.length : '–'}</dd>
                </div>
                <div>
                  <dt>Task success</dt>
                  <dd className="green">{success == null ? '–' : `${success}%`}</dd>
                </div>
                <div>
                  <dt>Automations on</dt>
                  <dd>{flows ? flows.filter((w) => w.enabled).length : '–'}</dd>
                </div>
              </dl>
              <p className="udb-goal">
                <Trophy size={15} /> Agents ready {hub ? `${hub.ready} of ${hub.total}` : ''}
              </p>
              <span className="udb-bar" aria-label={`${readyPct}% of agents ready`}>
                <i style={{ width: `${readyPct}%` }} />
              </span>
            </section>

            <section className="udb-card">
              <h3>
                <Star size={16} className="udb-amber" /> Top features
              </h3>
              <ul className="udb-checks">
                {FEATURES.map(([label, where]) => (
                  <li key={label} className="ok">
                    <CheckCircle2 size={15} />
                    <button className="udb-link" onClick={() => act(where)}>
                      {label}
                    </button>
                  </li>
                ))}
              </ul>
            </section>

            <section className="udb-card udb-banner">
              <span className="udb-logo big" aria-hidden="true">
                U
              </span>
              <b>ULTRON</b>
              <small>Your AI super assistant</small>
            </section>
          </div>
        </main>
      </div>
      {children}
    </div>
  )
}

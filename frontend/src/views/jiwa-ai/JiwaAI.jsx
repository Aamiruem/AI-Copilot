// JIWA (Just Intelligent Workflow Assistant): the personal AI operating system page. JIWA runs on the same engine
// as ULTRON (command router, execution modes, memory, multitasking) with its own identity, and this page gathers
// what the JIWA brief asks for: a verified setup report, voice and chat, the twelve agents, a live task monitor, the
// machine's load, Jiwa desktop control and recent activity. Every status shown here is measured, never assumed.
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  Cpu,
  HardDrive,
  ListChecks,
  Loader2,
  MemoryStick,
  Mic,
  MonitorSmartphone,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Markdown } from '../../components/Markdown'
import { api } from '../../lib/api'
import { jiwaAction, useDeskStatus } from '../../lib/desktopAgents'
import { toast } from '../../lib/toast'
import { bridgeGet } from '../../lib/pcSource'
import { brief, upNext } from '../home/HomeSimple'
import { deskFacts, pageCommand } from '../skydive/skydiveBrain'
import { took } from '../skydive/SkydivePanels'
import { DidYouSay, useCarefulVoice } from '../skydive/useCarefulVoice'
import { turnStatus, useSkydive, useSpeaker } from '../skydive/useSkydive'
import { Result } from '../ultron/UltronDeck'
import { MODES, modeOf } from '../ultron/UltronModes'
import { useUltronVoice } from '../ultron/ultronTalk'
import '../ultron/deck.css'
import { AutomationsPanel } from './JiwaAutomations'
import './jiwa-ai.css'

const ENDPOINT = '/api/jiwa/command'
const LISTEN_KEY = 'jiwa.listen'
const SPEAK_KEY = 'jiwa.speak'
const FOCUS_KEY = 'jiwa.focus'
const ICON = { ok: CheckCircle2, warn: AlertTriangle, fail: XCircle }
// picture (images/home-*.webp), title, what you get, what JIWA is asked
const TALENTS = [
  ['pc', 'Check my PC', 'Find what makes it slow', 'Analyze my PC and tell me what is slowing it down'],
  ['tasks', 'Plan my day', 'Tasks, meetings, focus time', 'Plan my day: tasks, meetings and a learning block'],
  ['workspace', 'Research', 'Today’s AI news with sources', 'Research today’s most important AI news with sources'],
  ['social', 'Write a post', 'Ready for LinkedIn', 'Write a short LinkedIn post about a useful AI skill to learn'],
  ['jarvis', 'Two things at once', 'Opens Chrome and tells the date', 'Open Chrome and tell me today’s date'],
  ['code', 'Build something', 'Architecture and first steps', 'Design a RAG chatbot: architecture and first steps'],
  ['knowledge', 'My documents', 'Ask your own files', 'What do my documents say? Give me a short summary'],
  ['learn', 'Interview practice', 'Python mock question', 'Prepare me for a Python interview with a mock question'],
]
// page names people say ("open the tasks page")
const PAGES = {
  tasks: 'tasks',
  task: 'tasks',
  calendar: 'life',
  automation: 'jobs',
  jobs: 'jobs',
  approvals: 'approvals',
  documents: 'knowledge',
  knowledge: 'knowledge',
  memory: 'memory',
  notifications: 'notifications',
  social: 'social',
  settings: 'settings',
  skydive: 'skydive',
  jarvis: 'jarvis',
  chat: 'workspace',
}
const SAY = { pages: PAGES, modes: MODES }
const short = (id) => (id || '').slice(0, 8)
const seconds = (j) => {
  if (!j.started_at) return null
  const end = j.finished_at ? new Date(j.finished_at) : new Date()
  return Math.max(0, (end - new Date(j.started_at)) / 1000)
}
const duration = (s) =>
  s == null ? '—' : s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)} m ${Math.round(s % 60)} s`
const uptime = (s) => {
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  return d ? `${d} d ${h} h` : `${h} h ${Math.floor((s % 3600) / 60)} m`
}

/** What only the browser can check: microphone, speakers, camera, speech recognition, notifications, internet. */
async function deviceChecks(voice) {
  const rows = []
  const add = (check, ok, detail, fix = '') =>
    rows.push({ check, status: ok ? 'ok' : ok === null ? 'warn' : 'fail', detail, fix: ok ? '' : fix })
  let devices = []
  try {
    devices = (await navigator.mediaDevices?.enumerateDevices?.()) || []
  } catch {
    devices = []
  }
  const count = (kind) => devices.filter((d) => d.kind === kind).length
  const mics = count('audioinput')
  const outs = count('audiooutput')
  const cams = count('videoinput')
  add('Microphone', mics > 0, mics ? `${mics} found` : 'none found', 'Plug in or enable a microphone.')
  add('Speakers', outs > 0 ? true : null, outs ? `${outs} found` : 'not reported by this browser')
  add('Camera', cams > 0 ? true : null, cams ? `${cams} found` : 'none found (optional, for vision)')
  add(
    'Speech recognition',
    voice.sttSupported,
    voice.sttSupported ? 'available in this browser' : 'not supported here',
    'Use Chrome or Edge for voice input.',
  )
  const n = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
  add('Notifications', n === 'granted' ? true : null, n)
  add('Internet (this device)', navigator.onLine, navigator.onLine ? 'online' : 'offline', 'Check your connection.')
  return { title: 'This device · browser', checks: rows }
}

function useFocusJiwa() {
  const [focus, set] = useState(() => modeOf(localStorage.getItem(FOCUS_KEY)).id)
  const setFocus = useCallback((id) => {
    const next = modeOf(id).id
    localStorage.setItem(FOCUS_KEY, next)
    set(next)
  }, [])
  return [focus, setFocus]
}

export function JiwaAI({ go }) {
  const [boot, setBoot] = useState(null)
  const [device, setDevice] = useState(null)
  const [checking, setChecking] = useState(false)
  const [rawAgents, setAgents] = useState(null)
  const [summary, setSummary] = useState(null)
  const [focus, setFocus] = useFocusJiwa()
  const [speakOn, setSpeakOn] = useState(() => localStorage.getItem(SPEAK_KEY) !== 'off')
  // Listening is never on by itself: "Hey JIWA" and the open microphone are switched on by the user here.
  const [listen, setListen] = useState(() => localStorage.getItem(LISTEN_KEY) || 'push')
  const [text, setText] = useState('')
  const [hud, setHud] = useState('COGNITION')
  const [refreshTick, setRefreshTick] = useState(0)
  const { jv, prefs, setVoice } = useUltronVoice()
  const speaker = useSpeaker(jv)
  const desk = useDeskStatus(8000)
  const listRef = useRef(null)
  const handleRef = useRef(null)
  const forgetRef = useRef(null)

  useEffect(() => localStorage.setItem(SPEAK_KEY, speakOn ? 'on' : 'off'), [speakOn])
  useEffect(() => localStorage.setItem(LISTEN_KEY, listen), [listen])

  // what the page really reaches (this PC, or your linked PC) corrects what a cloud server can see
  const pc = useMemo(() => deskFacts(desk.status), [desk.status])
  const agents = useMemo(() => withPc(rawAgents, pc), [rawAgents, pc])

  const { turns, run, stop, note, clear, active } = useSkydive({
    endpoint: ENDPOINT,
    focus,
    setFocus,
    speaker,
    aloud: speakOn,
    halted: rawAgents?.halted,
    go,
    onDone: useCallback((r) => {
      if (r.hud) setHud(r.hud)
      setRefreshTick((t) => t + 1)
    }, []),
  })

  /** Commands for the page itself ("louder", "stop", "open the tasks page"): done here at once. */
  const doPage = (c, q) => {
    const reply = (line) => {
      note(q, line)
      if (speakOn) void speaker.say(line)
      return true
    }
    switch (c.do) {
      case 'hush':
      case 'stopAll':
        stop()
        speaker.hush()
        if (active && pc?.jiwaOk) void jiwaAction('stop').catch(() => {})
        return true
      case 'louder':
        setVoice({ volume: Math.min(100, prefs.volume + 20), ...(prefs.volume >= 100 && { boost: 'ultra' }) })
        return reply('Louder now.')
      case 'quieter':
        setVoice({ volume: Math.max(20, prefs.volume - 20) })
        return reply('Softer now.')
      case 'volume':
        setVoice({ volume: Math.max(10, c.value) })
        return reply(`My volume is ${Math.max(10, c.value)}.`)
      case 'voiceOff':
        speaker.hush()
        setSpeakOn(false)
        note(q, 'Voice is off.')
        return true
      case 'voiceOn':
        setSpeakOn(true)
        note(q, 'Voice is on.')
        void speaker.say('Voice is on.')
        return true
      case 'clear':
        clear()
        return true
      case 'listen':
        setListen(c.value)
        return reply(c.value === 'push' ? 'The mic is off.' : 'I am always listening now.')
      case 'mode':
        setFocus(c.value)
        return reply(`${c.label} mode.`)
      case 'page':
        go(c.value)
        return true
      default:
        return false
    }
  }
  const handle = (raw, source = 'text') => {
    const q = String(raw || '')
      .replace(/^\s*(?:(?:hey|hi|ok|okay)\s+)?jiwa\s*[,:!]\s*/i, '')
      .trim()
    if (!q) return
    forgetRef.current?.()
    const c = pageCommand(q, SAY)
    if (!c || !doPage(c, q)) void run(q, source)
  }
  handleRef.current = handle

  const { voice, check, act, dismiss, ignored, forget } = useCarefulVoice({
    wake: 'jiwa',
    listen,
    lang: localStorage.getItem('life.sttLang') || 'en-IN',
    env: SAY,
    jv,
    speaker,
    aloud: speakOn,
    onCommand: (q) => handleRef.current?.(q, 'voice'),
  })
  forgetRef.current = forget

  const checkAll = useCallback(async () => {
    setChecking(true)
    try {
      const [b, d] = await Promise.all([api('/api/jiwa/boot?check=true'), deviceChecks(voice)])
      setBoot(b)
      setDevice(d)
    } catch (e) {
      toast.err(e.message)
    } finally {
      setChecking(false)
    }
  }, [voice])

  useEffect(() => {
    api('/api/jiwa/boot?check=false')
      .then((b) => setBoot((old) => old || b))
      .catch(() => {})
    api('/api/jiwa/agents')
      .then(setAgents)
      .catch(() => {})
    // the full check starts many programs to read their versions: after the page is up, so it opens fast
    const id = setTimeout(() => void checkAll(), 3000)
    return () => clearTimeout(id)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    api('/api/home/summary')
      .then(setSummary)
      .catch(() => {})
  }, [refreshTick])

  // Greet once per visit, as soon as the browser allows sound (after the first click or key press).
  const greeted = useRef(sessionStorage.getItem('jiwa.greeted') === '1')
  // the server's greeting also reports the setup check ("I verified 31 systems…"); people only hear and see the hello
  const greeting = friendlyGreeting(boot?.greeting)
  useEffect(() => {
    if (!greeting || greeted.current || !speakOn) return undefined
    const say = () => {
      if (greeted.current) return
      greeted.current = true
      sessionStorage.setItem('jiwa.greeted', '1')
      jv.unlock()
      void speaker.say(greeting)
    }
    if (navigator.userActivation?.hasBeenActive) {
      say()
      return undefined
    }
    const opts = { once: true, capture: true }
    window.addEventListener('pointerdown', say, opts)
    window.addEventListener('keydown', say, opts)
    return () => {
      window.removeEventListener('pointerdown', say, opts)
      window.removeEventListener('keydown', say, opts)
    }
  }, [greeting, jv, speaker, speakOn])

  useEffect(() => {
    listRef.current?.scrollTo({ top: 0, behavior: 'smooth' }) // newest first, right under the input
  }, [turns.length])

  const submit = (e) => {
    e?.preventDefault()
    if (!text.trim()) return
    jv.unlock()
    handle(text)
    setText('')
  }

  const hearing = voice.listening || voice.pushing
  const state = active ? 'thinking' : jv.speaking ? 'speaking' : hearing ? 'listening' : 'idle'
  const report = boot?.report
  const sections = report ? [device, ...report.sections].filter(Boolean) : []
  const all = sections.flatMap((s) => s.checks)
  const tally = (st) => all.filter((c) => c.status === st).length
  const line =
    voice.interim ||
    (state === 'thinking'
      ? `Working on ${active} request${active === 1 ? '' : 's'}. You can give me the next one.`
      : state === 'speaking'
        ? 'Speaking'
        : listen === 'wake'
          ? 'Say “Hey JIWA” and your request'
          : listen === 'always'
            ? 'Listening. Just speak.'
            : voice.pushing
              ? 'Listening…'
              : 'Type, or press the mic and speak')

  return (
    <div className="jx">
      <header className="jx-hero">
        <picture className="jx-hero-art" aria-hidden="true">
          <source media="(max-width: 700px)" srcSet="/images/jiwa-core-800.webp" />
          <img src="/images/jiwa-core.webp" width={1600} height={914} alt="" decoding="async" />
        </picture>
        <div className="jx-hero-text">
          <p className="jx-eyebrow">Personal AI operating system</p>
          <h1>JIWA</h1>
          <p className="jx-greet">{greeting || 'Starting JIWA…'}</p>
          {brief(summary) && <p className="jx-brief">{brief(summary)}</p>}
          <div className="jx-chips">
            <Chip tone={agents ? (agents.model ? 'ok' : 'fail') : 'wait'}>
              {agents ? (agents.model ? 'AI online' : 'AI not connected') : 'Starting…'}
            </Chip>
            <Chip tone={pc ? (pc.jiwaOk ? 'ok' : 'warn') : desk.status ? 'warn' : 'wait'}>
              {pc
                ? pc.jiwaOk
                  ? 'PC connected'
                  : 'PC connected, Jiwa app closed'
                : desk.status
                  ? 'PC not connected'
                  : 'Looking for your PC…'}
            </Chip>
            <Chip tone={agents ? (agents.ready === agents.total ? 'ok' : 'warn') : 'wait'}>
              {agents ? `${agents.ready} of ${agents.total} agents ready` : 'Agents…'}
            </Chip>
            {report && tally('fail') > 0 && <Chip tone="fail">{tally('fail')} need attention</Chip>}
            {agents?.halted && <Chip tone="fail">Emergency stop on</Chip>}
          </div>
        </div>
      </header>

      <DidYouSay {...{ check, act, dismiss }} cls={{ box: 'jx-ask', row: 'jx-row', button: 'jx-btn' }} />

      <div className="jx-grid">
        <section className="jx-panel jx-chat" aria-label="Talk to JIWA">
          <div className="jx-chat-head">
            <Core state={state} />
            <div className="jx-chat-title">
              <h2>What should I do?</h2>
              <p aria-live="polite">{line}</p>
            </div>
            <div className="jx-chat-tools">
              <select value={listen} onChange={(e) => setListen(e.target.value)} aria-label="How JIWA listens">
                <option value="push">Push to talk</option>
                <option value="wake">“Hey JIWA”</option>
                <option value="always">Always listening</option>
              </select>
              <button
                type="button"
                className="jx-icon"
                onClick={() => {
                  if (speakOn) speaker.hush()
                  setSpeakOn(!speakOn)
                }}
                aria-pressed={speakOn}
                aria-label={speakOn ? 'Spoken replies on' : 'Spoken replies off'}
                title={speakOn ? 'Spoken replies on' : 'Spoken replies off'}
              >
                {speakOn ? <Volume2 size={18} /> : <VolumeX size={18} />}
              </button>
            </div>
          </div>

          <form className="jx-composer" onSubmit={submit}>
            <button
              type="button"
              className={`jx-mic ${hearing ? 'on' : ''}`}
              onClick={() => {
                jv.unlock()
                if (voice.pushing) voice.stopListening()
                else voice.listenOnce()
              }}
              disabled={!voice.sttSupported || voice.blocked}
              title={voice.sttSupported ? 'Speak a request' : 'Voice input needs Chrome or Edge'}
              aria-label="Speak a request"
            >
              <Mic size={20} />
            </button>
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Tell JIWA what to do. Several tasks at once are fine."
              aria-label="Your request"
              maxLength={2000}
            />
            {(active > 0 || jv.speaking) && (
              <button
                type="button"
                className="jx-icon"
                onClick={() => {
                  stop()
                  speaker.hush()
                }}
                aria-label="Stop"
                title="Stop"
              >
                <Square size={16} />
              </button>
            )}
            <button type="submit" className="jx-send" disabled={!text.trim()} aria-label="Send">
              <Send size={18} />
            </button>
          </form>
          {voice.error && <p className="jx-note t-warn">{voice.error}</p>}
          {ignored && listen === 'wake' && (
            <p className="jx-note">Heard “{ignored}”. Start with “Hey JIWA” so I know it is for me.</p>
          )}
          {listen !== 'push' && (
            <p className="jx-note">
              Your browser turns speech into text, and may use its maker’s servers for that. “Push to talk” keeps the
              microphone off.
            </p>
          )}

          <div className="jx-modes" role="radiogroup" aria-label="How JIWA works on it">
            {MODES.map(({ id, label, Icon, hue, hint }) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={focus === id}
                className={focus === id ? 'on' : ''}
                style={{ '--h': hue }}
                title={hint.replaceAll('ULTRON', 'JIWA')}
                onClick={() => setFocus(id)}
              >
                <Icon size={15} aria-hidden="true" /> {label}
              </button>
            ))}
          </div>
          <p className="jx-mode-hint">{modeOf(focus).hint.replaceAll('ULTRON', 'JIWA')}</p>

          {turns.length === 0 ? (
            <div className="jx-talents">
              {TALENTS.map(([image, title, about, command]) => (
                <button key={title} type="button" onClick={() => handle(command)} title={command}>
                  <img src={`/images/home-${image}.webp`} width={480} height={240} alt="" decoding="async" />
                  <b>{title}</b>
                  <span>{about}</span>
                </button>
              ))}
            </div>
          ) : (
            <>
              <div className="jx-turns" ref={listRef} aria-live="polite">
                {[...turns].reverse().map((t) => (
                  <div key={t.id} className="jx-turn">
                    <p className="jx-q">{t.q}</p>
                    <div className={t.parts.length > 1 ? 'jx-lanes' : ''}>
                      {t.parts.map((p, i) => (
                        <Answer
                          key={i}
                          part={p}
                          title={t.parts.length > 1 ? p.q : ''}
                          go={go}
                          setHud={setHud}
                          onChange={() => setRefreshTick((x) => x + 1)}
                        />
                      ))}
                    </div>
                    {turnStatus(t) === 'wait' && (
                      <button type="button" className="jx-link" onClick={() => stop(t.id)}>
                        Stop this request
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {active === 0 && (
                <button type="button" className="jx-link" onClick={clear}>
                  New conversation
                </button>
              )}
            </>
          )}
        </section>

        <div className="jx-side">
          <TodayPanel summary={summary} go={go} />
          <PulsePanel here={Boolean(pc) && !desk.status?.remote} />
          <DesktopPanel desk={desk} go={go} run={(c) => handle(c, 'button')} />
          <SetupPanel {...{ report, sections, all, tally, check: checkAll, checking }} />
        </div>
      </div>

      <AutomationsPanel go={go} />
      <AgentsPanel agents={agents} go={go} />

      <div className="jx-grid">
        <TasksPanel go={go} tick={refreshTick} />
        <ActivityPanel tick={refreshTick} hud={hud} />
      </div>
    </div>
  )
}

/** A cloud server cannot see your PC, so it reports the Computer agent as limited; the page knows better. */
export function withPc(agents, pc) {
  if (!agents || !pc?.jiwaOk || agents.halted) return agents
  const list = agents.agents.map((a) =>
    a.id === 'computer' && a.state !== 'online' ? { ...a, state: 'online', detail: `Connected: ${pc.where}` } : a,
  )
  return { ...agents, agents: list, ready: list.filter((a) => a.state === 'online').length }
}

/** One task's answer: written while it arrives, then the result with how long it took. */
function Answer({ part, title, go, setHud, onChange }) {
  const { r, live, ms } = part
  const chat = r && (r.kind === 'chat' || !r.kind)
  return (
    <div className={`jx-a s-${r?.status || 'wait'}`}>
      <span className="jx-who">
        {title || 'JIWA'}
        {ms > 0 && <em>{r?.desktop ? `PC · ${took(ms)}` : took(ms)}</em>}
      </span>
      {!r && !live && (
        <p className="jx-wait">
          <Loader2 size={16} className="jx-spin" /> Working on it…
        </p>
      )}
      {(live || chat) && <Markdown text={r ? r.reply || '' : live} streaming={!r} />}
      {r && !chat && <Result r={r} go={go} onClose={() => {}} setHud={setHud} onChange={onChange} />}
    </div>
  )
}

/** What needs you now, from your real tasks, approvals and automations. */
function TodayPanel({ summary, go }) {
  const items = upNext(summary).slice(0, 5)
  return (
    <Panel icon={ListChecks} title="Up next">
      {!summary && <p className="jx-muted">Loading…</p>}
      {summary && items.length === 0 && <p className="jx-health t-ok">Nothing is waiting for you.</p>}
      <ul className="jx-next">
        {items.map(([Icon, text, view, tone]) => (
          <li key={text}>
            <button type="button" className={tone ? 't-warn' : ''} onClick={() => go(view)}>
              <Icon size={17} aria-hidden="true" /> <span>{text}</span>
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

const CHECK_TALK = /\b(verified|systems?|optional|checks?|set up yet|not set up|setup)\b/i
/** Keep the hello and the question; drop the sentences that read out the setup check. */
export function friendlyGreeting(text) {
  if (!text) return ''
  const parts = String(text).split(/(?<=[.!?])\s+/)
  const kept = parts.filter((p) => !CHECK_TALK.test(p))
  return (kept.length ? kept : parts).join(' ')
}

function Chip({ tone, children }) {
  return <span className={`jx-chip t-${tone}`}>{children}</span>
}

/** The animated core: idle glow, listening ripple, thinking spin, speaking pulse. */
function Core({ state }) {
  return (
    <div className={`jx-core is-${state}`} aria-label={`JIWA is ${state}`} role="img">
      <span className="jx-ring r1" />
      <span className="jx-ring r2" />
      <span className="jx-ring r3" />
      <span className="jx-heart" />
    </div>
  )
}

function Panel({ icon: Icon, title, action, children, className = '' }) {
  return (
    <section className={`jx-panel ${className}`}>
      <div className="jx-panel-head">
        <h2>
          <Icon size={16} aria-hidden="true" /> {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  )
}

function SetupPanel({ report, sections, all, tally, check, checking }) {
  const [open, setOpen] = useState(false)
  const fails = report ? tally('fail') : 0
  return (
    <Panel
      icon={ShieldCheck}
      title="System health"
      action={
        report && (
          <button type="button" className="jx-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            <ChevronDown size={14} className={open ? 'jx-rot' : ''} /> {open ? 'Hide details' : 'Details'}
          </button>
        )
      }
    >
      {!report && <p className="jx-muted">Getting everything ready…</p>}
      {report && (
        <p className={`jx-health ${fails ? 't-fail' : 't-ok'}`}>
          {fails
            ? `${fails} item${fails === 1 ? '' : 's'} need${fails === 1 ? 's' : ''} your attention`
            : 'Everything JIWA needs is ready'}
        </p>
      )}
      {report && open && (
        <>
          <button type="button" className="jx-btn" onClick={check} disabled={checking}>
            {checking ? <Loader2 size={14} className="jx-spin" /> : <RefreshCw size={14} />} Check again
          </button>
          <div className="jx-tally">
            <span className="t-ok">{tally('ok')} ready</span>
            <span className="t-warn">{tally('warn')} optional</span>
            <span className="t-fail">{tally('fail')} need attention</span>
            <small>
              {report.where} · checked {new Date(report.checked_at).toLocaleTimeString()}
            </small>
          </div>
          {report.actions.length > 0 && (
            <ol className="jx-actions">
              {report.actions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ol>
          )}
          <div className="jx-sections">
            {sections.map((s) => {
              const bad = s.checks.filter((c) => c.status !== 'ok').length
              return (
                <details key={s.title} open={s.checks.some((c) => c.status === 'fail')}>
                  <summary>
                    <ChevronDown size={14} aria-hidden="true" /> {s.title}
                    <em className={bad ? 't-warn' : 't-ok'}>{bad ? `${bad} to review` : 'all ready'}</em>
                  </summary>
                  <ul>
                    {s.checks.map((c) => {
                      const I = ICON[c.status] || AlertTriangle
                      return (
                        <li key={c.check} className={`t-${c.status}`}>
                          <I size={14} aria-label={c.status} />
                          <b>{c.check}</b>
                          <span>{c.detail}</span>
                          {c.fix && <small>{c.fix}</small>}
                        </li>
                      )
                    })}
                  </ul>
                </details>
              )
            })}
          </div>
          <p className="jx-muted">{all.length} checks, each measured now. Nothing was installed or changed.</p>
        </>
      )}
    </Panel>
  )
}

function Meter({ icon: Icon, label, value, detail }) {
  const v = Math.max(0, Math.min(100, Number(value) || 0))
  return (
    <div className="jx-meter">
      <div>
        <span>
          <Icon size={14} aria-hidden="true" /> {label}
        </span>
        <b>{value == null ? '—' : `${Math.round(v)}%`}</b>
      </div>
      <i className={v > 85 ? 'hot' : v > 65 ? 'warm' : ''} style={{ '--v': `${v}%` }} />
      {detail && <small>{detail}</small>}
    </div>
  )
}

const HERE = 'This PC'
/** The bridge's reading of this PC, in the shape /api/jiwa/pulse has. */
const fromBridge = (l) => ({
  where: HERE,
  cpu: l.cpu.percent,
  cores: l.cpu.per_core.length,
  memory: l.mem,
  disk: l.system_disk,
  processes: l.processes,
  uptime_s: l.uptime_h * 3600,
})
/** `here`: the page is open on the PC it controls, so its own readings are shown, not the cloud server's. */
function PulsePanel({ here }) {
  const [p, setP] = useState(null)
  useEffect(() => {
    let alive = true
    let busy = false
    const load = async () => {
      if (document.hidden || busy) return
      busy = true
      try {
        let x = await api('/api/jiwa/pulse')
        if (here && x.where !== HERE)
          x = await bridgeGet('/bridge/pc/live', 6000)
            .then(fromBridge)
            .catch(() => x)
        if (alive) setP(x)
      } catch {
        /* keep the last reading */
      } finally {
        busy = false
      }
    }
    void load()
    const id = setInterval(load, 6000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [here])
  return (
    <Panel
      icon={Activity}
      title={p ? (p.where === HERE ? 'This PC right now' : 'Autopilot’s server') : 'System monitor'}
    >
      <Meter icon={Cpu} label="Processor" value={p?.cpu} detail={p && `${p.cores} threads`} />
      <Meter
        icon={MemoryStick}
        label="Memory"
        value={p?.memory.percent}
        detail={p && `${p.memory.used_gb} of ${p.memory.total_gb} GB`}
      />
      <Meter
        icon={HardDrive}
        label="Storage"
        value={p?.disk?.percent}
        detail={p?.disk && `${p.disk.free_gb} GB free`}
      />
      {p && (
        <p className="jx-muted">
          {p.processes} processes · up {uptime(p.uptime_s)}
        </p>
      )}
    </Panel>
  )
}

const STATE_LABEL = { online: 'Online', limited: 'Limited', offline: 'Offline', halted: 'Halted' }

function AgentsPanel({ agents, go }) {
  return (
    <Panel
      icon={Bot}
      title="Agent network"
      className="jx-agents"
      action={agents && <span className="jx-muted">{agents.greeting}</span>}
    >
      {!agents && <p className="jx-muted">Measuring every agent…</p>}
      <div className="jx-agent-grid">
        {agents?.agents.map((a) => (
          <button
            key={a.id}
            type="button"
            className={`jx-agent st-${a.state}`}
            onClick={() => go(a.view)}
            title={`Open ${a.name}`}
          >
            <span className="jx-agent-top">
              <b>{a.name}</b>
              <em>
                {STATE_LABEL[a.state] || a.state}
                {a.running > 0 && ` · ${a.running} running`}
              </em>
            </span>
            <span className="jx-agent-duty">{a.duty}</span>
            <small>{a.detail}</small>
          </button>
        ))}
      </div>
    </Panel>
  )
}

function TasksPanel({ go, tick }) {
  const [jobs, setJobs] = useState(null)
  const [stats, setStats] = useState(null)
  const [title, setTitle] = useState('')
  const [priority, setPriority] = useState(5)
  const [saving, setSaving] = useState(false)
  const load = useCallback(() => {
    Promise.all([api('/api/jobs?limit=8'), api('/api/jobs-stats')])
      .then(([j, s]) => {
        setJobs(j)
        setStats(s)
      })
      .catch(() => {})
  }, [])
  useEffect(() => {
    load()
    const id = setInterval(() => !document.hidden && load(), 6000)
    return () => clearInterval(id)
  }, [load, tick])
  const add = async (e) => {
    e.preventDefault()
    const t = title.trim()
    if (!t) return
    setSaving(true)
    try {
      await api('/api/jobs', { method: 'POST', json: { title: t.slice(0, 200), prompt: t, agent: 'auto', priority } })
      setTitle('')
      load()
      toast.ok('Task queued. The agents will pick it up.')
    } catch (err) {
      toast.err(err.message)
    } finally {
      setSaving(false)
    }
  }
  const act = async (id, action) => {
    try {
      await api(`/api/jobs/${id}/action`, { method: 'POST', json: { action } })
      load()
    } catch (err) {
      toast.err(err.message)
    }
  }
  const by = stats?.by_status || {}
  return (
    <Panel
      icon={ListChecks}
      title="Multitasking monitor"
      action={
        <button type="button" className="jx-btn" onClick={() => go('jobs')}>
          All tasks
        </button>
      }
    >
      <div className="jx-tally">
        <span className="t-run">{stats ? stats.running_now : '—'} running</span>
        <span>{by.queued || 0} queued</span>
        <span className="t-ok">{by.completed || 0} done</span>
        <span className="t-fail">{by.failed || 0} failed</span>
        {stats && <small>up to {stats.concurrency} at once, independent tasks run in parallel</small>}
      </div>
      <form className="jx-task-add" onSubmit={add}>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="New task for the agents…"
          aria-label="New task"
          maxLength={200}
        />
        <select value={priority} onChange={(e) => setPriority(Number(e.target.value))} aria-label="Priority">
          <option value={1}>P1 urgent</option>
          <option value={3}>P3 high</option>
          <option value={5}>P5 normal</option>
          <option value={8}>P8 low</option>
        </select>
        <button type="submit" className="jx-btn" disabled={saving || !title.trim()}>
          {saving ? <Loader2 size={14} className="jx-spin" /> : <Plus size={14} />} Add
        </button>
      </form>
      {jobs && jobs.length === 0 && (
        <p className="jx-muted">No tasks yet. Add one above, or ask JIWA for an objective.</p>
      )}
      {jobs && jobs.length > 0 && (
        <div className="jx-table-wrap">
          <table className="jx-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Task</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Time</th>
                <th>Needs</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {jobs.map((j) => (
                <tr key={j.id}>
                  <td>
                    <code>{short(j.id)}</code>
                  </td>
                  <td title={j.error || j.result || j.prompt}>
                    {j.title}
                    {j.error && <small className="t-fail">{j.error.slice(0, 90)}</small>}
                  </td>
                  <td>P{j.priority}</td>
                  <td>
                    <span className={`jx-pill p-${j.status}`}>{j.status}</span>
                  </td>
                  <td>{duration(seconds(j))}</td>
                  <td>{j.depends_on.length ? j.depends_on.map(short).join(', ') : '—'}</td>
                  <td>
                    {j.status === 'failed' && (
                      <button type="button" className="jx-icon" onClick={() => act(j.id, 'retry')} title="Retry">
                        <RotateCcw size={14} />
                      </button>
                    )}
                    {['queued', 'running', 'paused'].includes(j.status) && (
                      <button type="button" className="jx-icon" onClick={() => act(j.id, 'cancel')} title="Cancel">
                        <XCircle size={14} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}

const PC_QUICK = [
  ['Chrome', 'open chrome'],
  ['File Explorer', 'open file explorer'],
  ['Notepad', 'open notepad'],
  ['Volume 100', 'volume 100'],
  ['Screenshot', 'take a screenshot'],
  ['Lock PC', 'lock the pc'],
]
function DesktopPanel({ desk, go, run }) {
  const { status, error, refresh } = desk
  const [sending, setSending] = useState(false)
  const access = status?.access
  const jiwa = status?.jiwa
  const send = async (action) => {
    setSending(true)
    try {
      const r = await jiwaAction(action)
      toast.ok(r?.message || 'Sent to Jiwa')
      void refresh()
    } catch (err) {
      toast.err(err.message)
    } finally {
      setSending(false)
    }
  }
  return (
    <Panel
      icon={MonitorSmartphone}
      title="PC control"
      action={
        <button type="button" className="jx-btn" onClick={() => go('jiwa')}>
          More
        </button>
      }
    >
      {!status && !error && <p className="jx-muted">Looking for your PC…</p>}
      {error && <p className="jx-muted">{error}</p>}
      {status && !access?.enabled && (
        <p className="jx-muted">{access?.bridgeError || access?.reason || 'PC control is off for this computer.'}</p>
      )}
      {access?.enabled && (
        <>
          <div className="jx-quick">
            {PC_QUICK.map(([label, command]) => (
              <button key={label} type="button" className="jx-btn" onClick={() => run(command)}>
                {label}
              </button>
            ))}
          </div>
          {jiwa?.installed && (
            <div className="jx-row">
              <span className={jiwa.running ? 't-ok' : 't-warn'}>
                {jiwa.running ? 'Jiwa app is ready' : 'Jiwa app is closed'}
              </span>
              <button
                type="button"
                className="jx-btn"
                onClick={() => send(jiwa.running ? 'stop' : 'wake')}
                disabled={sending}
              >
                {sending ? (
                  <Loader2 size={15} className="jx-spin" />
                ) : jiwa.running ? (
                  <Square size={14} />
                ) : (
                  <Sparkles size={15} />
                )}
                {jiwa.running ? 'Stop PC task' : 'Start it'}
              </button>
            </div>
          )}
          <p className="jx-muted">Say “open” and any app’s name. JIWA asks before it sends, deletes, buys or moves.</p>
        </>
      )}
    </Panel>
  )
}

function ActivityPanel({ tick, hud }) {
  const [items, setItems] = useState(null)
  useEffect(() => {
    api('/api/ultron/log')
      .then((r) => setItems(r.items.slice(0, 6)))
      .catch(() => {})
  }, [tick])
  return (
    <Panel icon={Activity} title="Recent activity" action={<span className="jx-hud">{hud}</span>}>
      {!items && <p className="jx-muted">Loading…</p>}
      {items && items.length === 0 && <p className="jx-muted">Nothing yet. Your requests will appear here.</p>}
      <ul className="jx-log">
        {items?.map((x) => (
          <li key={x.id} className={`t-${x.status === 'ok' ? 'ok' : x.status === 'failed' ? 'fail' : 'warn'}`}>
            <time>{new Date(x.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
            <span>{x.text}</span>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

// My Life (Life OS): JARVIS's personal life-management layer. One shell for six pages; every page is also
// reachable by voice ("open my finance") and every command goes through JARVIS, which speaks the answer.
import {
  Bot,
  CalendarCheck2,
  CalendarDays,
  Brain,
  FolderGit2,
  Goal,
  House,
  Mic as MicIcon,
  ShieldCheck,
  Workflow,
  GraduationCap,
  HeartPulse,
  Loader2,
  Mic,
  MicOff,
  Moon,
  NotebookPen,
  Send,
  Sparkles,
  Sun,
  Sunrise,
  Volume2,
  VolumeX,
  Wallet,
  X,
  Zap,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { runJarvisActions } from '../../lib/jarvisCommands'
import { useJarvisVoice } from '../../lib/jarvisVoice'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import { useVoiceCommand } from '../../lib/useVoiceCommand'
import { DEFAULT_VOICE } from '../jarvis/VoiceCenter'
import { Agents } from './Agents'
import { Automations } from './Automations'
import { Calendar } from './Calendar'
import { Career } from './Career'
import { Control } from './Control'
import { Goals } from './Goals'
import { Health } from './Health'
import { Home } from './Home'
import { Banner } from './hub'
import { MemoryPage } from './Memory'
import { Money } from './Money'
import { MyDay } from './MyDay'
import { Projects } from './Projects'
import { Reviews } from './Reviews'
import { Voice } from './Voice'
import './life.css'
import './lifehub.css'

const TABS = [
  ['life-home', 'Home', House],
  ['life', 'My Day', Sun],
  ['life-calendar', 'Calendar', CalendarDays],
  ['life-agents', 'Agents', Bot],
  ['life-goals', 'Goals & habits', Goal],
  ['life-health', 'Health', HeartPulse],
  ['life-finance', 'Money', Wallet],
  ['life-career', 'Career & learning', GraduationCap],
  ['life-projects', 'Projects', FolderGit2],
  ['life-automations', 'Automations', Workflow],
  ['life-memory', 'Memory', Brain],
  ['life-voice', 'Voice', MicIcon],
  ['life-control', 'Control', ShieldCheck],
  ['life-reviews', 'Reviews', NotebookPen],
]
// Pages with their own header (picture banner or JARVIS stage) instead of the greeting hero + command bar.
const HUB = {
  'life-home': Home,
  'life-agents': Agents,
  'life-calendar': Calendar,
  'life-projects': Projects,
  'life-automations': Automations,
  'life-memory': MemoryPage,
  'life-voice': Voice,
  'life-control': Control,
}
const EXAMPLES = [
  'Start my day',
  'What should I do now?',
  'Add task call the bank tomorrow at 11',
  'I spent 250 on lunch',
  'I drank two glasses of water',
  'Prepare my tomorrow',
]

function useClock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15000)
    return () => clearInterval(t)
  }, [])
  return now
}

/** JARVIS's neural voice with the user's saved voice settings (falls back to the browser voice). */
function useLifeVoice() {
  const [prefs, setPrefs] = useState(DEFAULT_VOICE)
  useEffect(() => {
    api('/api/jarvis/settings')
      .then((s) => s?.voice && setPrefs((p) => ({ ...p, ...s.voice })))
      .catch(() => {})
  }, [])
  const savePrefs = useCallback(
    async (patch) => {
      const next = { ...prefs, ...patch }
      setPrefs(next)
      try {
        await api('/api/jarvis/settings', { method: 'PUT', json: { voice: next } })
      } catch (e) {
        toast.err(e.message)
      }
    },
    [prefs],
  )
  return { jv: useJarvisVoice(prefs), prefs, savePrefs }
}

export function LifeOS({ page = 'life' }) {
  const now = useClock()
  const { jv, prefs, savePrefs } = useLifeVoice()
  const [voiceOn, setVoiceOn] = useState(() => localStorage.getItem('life.voice') !== 'off')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState('')
  const [said, setSaid] = useState(null) // { q, reply }
  const [introSeen, setIntroSeen] = useState(() => localStorage.getItem('life.intro') === 'seen')
  const [version, setVersion] = useState(0)
  const pageRef = useRef(page)
  pageRef.current = page
  const refresh = useCallback(() => setVersion((v) => v + 1), [])

  const speak = useCallback(
    (reply, force = false) => {
      if ((voiceOn || force) && reply) void jv.speak(reply)
    },
    [voiceOn, jv],
  )

  const go = useCallback((view) => {
    if (view !== pageRef.current) live.emit({ type: 'navigate', data: { view } })
  }, [])

  const ask = useCallback(
    async (q) => {
      const cmd = (q || '').trim()
      if (!cmd) return
      jv.unlock()
      setBusy('ask')
      try {
        const r = await api('/api/jarvis/ask', { method: 'POST', json: { text: cmd, history: [] } })
        setSaid({ q: cmd, reply: r.reply })
        runJarvisActions(r.actions, { go, speak, toast })
        speak(r.reply)
        setText('')
        refresh()
      } catch (e) {
        setSaid({ q: cmd, reply: e.message, error: true })
      } finally {
        setBusy('')
      }
    },
    [jv, go, speak, refresh],
  )

  const voice = useVoiceCommand({
    onCommand: (c) => c && void ask(c),
    wakeWord: 'jarvis',
    lang: localStorage.getItem('life.sttLang') || 'en-IN',
  })

  const dismissIntro = () => {
    localStorage.setItem('life.intro', 'seen')
    setIntroSeen(true)
  }

  const brief = async (kind) => {
    jv.unlock()
    setBusy(kind)
    try {
      const r = await api(`/api/life/briefing/${kind}`, { method: 'POST' })
      setSaid({ q: BRIEF_LABEL[kind], reply: r.text })
      speak(r.text)
      if (kind === 'intro') dismissIntro()
      refresh()
    } catch (e) {
      toast.err(e.message)
    } finally {
      setBusy('')
    }
  }

  const toggleVoice = () => {
    const next = !voiceOn
    setVoiceOn(next)
    localStorage.setItem('life.voice', next ? 'on' : 'off')
    if (!next) jv.stop()
  }

  const hour = now.getHours()
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const Page = { life: MyDay, 'life-goals': Goals, 'life-health': Health, 'life-finance': Money }[page]
  const Hub = HUB[page]
  const tabs = (
    <nav className="lf-tabs" aria-label="My Life pages">
      {TABS.map(([id, l, Icon]) => (
        <button
          key={id}
          className={`lf-tab${page === id ? ' on' : ''}`}
          aria-current={page === id ? 'page' : undefined}
          onClick={() => go(id)}
        >
          <Icon size={15} aria-hidden="true" /> {l}
        </button>
      ))}
    </nav>
  )
  if (Hub)
    return (
      <div className="lf">
        {tabs}
        <Hub
          version={version}
          refresh={refresh}
          go={go}
          speak={speak}
          jv={jv}
          prefs={prefs}
          savePrefs={savePrefs}
          voiceOn={voiceOn}
          toggleVoice={toggleVoice}
        />
      </div>
    )
  return (
    <div className="lf">
      <section className="lf-hero">
        <div className="lf-hero-grid" aria-hidden="true" />
        <div className="lf-hero-main">
          <div className="lf-eyebrow">
            <Sparkles size={13} aria-hidden="true" /> My Life · JARVIS Life OS
          </div>
          <h1>
            {greet}, <span>Sir</span>
          </h1>
          <p className="lf-date">
            {now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}
            <b>{now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</b>
          </p>
          <div className="lf-quick" role="group" aria-label="Briefings">
            <button className="btn primary" onClick={() => void brief('morning')} disabled={Boolean(busy)}>
              {busy === 'morning' ? <Loader2 size={15} className="lf-spin" /> : <Sunrise size={15} />} Start my day
            </button>
            <button className="btn" onClick={() => void ask('What should I do now?')} disabled={Boolean(busy)}>
              <Zap size={15} aria-hidden="true" /> What now?
            </button>
            <button className="btn" onClick={() => void brief('tomorrow')} disabled={Boolean(busy)}>
              {busy === 'tomorrow' ? <Loader2 size={15} className="lf-spin" /> : <CalendarCheck2 size={15} />} Prepare
              tomorrow
            </button>
            <button className="btn ghost" onClick={() => void brief('night')} disabled={Boolean(busy)}>
              {busy === 'night' ? <Loader2 size={15} className="lf-spin" /> : <Moon size={15} />} Night review
            </button>
          </div>
        </div>
        <button
          className={`lf-orb${jv.speaking ? ' speaking' : ''}${voice.listening ? ' listening' : ''}`}
          onClick={() => {
            jv.unlock()
            if (jv.speaking) jv.stop()
            else if (voice.listening) voice.stopListening()
            else voice.listenOnce()
          }}
          aria-label={jv.speaking ? 'Stop speaking' : voice.listening ? 'Stop listening' : 'Talk to JARVIS'}
          disabled={!voice.sttSupported && !jv.speaking}
        >
          <span className="lf-orb-ring r1" />
          <span className="lf-orb-ring r2" />
          <span className="lf-orb-core">
            {voice.listening ? <MicOff size={30} /> : jv.speaking ? <Volume2 size={30} /> : <Mic size={30} />}
          </span>
          <span className="lf-orb-wave" aria-hidden="true">
            {Array.from({ length: 9 }, (_, i) => (
              <i key={i} style={{ '--i': i }} />
            ))}
          </span>
          <span className="lf-orb-label">
            {voice.listening ? voice.interim || 'Listening…' : jv.speaking ? 'Speaking…' : 'Talk to JARVIS'}
          </span>
        </button>
      </section>

      {!introSeen && (
        <aside className="lf-intro" aria-label="Meet JARVIS">
          <Zap size={20} aria-hidden="true" />
          <div>
            <strong>First time here, Sir?</strong>
            <span className="lf-sub">
              JARVIS will introduce itself out loud, say what is connected and what isn't, and ask for your goals.
              Browsers only play sound after a tap, so start it here.
            </span>
          </div>
          <button className="btn primary" onClick={() => void brief('intro')} disabled={Boolean(busy)}>
            {busy === 'intro' ? <Loader2 size={15} className="lf-spin" /> : <Volume2 size={15} />} Meet JARVIS
          </button>
          <button className="btn sm ghost icon" onClick={dismissIntro} aria-label="Dismiss introduction">
            <X size={14} />
          </button>
        </aside>
      )}

      <form
        className="lf-command"
        onSubmit={(e) => {
          e.preventDefault()
          void ask(text)
        }}
      >
        <label className="sr-only" htmlFor="lf-cmd">
          Tell JARVIS
        </label>
        <input
          id="lf-cmd"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Tell JARVIS… e.g. “I spent 250 on lunch” or “kal ka plan”"
          maxLength={1000}
          autoComplete="off"
        />
        <button
          type="button"
          className={`btn icon${voice.listening ? ' danger' : ''}`}
          onClick={() => (voice.listening ? voice.stopListening() : voice.listenOnce())}
          aria-label={voice.listening ? 'Stop listening' : 'Speak a command'}
          disabled={!voice.sttSupported}
          title={voice.sttSupported ? 'Speak a command' : 'Voice input needs Chrome or Edge'}
        >
          {voice.listening ? <MicOff size={16} /> : <Mic size={16} />}
        </button>
        <button
          type="button"
          className="btn icon"
          onClick={toggleVoice}
          aria-pressed={voiceOn}
          aria-label={voiceOn ? 'Mute spoken replies' : 'Speak replies aloud'}
        >
          {voiceOn ? <Volume2 size={16} /> : <VolumeX size={16} />}
        </button>
        <button className="btn primary" disabled={busy === 'ask' || !text.trim()}>
          {busy === 'ask' ? <Loader2 size={15} className="lf-spin" /> : <Send size={15} />} Ask
        </button>
      </form>
      <div className="lf-examples" role="group" aria-label="Example commands">
        {EXAMPLES.map((x) => (
          <button key={x} className="lf-pill" onClick={() => void ask(x)} disabled={Boolean(busy)}>
            {x}
          </button>
        ))}
      </div>
      {voice.error && <p className="lf-note warn">{voice.error}</p>}
      {jv.notice && <p className="lf-note">{jv.notice}</p>}
      {said && (
        <div className={`lf-said${said.error ? ' error' : ''}`} role="status" aria-live="polite">
          <span className="lf-said-q">{said.q}</span>
          <p>{said.reply}</p>
          {voiceOn && !said.error && (
            <button className="btn sm ghost" onClick={() => void jv.speak(said.reply)}>
              <Volume2 size={13} aria-hidden="true" /> Repeat
            </button>
          )}
        </div>
      )}

      {tabs}

      {page === 'life-finance' && (
        <Banner
          src="/images/life-finance"
          alt="A dark finance dashboard with net worth, cash-flow chart, spending donut and savings goals"
          eyebrow="Finance agent"
          title="Your money at a glance"
          position="center top"
        >
          <p>Spending, budgets, bills, subscriptions and savings goals. Tracking only: JARVIS never pays anything.</p>
        </Banner>
      )}
      {Page && <Page version={version} refresh={refresh} ask={ask} />}
      {page === 'life-career' && <Career version={version} refresh={refresh} />}
      {page === 'life-reviews' && <Reviews version={version} refresh={refresh} speak={(t) => void jv.speak(t)} />}
    </div>
  )
}

const BRIEF_LABEL = {
  intro: 'Introduce yourself',
  morning: 'Start my day',
  tomorrow: 'Prepare my tomorrow',
  night: 'Night review',
  weekly: 'Weekly review',
  monthly: 'Monthly review',
}

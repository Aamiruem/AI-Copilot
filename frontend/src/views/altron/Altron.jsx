// ALTRON: the proactive personal intelligence page. On open it boots (real checks: core, AI model, microphone,
// speaker, PC control, Gmail, social accounts), greets you by voice, tells you about new mail, and asks what to do.
// Every request runs the solution-first pipeline: understand -> investigate (live data) -> suggest (the JARVIS brain
// in Advisor or Commander mode) -> approval -> execute -> verify -> report (screen + voice).
import {
  BookOpen,
  Bot,
  CalendarCheck,
  Check,
  CircleAlert,
  Code2,
  Globe2,
  Loader2,
  Mail,
  Mic,
  MicOff,
  Monitor,
  Search,
  Send,
  Settings2,
  Share2,
  ShieldCheck,
  Square,
  Volume2,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, currentUser } from '../../lib/api'
import { describeFolder, launchOnPc, searchFiles } from '../../lib/computer'
import { useJarvisVoice } from '../../lib/jarvisVoice'
import { toast } from '../../lib/toast'
import { useVoiceCommand } from '../../lib/useVoiceCommand'
import { Markdown } from '../../components/Markdown'
import { DEFAULT_VOICE } from '../jarvis/VoiceCenter'
import { AltronMail } from './AltronMail'
import {
  STEPS,
  SUPPORTED,
  TOPIC_LABEL,
  classify,
  describeAction,
  evidenceText,
  greeting,
  mailSentence,
  needsApproval,
} from './logic'
import './altron.css'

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
    id: 'social',
    label: 'Social media',
    icon: Share2,
    ask: 'Which platform, and what do you want to achieve?',
    options: [
      { label: 'Write a post with hashtags', view: 'social-create' },
      { label: 'Plan a content calendar', prompt: 'Plan a 2-week social media content calendar for my brand.' },
      { label: 'Analyze my engagement', view: 'social-analytics' },
      {
        label: 'YouTube title & description',
        prompt: 'Write a YouTube title, description and tags for a video about ',
        fill: true,
      },
      { label: 'Reply to comments and leads', view: 'social-leads' },
      { label: 'Connect my accounts', view: 'social-accounts' },
    ],
  },
  { id: 'mail', label: 'Check my Gmail', icon: Mail, tab: 'mail' },
  {
    id: 'build',
    label: 'Build software',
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
    icon: BookOpen,
    ask: 'Which document should I work with?',
    options: [
      { label: 'Upload to my knowledge base', view: 'knowledge' },
      { label: 'Make a presentation', prompt: 'Make a presentation about ', fill: true },
      { label: 'Summarize pasted text', prompt: 'Summarize this text: ', fill: true },
    ],
  },
  {
    id: 'day',
    label: 'Manage my day',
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
    return t === 'mail' ? 'mail' : 'home'
  })
  const [mode, setModeState] = useState(() =>
    store.get('altron.mode', 'advisor') === 'commander' ? 'commander' : 'advisor',
  )
  const [greetOn, setGreetOn] = useState(() => store.get('altron.greet', '1') === '1')
  const [prefs, setPrefs] = useState(DEFAULT_VOICE)
  const [prefsReady, setPrefsReady] = useState(false)
  const [checks, setChecks] = useState([])
  const [booted, setBooted] = useState(false)
  const [hello, setHello] = useState('')
  const [mailStatus, setMailStatus] = useState(null)
  const [inbox, setInbox] = useState(null)
  const [pcStatus, setPcStatus] = useState(null)
  const [accounts, setAccounts] = useState(null)
  const [chip, setChip] = useState(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [steps, setSteps] = useState(blankSteps)
  const [log, setLog] = useState([]) // [{q, topic, reply, results, approval}]
  const [approval, setApproval] = useState(null) // {actions, resolve}
  const [handsFree, setHandsFree] = useState(false)
  const [showVoice, setShowVoice] = useState(false)
  const inputRef = useRef(null)
  const logRef = useRef(null)
  const saveTimer = useRef(null)
  const jv = useJarvisVoice(prefs)

  const setMode = (m) => {
    setModeState(m)
    store.set('altron.mode', m)
  }
  const speak = useCallback((t) => jv.speak(t), [jv])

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
    setChecks([
      { id: 'core', label: 'AI core', state: 'run' },
      { id: 'model', label: 'Language model', state: 'run' },
      { id: 'mic', label: 'Microphone', state: 'run' },
      { id: 'speaker', label: 'Speaker', state: 'run' },
      { id: 'pc', label: 'PC control', state: 'run' },
      { id: 'mail', label: 'Gmail', state: 'run' },
      { id: 'social', label: 'Social accounts', state: 'run' },
    ])
    const hud = api('/api/jarvis/hud')
      .then((h) => {
        set('core', { state: 'ok', detail: `${h.host?.os || 'online'}` })
        const m = h.engines?.cloud?.ok ? h.engines.cloud.model : h.engines?.local?.ok ? 'local model' : ''
        set('model', m ? { state: 'ok', detail: m } : { state: 'fail', detail: 'no model — demo answers only' })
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
    const pc = api('/api/jarvis/computer/status')
      .then((s) => {
        if (!live) return
        setPcStatus(s)
        set(
          'pc',
          s.enabled
            ? { state: 'ok', detail: `${s.apps.length} apps, files, diagnosis` }
            : { state: 'warn', detail: 'read-only (see setup)' },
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
            ? { state: 'ok', detail: rows.map((a) => a.platform).join(', ') }
            : { state: 'warn', detail: 'none connected' },
        )
      })
      .catch(() => set('social', { state: 'warn', detail: 'unavailable' }))
    Promise.allSettled([hud, media, pc, mail, social]).then(() => live && setBooted(true))
    return () => {
      live = false
    }
  }, [])

  // ---- greeting: once the checks are in (and voice prefs loaded), say hello and ask the question
  const greeted = useRef(false)
  useEffect(() => {
    if (!booted || !prefsReady || greeted.current) return
    greeted.current = true
    const line = greeting({ name: me?.name || me?.email, checks, inbox })
    setHello(line)
    if (greetOn) void speak(line)
  }, [booted, prefsReady, checks, inbox, greetOn, me, speak])

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: 'smooth' })
  }, [log, steps])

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
          ev.diag = await api('/api/jarvis/computer/diagnose')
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
      if (a.type === 'navigate') {
        if (a.tab) sessionStorage.setItem(`${a.view}.tab`, a.tab)
        if (a.view === 'altron') {
          if (a.tab === 'mail') setTab('mail')
          return { ok: true, text: 'Opened the inbox tab.' }
        }
        setTimeout(() => go(a.view), 2500) // after the report is on screen
        return { ok: true, text: `Opening ${a.view.replace(/-/g, ' ')}…` }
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

  const run = async (raw) => {
    const q = String(raw || '').trim()
    if (!q || busy) return
    jv.stop()
    setText('')
    setChip(null)
    setBusy(true)
    setSteps(blankSteps())
    const topic = classify(q)
    const entry = { id: `${Date.now()}-${Math.random()}`, q, topic, reply: '', results: [] }
    setLog((l) => [...l.slice(-19), { ...entry }])
    const update = (p) => {
      Object.assign(entry, p)
      setLog((l) => l.map((x) => (x.id === entry.id ? { ...entry } : x)))
    }
    curStep.current = 'understand'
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
      const { ev, notes } = await investigate(topic)
      step('investigate', notes.length ? 'done' : 'skip', notes.join(' · ') || 'no live data needed')
      // 3 suggest
      step('suggest', 'active', mode === 'advisor' ? 'Advisor mode' : 'Commander mode')
      const history = log.slice(-4).flatMap((x) => [
        { role: 'user', content: x.q },
        { role: 'assistant', content: x.reply || '' },
      ])
      const r = await api('/api/jarvis/ask', {
        method: 'POST',
        json: { text: q, context: evidenceText(topic, ev).trim(), history: history.filter((h) => h.content), mode },
      })
      step(
        'suggest',
        'done',
        r.trace?.engine === 'builtin' ? 'instant skill' : `${r.trace?.model || r.trace?.engine || 'model'}`,
      )
      update({ reply: r.reply })
      // 4 approve
      const acts = (r.actions || []).filter((a) => SUPPORTED.has(a.type))
      const other = (r.actions || []).filter((a) => !SUPPORTED.has(a.type) && a.type !== 'link')
      let approved = acts
      if (!acts.length) {
        step('approve', 'skip', other.length ? 'handled in the JARVIS console' : 'no action needed')
      } else if (needsApproval(acts, mode)) {
        step('approve', 'active', 'waiting for you')
        const say = 'I need your approval before I act.'
        const ok = await new Promise((resolve) => {
          setApproval({ actions: acts, resolve })
          void speak(say)
        })
        setApproval(null)
        approved = ok ? acts : []
        step('approve', ok ? 'done' : 'fail', ok ? 'approved' : 'declined — nothing was changed')
      } else {
        step('approve', 'done', 'Commander mode: safe actions run directly')
      }
      // 5 execute + 6 verify
      if (approved.length) {
        step('execute', 'active', approved.map(describeAction).join(', '))
        const results = []
        for (const a of approved) results.push({ action: describeAction(a), ...(await execute(a)) })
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
      step('report', 'done', prefs.muted ? 'on screen (voice muted)' : 'on screen and by voice')
      const tail = entry.results.length
        ? ' ' + entry.results.map((x) => (x.ok ? x.text : `That failed: ${x.text}`)).join(' ')
        : ''
      void speak((r.reply || '') + tail)
    } catch (e) {
      step(curStep.current, 'fail', e.message)
      update({ reply: `I couldn't complete that: ${e.message}` })
      void speak(`I couldn't complete that. ${e.message}`)
    } finally {
      setBusy(false)
    }
  }
  const runRef = useRef(run)
  runRef.current = run

  const wake = useMemo(() => {
    const w = (prefs.wake_word || 'jarvis').toLowerCase()
    return w.includes('altron') ? prefs.wake_word : `${prefs.wake_word || 'jarvis'}, altron`
  }, [prefs.wake_word])
  const voice = useVoiceCommand({
    onCommand: (cmd) => (cmd ? runRef.current(cmd) : jv.speak('Yes? I am listening.')),
    wakeWord: wake,
    lang: prefs.lang === 'auto' ? 'en-IN' : prefs.lang,
    handsFree,
    onBargeIn: jv.stop,
  })

  const pickChip = (c) => {
    if (c.tab) {
      setTab(c.tab)
      if (inbox) void speak(mailSentence(inbox))
      return
    }
    setChip(c)
    void speak(c.ask)
  }
  const pickOption = async (o) => {
    if (o.view) return go(o.view)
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

  const state = jv.speaking ? 'speaking' : voice.listening ? 'listening' : busy ? 'thinking' : 'online'
  const okCount = checks.filter((c) => c.state === 'ok').length

  return (
    <div className={`al al-${state}`} onPointerDown={jv.unlock}>
      <header className="al-top">
        <div className="al-brand">
          <AltronMark />
          <div>
            <h1>ALTRON</h1>
            <small>
              {state === 'online' ? 'System online' : state[0].toUpperCase() + state.slice(1) + '…'} ·{' '}
              {voice.listening ? 'Listening' : handsFree ? `Say “Hey ALTRON”` : 'Voice ready'}
            </small>
          </div>
        </div>
        <div className="al-modes" role="radiogroup" aria-label="Operating mode">
          <button
            role="radio"
            aria-checked={mode === 'advisor'}
            className={mode === 'advisor' ? 'on' : ''}
            onClick={() => setMode('advisor')}
            title="ALTRON asks questions, diagnoses and proposes the best solution before acting"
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
          <button className={tab === 'mail' ? 'on' : ''} onClick={() => setTab('mail')}>
            <Mail size={14} /> Inbox{inbox?.total ? <b>{inbox.total}</b> : null}
          </button>
          <button onClick={() => setShowVoice((v) => !v)} aria-expanded={showVoice} aria-label="Voice settings">
            <Settings2 size={15} />
          </button>
        </div>
        <span className={`al-badge ${booted ? 'on' : ''}`}>{booted ? 'ONLINE' : 'BOOTING'}</span>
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
        />
      )}

      <div className="al-grid">
        <section className="al-hero">
          <div className="al-pc">
            <img
              src="/images/altron-desk.webp"
              srcSet="/images/altron-desk-480.webp 480w, /images/altron-desk.webp 800w"
              sizes="(max-width: 900px) 92vw, 520px"
              alt="A person at a desk working with ALTRON on the computer"
              width="800"
              height="800"
            />
            {/* the live ALTRON screen, placed inside the pictured monitor */}
            <div className="al-monitor" aria-hidden />
            <div className="al-screen" aria-live="polite">
              <Wave jv={jv} active={state !== 'online'} />
              <div className="al-screen-text">
                <b>ALTRON</b>
                <span>{state === 'online' ? (booted ? 'ONLINE' : 'BOOTING') : state.toUpperCase()}</span>
              </div>
            </div>
          </div>
          <ul className="al-checks" aria-label="System checks">
            {checks.map((c) => (
              <li key={c.id} className={c.state}>
                {c.state === 'run' ? (
                  <Loader2 size={13} className="al-spin" />
                ) : c.state === 'ok' ? (
                  <Check size={13} />
                ) : c.state === 'warn' ? (
                  <CircleAlert size={13} />
                ) : (
                  <X size={13} />
                )}
                <b>{c.label}</b>
                <span>{c.detail}</span>
              </li>
            ))}
          </ul>
          <small className="al-sum">
            {booted ? `${okCount}/${checks.length} systems ready` : 'Initializing systems…'}
          </small>
        </section>

        <section className="al-main">
          {tab === 'mail' ? (
            <AltronMail status={mailStatus} onSpeak={speak} onInbox={setInbox} />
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
              {chip ? (
                <div className="al-options">
                  {chip.options.map((o) =>
                    o.apps ? (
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
                      <c.icon size={18} />
                      {c.label}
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
                  disabled={busy}
                />
                <button type="submit" className="al-send" disabled={busy || !text.trim()} aria-label="Send">
                  {busy ? <Loader2 size={18} className="al-spin" /> : <Send size={18} />}
                </button>
              </form>
              {voice.error && <div className="al-error">{voice.error}</div>}

              <ol className="al-steps" aria-label="Solution pipeline">
                {STEPS.map(([id, label, hint], i) => (
                  <li key={id} className={steps[id].state} title={hint}>
                    <i>{String(i + 1).padStart(2, '0')}</i>
                    <b>{label}</b>
                    <span>{steps[id].detail || hint}</span>
                  </li>
                ))}
              </ol>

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

              <div className="al-log" ref={logRef}>
                {log.map((x) => (
                  <div key={x.id} className="al-turn">
                    <div className="al-you">
                      <Search size={13} /> {x.q}
                      <small>{TOPIC_LABEL[x.topic]}</small>
                    </div>
                    <div className="al-reply">
                      {x.reply ? <Markdown text={x.reply} /> : <span className="al-dim">Working on it…</span>}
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
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      </div>
      <footer className="al-foot">
        ALTRON asks before it sends, publishes or changes anything, and reports failures instead of pretending.{' '}
        {!pcStatus?.enabled && pcStatus?.reason ? <span>PC control: {pcStatus.reason}</span> : null}
      </footer>
    </div>
  )
}

function VoicePanel({ prefs, update, greetOn, setGreetOn, handsFree, setHandsFree, sttSupported, onTest, jv }) {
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
        Personality
        <select value={prefs.persona} onChange={(e) => update({ persona: e.target.value })}>
          <option value="professional">Professional</option>
          <option value="deep">Deep &amp; powerful</option>
          <option value="command">Commander</option>
          <option value="calm">Calm</option>
          <option value="natural">Natural (Indian English)</option>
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
        Hands-free: “Hey ALTRON” wake word
      </label>
      <div className="al-voice-actions">
        <button onClick={onTest}>
          <Volume2 size={14} /> Test voice
        </button>
        <button onClick={jv.stop} disabled={!jv.speaking}>
          <Square size={13} /> Stop speaking
        </button>
        {jv.notice && <small>{jv.notice}</small>}
      </div>
    </div>
  )
}

/** Audio-reactive bars drawn inside the pictured monitor; flat and calm when idle. */
function Wave({ jv, active }) {
  const bars = useRef([])
  const activeRef = useRef(active)
  activeRef.current = active
  useEffect(() => {
    let raf = 0
    let t = 0
    const buf = new Uint8Array(256)
    const tick = () => {
      t += 0.05
      const an = jv.analyser()
      const n = bars.current.length
      if (an && jv.speaking) an.getByteFrequencyData(buf)
      bars.current.forEach((el, i) => {
        if (!el) return
        const v =
          an && jv.speaking
            ? buf[Math.floor((i / n) * 96)] / 255
            : (activeRef.current ? 0.45 : 0.12) * (0.5 + 0.5 * Math.sin(t * 3 + i * 0.5))
        el.style.transform = `scaleY(${(0.08 + v * 0.92).toFixed(3)})`
      })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [jv])
  return (
    <div className="al-wave" aria-hidden>
      {Array.from({ length: 28 }, (_, i) => (
        <i key={i} ref={(el) => (bars.current[i] = el)} />
      ))}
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

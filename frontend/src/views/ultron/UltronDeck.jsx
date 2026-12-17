// ULTRON command deck: "Ultron, …" by voice, text or hand gesture. Workspace Matrix modes (plan → Engage),
// Chronos briefing, Cerebro memory graph, Genesis lighting, Forge tools, gesture control and the deep-vocal warp.
// Inspired by github.com/AbuZar-Ansarii/Ultron (MIT); rebuilt on this platform's allow-listed, gated executors.
import {
  Activity,
  Brain,
  Clock3,
  Code2,
  Cpu,
  Gamepad2,
  Hammer,
  Hand,
  Lightbulb,
  Loader2,
  Mail,
  Mic,
  MicOff,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Volume2,
  Wand2,
  X,
  Zap,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { useVoiceCommand } from '../../lib/useVoiceCommand'
import { GESTURE_LABELS } from '../../lib/vision/gestures'
import { useVisionEngine } from '../../lib/vision/engine'
import { Markdown } from '../../components/Markdown'
import { UltronHud } from './UltronHud'
import { FocusBar, imageResult, modeOf, useFocus } from './UltronModes'
import { ULTRON_VOICE, useUltronTalk, useUltronVoice } from './ultronTalk'

export const HUD_MODES = {
  CODE: 'Developer focus',
  SEARCH: 'Research scan',
  PURGE: 'Clean-up',
  GHOST: 'Stealth / locked',
  SENTRY: 'Security watch',
  MATRIX: 'Overdrive',
  SONIC: 'Audio',
  COGNITION: 'Thinking',
}
const STATUS_TONE = { ok: 'ok', done: 'ok', pending: 'warn', skipped: 'warn', blocked: 'bad', failed: 'bad' }
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '')
const IMG = (name) => `/images/${name}.webp`

/** Open what the server asked the page to open: web pages in new tabs, app views through the router. */
export function openClient(steps, go) {
  let blocked = 0
  for (const s of steps || []) {
    if (s.kind === 'url' && s.url) {
      const w = window.open(s.url, '_blank', 'noopener,noreferrer')
      if (!w) blocked += 1
    } else if (s.kind === 'view' && s.view) go(s.view)
  }
  if (blocked) toast.err('Your browser blocked some tabs. Use the open links in the results.')
}

const TABS = [
  { id: 'command', label: 'Command', Icon: Sparkles, hue: '#ff3b3b' },
  {
    id: 'system',
    label: 'System check',
    Icon: Activity,
    hue: '#22c55e',
    img: 'life-computer-800',
    blurb: 'A real readiness check, measured now. Nothing is installed or changed; each problem comes with its fix.',
  },
  {
    id: 'matrix',
    label: 'Workspace matrix',
    Icon: Cpu,
    hue: '#a855f7',
    img: 'agentic-orchestration-800',
    blurb:
      'Say the trigger in English or Hinglish, or pick a mode. ULTRON shows every step first and only runs the ones you keep ticked.',
  },
  {
    id: 'chronos',
    label: 'Chronos',
    Icon: Clock3,
    hue: '#f59e0b',
    img: 'life-calendar-800',
    blurb: 'Your day at a glance: next task, overdue work, session length, fatigue and this machine’s load.',
  },
  {
    id: 'cerebro',
    label: 'Cerebro',
    Icon: Brain,
    hue: '#ec4899',
    img: 'life-memory-800',
    blurb:
      'One memory shared with JARVIS. Say “Ultron, remember …” or add it here; recall searches by meaning across what you saved and asked before.',
  },
  {
    id: 'forge',
    label: 'Forge',
    Icon: Hammer,
    hue: '#f97316',
    img: 'automation-platform-800',
    blurb:
      'Forge voice tools from steps ULTRON already trusts: allow-listed apps, https pages, volume, media, brightness, power plans, lights, modes and app pages. A tool is a list, never code, and is checked again every time it runs.',
  },
  {
    id: 'genesis',
    label: 'Genesis',
    Icon: Lightbulb,
    hue: '#eab308',
    img: 'ultron-nexus-640',
    blurb: 'Room lighting through Home Assistant: modes set the matching scene, or say “Ultron, lights crimson”.',
  },
  {
    id: 'gestures',
    label: 'Gestures',
    Icon: Hand,
    hue: '#06b6d4',
    img: 'command-hub-800',
    blurb:
      'Your hand runs ULTRON commands. Everything is processed in this browser; frames never leave your device. Hold a pose briefly; there is a cool-down between gestures.',
  },
  {
    id: 'voice',
    label: 'Voice',
    Icon: Volume2,
    hue: '#3b82f6',
    img: 'voice-assistant-800',
    blurb:
      'How ULTRON sounds: a lifelike Gemini voice, or free neural voices. Talk over him at any time and he stops to listen.',
  },
]

// how ULTRON hears you: open mic (default), wake word, or the mic button only
const LISTEN = [
  ['always', 'Always on', 'Just talk: every phrase is a command'],
  ['wake', 'Wake word', 'Starts with “Hey ULTRON …”'],
  ['push', 'Push to talk', 'Only when you tap the mic'],
]
const LISTEN_KEY = 'ultron.listen'

export function UltronDeck({ go }) {
  const [tab, setTab] = useState(() => sessionStorage.getItem('ultron.deck') || 'command')
  const [status, setStatus] = useState(null)
  const [hud, setHud] = useState('COGNITION')
  const [voiceOn, setVoiceOn] = useState(() => localStorage.getItem('ultron.speak') !== 'off')
  const [focus, setFocus] = useFocus()
  const { jv, prefs, setVoice, catalog } = useUltronVoice()
  // listening lives here (not in a tab) so ULTRON keeps hearing you on every tab while the page is open
  const [listen, setListen] = useState(() => localStorage.getItem(LISTEN_KEY) || 'always')
  const [micOff, setMicOff] = useState(false) // mute the open mic for this visit only
  const [boot, setBoot] = useState(null)
  const runRef = useRef(null)
  const voice = useVoiceCommand({
    onCommand: (c) => {
      if (c) void runRef.current?.(c, 'voice')
      else if (localStorage.getItem('ultron.speak') !== 'off') void jv.speak('Yes, Sir?') // the wake word alone
    },
    wakeWord: listen === 'wake' ? 'ultron' : '',
    lang: localStorage.getItem('life.sttLang') || 'en-IN',
    handsFree: listen !== 'push' && !micOff,
    paused: jv.speaking, // never obey its own voice coming back through the microphone
    minWords: listen === 'always' ? 2 : 1,
    onBargeIn: () => jv.stop(),
    name: 'ultron',
    isUser: jv.isUser, // talking over him interrupts him, as with a person
    isEcho: jv.isEcho, // its own voice coming back through the speakers is never the user
  })
  useEffect(() => localStorage.setItem(LISTEN_KEY, listen), [listen])
  useEffect(() => {
    api('/api/ultron/boot?check=false')
      .then(setBoot)
      .catch(() => {})
  }, [])

  // greet the owner by voice once per visit: right away if the page was opened by a click, otherwise on the
  // first tap or key press (browsers only allow sound after the user has interacted with the page)
  const greeted = useRef(sessionStorage.getItem('ultron.greeted') === '1')
  const greeting = boot?.greeting
  useEffect(() => {
    if (!greeting || greeted.current) return undefined
    const say = () => {
      if (greeted.current) return
      greeted.current = true
      sessionStorage.setItem('ultron.greeted', '1')
      jv.unlock()
      if (localStorage.getItem('ultron.speak') !== 'off') void jv.speak(greeting)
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
  }, [greeting, jv])

  const loadStatus = useCallback(() => {
    api('/api/ultron/status')
      .then(setStatus)
      .catch(() => {})
  }, [])
  useEffect(loadStatus, [loadStatus])
  useEffect(() => sessionStorage.setItem('ultron.deck', tab), [tab])
  useEffect(() => localStorage.setItem('ultron.speak', voiceOn ? 'on' : 'off'), [voiceOn])

  const {
    ask,
    busy,
    answer: last,
    setAnswer: setLast,
  } = useUltronTalk({
    focus,
    setFocus,
    jv,
    aloud: voiceOn,
    onDone: (r) => {
      if (r.hud) setHud(r.hud)
      if (r.client?.length) openClient(r.client, go)
      loadStatus()
    },
  })
  const run = ask
  runRef.current = run
  const current = TABS.find((t) => t.id === tab) || TABS[0]

  return (
    <div className="ud">
      <nav className="ud-tabs" role="tablist" aria-label="ULTRON modules">
        {TABS.map(({ id, label, Icon, hue }) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'on' : ''}
            style={{ '--h': hue }}
            onClick={() => setTab(id)}
          >
            <span className="ud-ti" aria-hidden="true">
              <Icon size={15} />
            </span>
            {label}
          </button>
        ))}
      </nav>
      <VoiceBadge voice={voice} jv={jv} busy={busy} listen={listen} micOff={micOff} />
      {tab !== 'command' && <TabHero t={current} />}
      {tab === 'command' && (
        <CommandTab
          {...{ run, busy, last, setLast, hud, setHud, status, jv, voiceOn, setVoiceOn, go, loadStatus }}
          {...{ voice, listen, setListen, micOff, setMicOff, boot, setBoot, setTab, focus, setFocus }}
        />
      )}
      {tab === 'system' && <SystemTab voice={voice} />}
      {tab === 'matrix' && <MatrixTab go={go} setHud={setHud} />}
      {tab === 'chronos' && <ChronosTab jv={jv} />}
      {tab === 'cerebro' && <CerebroTab />}
      {tab === 'forge' && <ForgeTab go={go} />}
      {tab === 'genesis' && <GenesisTab status={status} />}
      {tab === 'gestures' && <GesturesTab run={run} status={status} />}
      {tab === 'voice' && <VoiceTab jv={jv} prefs={prefs} setVoice={setVoice} catalog={catalog} />}
    </div>
  )
}

/** Live state of the microphone, shown on every tab. */
function VoiceBadge({ voice, jv, busy, listen, micOff }) {
  const [tone, label] = busy
    ? ['work', 'Working']
    : jv.speaking
      ? ['speak', 'Speaking']
      : voice.error
        ? ['bad', 'Mic blocked']
        : voice.listening
          ? ['live', listen === 'wake' ? 'Waiting for “Hey ULTRON”' : 'Listening']
          : listen === 'push'
            ? ['idle', 'Push to talk']
            : micOff
              ? ['idle', 'Mic muted']
              : ['idle', voice.sttSupported ? 'Mic starting' : 'Typing only']
  return (
    <span className={`ud-badge b-${tone}`} role="status">
      <i aria-hidden="true" /> {label}
    </span>
  )
}

function TabHero({ t }) {
  const { Icon } = t
  return (
    <header className="ud-hero" style={{ '--h': t.hue }}>
      <div className="ud-hero-text">
        <h2>
          <span className="ud-ti" aria-hidden="true">
            <Icon size={18} />
          </span>
          {t.label}
        </h2>
        <p>{t.blurb}</p>
      </div>
      {t.img ? <img src={IMG(t.img)} alt="" loading="lazy" /> : <div className="ud-hero-art" aria-hidden="true" />}
    </header>
  )
}

/* ------------------------------------------------------------------ command */
const EXAMPLES = [
  'Ultron, aaj mere coding ka man hai',
  'Ultron, check my emails, search AI/ML jobs and status report',
  'Ultron, volume 40',
  'Ultron, remember that my demo is on Friday',
  'Ultron, create a tool called launch sequence that opens VS Code, GitHub and Spotify with volume 40',
]
// one tap runs these (modes only show their plan; nothing runs until you press Engage)
const QUICK = [
  ['Status report', 'Ultron, status report', Activity, '#22c55e'],
  ['Check email', 'Ultron, check my emails', Mail, '#ef4444'],
  ['Coding mode', 'Ultron, coding mode', Code2, '#06b6d4'],
  ['Research mode', 'Ultron, research mode', Search, '#f59e0b'],
  ['Gaming mode', 'Ultron, gaming mode on', Gamepad2, '#a855f7'],
  ['Security watch', 'Ultron, security mode', ShieldCheck, '#ec4899'],
]

function CommandTab({
  run,
  busy,
  last,
  setLast,
  hud,
  setHud,
  status,
  jv,
  voiceOn,
  setVoiceOn,
  go,
  loadStatus,
  voice,
  listen,
  setListen,
  micOff,
  setMicOff,
  boot,
  setBoot,
  setTab,
  focus,
  setFocus,
}) {
  const [text, setText] = useState('')
  const submit = (e) => {
    e.preventDefault()
    jv.unlock()
    const t = text.trim()
    if (!t) return
    setText('')
    void run(t)
  }
  const askImage = async (read, name) => {
    const question = text.trim()
    const out = imageResult(question, name, await read(question))
    setLast({ ...out, id: `image-${Date.now()}` })
    if (voiceOn) void jv.speak(out.reply)
    setText('')
  }
  const log = status?.log || []
  const push = listen === 'push'
  const micClick = () => {
    jv.unlock()
    if (jv.speaking) jv.stop()
    else if (!push) setMicOff(!micOff)
    else if (voice.listening) voice.stopListening()
    else voice.listenOnce()
  }
  const live = busy
    ? 'Working on it…'
    : jv.speaking
      ? 'Speaking… say “stop” to interrupt'
      : voice.listening
        ? voice.interim || (listen === 'wake' ? 'Say “Hey ULTRON” and your command' : 'Listening… just talk')
        : push
          ? 'Tap the mic and talk'
          : micOff
            ? 'Microphone muted. Tap the mic to listen again'
            : ' '
  return (
    <div className="ud-command">
      <div className="ud-main">
        {boot && !boot.dismissed && (
          <section className="ud-greet" aria-live="polite">
            <img src={IMG('ultron-sentinel-640')} alt="" />
            <div>
              <small>ULTRON online</small>
              <p>{boot.greeting}</p>
              <div className="ud-row">
                <button
                  className="btn sm primary"
                  onClick={() => {
                    jv.unlock()
                    void jv.speak(boot.greeting)
                  }}
                >
                  <Volume2 size={14} /> Replay greeting
                </button>
                <button className="btn sm ghost" onClick={() => setTab('system')}>
                  <Activity size={14} /> Run system check
                </button>
              </div>
            </div>
            <button className="ud-x" onClick={() => setBoot({ ...boot, dismissed: true })} aria-label="Hide greeting">
              <X size={14} />
            </button>
          </section>
        )}
        <section className="ud-stage">
          <UltronHud mode={hud} analyser={jv.analyser} active={busy || jv.speaking || voice.listening} />
          <div className="ud-stage-meta">
            <span className={`ud-mode m-${hud.toLowerCase()}`}>{hud}</span>
            <small>{HUD_MODES[hud]}</small>
          </div>
          <p className="ud-live" role="status" aria-live="polite">
            {live}
          </p>
          <button
            className={`ud-mic${voice.listening ? ' on' : ''}${jv.speaking ? ' speaking' : ''}${micOff && !push ? ' muted' : ''}`}
            onClick={micClick}
            disabled={!voice.sttSupported && !jv.speaking}
            aria-label={
              jv.speaking
                ? 'Interrupt ULTRON'
                : push
                  ? voice.listening
                    ? 'Stop listening'
                    : 'Talk to ULTRON'
                  : micOff
                    ? 'Turn the microphone on'
                    : 'Mute the microphone'
            }
          >
            {jv.speaking ? <Volume2 size={26} /> : micOff && !push ? <MicOff size={26} /> : <Mic size={26} />}
          </button>
        </section>

        <FocusBar focus={focus} setFocus={setFocus} go={go} disabled={busy} onImage={askImage} />
        <form className="ud-input" onSubmit={submit}>
          <label className="sr-only" htmlFor="ud-text">
            Command for ULTRON
          </label>
          <input
            id="ud-text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Type or just talk: Ultron, … (English, हिन्दी or Hinglish)"
            maxLength={2000}
          />
          <button className="btn primary" disabled={busy || !text.trim()} aria-label="Send command">
            {busy ? <Loader2 size={16} className="ud-spin" /> : <Send size={16} />}
          </button>
        </form>
        <div className="ud-chips" aria-label="Try saying">
          {(focus === 'assistant' ? EXAMPLES : modeOf(focus).ask).map((x) => (
            <button key={x} className="ud-chip" onClick={() => setText(x)}>
              <Sparkles size={12} aria-hidden="true" /> {x}
            </button>
          ))}
        </div>

        {last && (
          <Result
            key={last.id || last.q}
            r={last}
            go={go}
            onClose={() => setLast(null)}
            setHud={setHud}
            onChange={loadStatus}
          />
        )}
      </div>

      <aside className="ud-side">
        <section className="ud-card c-voice">
          <h3>
            <Radio size={15} /> Voice control
          </h3>
          <div className="ud-seg" role="radiogroup" aria-label="How ULTRON listens">
            {LISTEN.map(([id, label, hint]) => (
              <button
                key={id}
                role="radio"
                aria-checked={listen === id}
                className={listen === id ? 'on' : ''}
                onClick={() => {
                  jv.unlock()
                  setMicOff(false)
                  setListen(id)
                }}
                title={hint}
              >
                {label}
              </button>
            ))}
          </div>
          <small className="ud-hint">{LISTEN.find(([id]) => id === listen)?.[2]}</small>
          <label className="ud-toggle">
            <input type="checkbox" checked={voiceOn} onChange={(e) => setVoiceOn(e.target.checked)} />
            <span aria-hidden="true" /> Speak replies aloud
          </label>
          {!voice.sttSupported && <p className="ud-note">Voice input needs Chrome or Edge. Typing works everywhere.</p>}
          {voice.error && <p className="ud-note warn">{voice.error}</p>}
          {jv.notice && <p className="ud-note">{jv.notice}</p>}
        </section>

        <section className="ud-card c-quick">
          <h3>
            <Zap size={15} /> Quick actions
          </h3>
          <div className="ud-quick">
            {QUICK.map(([label, cmd, Icon, hue]) => (
              <button
                key={label}
                style={{ '--h': hue }}
                disabled={busy}
                onClick={() => {
                  jv.unlock()
                  void run(cmd)
                }}
              >
                <span className="ud-ti" aria-hidden="true">
                  <Icon size={16} />
                </span>
                {label}
              </button>
            ))}
          </div>
        </section>

        {status && !status.pc.enabled && (
          <p className="ud-note">
            <b>PC controls are off here.</b> {status.pc.reason} Web pages, memory, briefings and tools still work.
          </p>
        )}

        <section className="ud-card c-log">
          <h3>
            <Activity size={15} /> Activity
          </h3>
          {!log.length ? (
            <p className="ud-empty">Nothing yet. Say “Ultron, status report”.</p>
          ) : (
            <ul className="ud-log">
              {log.map((r) => (
                <li key={r.id}>
                  <time>{clock(r.created_at)}</time>
                  <span className={`ud-dot ${STATUS_TONE[r.status] || ''}`} title={r.status} />
                  <b>{r.text}</b>
                  <span>{r.reply}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </aside>
    </div>
  )
}

export function Result({ r, go, onClose, setHud, onChange }) {
  const [engaged, setEngaged] = useState(null)
  const [purged, setPurged] = useState(null)
  const [working, setWorking] = useState(false)
  const plan = r.plan
  const [picked, setPicked] = useState(() => new Set((plan?.steps || []).filter((s) => s.ok).map((s) => s.id)))
  const engage = async () => {
    setWorking(true)
    try {
      const out = await api(`/api/ultron/modes/${plan.mode}/engage`, { method: 'POST', json: { steps: [...picked] } })
      setEngaged(out)
      setHud(out.hud)
      openClient(out.client, go)
      onChange()
    } catch (e) {
      toast.err(e.message)
    } finally {
      setWorking(false)
    }
  }
  const purge = async (action) => {
    setWorking(true)
    try {
      const out = await api(`/api/jarvis/computer/organize/${r.purge.id}/${action}`, { method: 'POST' })
      setPurged({ action, ...out })
    } catch (e) {
      toast.err(e.message)
    } finally {
      setWorking(false)
    }
  }
  return (
    <section className={`ud-result s-${STATUS_TONE[r.status] || 'ok'}`} aria-live="polite">
      <button className="ud-x" onClick={onClose} aria-label="Dismiss">
        <X size={14} />
      </button>
      <small className="ud-q">“{r.q}”</small>
      {r.image && <img className="um-shot" src={r.image} alt="The image you added" />}
      {r.kind === 'chat' || r.kind === 'vision' ? (
        <Markdown text={r.reply} streaming={r.streaming} />
      ) : (
        <p className="ud-reply">{r.reply}</p>
      )}
      {r.used && <small className="um-used">Answered in {modeOf(r.used).label} mode</small>}
      {r.note && <small className="um-used">{r.note}</small>}
      {r.task && (
        <p>
          <button className="btn sm primary" onClick={() => go('agent-control')}>
            Track this task
          </button>
        </p>
      )}
      {plan && (
        <div className="ud-plan">
          <h4>
            {plan.name} <span>· {plan.about}</span>
          </h4>
          <ul>
            {plan.steps.map((s) => (
              <li key={s.id} className={s.ok ? '' : 'off'}>
                <label>
                  <input
                    type="checkbox"
                    disabled={!s.ok || Boolean(engaged)}
                    checked={picked.has(s.id)}
                    onChange={(e) => {
                      const n = new Set(picked)
                      if (e.target.checked) n.add(s.id)
                      else n.delete(s.id)
                      setPicked(n)
                    }}
                  />
                  {s.label}
                  {s.where === 'browser' && <em> (new tab)</em>}
                  {s.risk && <span className={`ud-risk r-${s.risk}`}>{s.risk} risk</span>}
                </label>
                {!s.ok && <small>{s.why}</small>}
              </li>
            ))}
          </ul>
          {!engaged ? (
            <button className="btn primary" onClick={engage} disabled={working || !picked.size}>
              {working ? <Loader2 size={14} className="ud-spin" /> : <Play size={14} />} Engage
            </button>
          ) : (
            <StepResults out={engaged} />
          )}
        </div>
      )}
      {r.results && <StepResults out={r} />}
      {r.purge && (
        <div className="ud-plan">
          <h4>
            Downloads clean-up <span>· {r.purge.count} files</span>
          </h4>
          <ul>
            {Object.entries(r.purge.groups || {}).map(([k, n]) => (
              <li key={k}>
                {n} → {k}/
              </li>
            ))}
          </ul>
          {!purged ? (
            <button className="btn primary" onClick={() => purge('apply')} disabled={working || !r.purge.count}>
              Move {r.purge.count} files
            </button>
          ) : purged.action === 'apply' ? (
            <p>
              Moved {purged.moved}.{' '}
              <button className="btn sm" onClick={() => purge('undo')} disabled={working}>
                Undo
              </button>
            </p>
          ) : (
            <p>Restored {purged.restored ?? ''} files.</p>
          )}
        </div>
      )}
      {r.parts && (
        <ol className="ud-parts">
          {r.parts.map((p, i) => (
            <li key={i} className={STATUS_TONE[p.status]}>
              <b>{p.q}</b>
              <span>{p.reply}</span>
              {p.plan && <small>Open it from the Workspace matrix tab to engage.</small>}
            </li>
          ))}
        </ol>
      )}
      {!r.results && r.client?.some((c) => c.kind === 'url') && (
        <p className="ud-links">
          {r.client
            .filter((c) => c.kind === 'url')
            .map((c) => (
              <a key={c.url} href={c.url} target="_blank" rel="noopener noreferrer">
                {c.label || c.url}
              </a>
            ))}
        </p>
      )}
      {r.email?.items?.length > 0 && <EmailList email={r.email} />}
      {r.briefing && <Briefing b={r.briefing} />}
      {r.recall?.results?.length > 0 && (
        <ul className="ud-recall">
          {r.recall.results.map((x) => (
            <li key={x.id}>
              <b>{Math.round(x.score * 100)}%</b> {x.text}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function StepResults({ out }) {
  return (
    <>
      <ul className="ud-steps">
        {out.results.map((s, i) => (
          <li key={`${s.id || s.kind}-${i}`} className={STATUS_TONE[s.status]}>
            <b>{s.status}</b> {s.label}
            {s.kind === 'url' && s.url && (
              <a href={s.url} target="_blank" rel="noopener noreferrer">
                open
              </a>
            )}
            {s.detail && <small>{s.detail}</small>}
          </li>
        ))}
      </ul>
      <p className="ud-sum">{out.summary}</p>
    </>
  )
}

const EMAIL_TAGS = [
  ['urgent', 'Urgent'],
  ['interview', 'Interview'],
  ['job', 'Job'],
  ['invoice', 'Invoice'],
  ['reply', 'Needs reply'],
]

function EmailList({ email }) {
  const tags = (uid) => EMAIL_TAGS.filter(([k]) => email.groups[k]?.includes(uid))
  return (
    <ul className="ud-mail">
      {email.items.map((m) => (
        <li key={m.uid}>
          <b>{m.from_name}</b> <span>{m.subject}</span>
          {tags(m.uid).map(([k, l]) => (
            <em key={k} className={`ud-tag t-${k}`}>
              {l}
            </em>
          ))}
        </li>
      ))}
    </ul>
  )
}

/* ------------------------------------------------------------------ system check */
const TONE_ICON = { ok: '✓', warn: '!', fail: '✕' }

/** Checks only the browser can do: microphone, speakers, speech recognition, notifications. */
async function browserChecks(voice) {
  const rows = []
  const add = (check, ok, detail, fix = '') =>
    rows.push({ check, status: ok ? 'ok' : ok === null ? 'warn' : 'fail', detail, fix: ok ? '' : fix })
  let devices = []
  try {
    devices = (await navigator.mediaDevices?.enumerateDevices?.()) || []
  } catch {
    devices = []
  }
  const mics = devices.filter((d) => d.kind === 'audioinput').length
  const outs = devices.filter((d) => d.kind === 'audiooutput').length
  add('Microphone', mics > 0, mics ? `${mics} found` : 'none found', 'Plug in or enable a microphone.')
  add('Speakers', outs > 0 ? true : null, outs ? `${outs} found` : 'not reported by this browser')
  add(
    'Speech recognition',
    voice.sttSupported,
    voice.sttSupported ? 'available' : 'not supported here',
    'Use Chrome or Edge for voice input.',
  )
  const n = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
  add('Notifications', n === 'granted' ? true : null, n)
  add('Internet (this device)', navigator.onLine, navigator.onLine ? 'online' : 'offline', 'Check your connection.')
  return { title: 'This device · browser', checks: rows }
}

function SystemTab({ voice }) {
  const [report, setReport] = useState(null)
  const [local, setLocal] = useState(null)
  const [busy, setBusy] = useState(false)
  const check = useCallback(async () => {
    setBusy(true)
    try {
      const [b, l] = await Promise.all([api('/api/ultron/boot?check=true'), browserChecks(voice)])
      setReport(b.report)
      setLocal(l)
    } catch (e) {
      toast.err(e.message)
    } finally {
      setBusy(false)
    }
  }, [voice])
  useEffect(() => {
    void check()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const sections = report ? [local, ...report.sections].filter(Boolean) : []
  const all = sections.flatMap((s) => s.checks)
  const count = (st) => all.filter((c) => c.status === st).length
  return (
    <div>
      <div className="ud-row">
        <button className="btn" onClick={check} disabled={busy}>
          {busy ? <Loader2 size={14} className="ud-spin" /> : <RefreshCw size={14} />} Run check again
        </button>
        {report && (
          <span className="ud-sum">
            {count('ok')} ready · {count('warn')} optional or not connected · {count('fail')} need attention
          </span>
        )}
      </div>
      {!report && busy && <p className="ud-empty">Checking every system…</p>}
      {report?.actions.length > 0 && (
        <section className="ud-panel">
          <h3>Recommended actions</h3>
          <ol className="ud-actions">
            {report.actions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ol>
        </section>
      )}
      <div className="ud-sysgrid">
        {sections.map((s) => (
          <section key={s.title} className="ud-panel">
            <h3>{s.title}</h3>
            <ul className="ud-checks">
              {s.checks.map((c) => (
                <li key={c.check} className={`c-${c.status}`}>
                  <i aria-label={c.status}>{TONE_ICON[c.status]}</i>
                  <b>{c.check}</b>
                  <span>{c.detail}</span>
                  {c.fix && <small>{c.fix}</small>}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ matrix */
function MatrixTab({ go, setHud }) {
  const [modes, setModes] = useState(null)
  const [open, setOpen] = useState(null)
  useEffect(() => {
    api('/api/ultron/modes')
      .then((d) => setModes(d.modes))
      .catch((e) => toast.err(e.message))
  }, [])
  if (!modes) return <p className="ud-empty">Loading modes…</p>
  return (
    <div>
      <div className="ud-modes">
        {modes.map((m) => (
          <article key={m.mode} className={`ud-modecard m-${m.hud.toLowerCase()}`}>
            <header>
              <span className="ud-mode">{m.hud}</span>
              <h3>{m.name}</h3>
            </header>
            <p>{m.about}</p>
            <ul className="ud-say">
              {m.examples.map((x) => (
                <li key={x}>“{x}”</li>
              ))}
            </ul>
            <small>
              {m.steps.filter((s) => s.ok).length} of {m.steps.length} steps available here
            </small>
            <button className="btn sm" onClick={() => setOpen(open === m.mode ? null : m.mode)}>
              {open === m.mode ? 'Close' : 'Review & engage'}
            </button>
            {open === m.mode && (
              <Result
                r={{ q: m.examples[0], reply: m.about, status: 'pending', plan: m }}
                go={go}
                setHud={setHud}
                onClose={() => setOpen(null)}
                onChange={() => {}}
              />
            )}
          </article>
        ))}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ chronos */
function Briefing({ b }) {
  const f = b.fatigue
  return (
    <div className="ud-brief">
      <div className="ud-stat">
        <span>Next task</span>
        <b>{b.next_task ? b.next_task.title : 'Clear'}</b>
        {b.next_task?.time && <small>{b.next_task.time}</small>}
      </div>
      <div className="ud-stat">
        <span>Overdue</span>
        <b className={b.overdue ? 'bad' : ''}>{b.overdue}</b>
      </div>
      <div className="ud-stat">
        <span>Work session</span>
        <b>{b.session_min} min</b>
      </div>
      <div className={`ud-stat fat-${f.level}`}>
        <span>Fatigue</span>
        <b>
          {f.score}/100 · {f.level}
        </b>
        <small>{f.reasons.join(', ') || 'no warning signs'}</small>
      </div>
      {b.machine.cpu !== null && (
        <div className="ud-stat">
          <span>{b.machine.where}</span>
          <b>
            CPU {b.machine.cpu}% · RAM {b.machine.memory}%
          </b>
          {b.machine.battery && (
            <small>
              Battery {b.machine.battery.percent}%{b.machine.battery.plugged ? ' · charging' : ''}
            </small>
          )}
        </div>
      )}
    </div>
  )
}

function ChronosTab({ jv }) {
  const [b, setB] = useState(null)
  const [busy, setBusy] = useState('')
  const load = useCallback(() => {
    api('/api/ultron/chronos')
      .then(setB)
      .catch((e) => toast.err(e.message))
  }, [])
  useEffect(load, [load])
  const power = async (plan) => {
    setBusy(plan)
    try {
      toast.ok((await api('/api/ultron/power', { method: 'POST', json: { plan } })).message)
    } catch (e) {
      toast.err(e.message)
    } finally {
      setBusy('')
    }
  }
  if (!b) return <p className="ud-empty">Reading the timeline…</p>
  return (
    <div>
      <section className="ud-panel ud-chronos">
        <div className="ud-time">{b.time}</div>
        <p>{b.speech}</p>
        <div className="ud-row">
          <button
            className="btn sm"
            onClick={() => {
              jv.unlock()
              void jv.speak(b.speech)
            }}
          >
            <Volume2 size={14} /> Read it to me
          </button>
          <button className="btn sm ghost" onClick={load}>
            Refresh
          </button>
        </div>
      </section>
      <Briefing b={b} />
      <section className="ud-panel">
        <h3>Power plan</h3>
        <p className="ud-lead">
          Overdrive switches Windows to the high-performance plan; balanced puts it back. Needs local PC control.
        </p>
        <div className="ud-row">
          {[
            ['overdrive', 'Overdrive'],
            ['balanced', 'Balanced'],
            ['saver', 'Power saver'],
          ].map(([k, l]) => (
            <button
              key={k}
              className={`btn sm${k === 'overdrive' ? ' primary' : ''}`}
              onClick={() => power(k)}
              disabled={!!busy}
            >
              {busy === k ? <Loader2 size={14} className="ud-spin" /> : null} {l}
            </button>
          ))}
        </div>
      </section>
      {b.tasks?.length > 0 && (
        <section className="ud-panel">
          <h3>Today</h3>
          <ul className="ud-tasks">
            {b.tasks.map((t) => (
              <li key={t.id} className={t.done ? 'done' : t.overdue ? 'late' : ''}>
                <time>{t.time || '—'}</time> {t.title}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ cerebro */
function CerebroTab() {
  const [g, setG] = useState(null)
  const [q, setQ] = useState('')
  const [found, setFound] = useState(null)
  const [fact, setFact] = useState('')
  const load = useCallback(() => {
    api('/api/ultron/cerebro')
      .then(setG)
      .catch((e) => toast.err(e.message))
  }, [])
  useEffect(load, [load])
  const search = async (e) => {
    e.preventDefault()
    if (q.trim().length < 2) return
    try {
      setFound(await api(`/api/ultron/cerebro/recall?q=${encodeURIComponent(q.trim())}`))
    } catch (err) {
      toast.err(err.message)
    }
  }
  const add = async (e) => {
    e.preventDefault()
    try {
      await api('/api/ultron/cerebro', { method: 'POST', json: { content: fact.trim() } })
      setFact('')
      load()
    } catch (err) {
      toast.err(err.message)
    }
  }
  const forget = async (id) => {
    try {
      await api(`/api/ultron/cerebro/${id}`, { method: 'DELETE' })
      load()
    } catch (err) {
      toast.err(err.message)
    }
  }
  return (
    <div>
      <div className="ud-two">
        <form className="ud-panel" onSubmit={search}>
          <h3>Recall</h3>
          <div className="ud-input">
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="e.g. my exam dates"
              aria-label="Recall"
            />
            <button className="btn">Search</button>
          </div>
          {found &&
            (found.results.length ? (
              <ul className="ud-recall">
                {found.results.map((x) => (
                  <li key={x.id}>
                    <b>{Math.round(x.score * 100)}%</b> <em>{x.kind}</em> {x.text}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="ud-empty">No match.</p>
            ))}
        </form>
        <form className="ud-panel" onSubmit={add}>
          <h3>Remember</h3>
          <div className="ud-input">
            <input
              value={fact}
              onChange={(e) => setFact(e.target.value)}
              placeholder="A fact, preference or rule"
              aria-label="New memory"
            />
            <button className="btn primary" disabled={fact.trim().length < 3}>
              <Plus size={14} /> Save
            </button>
          </div>
        </form>
      </div>
      {g && <MemoryGraph g={g} onForget={forget} />}
    </div>
  )
}

/** Memories (outer ring) linked to the topics they share (inner ring). */
function MemoryGraph({ g, onForget }) {
  const [hover, setHover] = useState(null)
  const topics = g.nodes.filter((n) => n.type === 'topic')
  const mems = g.nodes.filter((n) => n.type !== 'topic')
  if (!mems.length) return <p className="ud-empty">Cerebro is empty. Teach it something.</p>
  const pos = {}
  const place = (list, r) =>
    list.forEach((n, i) => {
      const a = (2 * Math.PI * i) / list.length - Math.PI / 2
      pos[n.id] = [Math.cos(a) * r, Math.sin(a) * r]
    })
  place(topics, 120)
  place(mems, 250)
  const lit = hover
    ? new Set(g.edges.filter((e) => e.from === hover || e.to === hover).flatMap((e) => [e.from, e.to]))
    : null
  return (
    <section className="ud-panel">
      <h3>
        Memory graph{' '}
        <small>
          · {g.memories} memories · {g.topics} topics
        </small>
      </h3>
      <svg viewBox="-330 -300 660 600" className="ud-graph" role="img" aria-label="Memory graph">
        {g.edges.map((e, i) => (
          <line
            key={i}
            x1={pos[e.from]?.[0]}
            y1={pos[e.from]?.[1]}
            x2={pos[e.to]?.[0]}
            y2={pos[e.to]?.[1]}
            className={lit && lit.has(e.from) && lit.has(e.to) ? 'lit' : ''}
          />
        ))}
        {topics.map((n) => (
          <g
            key={n.id}
            transform={`translate(${pos[n.id]})`}
            onMouseEnter={() => setHover(n.id)}
            onMouseLeave={() => setHover(null)}
          >
            <circle r={6 + Math.min(10, n.weight * 2)} className="topic" />
            <text y={-12 - Math.min(10, n.weight * 2)} textAnchor="middle">
              {n.label}
            </text>
          </g>
        ))}
        {mems.map((n) => (
          <g
            key={n.id}
            transform={`translate(${pos[n.id]})`}
            onMouseEnter={() => setHover(n.id)}
            onMouseLeave={() => setHover(null)}
          >
            <circle r={7} className={`mem ${n.type}`} />
            <title>{n.label}</title>
          </g>
        ))}
      </svg>
      <ul className="ud-memlist">
        {mems.map((n) => (
          <li
            key={n.id}
            className={hover === n.id ? 'lit' : ''}
            onMouseEnter={() => setHover(n.id)}
            onMouseLeave={() => setHover(null)}
          >
            <em>{n.type}</em> {n.label}
            <button className="ud-icon" onClick={() => onForget(n.id.slice(2))} aria-label={`Forget: ${n.label}`}>
              <Trash2 size={13} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/* ------------------------------------------------------------------ forge */
function ForgeTab({ go }) {
  const [d, setD] = useState(null)
  const [desc, setDesc] = useState('opens VS Code, GitHub and Spotify with volume 40 and cyan lights')
  const [draft, setDraft] = useState({ name: 'Launch sequence', trigger: 'launch sequence', steps: [] })
  const [out, setOut] = useState(null)
  const load = useCallback(() => {
    api('/api/ultron/forge')
      .then(setD)
      .catch((e) => toast.err(e.message))
  }, [])
  useEffect(load, [load])
  const parse = async () => {
    try {
      const r = await api('/api/ultron/forge/parse', { method: 'POST', json: { text: desc } })
      setDraft((x) => ({ ...x, steps: r.steps }))
      if (!r.steps.length) toast.err('No allowed steps found. Name apps, sites, volume, lights or a mode.')
    } catch (e) {
      toast.err(e.message)
    }
  }
  const save = async () => {
    try {
      await api('/api/ultron/forge', {
        method: 'POST',
        json: { name: draft.name, trigger: draft.trigger, steps: draft.steps.map(({ kind, arg }) => ({ kind, arg })) },
      })
      toast.ok(`Tool forged. Say “Ultron, ${draft.trigger}”.`)
      setDraft({ name: '', trigger: '', steps: [] })
      load()
    } catch (e) {
      toast.err(e.message)
    }
  }
  const runIt = async (m) => {
    try {
      const r = await api(`/api/ultron/forge/${m.id}/run`, { method: 'POST' })
      setOut(r)
      openClient(r.client, go)
      load()
    } catch (e) {
      toast.err(e.message)
    }
  }
  const del = async (m) => {
    try {
      await api(`/api/ultron/forge/${m.id}`, { method: 'DELETE' })
      load()
    } catch (e) {
      toast.err(e.message)
    }
  }
  return (
    <div>
      <section className="ud-panel">
        <h3>
          <Wand2 size={15} /> Describe the tool
        </h3>
        <div className="ud-input">
          <input
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            aria-label="Describe the tool"
            maxLength={1000}
          />
          <button className="btn" onClick={parse} disabled={desc.trim().length < 2}>
            Build steps
          </button>
        </div>
        <div className="ud-form">
          <label>
            Name
            <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} maxLength={60} />
          </label>
          <label>
            Trigger phrase
            <input
              value={draft.trigger}
              onChange={(e) => setDraft({ ...draft, trigger: e.target.value })}
              maxLength={120}
            />
          </label>
        </div>
        {draft.steps.length > 0 && (
          <ol className="ud-forgesteps">
            {draft.steps.map((s, i) => (
              <li key={`${s.kind}-${s.arg}`}>
                <em>{s.kind}</em> {s.label}
                <button
                  className="ud-icon"
                  onClick={() => setDraft({ ...draft, steps: draft.steps.filter((_, j) => j !== i) })}
                  aria-label={`Remove ${s.label}`}
                >
                  <X size={13} />
                </button>
              </li>
            ))}
          </ol>
        )}
        <button className="btn primary" onClick={save} disabled={!draft.steps.length || draft.name.trim().length < 2}>
          <Hammer size={14} /> Forge tool
        </button>
      </section>
      <section className="ud-panel">
        <h3>Your tools</h3>
        {!d?.macros?.length ? (
          <p className="ud-empty">
            No tools yet. Or say: “Ultron, create a tool called focus that opens Notion and volume 20”.
          </p>
        ) : (
          <ul className="ud-macros">
            {d.macros.map((m) => (
              <li key={m.id}>
                <div>
                  <b>{m.name}</b>{' '}
                  <small>
                    say “{m.trigger}” · ran {m.runs}×
                  </small>
                  <p>{m.steps.map((s) => s.label).join(' → ')}</p>
                </div>
                <button className="btn sm" onClick={() => runIt(m)}>
                  <Play size={13} /> Run
                </button>
                <button className="ud-icon" onClick={() => del(m)} aria-label={`Delete ${m.name}`}>
                  <Trash2 size={14} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {out && <StepResults out={out} />}
      </section>
    </div>
  )
}

/* ------------------------------------------------------------------ genesis */
const SCENE_COLOR = { crimson: '#dc1428', cyan: '#00dcff', amber: '#ff9628', daylight: '#f4f1e6', stealth: '#111' }

function GenesisTab({ status }) {
  const [busy, setBusy] = useState('')
  const set = async (scene) => {
    setBusy(scene)
    try {
      toast.ok((await api('/api/ultron/genesis/scene', { method: 'POST', json: { scene } })).message)
    } catch (e) {
      toast.err(e.message)
    } finally {
      setBusy('')
    }
  }
  const lights = status?.lights
  return (
    <div>
      {lights && !lights.connected && (
        <section className="ud-panel ud-setup">
          <h3>Connect your lights</h3>
          <ol>
            <li>In Home Assistant, open your profile → Security → create a long-lived access token.</li>
            <li>
              Add to <code>backend/.env</code>: <code>HOME_ASSISTANT_URL=http://homeassistant.local:8123</code>,{' '}
              <code>HOME_ASSISTANT_TOKEN=…</code> and <code>HOME_ASSISTANT_LIGHTS=light.desk,light.ceiling</code>.
            </li>
            <li>Restart the backend. The backend must be able to reach Home Assistant (same network).</li>
          </ol>
        </section>
      )}
      {lights?.connected && <p className="ud-note">Connected: {lights.lights.join(', ')}</p>}
      <div className="ud-scenes">
        {(status?.scenes || []).map((s) => (
          <button
            key={s.key}
            className="ud-scene"
            style={{ '--c': SCENE_COLOR[s.key] }}
            onClick={() => set(s.key)}
            disabled={!lights?.connected || !!busy}
          >
            <i aria-hidden="true" />
            {busy === s.key ? <Loader2 size={14} className="ud-spin" /> : null} {s.label}
          </button>
        ))}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ gestures */
const NO_GESTURES = {}

function GesturesTab({ run, status }) {
  const map = status?.gestures || NO_GESTURES
  const [vision, setVision] = useState(null)
  const [fired, setFired] = useState([])
  const canvas = useRef(null)
  useEffect(() => {
    api('/api/jarvis/settings')
      .then((s) => setVision(s.vision))
      .catch(() => setVision({}))
  }, [])
  const prefs = useMemo(
    () => ({
      ...(vision || {}),
      detect_objects: false,
      detect_pose: false,
      detect_face: false,
      detect_hands: true,
      gestures_enabled: true,
      gesture_map: Object.fromEntries(Object.keys(GESTURE_LABELS).map((g) => [g, map[g] || 'none'])),
    }),
    [vision, map],
  )
  const eyes = useVisionEngine({
    prefs,
    onCommand: (command, gesture) => {
      setFired((f) => [{ gesture, command, t: Date.now() }, ...f].slice(0, 8))
      if (command === 'listen') toast.ok('Open palm: go to Command and speak.')
      else void run(command, 'gesture')
    },
    onAlert: () => {},
  })
  useEffect(() => {
    let raf = 0
    const draw = () => {
      const cv = canvas.current
      if (cv) {
        const w = cv.clientWidth
        const h = cv.clientHeight
        if (cv.width !== w || cv.height !== h) {
          cv.width = w
          cv.height = h
        }
        const g = cv.getContext('2d')
        if (g) eyes.render(g, w, h, {})
      }
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [eyes])
  useEffect(() => () => eyes.stop(), []) // eslint-disable-line react-hooks/exhaustive-deps
  const live = eyes.ui.status === 'live'
  return (
    <div>
      <div className="ud-two">
        <section className="ud-panel">
          <canvas ref={canvas} className="ud-cam" aria-label="Camera with hand tracking" />
          <div className="ud-row">
            {!live ? (
              <button className="btn primary" onClick={() => eyes.start({ kind: 'camera' })} disabled={!vision}>
                <Hand size={14} /> Start camera
              </button>
            ) : (
              <button className="btn" onClick={() => eyes.stop()}>
                Stop camera
              </button>
            )}
            <small>{eyes.ui.status === 'starting' ? 'Loading hand model…' : eyes.ui.error || ''}</small>
          </div>
        </section>
        <section className="ud-panel">
          <h3>Gesture map</h3>
          <ul className="ud-gmap">
            {Object.entries(map).map(([g, c]) => (
              <li key={g} className={eyes.ui.lastGesture?.gesture === g ? 'lit' : ''}>
                <b>{GESTURE_LABELS[g] || g}</b> <span>→ {c}</span>
              </li>
            ))}
          </ul>
          {fired.length > 0 && (
            <>
              <h3>Recent</h3>
              <ul className="ud-log">
                {fired.map((f) => (
                  <li key={f.t}>
                    <b>{GESTURE_LABELS[f.gesture] || f.gesture}</b> <span>{f.command}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ voice warp */
const VOICES = [
  ['gemini', 'Gemini lifelike (male)'],
  ['gemini_female', 'Gemini lifelike (female)'],
  ['human', 'Human, American (Brian)'],
  ['natural', 'Natural, Indian English (Prabhat)'],
  ['friendly', 'Friendly, Indian English (Neerja)'],
  ['professional', 'Professional, British (Ryan)'],
  ['calm', 'Calm, British (Thomas)'],
  ['deep', 'Deep, American (Christopher)'],
  ['command', 'Command, American (Guy)'],
]
const SOUNDS = [
  ['Real person', { warp: 0, pitch: 0, clarity: false }],
  ['Cinematic', { warp: 0.2, pitch: -4, clarity: true }],
  ['Machine', { warp: 0.65, pitch: -8, clarity: true }],
]
const SPOKE = { gemini: 'Gemini voice', neural: 'neural voice', browser: "this browser's own voice" }
const SAMPLES = [
  ['English', "Good evening, Sir. Everything's running smoothly, so what shall we work on first?"],
  ['Hinglish', 'Sir, aapka din kaafi busy hai. Pehle presentation complete kar lete hain, phir break le lijiye.'],
  ['हिन्दी', 'नमस्ते सर। सब कुछ ठीक चल रहा है। बताइए, आज सबसे पहले क्या करें?'],
]

function VoiceTab({ jv, prefs, setVoice, catalog }) {
  const known = catalog?.personas?.map((p) => p.id)
  const gemini = prefs.persona.startsWith('gemini')
  return (
    <section className="ud-panel ud-voice">
      <div className="ud-voice-grid">
        <label>
          Voice
          <select value={prefs.persona} onChange={(e) => setVoice({ persona: e.target.value })}>
            {VOICES.filter(([id]) => !known || known.includes(id)).map(([id, l]) => (
              <option key={id} value={id}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label>
          Speed {prefs.rate > 0 ? '+' : ''}
          {prefs.rate}%
          <input
            type="range"
            min="-30"
            max="30"
            step="5"
            value={prefs.rate}
            onChange={(e) => setVoice({ rate: Number(e.target.value) })}
          />
        </label>
        <label>
          Pitch {prefs.pitch} Hz
          <input
            type="range"
            min="-20"
            max="10"
            step="1"
            value={prefs.pitch}
            disabled={gemini}
            onChange={(e) => setVoice({ pitch: Number(e.target.value) })}
          />
        </label>
        <label>
          Machine effect {Math.round(prefs.warp * 100)}%
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={prefs.warp}
            onChange={(e) => setVoice({ warp: Number(e.target.value) })}
          />
        </label>
      </div>
      <div className="ud-voice-row">
        <span>Sound</span>
        <div className="ud-seg" role="radiogroup" aria-label="Sound">
          {SOUNDS.map(([label, patch]) => (
            <button
              key={label}
              role="radio"
              aria-checked={prefs.warp === patch.warp}
              className={prefs.warp === patch.warp ? 'on' : ''}
              onClick={() => setVoice(patch)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="ud-voice-row">
        <span>Listen</span>
        {SAMPLES.map(([label, text], i) => (
          <button
            key={label}
            className={`btn${i ? '' : ' primary'}`}
            onClick={() => {
              jv.unlock()
              void jv.speak(text)
            }}
          >
            <Volume2 size={14} /> {label}
          </button>
        ))}
        <button className="btn" onClick={() => jv.stop()} disabled={!jv.speaking}>
          Stop
        </button>
        <button className="btn ghost" onClick={() => setVoice(ULTRON_VOICE)}>
          Reset
        </button>
      </div>
      <p className="ud-note" role="status">
        {jv.engineUsed && <b>Last spoken with the {SPOKE[jv.engineUsed] || jv.engineUsed}. </b>}
        {gemini
          ? catalog && !catalog.gemini_available
            ? 'The Gemini voice is not available right now (no Gemini key, or its free limit is used up), so the Human voice speaks.'
            : 'Uses your free Gemini limit. When that runs out, the Human voice takes over by itself.'
          : 'Free neural voice. Hindi and Hinglish switch to an Indian voice by themselves.'}
      </p>
      {prefs.engine !== 'neural' && (
        <p className="ud-note warn">
          JARVIS is set to the browser voice, so ULTRON uses it too. Choose the neural voice in JARVIS for lifelike
          speech.
        </p>
      )}
      {jv.notice && <p className="ud-note">{jv.notice}</p>}
    </section>
  )
}

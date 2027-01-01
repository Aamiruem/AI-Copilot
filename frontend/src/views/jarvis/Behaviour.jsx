// JARVIS behaviour: conversation style and reply language (Voice center), autonomy, privacy and safety (Settings),
// the start-up greeting card, and an honest capability map: what works today, what needs setup, what is not built.
import {
  ChevronDown,
  AlertTriangle,
  ArrowRight,
  Brain,
  CheckCircle2,
  CircleDashed,
  Copy,
  ExternalLink,
  Hand,
  Loader2,
  MessagesSquare,
  Monitor,
  OctagonX,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Volume2,
  Wrench,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'

export const STYLES = [
  ['normal', 'Normal', 'balanced'],
  ['professional', 'Professional', 'formal, precise'],
  ['friendly', 'Friendly', 'warm companion'],
  ['detailed', 'Detailed', 'step by step'],
  ['quick', 'Quick', '1–2 sentences'],
]
export const REPLY_LANGS = [
  ['auto', 'Match me'],
  ['en', 'English'],
  ['hi', 'Hindi'],
  ['hinglish', 'Hinglish'],
]
export const AUTONOMY = [
  [
    1,
    'Level 1 · Assisted',
    'JARVIS asks before it opens a website or app, makes a presentation or starts a content package. Answers, timers and moving between pages need no approval.',
  ],
  [
    2,
    'Level 2 · Controlled',
    'Low-risk actions you ask for run at once: opening a website or an allowed app, timers, presentations. Moving files still shows a preview first.',
  ],
  [
    3,
    'Level 3 · Advanced',
    'Like Level 2, and tidying your Downloads folder runs without the preview step. Every tidy-up can be undone.',
  ],
]
/** Never done without the owner's approval, whatever the level (the platform enforces these, not JARVIS's prompt). */
export const ALWAYS_ASK = [
  'Sending an email reply',
  'Publishing a post',
  'Deleting files (JARVIS never deletes them)',
  'Payments, purchases and installing software (not possible from JARVIS)',
]
/** Actions that wait for a "yes" at Level 1, with the question JARVIS asks. */
export const ASK_FIRST = {
  open_url: (a) => `Open ${a.url.replace(/^https?:\/\/(www\.)?/, '').split(/[/?#]/)[0]}`,
  launch_app: (a) => `Open ${a.label || a.app} on this PC`,
  presentation: (a) => `Make a presentation on ${a.topic}`,
  creator_start: (a) => `Start a content package on ${a.topic}`,
}

function Seg({ label, items, value, onPick }) {
  return (
    <div className="f">
      {label}
      <div className="jv-seg jv-seg-wrap" role="radiogroup" aria-label={label}>
        {items.map(([id, name, hint]) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={value === id}
            className={value === id ? 'on' : ''}
            onClick={() => onPick(id)}
          >
            {name} {hint && <small>{hint}</small>}
          </button>
        ))}
      </div>
    </div>
  )
}

/** Voice center: how JARVIS answers. Also changeable by voice ("quick mode", "speak in Hindi"). */
export function ConversationPanel({ prefs, updatePrefs, name = 'JARVIS' }) {
  return (
    <section className="jv-panel">
      <div className="jv-ph">
        <MessagesSquare size={15} aria-hidden="true" />
        <h3>Conversation style and language</h3>
      </div>
      <div className="jv-form">
        <Seg
          label={`How ${name} answers`}
          items={STYLES}
          value={prefs.style || 'normal'}
          onPick={(style) => updatePrefs({ style })}
        />
        <Seg
          label="Reply language"
          items={REPLY_LANGS}
          value={prefs.reply_lang || 'auto'}
          onPick={(reply_lang) => updatePrefs({ reply_lang })}
        />
        <p className="jv-small jv-dim">
          You can also say “quick mode”, “detailed mode”, “friendly mode”, “speak in Hindi” or “Hinglish mode”. Hindi
          replies are read aloud with the Hindi voice.
        </p>
      </div>
    </section>
  )
}

/** Settings: autonomy level, personalization, greeting and the emergency stop for all background work. */
export function SafetyPanel({ prefs, updatePrefs, go, onGreet }) {
  const [halt, setHalt] = useState(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  useEffect(() => {
    api('/api/jarvis/hud')
      .then((h) => setHalt(h.halt || null))
      .catch(() => {})
  }, [])
  const stopAll = async () => {
    setBusy(true)
    setConfirm(false)
    try {
      await api('/api/control/emergency-stop', { method: 'POST', json: { reason: 'Emergency stop from JARVIS' } })
      setHalt((await api('/api/jarvis/hud')).halt)
      toast.ok('Emergency stop is on: background work will not start until you resume it.')
    } catch (e) {
      toast.err(e.status === 403 ? 'Only an administrator can stop all background work.' : e)
    } finally {
      setBusy(false)
    }
  }
  const resume = async () => {
    setBusy(true)
    try {
      await api('/api/control/resume', { method: 'POST' })
      setHalt((await api('/api/jarvis/hud')).halt)
      toast.ok('Background work resumed.')
    } catch (e) {
      toast.err(e.status === 403 ? 'Only an administrator can resume background work.' : e)
    } finally {
      setBusy(false)
    }
  }
  const level = prefs.autonomy || 2
  return (
    <div className="jv-grid jv-safety">
      <section className="jv-panel">
        <div className="jv-ph">
          <ShieldCheck size={15} aria-hidden="true" />
          <h3>Autonomy level</h3>
        </div>
        <div className="jv-levels" role="radiogroup" aria-label="Autonomy level">
          {AUTONOMY.map(([id, name, about]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={level === id}
              className={`jv-level ${level === id ? 'on' : ''}`}
              onClick={() => updatePrefs({ autonomy: id })}
            >
              <b>{name}</b>
              <span>{about}</span>
            </button>
          ))}
        </div>
        <div className="jv-always">
          <b>
            <Hand size={13} aria-hidden="true" /> Always needs your approval, at every level
          </b>
          <ul>
            {ALWAYS_ASK.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      </section>
      <div className="jv-vc">
        <section className="jv-panel">
          <div className="jv-ph">
            <Brain size={15} aria-hidden="true" />
            <h3>Privacy and memory</h3>
          </div>
          <label className="jv-row jv-small jv-checkrow">
            <input
              type="checkbox"
              checked={prefs.personalize !== false}
              onChange={(e) => updatePrefs({ personalize: e.target.checked })}
              style={{ width: 'auto' }}
            />{' '}
            Personalization: use my saved notes and save new “remember that …” notes
          </label>
          <p className="jv-small jv-dim">
            When it is off, JARVIS answers without your saved notes and saves nothing new. Notes already saved stay
            until you delete them.
          </p>
          <div className="jv-row">
            <button type="button" className="jv-btn sm" onClick={() => go?.('memory')}>
              View, edit or delete memory
            </button>
            <button type="button" className="jv-btn sm ghost" onClick={() => go?.('life-memory')}>
              Export memory
            </button>
          </div>
        </section>
        <section className="jv-panel">
          <div className="jv-ph">
            <Volume2 size={15} aria-hidden="true" />
            <h3>Start-up greeting</h3>
          </div>
          <label className="jv-row jv-small jv-checkrow">
            <input
              type="checkbox"
              checked={prefs.greet !== false}
              onChange={(e) => updatePrefs({ greet: e.target.checked })}
              style={{ width: 'auto' }}
            />{' '}
            Greet me when JARVIS opens, with a quick system check
          </label>
          <button type="button" className="jv-btn sm" onClick={onGreet}>
            <Play size={13} aria-hidden="true" /> Greet me now
          </button>
        </section>
        <section className="jv-panel jv-estop">
          <div className="jv-ph">
            <OctagonX size={15} aria-hidden="true" />
            <h3>Emergency stop</h3>
          </div>
          <p className="jv-small jv-dim">
            The red Stop button at the top stops JARVIS at once: speech, listening and the current request. This switch
            also halts all background work on the platform (jobs, automations, publishing) until you resume it.
          </p>
          {halt?.on ? (
            <div className="jv-row">
              <span className="jv-small" style={{ color: 'var(--jv-red)' }}>
                <AlertTriangle size={13} aria-hidden="true" /> Stopped by {halt.by || 'an administrator'}
              </span>
              <button type="button" className="jv-btn sm" onClick={resume} disabled={busy}>
                Resume background work
              </button>
            </div>
          ) : confirm ? (
            <div className="jv-row">
              <span className="jv-small">Stop all background work now?</span>
              <button type="button" className="jv-btn sm red" onClick={stopAll} disabled={busy}>
                Yes, stop everything
              </button>
              <button type="button" className="jv-btn sm ghost" onClick={() => setConfirm(false)}>
                Cancel
              </button>
            </div>
          ) : (
            <button type="button" className="jv-btn sm red" onClick={() => setConfirm(true)} disabled={busy}>
              <OctagonX size={13} aria-hidden="true" /> Stop all background work
            </button>
          )}
        </section>
      </div>
    </div>
  )
}

/** The start-up greeting, built by the server only from checks it just ran. */
/** What JARVIS found when it opened, grouped so it can be scanned: good, fixed by itself, and what needs you. */
export function briefingGroups(g) {
  const fixes = g?.fixes || []
  const fixed = fixes.filter((f) => f.result === 'fixed')
  const needs = [
    ...fixes.filter((f) => f.result !== 'fixed').map((f) => ({ title: f.issue, text: f.detail, link: f.link })),
    ...(g?.attention || []).map((c) => ({ title: c.check, text: c.fix || c.detail, link: 'doctor' })),
    ...(g?.client || []).map((t) => ({ title: t[0].toUpperCase() + t.slice(1), text: t, link: '' })),
  ]
  const pc = (g?.pc?.issues || []).map((i) => ({ title: i.title, text: i.text, level: i.level }))
  const good = [...(g?.pc?.good || []), ...(g?.good || []).map((c) => c.check)].slice(0, 8)
  // optional set-up that would unlock more (the essentials are in "needs")
  const setup = (g?.requirements || [])
    .filter((c) => c.status === 'warn')
    .map((c) => ({ title: c.check, text: c.fix || c.detail }))
  return { fixed, needs, pc, good, setup }
}

export function GreetingCard({
  greeting,
  onClose,
  onSpeak,
  openDoctor,
  openTab,
  go,
  muted,
  onUnmute,
  compact = false,
}) {
  const [expanded, setExpanded] = useState(null) // null = follow the tab: full on the Command Center, one line elsewhere
  useEffect(() => setExpanded(null), [compact])
  const full = greeting.loading || (expanded ?? !compact)
  const fails = greeting.report?.fail || 0
  const { fixed, needs, pc, good, setup } = briefingGroups(greeting)
  const open = (link) => (link === 'doctor' ? openDoctor?.() : link ? go?.(link) : null)
  return (
    <section
      className={`jv-greet ${greeting.short ? 'short' : ''} ${greeting.loading ? 'loading' : ''} ${full ? '' : 'compact'}`}
      aria-live="polite"
    >
      <span className="jv-greet-icon" aria-hidden="true">
        {greeting.loading ? <Loader2 size={18} className="jv-spin" /> : <Sparkles size={18} />}
      </span>
      <div className="jv-greet-body">
        <p>{greeting.text}</p>
        {muted && !greeting.loading && (
          <p className="jv-greet-sound" role="status">
            <Volume2 size={14} aria-hidden="true" /> JARVIS's voice is muted, so it can't say this out loud.
            <button type="button" className="jv-btn sm" onClick={onUnmute}>
              Unmute and speak
            </button>
          </p>
        )}
        {greeting.waitingForSound && !muted && (
          <p className="jv-greet-sound" role="status">
            <Volume2 size={14} aria-hidden="true" /> Click anywhere or press any key and JARVIS will say this out loud
            (the browser keeps a newly opened page silent until then).
          </p>
        )}
        {full &&
          !greeting.loading &&
          (good.length > 0 || fixed.length > 0 || needs.length > 0 || pc.length > 0 || setup.length > 0) && (
            <div className="jv-greet-groups">
              {good.length > 0 && (
                <div className="g good">
                  <b>
                    <CheckCircle2 size={13} aria-hidden="true" /> Working well
                  </b>
                  <ul>
                    {good.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                </div>
              )}
              {fixed.length > 0 && (
                <div className="g fixed">
                  <b>
                    <Wrench size={13} aria-hidden="true" /> Fixed automatically
                  </b>
                  <ul>
                    {fixed.map((f) => (
                      <li key={f.issue}>
                        {f.issue}: {f.action.toLowerCase()}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {pc.length > 0 && (
                <div className="g pc">
                  <b>
                    <Monitor size={13} aria-hidden="true" /> Your PC
                  </b>
                  <ul>
                    {pc.map((i) => (
                      <li key={i.title} title={i.text}>
                        {i.title}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {needs.length > 0 && (
                <div className="g needs">
                  <b>
                    <AlertTriangle size={13} aria-hidden="true" /> Needs you
                  </b>
                  <ul>
                    {needs.map((n) => (
                      <li key={n.title} title={n.text}>
                        {n.link ? (
                          <button type="button" onClick={() => open(n.link)}>
                            {n.title}
                          </button>
                        ) : (
                          n.title
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {setup.length > 0 && (
                <div className="g setup">
                  <b>
                    <Wrench size={13} aria-hidden="true" /> To set up (optional)
                  </b>
                  <ul>
                    {setup.slice(0, 6).map((c) => (
                      <li key={c.title} title={c.text}>
                        {c.title}
                      </li>
                    ))}
                    {setup.length > 6 && <li>and {setup.length - 6} more in the Doctor tab</li>}
                  </ul>
                </div>
              )}
            </div>
          )}
      </div>
      <div className="jv-row">
        {!greeting.loading && (
          <button type="button" className="jv-btn sm" aria-expanded={full} onClick={() => setExpanded(!full)}>
            <ChevronDown size={13} className={full ? 'jv-flip' : ''} aria-hidden="true" />{' '}
            {full ? 'Show less' : 'Briefing'}
          </button>
        )}
        {full && pc.length > 0 && (
          <button type="button" className="jv-btn sm" onClick={() => openTab?.('pc')}>
            <Monitor size={13} aria-hidden="true" /> PC details
          </button>
        )}
        {fails > 0 && (
          <button type="button" className="jv-btn sm" onClick={openDoctor}>
            <Wrench size={13} aria-hidden="true" /> See the fixes
          </button>
        )}
        <button type="button" className="jv-btn sm ghost" onClick={onSpeak} aria-label="Read the greeting aloud">
          <Volume2 size={13} aria-hidden="true" />
        </button>
        <button type="button" className="jv-btn sm ghost" onClick={onClose} aria-label="Dismiss the greeting">
          <X size={13} aria-hidden="true" />
        </button>
      </div>
    </section>
  )
}

const STATUS = {
  live: ['Working', CheckCircle2],
  setup: ['Needs setup', Wrench],
  partial: ['Partly built', CircleDashed],
  planned: ['Not built yet', CircleDashed],
}
// [title, status, what works, what is missing, links: [label, view | 'jarvis:<tab>']]
export const CAPABILITIES = [
  [
    'Greeting and personality',
    'live',
    'Greets you as Sir when JARVIS opens, using only checks it has just run. Friendly, concise and honest about what it did.',
    '',
    [['Greeting settings', 'jarvis:settings']],
  ],
  [
    'Voice, wake word and hands-free',
    'live',
    '“Hey JARVIS”, hands-free follow-ups, push-to-talk, clap to wake, interrupting, neural voices with speed, pitch and loudness, five conversation styles, English, Hindi and Hinglish.',
    'Noise and echo cancellation come from the browser. JARVIS listens only while it is open in the browser or the desktop app.',
    [
      ['Voice center', 'jarvis:voice'],
      ['Console', 'jarvis:console'],
    ],
  ],
  [
    'AI brain',
    'live',
    'Cloud model with a local fallback, answers that stream as they are written, knowledge-base search with citations, approved memory, skills, learning from 👍/👎 and several requests in one sentence.',
    'The live website needs your AI key on the server (LLM_API_KEY on Render); without it JARVIS runs instant skills only.',
    [
      ['Engines', 'jarvis:engines'],
      ['Knowledge base', 'knowledge'],
    ],
  ],
  [
    'AI agents',
    'live',
    'Life agents, the agent builder and the agent network plan and run work, with approvals for anything risky.',
    '',
    [
      ['JARVIS agents', 'life-agents'],
      ['Agent network', 'agent-network'],
    ],
  ],
  [
    'PC control (Windows)',
    'partial',
    'Live CPU, memory, disk and app readings, opening allowed apps, searching files and tidying Downloads with undo.',
    'Needs the desktop app or the PC bridge. Not built: mouse and keyboard control, window switching, volume, brightness, Wi-Fi and Bluetooth.',
    [['PC Intelligence', 'jarvis:pc']],
  ],
  ['Android phone', 'planned', '', 'There is no Android companion app yet. The website works in a phone browser.', []],
  [
    'Email',
    'setup',
    'Reads your Gmail, finds what needs a reply and drafts replies. A reply is sent only after you approve its text.',
    'Owner only, connected with a Gmail app password in the server settings. No Outlook or Google sign-in yet.',
    [['ALTRON mail', 'altron']],
  ],
  [
    'Social media',
    'partial',
    'Creator Studio plans, writes and checks posts. Posts are published through the official platform APIs, only after approval.',
    'Connect each account first. WhatsApp is connected for support conversations only; Telegram is not connected.',
    [
      ['Creator Studio', 'creator'],
      ['Social accounts', 'social-accounts'],
    ],
  ],
  [
    'Multitasking and automation',
    'live',
    'Several requests in one sentence run in parallel; background jobs show queued, running, completed or failed; approvals wait for you.',
    '',
    [
      ['Automation', 'jobs'],
      ['Approvals', 'approvals'],
      ['Life automations', 'life-automations'],
    ],
  ],
  [
    'Personal life',
    'live',
    'My Day, calendar, goals and habits, health, money, projects and weekly reviews.',
    '',
    [
      ['Life home', 'life-home'],
      ['Calendar', 'life-calendar'],
    ],
  ],
  [
    'Research and knowledge',
    'live',
    'Deep research reads several sources and cites them; monitors watch pages and topics for changes.',
    '',
    [
      ['Deep research', 'jarvis:research'],
      ['Monitors', 'jarvis:monitors'],
    ],
  ],
  [
    'Coding',
    'live',
    'Autopilot builds projects from a description; AI Chat explains, reviews and debugs code.',
    '',
    [
      ['Autopilot', 'autopilot'],
      ['AI Workspace', 'workspace'],
    ],
  ],
  [
    'Memory and privacy',
    'live',
    'View, edit, delete and export what JARVIS remembers, or switch personalization off.',
    '',
    [
      ['Memory', 'memory'],
      ['Life memory', 'life-memory'],
    ],
  ],
  [
    'Security and control',
    'live',
    'Two-step sign-in, roles, an activity log, rate limits, approvals, three autonomy levels and an emergency stop.',
    '',
    [
      ['Autonomy and safety', 'jarvis:settings'],
      ['Activity log', 'audit'],
    ],
  ],
  [
    'Self-check and recovery',
    'live',
    'Doctor checks every dependency and gives the fix; AI calls retry and fall back to another model; the desktop app restarts a crashed server.',
    '',
    [['Doctor', 'jarvis:doctor']],
  ],
  [
    '24/7 availability',
    'partial',
    'The desktop app can start with Windows and keep JARVIS in the system tray.',
    'A browser tab listens only while it is open. Listening while the PC is locked or asleep is not supported.',
    [],
  ],
]
export const NEXT_BUILDS = [
  'Connect the AI model on the live server (you: run connect-ai-model.ps1 or set LLM_API_KEY on Render).',
  'Windows control: volume, media keys and window switching through the desktop app, with approval.',
  'Google sign-in for Gmail and Google Calendar instead of an app password.',
  'Android companion app: notifications, reminders and phone-to-PC handoff.',
  'Messaging: WhatsApp Business and Telegram replies drafted by JARVIS, sent only after approval.',
]

/** What JARVIS can do today, measured against the master prompt, with a link to each feature. */
export function Capabilities({ go, openTab }) {
  const open = (to) => (to.startsWith('jarvis:') ? openTab(to.slice(7)) : go?.(to))
  const count = (k) => CAPABILITIES.filter((c) => c[1] === k).length
  return (
    <div className="jv-vc">
      <div className="jv-caps-sum" aria-label="Summary">
        {Object.entries(STATUS).map(([k, [label, Icon]]) => (
          <span key={k} className={`jv-cap-pill s-${k}`}>
            <Icon size={13} aria-hidden="true" /> {count(k)} {label.toLowerCase()}
          </span>
        ))}
      </div>
      <div className="jv-caps">
        {CAPABILITIES.map(([title, status, works, missing, links]) => {
          const [label, Icon] = STATUS[status]
          return (
            <article key={title} className={`jv-cap s-${status}`}>
              <header>
                <h4>{title}</h4>
                <span className={`jv-cap-pill s-${status}`}>
                  <Icon size={12} aria-hidden="true" /> {label}
                </span>
              </header>
              {works && <p>{works}</p>}
              {missing && <p className="jv-cap-missing">{missing}</p>}
              {links.length > 0 && (
                <div className="jv-row">
                  {links.map(([name, to]) => (
                    <button key={to} type="button" className="jv-btn sm ghost" onClick={() => open(to)}>
                      {name} <ArrowRight size={12} aria-hidden="true" />
                    </button>
                  ))}
                </div>
              )}
            </article>
          )
        })}
      </div>
      <section className="jv-panel">
        <div className="jv-ph">
          <Wrench size={15} aria-hidden="true" />
          <h3>Suggested next builds</h3>
        </div>
        <ol className="jv-next">
          {NEXT_BUILDS.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ol>
      </section>
    </div>
  )
}

export const CONNECT_COMMAND = 'powershell -ExecutionPolicy Bypass -File .\\connect-ai-model.ps1'

/** How to connect the AI model, for the online server and for this PC. Never asks for the key itself. */
export function ConnectGuide({ system, onClose, onConnected }) {
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState(system)
  const closeRef = useRef(null)
  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const check = async () => {
    setBusy(true)
    try {
      const s = await api('/api/system')
      setStatus(s)
      if (s.model_available) {
        toast.ok(`AI model connected: ${s.model}`)
        onConnected?.(s)
        onClose()
      }
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(CONNECT_COMMAND)
      toast.ok('Command copied')
    } catch {
      toast.err('Copy failed: select the command and copy it by hand.')
    }
  }
  return (
    <div
      className="jv-viewer jv-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Connect the AI model"
      onClick={onClose}
    >
      <div className="jv-modal-box" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>
            <Sparkles size={18} aria-hidden="true" /> Connect the AI model
          </h2>
          <button ref={closeRef} type="button" className="jv-btn sm ghost" onClick={onClose} aria-label="Close">
            <X size={14} aria-hidden="true" />
          </button>
        </header>
        <p className={`jv-modal-status ${status?.model_available ? 'ok' : 'warn'}`}>
          {status?.model_available
            ? `Connected: ${status.model}.`
            : status?.model_setup || 'This server has no AI model, so JARVIS can only run instant skills.'}
        </p>
        <h3>Online website (Render server)</h3>
        <ol>
          <li>
            Create a Render API key:{' '}
            <a href="https://dashboard.render.com/u/settings#api-keys" target="_blank" rel="noreferrer">
              Render › Account settings › API keys <ExternalLink size={12} aria-hidden="true" />
            </a>
          </li>
          <li>
            In the Autopilot project folder on your PC, run:
            <span className="jv-modal-cmd">
              <code>{CONNECT_COMMAND}</code>
              <button type="button" className="jv-btn sm" onClick={copy}>
                <Copy size={12} aria-hidden="true" /> Copy
              </button>
            </span>
          </li>
          <li>
            Paste the Render key when it asks (the input is hidden). The script copies your Gemini key from backend\.env
            to the server, redeploys it and waits until the model answers, usually 3–8 minutes.
          </li>
        </ol>
        <p className="jv-small jv-dim">
          Or by hand: Render dashboard › aamir-ai-api › Environment › add <code>LLM_API_KEY</code> with your Gemini key
          (it starts with AIza) › Save changes. That is the only setting needed: Gemini is selected automatically. If
          the list also has <code>LLM_PROVIDER</code> set to <code>demo</code>, delete it or change it to{' '}
          <code>openai</code>.
        </p>
        <h3>On this PC</h3>
        <p className="jv-small jv-dim">
          Put <code>LLM_API_KEY</code> in backend\.env and restart the backend. Keep the key there and in Render only:
          never in chat, in the website code or in Vercel.
        </p>
        <p className="jv-small jv-dim">
          Free Render servers sleep after 15 minutes without visits, so the first answer after a break can take about a
          minute. A paid instance stays awake all the time.
        </p>
        <div className="jv-row">
          <button type="button" className="jv-btn primary" onClick={check} disabled={busy}>
            <RefreshCw size={14} aria-hidden="true" className={busy ? 'jv-spin' : ''} /> Check again
          </button>
        </div>
      </div>
    </div>
  )
}

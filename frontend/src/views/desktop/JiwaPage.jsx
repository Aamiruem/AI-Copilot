import {
  ArrowUp,
  Clock,
  House,
  Link2,
  ListChecks,
  Loader2,
  Mic,
  PanelTop,
  Power,
  PowerOff,
  Settings2,
  XCircle,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { deskVia, jiwaAction, useDeskStatus } from '../../lib/desktopAgents'
import { toast } from '../../lib/toast'
import { DeskGate, KeyLine } from './DeskGate'
import { JiwaFlows } from './JiwaFlows'
import './desktop.css'
import './jiwa-look.css'

// The same examples Jiwa's own dashboard offers: the label is shown, the text is what is sent.
const EXAMPLES = [
  ['Open Notepad', 'Notepad kholo'],
  ['Show numbers', 'show numbers'],
  ['Search YouTube', 'YouTube par AI tutorials search karo'],
  ['Open Calculator', 'Calculator kholo'],
  ['Notepad + type', 'Notepad kholo aur Hello Jiwa likho'],
  ['Volume 40', 'volume 40'],
  ['Open GitHub', 'GitHub kholo'],
  ['Show desktop', 'show desktop'],
]
const PHRASES =
  'Open Chrome · Notepad kholo aur hello likho · Volume 40 · Awaaz badhao · Mute · Agla gaana · Minimize · Show desktop · Close tab · GitHub kholo · Lock karo · Scroll down · Show numbers'
const TABS = [
  ['home', 'Home', House],
  ['flows', 'Workflows', ListChecks],
  ['voice', 'Voice', Mic],
  ['models', 'Connections', Link2],
  ['history', 'Activity', Clock],
]

// What happened to a command: Jiwa's own result and time when it finished quickly.
function outcome(s) {
  if (s.error) return s.error
  const t = s.task
  if (!t) return 'Sent'
  if (t.state === 'running') return 'Working…'
  return `${t.instant ? '⚡ ' : ''}${s.result || t.state}`
}

function JiwaLogo({ size = 27 }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
      <path fill="currentColor" d="M1 27 13 4Q16 -1 19 4L31 27 17 21 10 25 16 11 7 27Z" />
      <circle fill="currentColor" cx="16" cy="27" r="2" />
    </svg>
  )
}

/** Jiwa inside Autopilot, in Jiwa's own look: send commands in Hindi, English or Hinglish, or let it listen. */
export function JiwaPage({ go }) {
  const { status, error, refresh } = useDeskStatus(5000)
  const [tab, setTab] = useState('home')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState('')
  const [active, setActive] = useState(false)
  const [sent, setSent] = useState([])

  const access = status?.access
  const jiwa = status?.jiwa

  useEffect(() => {
    if (!active) return
    const id = setTimeout(() => setActive(false), 6000)
    return () => clearTimeout(id)
  }, [active])

  async function act(action, json) {
    setBusy(action)
    try {
      const r = await jiwaAction(action, json)
      if (action === 'command') {
        setSent((s) => [{ text: json.text, at: new Date(), result: r.message, task: r.task }, ...s].slice(0, 30))
        if (r.task?.state === 'failed' || r.task?.state === 'stopped') toast.err(r.message)
        setText('')
        setActive(true)
      } else {
        if (action === 'listen') setActive(true)
        toast.ok(r.message)
      }
      setTimeout(refresh, action === 'close' ? 300 : 2500)
    } catch (err) {
      if (action === 'command') setSent((s) => [{ text: json.text, at: new Date(), error: err.message }, ...s])
      toast.err(err)
    } finally {
      setBusy('')
    }
  }

  function send(e) {
    e.preventDefault()
    if (text.trim()) void act('command', { text: text.trim() })
  }

  const ready = access?.enabled && jiwa?.installed
  const spin = (name, Icon, size = 18) =>
    busy === name ? <Loader2 size={size} className="spin" /> : <Icon size={size} />
  return (
    <div className="dk">
      <PageHeader id="jiwa" cards={false}>
        {ready && (
          <>
            <span className={`state ${jiwa.running ? 'on' : ''}`}>
              {jiwa.running ? 'Jiwa is running' : 'Jiwa is closed'}
            </span>
            {jiwa.running ? (
              <button className="btn ghost" onClick={() => void act('close')} disabled={!!busy}>
                {spin('close', PowerOff, 15)} Close Jiwa
              </button>
            ) : (
              <button className="btn primary" onClick={() => void act('open')} disabled={!!busy}>
                {spin('open', Power, 15)} Open Jiwa
              </button>
            )}
          </>
        )}
      </PageHeader>

      <DeskGate access={access} error={!status && error} page="jiwa" onRetry={refresh} />
      {!status && !error && <div className="skeleton" style={{ height: 160 }} />}

      {access?.enabled && jiwa && !jiwa.installed && (
        <section className="panel dk-gate">
          <XCircle size={20} aria-hidden="true" />
          <div>
            <h3>Jiwa is not installed on this PC</h3>
            <p className="muted">
              Autopilot looks for it in <code>{jiwa.dir}</code>. Clone github.com/AryaBandhu/jiwa there and run{' '}
              <code>npm ci --ignore-scripts</code> then <code>node node_modules/electron/install.js</code>, or set{' '}
              <code>JIWA_DIR</code> in backend/.env.
            </p>
          </div>
        </section>
      )}

      {ready && (
        <div className="jw-win">
          <aside className="jw-rail">
            <strong className="jw-brand">
              <JiwaLogo />
              Jiwa
            </strong>
            <nav aria-label="Jiwa">
              {TABS.map(([id, label, Icon]) => (
                <button
                  key={id}
                  className={tab === id ? 'selected' : ''}
                  aria-current={tab === id ? 'page' : undefined}
                  onClick={() => setTab(id)}
                >
                  <Icon size={19} strokeWidth={1.7} />
                  {label}
                </button>
              ))}
            </nav>
            <div className="jw-push" />
            <button onClick={() => void act('open')} disabled={!!busy}>
              {spin('open', PanelTop, 19)}Floating bar
            </button>
            <button onClick={() => void act('settings')} disabled={!!busy}>
              {spin('settings', Settings2, 19)}Settings
            </button>
          </aside>

          <main className="jw-main">
            <header className="jw-top">
              <button className="jw-model" onClick={() => setTab('models')}>
                {jiwa.key ? 'Gemini Live' : 'Local commands'}
              </button>
              <span className="jw-push" />
              <span>
                {deskVia() === 'relay' ? 'Via your linked PC' : deskVia() === 'bridge' ? 'Via this PC' : 'On this PC'}
              </span>
              <span>{jiwa.running ? 'Running' : 'Closed'}</span>
              <button className="jw-stop" onClick={() => void act('stop')} disabled={!!busy || !jiwa.running}>
                ■ Stop <kbd>Esc</kbd>
              </button>
            </header>

            {tab === 'home' && (
              <section className="jw-home">
                <div className="jw-center">
                  <div className={`jw-wave ${active ? 'active' : ''}`} aria-hidden="true">
                    <b />
                    <b />
                    <b />
                    <b />
                    <b />
                  </div>
                  <h1>{active ? 'Working on it…' : 'What can I do for you?'}</h1>
                  <p>
                    {jiwa.running
                      ? 'Type a command or use the microphone.'
                      : 'Type a command or use the microphone. Jiwa opens itself first.'}
                  </p>
                  <form className="jw-ask" onSubmit={send}>
                    <input
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      placeholder="Ask Jiwa…"
                      aria-label="Command for Jiwa"
                      maxLength={2000}
                      autoComplete="off"
                    />
                    <button
                      type="button"
                      className="jw-mic"
                      onClick={() => void act('listen')}
                      disabled={!!busy}
                      title="Use microphone"
                      aria-label="Speak"
                    >
                      {spin('listen', Mic, 19)}
                    </button>
                    <button className="jw-send" disabled={!text.trim() || !!busy} title="Send" aria-label="Send">
                      {busy === 'command' ? <Loader2 size={19} className="spin" /> : <ArrowUp size={19} />}
                    </button>
                  </form>
                  <div className="jw-examples" aria-label="Examples">
                    {EXAMPLES.map(([label, cmd]) => (
                      <button key={label} type="button" onClick={() => setText(cmd)}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <footer className="jw-foot">
                  <span>
                    Common commands run instantly on this PC, no AI wait. Jiwa still asks first before anything that
                    sends, buys, moves or deletes.
                  </span>
                  <button onClick={() => setTab('history')}>
                    {sent[0] ? `Last: ${sent[0].text} · ${outcome(sent[0])}` : 'View activity'}
                  </button>
                </footer>
              </section>
            )}

            {tab === 'flows' && <JiwaFlows />}

            {tab === 'voice' && (
              <section className="jw-section">
                <h1>Voice</h1>
                <p>Speak to Jiwa in Hindi, English or Hinglish.</p>
                <article>
                  <h3>Speak a command</h3>
                  <p>Jiwa starts listening on this PC’s microphone. A soft chime means it heard you.</p>
                  <button className="jw-primary" onClick={() => void act('listen')} disabled={!!busy}>
                    {spin('listen', Mic, 16)} Start listening
                  </button>
                </article>
                <article>
                  <h3>Local phrases</h3>
                  <p>{PHRASES}</p>
                  <p>These work without AI. Anything else goes to Gemini.</p>
                </article>
              </section>
            )}

            {tab === 'models' && (
              <section className="jw-section">
                <h1>Connections</h1>
                <p>How Jiwa understands your screen.</p>
                <article>
                  <small>Current connection</small>
                  <h3>{jiwa.key ? 'Gemini Live' : 'Local commands'}</h3>
                  <p>
                    {jiwa.key
                      ? 'Opened from Autopilot, Jiwa uses the Gemini key connected in Autopilot. Its own desktop icon uses the same saved key.'
                      : 'No Gemini key yet, so only the local phrases work.'}
                  </p>
                  <KeyLine hasKey={jiwa.key} go={go} what="Jiwa's AI" />
                </article>
                <article>
                  <h3>Approvals and model</h3>
                  <p>Choose the Live model and when Jiwa asks before acting, in Jiwa’s own settings.</p>
                  <button onClick={() => void act('settings')} disabled={!!busy}>
                    {spin('settings', Settings2, 16)} Open Jiwa settings
                  </button>
                </article>
              </section>
            )}

            {tab === 'history' && (
              <section className="jw-section">
                <h1>Activity</h1>
                <p>Commands sent from Autopilot in this session.</p>
                {sent.length ? (
                  <ul className="jw-activity" aria-label="Sent to Jiwa">
                    {sent.map((s, i) => (
                      <li key={i} className={s.error || ['failed', 'stopped'].includes(s.task?.state) ? 'bad' : ''}>
                        <span>{s.text}</span>
                        <small>{s.error || `${outcome(s)} · ${s.at.toLocaleTimeString()}`}</small>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <article>
                    <p>Nothing sent yet.</p>
                  </article>
                )}
              </section>
            )}
          </main>
        </div>
      )}
    </div>
  )
}

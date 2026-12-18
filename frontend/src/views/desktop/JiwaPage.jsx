import { CheckCircle2, Loader2, Mic, Power, PowerOff, Send, Settings2, XCircle } from 'lucide-react'
import { useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { jiwaAction, useDeskStatus } from '../../lib/desktopAgents'
import { toast } from '../../lib/toast'
import { DeskGate, KeyLine } from './DeskGate'
import './desktop.css'

const EXAMPLES = ['Notepad kholo', 'Calculator open karo', 'show numbers', 'YouTube kholo', 'Open Paint']

/** Jiwa inside Autopilot: open or close it, send it commands in Hindi, English or Hinglish, or let it listen. */
export function JiwaPage({ go }) {
  const { status, error, refresh } = useDeskStatus(5000)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState('')
  const [sent, setSent] = useState([])

  const access = status?.access
  const jiwa = status?.jiwa

  async function act(action, json) {
    setBusy(action)
    try {
      const r = await jiwaAction(action, json)
      if (action === 'command') {
        setSent((s) => [{ text: json.text, at: new Date(), ok: true }, ...s].slice(0, 12))
        setText('')
      } else toast.ok(r.message)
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
  return (
    <div className="dk">
      <PageHeader id="jiwa">
        {ready && (
          <>
            <span className={`state ${jiwa.running ? 'on' : ''}`}>
              {jiwa.running ? <CheckCircle2 size={13} /> : <PowerOff size={13} />}
              {jiwa.running ? 'Jiwa is running' : 'Jiwa is closed'}
            </span>
            {jiwa.running ? (
              <button className="btn ghost" onClick={() => void act('close')} disabled={!!busy}>
                {busy === 'close' ? <Loader2 size={15} className="spin" /> : <PowerOff size={15} />} Close Jiwa
              </button>
            ) : (
              <button className="btn primary" onClick={() => void act('open')} disabled={!!busy}>
                {busy === 'open' ? <Loader2 size={15} className="spin" /> : <Power size={15} />} Open Jiwa
              </button>
            )}
          </>
        )}
      </PageHeader>

      <DeskGate access={access} error={!status && error} />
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
        <div className="dk-grid">
          <section className="panel dk-main" aria-labelledby="dk-jiwa-cmd">
            <h3 id="dk-jiwa-cmd">Tell Jiwa what to do</h3>
            <p className="muted">
              Hindi, English or Hinglish. Jiwa opens apps, clicks, types and reads the screen on this PC
              {jiwa.running ? '.' : ', and opens itself first if it is closed.'}
            </p>
            <form className="dk-ask" onSubmit={send}>
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="e.g. Notepad kholo aur hello likho"
                aria-label="Command for Jiwa"
                maxLength={2000}
              />
              <button className="btn primary" disabled={!text.trim() || !!busy}>
                {busy === 'command' ? <Loader2 size={15} className="spin" /> : <Send size={15} />} Send
              </button>
              <button
                type="button"
                className="btn ghost"
                onClick={() => void act('listen')}
                disabled={!!busy}
                title="Jiwa listens on your microphone"
              >
                {busy === 'listen' ? <Loader2 size={15} className="spin" /> : <Mic size={15} />} Speak
              </button>
            </form>
            <div className="dk-chips" aria-label="Examples">
              {EXAMPLES.map((x) => (
                <button key={x} type="button" className="dk-chip" onClick={() => setText(x)}>
                  {x}
                </button>
              ))}
            </div>
            {sent.length > 0 && (
              <ul className="dk-sent" aria-label="Sent to Jiwa">
                {sent.map((s, i) => (
                  <li key={i} className={s.error ? 'bad' : ''}>
                    {s.error ? <XCircle size={14} /> : <CheckCircle2 size={14} />}
                    <span>{s.text}</span>
                    <small className="muted">{s.error || s.at.toLocaleTimeString()}</small>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <aside className="panel dk-side">
            <h3>How it works</h3>
            <KeyLine hasKey={jiwa.key} go={go} what="Jiwa's AI" />
            <ul className="dk-notes">
              <li>Jiwa shows its own small bar on screen with what it is doing, and asks before risky steps.</li>
              <li>Simple commands (open an app, show numbers) work even without AI.</li>
              <li>
                Opened from Jiwa's own desktop icon, it uses its own Connections settings. Close it and open it here to
                use Autopilot's key.
              </li>
            </ul>
            <button className="btn ghost sm" onClick={() => void act('settings')} disabled={!!busy}>
              <Settings2 size={14} /> Jiwa settings
            </button>
          </aside>
        </div>
      )}
    </div>
  )
}

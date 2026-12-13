import {
  AlertOctagon,
  Bot,
  Ear,
  ExternalLink,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  Send,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Markdown } from '../../components/Markdown'
import { PageHeader } from '../../components/PageHeader'
import { api, streamChat } from '../../lib/api'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import { useVoiceCommand } from '../../lib/useVoiceCommand'
import { JobRow, WorkerList, fmtTime } from './shared'

const QUICK = [
  ["What's running?", 'status'],
  ['Pause all tasks', 'pause all'],
  ['Continue', 'continue the previous task'],
  ['Retry failed', 'retry failed tasks'],
  ['Plan my day', 'Plan my day: list my open reminders by priority and suggest a schedule'],
  ['Research in background', 'Research the latest developments in AI agents and summarise them in the background'],
]
const COLUMNS = [
  ['active', 'Running'],
  ['pending', 'Queued & paused'],
  ['completed', 'Completed'],
  ['failed', 'Failed & cancelled'],
]

/** One command — typed or spoken — becomes a real operation or a full agent run, with live status. */
export function CommandCenter({ go, openConversation }) {
  const [data, setData] = useState(null)
  const [settings, setSettings] = useState(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [reply, setReply] = useState(null) // {intent, message, streaming, agents[], conversation_id, error}
  const [timeline, setTimeline] = useState([])
  const abortRef = useRef(null)
  const convRef = useRef(null)
  const inputRef = useRef(null)

  const load = useCallback(() => {
    api('/api/command-center')
      .then((d) => {
        setData(d)
        setSettings((s) => s || d.settings)
      })
      .catch((e) => toast.err(e))
    api('/api/control/timeline?limit=30')
      .then(setTimeline)
      .catch(() => {})
  }, [])
  useEffect(() => {
    load()
    const a = live.on('job', load)
    const b = live.on('notification', load)
    return () => {
      a()
      b()
    }
  }, [load])

  const voice = useVoiceCommand({
    onCommand: (cmd, source) => run(cmd, source),
    lang: settings?.voice_lang || 'en-IN',
    wakeWord: settings?.wake_word || 'jarvis',
    handsFree: Boolean(settings?.hands_free),
    rate: settings?.speech_rate || 1,
  })
  const say = (msg) => settings?.speak_replies && voice.speak(msg)

  const stopEverything = useCallback(() => {
    abortRef.current?.abort()
    voice.silence()
  }, [voice])

  async function run(raw, source = 'text') {
    const cmd = (raw ?? text).trim()
    if (source === 'voice' && !cmd) {
      setReply({ intent: 'empty', message: "I'm listening." })
      say("I'm listening.")
      return
    }
    if (!cmd || busy) return
    setText('')
    setBusy(true)
    setReply({ intent: 'thinking', command: cmd, message: '' })
    try {
      const r = await api('/api/command', {
        method: 'POST',
        json: {
          text: cmd,
          source,
          tz_offset_minutes: -new Date().getTimezoneOffset(),
          conversation_id: convRef.current,
        },
      })
      if (r.cancel_stream) stopEverything()
      if (!r.run_chat) {
        setReply({ ...r, command: cmd })
        say(r.message)
        if (r.navigate) {
          if (r.navigate === 'workspace' && r.conversation_id) openConversation?.(r.conversation_id)
          else go(r.navigate)
        }
        load()
        return
      }
      // a real request: the orchestrator plans it, picks agents and tools, and asks before risky actions
      const controller = new AbortController()
      abortRef.current = controller
      const agents = new Set()
      setReply({ intent: 'chat', command: cmd, streaming: '', agents: [] })
      const final = await streamChat(
        { message: r.prompt, agent: 'auto', conversation_id: convRef.current },
        (ev) => {
          if (ev.type === 'token') {
            setReply((x) => ({ ...x, streaming: ev.data.reset ? '' : (x.streaming || '') + ev.data.text }))
            return
          }
          const a = ev.data?.agent || ev.data?.agent_name
          if (a && !agents.has(a)) {
            agents.add(a)
            setReply((x) => ({ ...x, agents: [...agents] }))
          }
          if (ev.type) setReply((x) => ({ ...x, phase: ev.type }))
        },
        { signal: controller.signal },
      )
      const d = final.data
      convRef.current = d.conversation_id
      setReply((x) => ({
        ...x,
        streaming: d.response,
        done: true,
        conversation_id: d.conversation_id,
        status: d.status,
      }))
      if (d.status !== 'cancelled') say(d.response)
      load()
    } catch (e) {
      if (e.status === 499) setReply((x) => ({ ...x, done: true, message: 'Stopped.' }))
      else setReply((x) => ({ ...x, error: e.message, done: true }))
    } finally {
      abortRef.current = null
      setBusy(false)
    }
  }

  // keyboard: "/" focuses the command bar, Esc stops everything, Ctrl+Shift+Space talks
  useEffect(() => {
    const onKey = (e) => {
      if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault()
        inputRef.current?.focus()
      } else if (e.key === 'Escape' && (busy || voice.speaking)) {
        stopEverything()
      } else if (e.code === 'Space' && e.ctrlKey && e.shiftKey) {
        e.preventDefault()
        voice.listening ? voice.stopListening() : voice.listenOnce()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, voice, stopEverything])

  const saveSetting = async (patch) => {
    setSettings((s) => ({ ...s, ...patch }))
    try {
      await api('/api/control/settings', { method: 'PUT', json: patch })
    } catch (e) {
      toast.err(e)
    }
  }
  const orb = voice.listening ? 'listening' : voice.speaking ? 'speaking' : busy ? 'thinking' : 'idle'
  const c = data?.counts || {}
  return (
    <div className="page command-suite">
      <PageHeader id="command" />
      {data?.halt?.on && (
        <div className="banner static danger-banner">
          <AlertOctagon size={16} />
          <span>
            Emergency stop is ON ({data.halt.reason || 'no reason given'}) — background work will not start until an
            administrator resumes it in the Control Center.
          </span>
        </div>
      )}
      <section className="panel command-bar">
        <div className={`voice-orb ${orb}`} aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        <div className="command-main">
          <form
            className="command-form"
            onSubmit={(e) => {
              e.preventDefault()
              run()
            }}
          >
            <input
              ref={inputRef}
              aria-label="Command"
              placeholder={`Type or say a command… e.g. "${settings?.wake_word || 'jarvis'}, what's running?"  (press / to focus)`}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            {voice.sttSupported && (
              <button
                type="button"
                className={`btn icon-only ${voice.listening ? 'primary' : ''}`}
                aria-label={voice.listening ? 'Stop listening' : 'Speak a command'}
                title="Speak (Ctrl+Shift+Space)"
                onClick={() => (voice.listening ? voice.stopListening() : voice.listenOnce())}
              >
                {voice.listening ? <MicOff size={17} /> : <Mic size={17} />}
              </button>
            )}
            {busy || voice.speaking ? (
              <button type="button" className="btn danger" onClick={stopEverything} title="Stop (Esc)">
                <Square size={15} /> Stop
              </button>
            ) : (
              <button className="btn primary" disabled={!text.trim()}>
                <Send size={15} /> Run
              </button>
            )}
          </form>
          <p className="live-transcript" aria-live="polite">
            {voice.interim
              ? `“${voice.interim}”`
              : voice.listening
                ? settings?.hands_free
                  ? `Listening for “${settings.wake_word}”…`
                  : 'Listening…'
                : voice.error || (!voice.sttSupported ? 'Voice input needs Chrome, Edge or Safari.' : '')}
          </p>
          {settings && (
            <div className="row wrap" style={{ gap: 12 }}>
              <label className="switch">
                <input
                  type="checkbox"
                  checked={settings.hands_free}
                  disabled={!voice.sttSupported}
                  onChange={(e) => saveSetting({ hands_free: e.target.checked })}
                />
                <Ear size={14} /> Hands-free (wake word “{settings.wake_word}”)
              </label>
              <label className="switch">
                <input
                  type="checkbox"
                  checked={settings.speak_replies}
                  onChange={(e) => saveSetting({ speak_replies: e.target.checked })}
                />
                {settings.speak_replies ? <Volume2 size={14} /> : <VolumeX size={14} />} Speak replies
              </label>
              <select
                aria-label="Voice language"
                value={settings.voice_lang}
                onChange={(e) => saveSetting({ voice_lang: e.target.value })}
              >
                <option value="en-IN">English (India)</option>
                <option value="en-US">English (US)</option>
                <option value="en-GB">English (UK)</option>
                <option value="hi-IN">हिन्दी</option>
              </select>
            </div>
          )}
          <div className="row wrap" style={{ gap: 6 }}>
            {QUICK.map(([label, cmd]) => (
              <button key={label} className="pill-btn" disabled={busy} onClick={() => run(cmd)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {reply && (
        <section className={`panel stack reply-panel intent-${reply.intent}`} aria-live="polite">
          <div className="panel-head">
            <h3>
              {reply.intent === 'thinking' ? (
                <>
                  <Loader2 size={15} className="spin" /> Understanding…
                </>
              ) : (
                <>
                  <Bot size={15} /> {reply.command}
                </>
              )}
            </h3>
            {reply.intent && !['thinking', 'chat'].includes(reply.intent) && (
              <span className="chip tiny">{reply.intent}</span>
            )}
          </div>
          {reply.message && <p>{reply.message}</p>}
          {reply.intent === 'chat' && (
            <>
              {reply.agents?.length > 0 && (
                <p className="small muted">
                  Agents: {reply.agents.join(' → ')}
                  {!reply.done && reply.phase && ` · ${reply.phase}`}
                </p>
              )}
              <div className="reply-text">
                {reply.streaming ? (
                  <Markdown text={reply.streaming} />
                ) : (
                  !reply.done && <span className="muted">Planning and executing…</span>
                )}
              </div>
              {reply.done && reply.conversation_id && (
                <button
                  className="btn ghost sm"
                  style={{ alignSelf: 'flex-start' }}
                  onClick={() => openConversation?.(reply.conversation_id)}
                >
                  <ExternalLink size={14} /> Continue in AI Chat
                </button>
              )}
            </>
          )}
          {reply.error && <div className="alert">{reply.error}</div>}
        </section>
      )}

      {data && (
        <div className="kpi-grid">
          {[
            ['Running', c.running, 'cyan'],
            ['Queued', c.queued, 'blue'],
            ['Paused', c.paused, 'amber'],
            ['Completed', c.completed, 'green'],
            ['Failed', c.failed, 'red'],
            ['Approvals waiting', data.pending_approvals, 'amber', 'approvals'],
            ['Unread notifications', data.unread_notifications, 'violet', 'notifications'],
          ].map(([label, v, tone, view]) => (
            <button key={label} className={`kpi-tile kpi-btn tone-${tone}`} onClick={() => go(view || 'control')}>
              <small>{label}</small>
              <b>{v || 0}</b>
            </button>
          ))}
        </div>
      )}

      {data && (
        <div className="task-columns">
          {COLUMNS.map(([key, label]) => (
            <section key={key} className="panel stack">
              <h3>{label}</h3>
              {data[key].length === 0 ? (
                <p className="muted small">None.</p>
              ) : (
                <ul className="plain job-list">
                  {data[key].map((j) => (
                    <JobRow key={j.id} job={j} onChanged={load} compact />
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}

      {data && (
        <div className="grid-2">
          <section className="panel stack">
            <div className="panel-head">
              <h3>Execution timeline</h3>
              <button className="btn ghost sm" onClick={() => go('audit')}>
                Full log
              </button>
            </div>
            {timeline.length === 0 ? (
              <p className="muted small">Commands, task changes, approvals and settings changes appear here.</p>
            ) : (
              <ul className="timeline">
                {timeline.slice(0, 14).map((e) => (
                  <li key={e.id}>
                    <b>{e.event}</b> {e.detail}
                    <small>{fmtTime(e.created_at)}</small>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="panel stack">
            <div className="panel-head">
              <h3>Background workers</h3>
              <button className="btn ghost sm" onClick={() => go('control')}>
                Control Center
              </button>
            </div>
            <WorkerList workers={data.workers} />
            <h4>Recent conversations</h4>
            <ul className="plain stack" style={{ gap: 4 }}>
              {data.conversations.map((cv) => (
                <li key={cv.id}>
                  <button className="linkish" onClick={() => openConversation?.(cv.id)}>
                    <MessageSquare size={13} /> {cv.title}
                  </button>{' '}
                  <small className="muted">{fmtTime(cv.updated_at)}</small>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </div>
  )
}

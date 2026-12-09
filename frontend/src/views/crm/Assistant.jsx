// CRM assistant: speak or type a command ("show today's leads", "schedule a callback with Rahul tomorrow at 5 pm").
// Commands are matched to fixed, workspace-scoped actions on the server. Anything that messages a customer or
// closes a deal comes back as a preview with a Confirm button; nothing runs until you press it. "The customer" means
// the customer you last opened in the Inbox or Customers tab. Every command is kept in the history, and actions that
// can be reversed have an Undo button.
import { Download, History, Mic, MicOff, Send, ShieldCheck, Undo2, Volume2, VolumeX } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, download } from '../../lib/api'
import { toast } from '../../lib/toast'
import { useSpeech } from '../../lib/useSpeech'
import { Chip, Empty, money, when } from './shared'

const EXAMPLES = [
  "Show today's leads",
  'Find customers interested in 2BHK',
  'Show pending tasks',
  'Who has not replied',
  'Summarize today’s conversations',
  'Sales report',
  'Top performers',
  'Show open tickets',
  'Show high-priority customers',
  'Show failed messages',
  "What is this month's revenue",
  'Generate weekly report',
  'Why did the customer not convert',
  'Create a follow-up task for the customer tomorrow',
  'Transfer this customer to a human',
  'Export leads to Excel this month',
  'Stop automatic replies',
]

function Items({ kind, items }) {
  if (!items?.length) return null
  return (
    <ul className="crm-mini">
      {items.slice(0, 8).map((x) => (
        <li key={x.id || x.owner || x.item}>
          {kind === 'leads' && `${x.name || x.phone} · ${x.temperature} · ${x.status}`}
          {kind === 'tasks' && `${x.title}${x.due_at ? ` · due ${when(x.due_at)}` : ''}`}
          {kind === 'tickets' && `#${x.number} ${x.title} · ${x.sla_state.replace('_', ' ')}`}
          {kind === 'conversations' && `${x.name} · ${x.intent || 'message'} · ${x.sentiment}`}
          {kind === 'deals' && `${x.title} · ${money(x.value, x.currency)} · ${x.stage}`}
          {kind === 'performers' && `${x.owner} · ${x.won} won · ${money(x.value, x.currency)}`}
          {kind === 'recommendations' && `${x.item}: ${x.reason}`}
          {kind === 'customers' && x.name}
          {kind === 'appointments' && `${x.kind} · ${when(x.starts_at)}`}
          {kind === 'messages' && `${x.name || 'Customer'} · ${x.error || x.body}`}
        </li>
      ))}
    </ul>
  )
}

function HistoryList({ rows, onUndo }) {
  if (!rows?.length) return <Empty>No commands yet.</Empty>
  return (
    <ol className="crm-log" aria-label="Command history">
      {rows.map((x) => (
        <li key={x.id} className={x.status === 'failed' ? 'error' : ''}>
          <span className="crm-sub">
            {when(x.created_at)} · {x.text}
          </span>
          <p>{x.reply}</p>
          <div className="crm-row">
            <Chip
              tone={x.status === 'done' ? 'green' : x.status === 'undone' ? '' : x.status === 'failed' ? 'red' : 'blue'}
            >
              {x.status}
            </Chip>
            {x.can_undo && (
              <button className="btn sm ghost" onClick={() => onUndo(x.id)}>
                <Undo2 size={13} aria-hidden="true" /> {x.undo_label || 'Undo'}
              </button>
            )}
          </div>
        </li>
      ))}
    </ol>
  )
}

export function Assistant({ initial = '', context = '' }) {
  const [text, setText] = useState(initial)
  const [log, setLog] = useState([])
  const [history, setHistory] = useState(null)
  const [showHistory, setShowHistory] = useState(false)
  const loadHistory = useCallback(
    () =>
      api('/api/crm/commands/history')
        .then(setHistory)
        .catch(() => setHistory([])),
    [],
  )
  const [busy, setBusy] = useState(false)
  const [voice, setVoice] = useState(() => localStorage.getItem('crm.voice') !== 'off')
  const ran = useRef(false)
  const speech = useSpeech((t, final) => {
    setText(t)
    if (final) void ask(t)
  })

  const say = (reply) => {
    if (voice && speech.ttsSupported) speech.speak(reply)
  }
  async function ask(t, confirm = '') {
    const cmd = (t || '').trim()
    if (!cmd && !confirm) return
    setBusy(true)
    try {
      const r = await api('/api/crm/command', {
        method: 'POST',
        json: { text: cmd, confirm, customer_id: context || '' },
      })
      setLog((l) => [{ id: Date.now(), asked: confirm ? 'Confirmed' : cmd, ...r }, ...l].slice(0, 30))
      say(r.reply)
      if (!confirm) setText('')
      if (showHistory) void loadHistory()
    } catch (e) {
      setLog((l) => [{ id: Date.now(), asked: cmd, reply: e.message, error: true }, ...l])
    } finally {
      setBusy(false)
    }
  }
  const cancel = (id) => setLog((l) => l.map((x) => (x.id === id ? { ...x, confirm: null, cancelled: true } : x)))
  const undo = async (logId, rowId) => {
    try {
      const r = await api(`/api/crm/commands/${logId}/undo`, { method: 'POST' })
      toast.ok(r.reply)
      setLog((l) => l.map((x) => (x.id === rowId ? { ...x, can_undo: false, undone: true } : x)))
      if (showHistory) void loadHistory()
    } catch (e) {
      toast.err(e.message)
    }
  }
  const getFile = async (d) => {
    const p = new URLSearchParams({ kind: d.kind, format: d.format })
    if (d.since) p.set('since', d.since)
    try {
      await download(`/api/crm/export?${p}`, `crm-${d.kind}.${d.format}`)
    } catch (e) {
      toast.err(e.message)
    }
  }

  useEffect(() => {
    if (initial && !ran.current) {
      ran.current = true
      void ask(initial)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial])

  const toggleVoice = () => {
    const next = !voice
    setVoice(next)
    localStorage.setItem('crm.voice', next ? 'on' : 'off')
    if (!next) speech.silence?.()
  }

  return (
    <div className="crm-stack">
      <form
        className="crm-card crm-ask"
        onSubmit={(e) => {
          e.preventDefault()
          void ask(text)
        }}
      >
        <label className="sr-only" htmlFor="crm-cmd">
          CRM command
        </label>
        <input
          id="crm-cmd"
          placeholder="Say or type a CRM command"
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={busy}
        />
        {speech.sttSupported && (
          <button
            type="button"
            className={`btn sm${speech.listening ? ' danger' : ''}`}
            onClick={() => (speech.listening ? speech.stop() : speech.start())}
            aria-label={speech.listening ? 'Stop listening' : 'Speak a command'}
          >
            {speech.listening ? <MicOff size={14} aria-hidden="true" /> : <Mic size={14} aria-hidden="true" />}
          </button>
        )}
        <button
          type="button"
          className="btn sm ghost"
          onClick={toggleVoice}
          aria-label={voice ? 'Mute spoken answers' : 'Speak answers'}
          aria-pressed={voice}
        >
          {voice ? <Volume2 size={14} aria-hidden="true" /> : <VolumeX size={14} aria-hidden="true" />}
        </button>
        <button className="btn sm primary" disabled={busy || !text.trim()}>
          <Send size={14} aria-hidden="true" /> Run
        </button>
      </form>
      <div className="crm-chips" aria-label="Examples">
        {EXAMPLES.map((x) => (
          <button key={x} className="crm-pill" onClick={() => void ask(x)} disabled={busy}>
            {x}
          </button>
        ))}
      </div>
      <p className="crm-note">
        <ShieldCheck size={13} aria-hidden="true" /> Commands map to fixed, read-only queries or specific actions in
        your workspace. Sending a message, calling, resuming automation or closing a deal always asks you to confirm.
        {context ? ' “The customer” = the one you last opened.' : ''}
      </p>
      <div className="crm-row">
        <button
          className="btn sm ghost"
          aria-expanded={showHistory}
          onClick={() => {
            setShowHistory(!showHistory)
            if (!showHistory) void loadHistory()
          }}
        >
          <History size={13} aria-hidden="true" /> {showHistory ? 'Hide history' : 'Command history'}
        </button>
      </div>
      {showHistory && <HistoryList rows={history} onUndo={(id) => void undo(id, null)} />}
      {log.length === 0 && !showHistory && <Empty>Your answers appear here.</Empty>}
      <ol className="crm-log" aria-live="polite">
        {log.map((x) => (
          <li key={x.id} className={x.error ? 'error' : ''}>
            <span className="crm-sub">{x.asked}</span>
            <p>{x.reply}</p>
            <Items kind={x.kind} items={x.items} />
            {x.confirm && (
              <div className="crm-confirm" role="group" aria-label="Confirm action">
                <Chip tone="amber">Needs confirmation</Chip>
                <span>{x.confirm.summary}</span>
                <button
                  className="btn sm primary"
                  disabled={busy}
                  onClick={() => {
                    const token = x.confirm.token
                    cancel(x.id)
                    void ask('', token)
                  }}
                >
                  Confirm
                </button>
                <button className="btn sm ghost" onClick={() => cancel(x.id)}>
                  Cancel
                </button>
              </div>
            )}
            {x.download && (
              <button className="btn sm" onClick={() => void getFile(x.download)}>
                <Download size={13} aria-hidden="true" /> Download {x.download.format === 'xlsx' ? 'Excel' : 'CSV'}
              </button>
            )}
            {x.can_undo && !x.undone && (
              <button className="btn sm ghost" onClick={() => void undo(x.log_id, x.id)}>
                <Undo2 size={13} aria-hidden="true" /> Undo
              </button>
            )}
            {x.undone && <span className="crm-sub">Undone.</span>}
            {x.cancelled && !x.done && <span className="crm-sub">Not run.</span>}
          </li>
        ))}
      </ol>
    </div>
  )
}

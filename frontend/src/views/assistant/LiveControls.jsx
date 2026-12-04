import { Info, Loader2, Pause, PhoneForwarded, Play, Send, UserRoundCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import './assistant.css'

/** Supervisor controls for a live call: pause/resume the AI, whisper an instruction to it, hand over to a person.
 * Each action reports Twilio's real answer; nothing is shown as done unless the provider accepted it. */
export function LiveControls({ call, onCall }) {
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')
  const [agents, setAgents] = useState([])
  const [target, setTarget] = useState('')
  const [number, setNumber] = useState('')
  const phone = call.mode === 'phone'
  useEffect(() => {
    api('/api/call-assistant/agents')
      .then((a) => setAgents(a.filter((x) => x.phone)))
      .catch(() => setAgents([]))
  }, [])

  async function act(name, path, json) {
    setBusy(name)
    try {
      const r = await api(`/api/call-assistant/calls/${call.id}/${path}`, { method: 'POST', json })
      onCall?.(r)
      return true
    } catch (e) {
      toast.err(e)
      return false
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="ca-live" aria-label="Live call controls">
      <div className="ca-live-row">
        {call.paused ? (
          <button className="btn primary sm" onClick={() => void act('resume', 'resume')} disabled={Boolean(busy)}>
            {busy === 'resume' ? <Loader2 size={14} className="spin" /> : <Play size={14} />} Resume AI
          </button>
        ) : (
          <button
            className="btn ghost sm"
            onClick={async () => (await act('pause', 'pause')) && toast.ok('AI paused — the caller is on hold')}
            disabled={Boolean(busy)}
          >
            {busy === 'pause' ? <Loader2 size={14} className="spin" /> : <Pause size={14} />} Pause AI
          </button>
        )}
        {phone && (
          <>
            <select aria-label="Transfer to" value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">Best available agent</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.status})
                </option>
              ))}
              <option value="number">Another number / my phone…</option>
            </select>
            {target === 'number' && (
              <input
                value={number}
                onChange={(e) => setNumber(e.target.value)}
                placeholder="+91 …"
                aria-label="Number to transfer to"
              />
            )}
            <button
              className="btn ghost sm"
              disabled={Boolean(busy) || (target === 'number' && !number.trim())}
              onClick={async () => {
                const body = target === 'number' ? { number } : target ? { agent_id: target } : {}
                if (await act('transfer', 'transfer', body))
                  toast.ok('Transferring — the agent hears the context first')
              }}
            >
              {busy === 'transfer' ? (
                <Loader2 size={14} className="spin" />
              ) : target === 'number' ? (
                <UserRoundCheck size={14} />
              ) : (
                <PhoneForwarded size={14} />
              )}{' '}
              {target === 'number' ? 'Take over' : 'Transfer'}
            </button>
          </>
        )}
      </div>
      <form
        className="ca-live-row"
        onSubmit={async (e) => {
          e.preventDefault()
          if (note.trim() && (await act('instruct', 'instruct', { text: note.trim() }))) {
            setNote('')
            toast.ok('The AI follows this from its next reply')
          }
        }}
      >
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={500}
          placeholder="Tell the AI something for this call (the caller doesn't hear it)…"
          aria-label="Instruction for the AI"
          style={{ flex: 1 }}
        />
        <button className="btn ghost sm" disabled={!note.trim() || Boolean(busy)}>
          <Send size={14} /> Instruct
        </button>
      </form>
      {call.operator_notes?.length > 0 && (
        <ul className="ca-notes">
          {call.operator_notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
      {phone && (
        <p className="muted small ca-honest">
          <Info size={13} /> You follow the call through the live transcript. Listening to the audio live needs Twilio
          Media Streams, which isn't connected; use “Take over” to talk to the caller yourself.
        </p>
      )}
    </div>
  )
}

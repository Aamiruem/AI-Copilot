import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ClipboardCheck,
  History,
  Loader2,
  MessageSquareText,
  PhoneCall,
  Power,
  UsersRound,
  Voicemail,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import { PageHeader } from '../../components/PageHeader'
import { CALL_LABEL, CALL_TONE, Chip, duration } from '../support/shared'
import { CategoryChip, callerName } from './common'
import './assistant.css'

const ACTIVE = ['initiating', 'ringing', 'connected', 'in_conversation', 'on_hold']

/** The AI call assistant's home: one switch, what is ready / missing, live calls and today's real numbers. */
export function AssistantDashboard({ go }) {
  const [st, setSt] = useState(null)
  const [stats, setStats] = useState(null)
  const [calls, setCalls] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(() => {
    Promise.all([
      api('/api/call-assistant/status'),
      api('/api/call-assistant/analytics?days=7'),
      api('/api/support/calls?status=active'),
    ])
      .then(([s, a, c]) => {
        setSt(s)
        setStats(a)
        setCalls(c)
        setError('')
      })
      .catch((e) => setError(e.message))
  }, [])
  useEffect(() => {
    load()
    const off = live.on('support_call', load)
    const t = setInterval(() => !document.hidden && load(), 15000)
    return () => {
      off()
      clearInterval(t)
    }
  }, [load])

  async function toggle() {
    setBusy(true)
    try {
      const next = await api('/api/call-assistant/toggle', { method: 'POST', json: { enabled: !st.enabled } })
      setSt(next)
      toast.ok(next.enabled ? 'AI call assistant is ON' : 'AI call assistant is OFF — calls go to people or voicemail')
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }

  if (!st) {
    return (
      <div className="page">
        <PageHeader id="assistant" cards={false} />
        {error ? <div className="alert">{error}</div> : <div className="skeleton" style={{ height: 220 }} />}
      </div>
    )
  }
  const k = stats?.kpis || {}
  const tiles = [
    ['Calls (7 days)', k.total_calls, PhoneCall, 'cyan'],
    ['Handled by AI', k.ai_resolved, CheckCircle2, 'green'],
    ['Sent to people', k.transferred, UsersRound, 'violet'],
    ['Missed', k.missed, AlertTriangle, 'amber'],
  ]
  const live_ = (calls || []).filter((c) => ACTIVE.includes(c.status))
  return (
    <div className="page ca">
      <PageHeader id="assistant" cards={false} />
      {error && <div className="alert">{error}</div>}

      <section className={`panel ca-hero ${st.enabled ? 'on' : 'off'}`}>
        <div className="ca-hero-text">
          <span className="ca-eyebrow">{st.enabled ? 'Answering calls' : 'Switched off'}</span>
          <h2>
            {st.assistant_name} is {st.enabled ? 'ON' : 'OFF'}
          </h2>
          <p className="muted">
            {st.enabled
              ? 'Incoming calls are screened by your rules. The assistant always says it is an AI and offers a person.'
              : 'Calls skip the AI: they ring your available agents, or go to voicemail when nobody is available.'}
          </p>
          {!st.ready && (
            <p className="ca-warn">
              <AlertTriangle size={14} /> Real phone calls are not connected yet — see what is missing below. You can
              still try the assistant with a browser test call from a case.
            </p>
          )}
        </div>
        <button
          className={`ca-power ${st.enabled ? 'on' : ''}`}
          onClick={() => void toggle()}
          disabled={busy}
          aria-pressed={st.enabled}
        >
          {busy ? <Loader2 size={30} className="spin" /> : <Power size={30} />}
          <span>{st.enabled ? 'Turn AI off' : 'ACTIVATE AI CALL ASSISTANT'}</span>
        </button>
      </section>

      <div className="ca-tiles">
        {tiles.map(([label, value, Icon, tone]) => (
          <div key={label} className="kpi">
            <div className="kpi-top">
              <span className={`kpi-ico ${tone}`}>
                <Icon size={15} />
              </span>
              {label}
            </div>
            <div className="kpi-val">{value ?? 0}</div>
          </div>
        ))}
      </div>

      <div className="grid-2">
        <section className="panel stack">
          <div className="panel-head">
            <h3>Live calls ({live_.length})</h3>
            <button className="btn ghost sm" onClick={() => go('support-calls')}>
              Open call center
            </button>
          </div>
          {calls === null ? (
            <div className="skeleton" style={{ height: 60 }} />
          ) : live_.length === 0 ? (
            <p className="muted small">No calls in progress right now.</p>
          ) : (
            <ul className="ca-list">
              {live_.map((c) => (
                <li key={c.id}>
                  <button onClick={() => go('support-calls', c.id)}>
                    <Chip tone={CALL_TONE[c.status]}>{CALL_LABEL[c.status]}</Chip>
                    <b>{callerName(c)}</b>
                    <CategoryChip value={c.category} />
                    {c.mode === 'browser' && <Chip>browser test</Chip>}
                    {c.paused && <Chip tone="amber">AI paused</Chip>}
                    <span className="mono small">{duration(c.duration_seconds)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel stack">
          <h3>Setup</h3>
          <ul className="ca-checks">
            <Check
              ok={st.telephony?.configured}
              label={st.telephony?.configured ? 'Twilio connected' : 'Twilio not connected'}
            />
            <Check ok={Boolean(st.inbound_number)} label={`Inbound number ${st.inbound_number || 'not set'}`} />
            <Check
              ok={st.agents.available > 0}
              label={`${st.agents.available} of ${st.agents.total} human agents available`}
            />
            <Check ok={st.recording_enabled} neutral label={`Recording ${st.recording_enabled ? 'on' : 'off'}`} />
          </ul>
          {st.missing.length > 0 && (
            <div className="ca-missing">
              <b>To take real calls:</b>
              <ol>
                {st.missing.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ol>
            </div>
          )}
        </section>
      </div>

      <div className="ca-shortcuts">
        <Shortcut
          icon={MessageSquareText}
          title="Tell your AI how to handle calls"
          onClick={() => go('assistant-instructions')}
        />
        <Shortcut icon={History} title="Call history" badge={st.unread} onClick={() => go('assistant-history')} />
        <Shortcut
          icon={ClipboardCheck}
          title="Follow-ups to approve"
          badge={st.pending_followups}
          onClick={() => go('assistant-followups')}
        />
        <Shortcut icon={UsersRound} title="Human agents" onClick={() => go('assistant-agents')} />
        <Shortcut icon={BarChart3} title="Call analytics" onClick={() => go('assistant-analytics')} />
        <Shortcut icon={Voicemail} title="Voicemails" onClick={() => go('assistant-history', 'voicemail')} />
      </div>
    </div>
  )
}

function Check({ ok, label, neutral }) {
  return (
    <li className={ok ? 'ok' : neutral ? '' : 'no'}>
      {ok ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />} {label}
    </li>
  )
}

function Shortcut({ icon: Icon, title, badge, onClick }) {
  return (
    <button className="ca-shortcut" onClick={onClick}>
      <Icon size={18} />
      <span>{title}</span>
      {badge > 0 && <b className="ca-badge">{badge}</b>}
    </button>
  )
}

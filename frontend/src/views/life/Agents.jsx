// The JARVIS intelligence system: one orchestrator, eight specialist agents, one permission + execution layer.
import {
  BadgeCheck,
  Bot,
  BrainCircuit,
  Briefcase,
  GraduationCap,
  Loader2,
  Mic,
  MicOff,
  Monitor,
  Search,
  Send,
  Sun,
  Trash2,
  Wallet,
  Mail,
  Wrench,
} from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { useVoiceCommand } from '../../lib/useVoiceCommand'
import { AGENT_HUE, Banner, LevelBadge, RunCard, StatusBadge, timeAgo, useAgentRun } from './hub'
import { Empty, Section, useLife } from './shared'

const ICON = {
  personal: Sun,
  career: Briefcase,
  learning: GraduationCap,
  computer: Monitor,
  research: Search,
  finance: Wallet,
  communication: Mail,
  problem: Wrench,
}

export function Agents({ version, refresh, speak, jv }) {
  const { data, error, reload } = useLife('/api/life/agents', version)
  const [text, setText] = useState('')
  const [pick, setPick] = useState('')
  const agent = useAgentRun({
    onDone: (r) => {
      speak(r.reply)
      setText('')
      refresh()
    },
  })
  const voice = useVoiceCommand({
    onCommand: (c) => c && void agent.go(c, { source: 'voice', agent: pick }),
    wakeWord: 'jarvis',
    lang: localStorage.getItem('life.sttLang') || 'en-IN',
  })
  const ask = (q, a = pick) => {
    jv.unlock()
    void agent.go(q, { agent: a })
  }
  const clear = async () => {
    if (!window.confirm('Clear the request history? Requests waiting for approval are kept.')) return
    try {
      await api('/api/life/agents/runs', { method: 'DELETE' })
      toast.ok('History cleared.')
      reload()
    } catch (e) {
      toast.err(e.message)
    }
  }

  if (error) return <p className="lf-note warn">{error}</p>
  return (
    <div className="lfx-page">
      <Banner
        src="/images/life-agents"
        alt="A central AI brain connected to specialist robot agents working on charts, a calendar and designs"
        eyebrow="JARVIS intelligence system"
        title="One orchestrator, eight specialists"
      >
        <p>
          JARVIS receives your request, picks the right specialist, checks permissions, executes, verifies and reports.
          Agents never get unrestricted access: every action passes one shared permission layer.
        </p>
      </Banner>

      {data?.paused?.paused && (
        <p className="lf-note warn">JARVIS is paused ({data.paused.reason || 'pause switch on'}). Nothing runs.</p>
      )}

      <form
        className="lfx-orch"
        onSubmit={(e) => {
          e.preventDefault()
          ask(text)
        }}
      >
        <div className="lfx-orch-core" aria-hidden="true">
          <BrainCircuit size={26} />
        </div>
        <label className="sr-only" htmlFor="lfx-orch-in">
          Request for JARVIS
        </label>
        <input
          id="lfx-orch-in"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Ask anything… English, हिन्दी or Hinglish"
          maxLength={1000}
          autoComplete="off"
        />
        <label className="sr-only" htmlFor="lfx-orch-agent">
          Agent
        </label>
        <select id="lfx-orch-agent" value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">Auto-route</option>
          {(data?.agents || []).map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={`btn icon${voice.listening ? ' danger' : ''}`}
          onClick={() => (voice.listening ? voice.stopListening() : voice.listenOnce())}
          disabled={!voice.sttSupported}
          aria-label={voice.listening ? 'Stop listening' : 'Speak your request'}
        >
          {voice.listening ? <MicOff size={16} /> : <Mic size={16} />}
        </button>
        <button className="btn primary" disabled={agent.busy || !text.trim()}>
          {agent.busy ? <Loader2 size={15} className="lf-spin" /> : <Send size={15} />} Run
        </button>
      </form>
      {voice.listening && <p className="lf-note">{voice.interim || 'Listening…'}</p>}
      {agent.run && (
        <RunCard
          run={agent.run}
          onChange={(r) => {
            agent.setRun(r)
            reload()
          }}
        />
      )}

      <div className="lfx-agents">
        {(data?.agents || []).map((a, i) => {
          const Icon = ICON[a.id] || Bot
          return (
            <article key={a.id} className="lfx-agent" style={{ '--hue': AGENT_HUE[a.id] }}>
              <header>
                <span className="lfx-agent-n">{String(i + 1).padStart(2, '0')}</span>
                <span className="lfx-agent-icon">
                  <Icon size={18} aria-hidden="true" />
                </span>
                <div>
                  <h3>{a.name}</h3>
                  <p>{a.about}</p>
                </div>
              </header>
              <div className="lfx-agent-meta">
                <span>
                  {a.runs} request{a.runs === 1 ? '' : 's'}
                </span>
                {a.last && <span>last {timeAgo(a.last.created_at)}</span>}
              </div>
              <div className="lfx-agent-ex" role="group" aria-label={`Try the ${a.name}`}>
                {a.examples.map((x) => (
                  <button key={x} className="lf-pill" onClick={() => ask(x, a.id)} disabled={agent.busy}>
                    {x}
                  </button>
                ))}
              </div>
            </article>
          )
        })}
      </div>

      <Section title="Permission levels" icon={BadgeCheck}>
        <div className="lfx-levels">
          {(data?.levels || []).map((l) => (
            <div key={l.level} className={`lfx-lvl l${l.level}`}>
              <LevelBadge level={l.level} />
              <strong>{l.name}</strong>
              <span className="lf-sub">{l.rule}</span>
              <ul>
                {l.examples.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Section>

      <Section
        title="Recent requests"
        icon={Bot}
        action={
          data?.runs?.length > 0 && (
            <button className="btn sm ghost" onClick={() => void clear()}>
              <Trash2 size={13} aria-hidden="true" /> Clear history
            </button>
          )
        }
      >
        {!data?.runs?.length ? (
          <Empty>No requests yet. Try an example above.</Empty>
        ) : (
          <ul className="lfx-runs">
            {data.runs.map((r) => (
              <li key={r.id}>
                <span className="lfx-agent-dot" style={{ '--hue': AGENT_HUE[r.agent] }} aria-hidden="true" />
                <span className="lfx-runs-text">
                  <b>{r.text}</b>
                  <small>
                    {r.agent_name} · {r.source === 'voice' ? 'voice' : 'text'} · {timeAgo(r.created_at)}
                  </small>
                </span>
                <LevelBadge level={r.level} />
                <StatusBadge status={r.status} />
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  )
}

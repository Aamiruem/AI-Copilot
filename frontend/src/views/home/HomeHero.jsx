// Hero: greeting with a live clock, the headline, connection and model status, the two primary actions plus
// two shortcuts, the JARVIS orb with the assistant's state and the real-time waveform, and a strip of live
// numbers from /api/home/summary (each one opens the page it counts).
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Command,
  ListChecks,
  MessageSquare,
  Mic,
  ShieldCheck,
  Square,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { greeting } from './homeData'
import { Pill } from './kit'
import { Orb, Waveform } from './Visual'

const STATE = {
  idle: ['Ready for your request', 'off'],
  listening: ['Listening to you', 'info'],
  thinking: ['Working on an answer', 'warn'],
  speaking: ['Speaking', 'ok'],
}

const count = (v) => (Array.isArray(v) ? v.length : typeof v === 'number' ? v : 0)

export function HomeHero({ user, online, backend, llm, voice, go, onStartChat, summary, agentCount }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(id)
  }, [])
  const first = (user?.name || user?.email?.split('@')[0] || '').split(' ')[0]
  const [stateText, stateTone] = STATE[voice.state] || STATE.idle
  const live = voice.state !== 'idle'
  const jobs = summary?.jobs?.counts || {}
  const stats = [
    ['AI agents', agentCount, Bot, () => go('agent-control')],
    ['Open tasks', count(summary?.tasks?.open), ListChecks, () => scrollTo('jh-productivity')],
    ['Running now', (jobs.running || 0) + (jobs.queued || 0), Command, () => go('jobs')],
    ['Awaiting approval', summary?.approvals_pending ?? 0, ShieldCheck, () => go('approvals')],
    ['Chats this week', summary?.stats?.conversations_week ?? 0, CheckCircle2, () => go('workspace')],
  ]
  return (
    <section id="jh-top" className="jh-hero" aria-labelledby="jh-hero-title">
      <div className="jh-hero-copy">
        <p className="jh-greet">
          <span className="jh-eyebrow">
            {greeting(now)}
            {first ? `, ${first}` : ''}
          </span>
          <time dateTime={now.toISOString()}>
            {now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })} ·{' '}
            {now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
          </time>
        </p>
        <h1 id="jh-hero-title">
          Meet your intelligent <em>AI assistant</em>
        </h1>
        <p className="jh-lead">
          Think smarter. Work faster. Automate everything. Your personal AI operating system is ready to help.
        </p>
        <div className="jh-cta">
          <button className="jh-btn primary lg" onClick={onStartChat}>
            <MessageSquare size={17} aria-hidden="true" /> Start conversation
          </button>
          <button
            className={`jh-btn lg ${live ? 'live' : ''}`}
            onClick={() => {
              voice.toggle()
              document.getElementById('jh-voice')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
            }}
            aria-pressed={live}
          >
            {live ? <Square size={16} aria-hidden="true" /> : <Mic size={17} aria-hidden="true" />}
            {live ? 'Stop voice assistant' : 'Activate voice assistant'}
          </button>
        </div>
        <div className="jh-cta-links">
          <button className="jh-link" onClick={() => go('command')}>
            <Command size={14} aria-hidden="true" /> Open Command Center
          </button>
          <button className="jh-link" onClick={() => go('agent-control')}>
            <Bot size={14} aria-hidden="true" /> Explore AI agents <ArrowRight size={13} aria-hidden="true" />
          </button>
        </div>
        <div className="jh-pills" role="status" aria-live="polite">
          <Pill tone={online ? 'ok' : 'bad'} title={online ? 'This device is online' : 'No network connection'}>
            {online ? 'Online' : 'Offline'}
          </Pill>
          <Pill tone={backend === 'online' ? 'ok' : backend === 'checking' ? 'off' : 'bad'}>
            {backend === 'online' ? 'Server connected' : backend === 'checking' ? 'Connecting…' : 'Server unreachable'}
          </Pill>
          <Pill tone={llm ? (llm.available ? 'ok' : 'warn') : 'off'} title={llm?.provider}>
            {llm ? (llm.available ? `Model: ${llm.model || llm.provider}` : 'No model (demo mode)') : 'Model…'}
          </Pill>
        </div>
      </div>
      <div className={`jh-hero-visual ${live ? 'live' : ''}`}>
        <Orb state={voice.state} size={240} />
        <Pill tone={stateTone}>{stateText}</Pill>
        <Waveform
          getAnalyser={voice.getAnalyser}
          active={voice.state === 'listening' || voice.state === 'speaking'}
          height={48}
          label={
            voice.state === 'listening'
              ? 'Live microphone waveform'
              : voice.state === 'speaking'
                ? 'JARVIS voice waveform'
                : 'Waveform: microphone off'
          }
        />
        <small className="jh-muted">
          {voice.state === 'listening'
            ? 'Live microphone input'
            : voice.state === 'speaking'
              ? 'JARVIS is speaking'
              : 'Microphone off — the waveform shows real audio only'}
        </small>
      </div>
      <ul className="jh-hero-stats" aria-label="At a glance">
        {stats.map(([label, value, Icon, fn]) => (
          <li key={label}>
            <button onClick={fn}>
              <Icon size={16} aria-hidden="true" />
              <b>{summary || label === 'AI agents' ? value : '–'}</b>
              <span>{label}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function scrollTo(id) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

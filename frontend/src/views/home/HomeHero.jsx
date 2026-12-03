// Hero: greeting, live clock, connection and model status, the JARVIS orb with the real-time waveform, the
// assistant's current state, and the four primary actions.
import { ArrowRight, Bot, Command, MessageSquare, Mic, Square } from 'lucide-react'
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

export function HomeHero({ user, online, backend, llm, voice, go, onStartChat }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(id)
  }, [])
  const first = (user?.name || user?.email?.split('@')[0] || '').split(' ')[0]
  const [stateText, stateTone] = STATE[voice.state] || STATE.idle
  return (
    <section id="jh-top" className="jh-hero" aria-labelledby="jh-hero-title">
      <div className="jh-hero-copy">
        <p className="jh-greet">
          {greeting(now)}
          {first ? `, ${first}` : ''} <span aria-hidden="true">·</span>{' '}
          <time dateTime={now.toISOString()}>
            {now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })} ·{' '}
            {now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
          </time>
        </p>
        <h1 id="jh-hero-title">
          Meet Your Intelligent <em>AI Assistant</em>
        </h1>
        <p className="jh-lead">
          Think smarter. Work faster. Automate everything. Your personal AI operating system is ready to help.
        </p>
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
          <Pill tone={stateTone}>{stateText}</Pill>
        </div>
        <div className="jh-cta">
          <button className="jh-btn primary lg" onClick={onStartChat}>
            <MessageSquare size={17} aria-hidden="true" /> Start Conversation
          </button>
          <button
            className={`jh-btn lg ${voice.state !== 'idle' ? 'live' : ''}`}
            onClick={() => {
              voice.toggle()
              document.getElementById('jh-voice')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
            }}
            aria-pressed={voice.state !== 'idle'}
          >
            {voice.state !== 'idle' ? <Square size={16} aria-hidden="true" /> : <Mic size={17} aria-hidden="true" />}
            {voice.state !== 'idle' ? 'Stop Voice Assistant' : 'Activate Voice Assistant'}
          </button>
          <button className="jh-btn lg" onClick={() => go('command')}>
            <Command size={17} aria-hidden="true" /> Open Command Center
          </button>
          <button className="jh-btn ghost lg" onClick={() => go('agent-control')}>
            <Bot size={17} aria-hidden="true" /> Explore AI Agents <ArrowRight size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="jh-hero-visual">
        <Orb state={voice.state} size={260} />
        <Waveform
          getAnalyser={voice.getAnalyser}
          active={voice.state === 'listening' || voice.state === 'speaking'}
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
    </section>
  )
}

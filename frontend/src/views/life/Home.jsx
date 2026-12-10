// Life home: the personal daily overview. JARVIS in the middle (type or talk; requests go to the orchestrator,
// which picks one of 8 specialist agents), with integrations, today's tasks and productivity alongside.
import {
  Bot,
  BrainCircuit,
  CalendarDays,
  Cpu,
  Github,
  Goal,
  ListTodo,
  Loader2,
  Mail,
  MessageCircle,
  Mic,
  MicOff,
  MoreHorizontal,
  NotebookTabs,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Volume2,
  Workflow,
} from 'lucide-react'
import { useState } from 'react'
import { useVoiceCommand } from '../../lib/useVoiceCommand'
import { RunCard, useAgentRun } from './hub'
import { Empty, Ring, save, useLife } from './shared'

const BUBBLES = [
  'Create a content plan for this month',
  'What should I do now?',
  'Make a Python learning roadmap',
  'Help me write an email to my team',
]
const CHIPS = [
  ['Smart Search', Search, 'Research the best laptops for machine learning under 80000'],
  ['Plan my day', CalendarDays, 'Start my day'],
  ['Brainstorm', BrainCircuit, 'Why do I keep missing my study schedule?'],
]
const INTEGRATION_ICON = {
  gmail: Mail,
  brain: Sparkles,
  voice: Volume2,
  pc: Cpu,
  calendar: CalendarDays,
  github: Github,
  whatsapp: MessageCircle,
  notion: NotebookTabs,
}

export function Home({ version, refresh, go, speak, jv }) {
  const { data, error, reload } = useLife('/api/life/home', version)
  const [text, setText] = useState('')
  const agent = useAgentRun({
    onDone: (r) => {
      speak(r.reply)
      setText('')
      refresh()
    },
  })
  const voice = useVoiceCommand({
    onCommand: (c) => c && void agent.go(c, { source: 'voice' }),
    wakeWord: 'jarvis',
    lang: localStorage.getItem('life.sttLang') || 'en-IN',
  })
  const ask = (q) => {
    jv.unlock()
    void agent.go(q)
  }
  const toggleTask = async (t) => {
    await save('tasks', { status: t.done ? 'open' : 'done' }, { id: t.id, done: reload })
  }

  if (error) return <p className="lf-note warn">{error}</p>
  const c = data?.counts || {}
  const p = data?.productivity || {}
  return (
    <div className="lfx-home">
      <section className="lfx-chat" aria-label="Talk to JARVIS">
        <div className="lfx-chat-head">
          <h1>
            Hello, <span>{data?.name && data.name !== 'Sir' ? `${data.name}` : 'Sir'}!</span>{' '}
            <span aria-hidden="true">👋</span>
            <br />
            How can I help you today?
          </h1>
        </div>
        <div className="lfx-stage">
          {BUBBLES.map((b, i) => (
            <button key={b} className={`lfx-bubble b${i}`} onClick={() => ask(b)} disabled={agent.busy}>
              {b}
            </button>
          ))}
          <button
            className={`lfx-robot${jv.speaking ? ' speaking' : ''}${voice.listening ? ' listening' : ''}`}
            onClick={() => {
              jv.unlock()
              if (jv.speaking) jv.stop()
              else if (voice.listening) voice.stopListening()
              else voice.listenOnce()
            }}
            aria-label={jv.speaking ? 'Stop speaking' : voice.listening ? 'Stop listening' : 'Talk to JARVIS'}
          >
            <span className="lfx-robot-ring" aria-hidden="true" />
            <img src="/images/life-robot.webp" alt="" width="240" height="273" />
            <span className="lfx-robot-label">
              {voice.listening ? voice.interim || 'Listening…' : jv.speaking ? 'Speaking… tap to stop' : 'Tap to talk'}
            </span>
          </button>
        </div>
        <form
          className="lfx-input"
          onSubmit={(e) => {
            e.preventDefault()
            ask(text)
          }}
        >
          <button
            type="button"
            className={`lfx-mic${voice.listening ? ' on' : ''}`}
            onClick={() => (voice.listening ? voice.stopListening() : voice.listenOnce())}
            aria-label={voice.listening ? 'Stop listening' : 'Speak your message'}
            disabled={!voice.sttSupported}
          >
            {voice.listening ? <MicOff size={18} /> : <Mic size={18} />}
          </button>
          <label className="sr-only" htmlFor="lfx-msg">
            Message JARVIS
          </label>
          <input
            id="lfx-msg"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Type your message here…"
            maxLength={1000}
            autoComplete="off"
          />
          <button className="lfx-send" disabled={agent.busy || !text.trim()} aria-label="Send">
            {agent.busy ? <Loader2 size={18} className="lf-spin" /> : <Send size={18} />}
          </button>
        </form>
        <div className="lfx-chips" role="group" aria-label="Quick actions">
          {CHIPS.map(([l, Icon, q]) => (
            <button key={l} className="lfx-chip" onClick={() => ask(q)} disabled={agent.busy}>
              <Icon size={15} aria-hidden="true" /> {l}
            </button>
          ))}
          <button className="lfx-chip" onClick={() => go('life-agents')}>
            <MoreHorizontal size={15} aria-hidden="true" /> More
          </button>
        </div>
        {voice.error && <p className="lf-note warn">{voice.error}</p>}
        {agent.run && <RunCard run={agent.run} onChange={(r) => agent.setRun(r)} compact />}
      </section>

      <aside className="lfx-side">
        <section className="lfx-panel" aria-label="Integrations">
          <header>
            <h3>Integrations</h3>
            <button className="lfx-link" onClick={() => go('integrations')}>
              View all
            </button>
          </header>
          <div className="lfx-int">
            {(data?.integrations || []).map((i) => {
              const Icon = INTEGRATION_ICON[i.id] || Bot
              const on = i.state === 'connected' || i.state === 'available'
              return (
                <button
                  key={i.id}
                  className={`lfx-int-tile${on ? ' on' : ''}`}
                  onClick={() => go(i.view)}
                  title={i.detail}
                >
                  <span className={`lfx-int-icon ${i.id}`}>
                    <Icon size={20} aria-hidden="true" />
                  </span>
                  <span>{i.name}</span>
                  <small>{i.state}</small>
                </button>
              )
            })}
          </div>
        </section>

        <section className="lfx-panel" aria-label="Today's tasks">
          <header>
            <h3>Today&apos;s Tasks</h3>
            <button className="lfx-link" onClick={() => go('life')}>
              View all
            </button>
          </header>
          {!data ? (
            <Empty>Loading…</Empty>
          ) : data.tasks.length === 0 ? (
            <Empty>Nothing due today. Say “add task …” to plan something.</Empty>
          ) : (
            <ul className="lfx-tasks">
              {data.tasks.map((t) => (
                <li key={t.id} className={t.done ? 'done' : t.overdue ? 'late' : ''}>
                  <label>
                    <input type="checkbox" checked={t.done} onChange={() => void toggleTask(t)} />
                    <span>{t.title}</span>
                  </label>
                  <time>{t.time || (t.overdue ? 'overdue' : 'today')}</time>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="lfx-panel" aria-label="Productivity">
          <header>
            <h3>Productivity</h3>
            <span className="lfx-pill-note">{p.window || 'Last 7 days'}</span>
          </header>
          <div className="lfx-prod">
            <Ring pct={p.pct || 0} size={118} stroke={11} label={`${p.pct || 0}% of this week's tasks done`}>
              <b>{p.pct || 0}%</b>
            </Ring>
            <dl>
              <dt>Tasks completed</dt>
              <dd>{p.tasks_completed ?? 0}</dd>
              <dt>Focus time</dt>
              <dd>
                {Math.floor((p.focus_min || 0) / 60)}h {(p.focus_min || 0) % 60}m
              </dd>
              <dt>Goals achieved</dt>
              <dd>{p.goals_achieved ?? 0}</dd>
            </dl>
          </div>
        </section>
      </aside>

      <section className="lfx-stats" aria-label="At a glance">
        {[
          ['Pending tasks', c.pending_tasks, ListTodo, 'life'],
          ["Today's events", c.today_events, CalendarDays, 'life-calendar'],
          ['Active goals', c.active_goals, Goal, 'life-goals'],
          ['Active automations', c.active_automations, Workflow, 'life-automations'],
          ['Waiting approvals', c.pending_approvals, ShieldCheck, 'life-control'],
        ].map(([l, v, Icon, view]) => (
          <button key={l} className="lfx-stat" onClick={() => go(view)}>
            <Icon size={18} aria-hidden="true" />
            <b>{String(v ?? 0).padStart(2, '0')}</b>
            <span>{l}</span>
          </button>
        ))}
      </section>
    </div>
  )
}

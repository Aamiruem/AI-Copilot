// The simple home (default): a greeting, one ask box, round shortcuts and two short cards, like a search app's
// start screen. Everything else (monitoring, agents, command center, activity, capabilities) is one click away in
// the full dashboard, so the first screen only shows what is used every day.
import {
  AudioLines,
  BellRing,
  BookOpen,
  ChevronRight,
  Clock3,
  LayoutDashboard,
  ListChecks,
  MessageSquare,
  Mic,
  ShieldCheck,
  Sparkles,
  Workflow,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { greeting } from './homeData'
import { ago } from './kit'

const APPS = [
  ['workspace', 'AI Chat', MessageSquare, '#4285f4'],
  ['alexa', 'Alexa', AudioLines, '#a142f4'],
  ['jarvis', 'Voice', Mic, '#00acc1'],
  ['tasks', 'Reminders', ListChecks, '#34a853'],
  ['knowledge', 'Knowledge', BookOpen, '#f9ab00'],
  ['jobs', 'Automation', Workflow, '#ea4335'],
  ['approvals', 'Approvals', ShieldCheck, '#5f6368'],
]

export function HomeSimple({ user, summary, go, openConversation, composer, onFull }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60000)
    return () => clearInterval(id)
  }, [])
  const first = (user?.name || user?.email?.split('@')[0] || '').split(' ')[0]
  const jobs = summary?.jobs?.counts || {}
  const running = (jobs.running || 0) + (jobs.queued || 0)
  const nextFlow = (summary?.automations || [])
    .filter((w) => w.enabled && w.next_run_at)
    .sort((a, b) => new Date(a.next_run_at) - new Date(b.next_run_at))[0]
  const today = [
    summary?.tasks?.open
      ? [ListChecks, `${summary.tasks.open} open task${summary.tasks.open === 1 ? '' : 's'}`, 'tasks']
      : null,
    summary?.approvals_pending
      ? [ShieldCheck, `${summary.approvals_pending} waiting for your approval`, 'approvals']
      : null,
    running ? [Workflow, `${running} task${running === 1 ? '' : 's'} running`, 'jobs'] : null,
    summary?.notifications_unread
      ? [
          BellRing,
          `${summary.notifications_unread} unread notification${summary.notifications_unread === 1 ? '' : 's'}`,
          'notifications',
        ]
      : null,
    nextFlow ? [Clock3, `${nextFlow.name} · ${inTime(nextFlow.next_run_at)}`, 'jobs'] : null,
  ].filter(Boolean)
  const convs = (summary?.conversations || []).slice(0, 4)

  return (
    <div className="jhs">
      <header className="jhs-top">
        <p className="jhs-greet">
          <Sparkles size={15} aria-hidden="true" /> {greeting(now)}
          {first ? `, ${first}` : ''}
        </p>
        <h1 className="jhs-title">What can I help you with?</h1>
      </header>

      <div className="jhs-ask">{composer}</div>

      <nav className="jhs-apps" aria-label="Shortcuts">
        {APPS.map(([id, label, Icon, color]) => (
          <button key={id} type="button" onClick={() => go(id)} style={{ '--c': color }}>
            <span aria-hidden="true">
              <Icon size={22} />
            </span>
            {label}
          </button>
        ))}
      </nav>

      <div className="jhs-cards">
        <section className="jhs-card" aria-labelledby="jhs-recent">
          <h2 id="jhs-recent">Pick up where you left off</h2>
          {!summary ? (
            <p className="jhs-muted">Loading…</p>
          ) : convs.length === 0 ? (
            <p className="jhs-muted">No conversations yet. Ask anything above to start one.</p>
          ) : (
            <ul>
              {convs.map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => openConversation?.(c.id)}>
                    <MessageSquare size={16} aria-hidden="true" />
                    <span>{c.title}</span>
                    <small>{ago(c.updated_at)}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button type="button" className="jhs-link" onClick={() => go('workspace')}>
            All conversations <ChevronRight size={14} aria-hidden="true" />
          </button>
        </section>

        <section className="jhs-card" aria-labelledby="jhs-today">
          <h2 id="jhs-today">Today</h2>
          {!summary ? (
            <p className="jhs-muted">Loading…</p>
          ) : today.length === 0 ? (
            <p className="jhs-muted">You’re all caught up. Nothing is waiting for you.</p>
          ) : (
            <ul>
              {today.map(([Icon, text, view]) => (
                <li key={text}>
                  <button type="button" onClick={() => go(view)}>
                    <Icon size={16} aria-hidden="true" />
                    <span>{text}</span>
                    <ChevronRight size={14} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button type="button" className="jhs-link" onClick={() => go('tasks')}>
            Reminders <ChevronRight size={14} aria-hidden="true" />
          </button>
        </section>
      </div>

      <button type="button" className="jhs-more" onClick={onFull}>
        <LayoutDashboard size={15} aria-hidden="true" /> Show full dashboard
      </button>
    </div>
  )
}

function inTime(iso) {
  const ms = new Date(iso) - Date.now()
  if (Number.isNaN(ms)) return ''
  if (ms <= 60000) return 'now'
  const m = Math.round(ms / 60000)
  if (m < 60) return `in ${m} min`
  const h = Math.round(m / 60)
  return h < 24 ? `in ${h} h` : `in ${Math.round(h / 24)} d`
}

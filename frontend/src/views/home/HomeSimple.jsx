// The Autopilot home (default): the logo, one line on what Autopilot does, one ask box, the everyday apps and two
// short cards. "Today" only lists what needs you, plus at most one useful next step, so the first screen stays
// small. Everything else (monitoring, agents, command center, activity) is one click away in the full dashboard.
import {
  AudioLines,
  BellRing,
  BookOpen,
  ChevronRight,
  Clock3,
  CloudSun,
  LayoutDashboard,
  Lightbulb,
  ListChecks,
  MessageSquare,
  MonitorSmartphone,
  Orbit,
  ShieldCheck,
  Workflow,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { can } from '../../lib/api'
import { NAV_ITEM } from '../../lib/nav'
import { greeting } from './homeData'
import { ago } from './kit'

// The Autopilot orb, the whole image with its backdrop made transparent so it sits on light and dark themes.
const ORB = `${import.meta.env.BASE_URL}images/autopilot-orb-480.webp`

// [view, name, what it is for, icon, gradient from, gradient to]
const APPS = [
  ['workspace', 'AI Chat', 'Ask, write and create', MessageSquare, '#4f7cff', '#7c5cff'],
  ['alexa', 'Alexa', 'Talk by voice', AudioLines, '#a855f7', '#ec4899'],
  ['jarvis', 'JARVIS', 'Voice and PC assistant', Orbit, '#0891b2', '#3b82f6'],
  ['skydive', 'SkyDive', 'One command center', CloudSun, '#0284c7', '#06b6d4'],
  ['jiwa', 'Jiwa', 'Runs apps on this PC', MonitorSmartphone, '#0d9488', '#22c55e'],
  ['jobs', 'Automation', 'Workflows on a schedule', Workflow, '#f97316', '#ef4444'],
  ['tasks', 'Reminders', 'Tasks and alarms', ListChecks, '#16a34a', '#65a30d'],
  ['knowledge', 'Knowledge', 'Answers from your files', BookOpen, '#d97706', '#eab308'],
]

export function HomeSimple({ user, summary, go, openConversation, composer, onFull, llm, health }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60000)
    return () => clearInterval(id)
  }, [])
  const first = (user?.name || user?.email?.split('@')[0] || '').split(' ')[0]
  const apps = APPS.filter(([id]) => {
    const need = NAV_ITEM[id]?.permission
    return !need || !user?.permissions || can(user, need)
  })
  const jobs = summary?.jobs?.counts || {}
  const running = (jobs.running || 0) + (jobs.queued || 0)
  const nextFlow = (summary?.automations || [])
    .filter((w) => w.enabled && w.next_run_at)
    .sort((a, b) => new Date(a.next_run_at) - new Date(b.next_run_at))[0]
  const today = [
    summary?.approvals_pending
      ? [ShieldCheck, `${summary.approvals_pending} waiting for your approval`, 'approvals', 'warn']
      : null,
    summary?.tasks?.open
      ? [ListChecks, `${summary.tasks.open} open task${summary.tasks.open === 1 ? '' : 's'}`, 'tasks']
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
  const tip = nextStep(summary)
  const convs = (summary?.conversations || []).slice(0, 4)
  const offline = health === 'offline'
  const ready = !offline && llm?.available

  return (
    <div className="jhs">
      <header className="jhs-top">
        <span className="jhs-mark" aria-hidden="true">
          <img src={ORB} width={88} height={88} alt="" decoding="async" />
        </span>
        <p className="jhs-greet">
          {greeting(now)}
          {first ? `, ${first}` : ''}
        </p>
        <h1 className="jhs-title">Tell Autopilot what to do</h1>
        <p className="jhs-sub">It plans the steps, runs them with your AI agents and asks you before anything risky.</p>
        {llm || offline ? (
          <button
            type="button"
            className={`jhs-state ${ready ? 'ok' : 'warn'}`}
            onClick={() => go(offline ? 'settings' : 'models')}
            title={ready ? 'AI models' : 'Open the page that fixes this'}
          >
            <i aria-hidden="true" />
            {offline
              ? 'Server offline · check the connection'
              : ready
                ? `Ready · ${llm.model || llm.provider || 'AI model connected'}`
                : 'Connect an AI model to get real answers'}
          </button>
        ) : (
          <span className="jhs-state wait">
            <i aria-hidden="true" /> Checking…
          </span>
        )}
      </header>

      <div className="jhs-ask">{composer}</div>

      <nav className="jhs-apps" aria-label="Apps">
        {apps.map(([id, label, sub, Icon, c1, c2]) => (
          <button key={id} type="button" onClick={() => go(id)} style={{ '--c1': c1, '--c2': c2 }} title={sub}>
            <span className="jhs-ico" aria-hidden="true">
              <Icon size={20} strokeWidth={2.1} />
            </span>
            <span className="jhs-app-text">
              <b>{label}</b>
              <small aria-hidden="true">{sub}</small>
            </span>
          </button>
        ))}
      </nav>

      <div className="jhs-cards">
        <section className="jhs-card" aria-labelledby="jhs-recent">
          <h2 id="jhs-recent">
            <MessageSquare size={16} aria-hidden="true" /> Pick up where you left off
          </h2>
          {!summary ? (
            <Rows />
          ) : convs.length === 0 ? (
            <p className="jhs-muted">No conversations yet. Ask anything above to start one.</p>
          ) : (
            <ul>
              {convs.map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => openConversation?.(c.id)}>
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
          <h2 id="jhs-today">
            <Clock3 size={16} aria-hidden="true" /> Today
          </h2>
          {!summary ? (
            <Rows />
          ) : (
            <ul>
              {today.length === 0 && (
                <li className="jhs-clear">
                  <ShieldCheck size={16} aria-hidden="true" /> You’re all caught up. Nothing is waiting for you.
                </li>
              )}
              {today.map(([Icon, text, view, tone]) => (
                <li key={text}>
                  <button type="button" className={tone || ''} onClick={() => go(view)}>
                    <Icon size={16} aria-hidden="true" />
                    <span>{text}</span>
                    <ChevronRight size={14} aria-hidden="true" />
                  </button>
                </li>
              ))}
              {tip && (
                <li>
                  <button type="button" className="tip" onClick={() => go(tip.view)}>
                    <Lightbulb size={16} aria-hidden="true" />
                    <span>{tip.text}</span>
                    <em>Suggested</em>
                  </button>
                </li>
              )}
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

/** One useful next step from what is set up so far, or nothing when everything is in place. */
export function nextStep(summary) {
  if (!summary) return null
  if (Array.isArray(summary.automations) && summary.automations.length === 0)
    return { text: 'Get a daily briefing every morning', view: 'jobs' }
  if (Array.isArray(summary.documents) && summary.documents.length === 0)
    return { text: 'Add your documents so answers can cite them', view: 'knowledge' }
  return null
}

function Rows() {
  return (
    <div className="jhs-rows" role="status" aria-label="Loading">
      <i />
      <i />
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

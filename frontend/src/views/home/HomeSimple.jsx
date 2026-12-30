// The Autopilot home: a colourful hero (greeting, what Autopilot does, live status, five live counts and the orb),
// one ask box, the everyday apps and two short cards. "Up next" lists only what needs you, plus at most one useful
// next step; the most urgent comes first (a late task, an approval, a job that failed). Agents, automation, tasks and the rest each have their own page, so nothing else is on this screen.
import {
  AudioLines,
  BellRing,
  BookOpen,
  Bot,
  ChevronRight,
  CircleAlert,
  Clock3,
  CloudSun,
  Lightbulb,
  ListChecks,
  MessageSquare,
  MessagesSquare,
  MonitorSmartphone,
  Orbit,
  ShieldCheck,
  Sparkles,
  Workflow,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { can } from '../../lib/api'
import { NAV_ITEM } from '../../lib/nav'
import { greeting } from './homeData'
import { ago } from './kit'

// The Autopilot orb, the whole image with its backdrop made transparent so it sits on light and dark themes.
const ORB = `${import.meta.env.BASE_URL}images/autopilot-orb-480.webp`
const ORB_LARGE = `${import.meta.env.BASE_URL}images/autopilot-orb.webp`

// The picture behind the hero: a sea of clouds at dusk, drawn for Autopilot.
const SKY = `${import.meta.env.BASE_URL}images/home-sky.webp`
const SKY_SMALL = `${import.meta.env.BASE_URL}images/home-sky-900.webp`
const picture = (id) => `${import.meta.env.BASE_URL}images/home-${id}.webp`

// [view, name, what it is for, icon, gradient from, gradient to]; each has a picture images/home-<view>.webp
const APPS = [
  ['workspace', 'AI Workspace', 'Ask, write and create', MessageSquare, '#4f7cff', '#7c5cff'],
  ['alexa', 'Alexa', 'Talk by voice', AudioLines, '#a855f7', '#ec4899'],
  ['jarvis', 'JARVIS', 'Voice and PC assistant', Orbit, '#0891b2', '#3b82f6'],
  ['skydive', 'SkyDive', 'One command center', CloudSun, '#0284c7', '#06b6d4'],
  ['jiwa', 'Jiwa', 'Runs apps on this PC', MonitorSmartphone, '#0d9488', '#22c55e'],
  ['jobs', 'Automation', 'Workflows on a schedule', Workflow, '#f97316', '#ef4444'],
  ['tasks', 'Reminders', 'Tasks and alarms', ListChecks, '#16a34a', '#65a30d'],
  ['knowledge', 'Knowledge', 'Answers from your files', BookOpen, '#d97706', '#eab308'],
]

const allowed = (user, id) => {
  const need = NAV_ITEM[id]?.permission
  return !need || !user?.permissions || can(user, need)
}

export function HomeSimple({ user, summary, go, openConversation, composer, llm, health, agentCount = 0 }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60000)
    return () => clearInterval(id)
  }, [])
  const first = (user?.name || user?.email?.split('@')[0] || '').split(' ')[0]
  const apps = APPS.filter(([id]) => allowed(user, id))
  const jobs = summary?.jobs?.counts || {}
  const running = (jobs.running || 0) + (jobs.queued || 0)
  const approvals = summary?.approvals_pending || 0
  // [label, value, icon, page, colour from, colour to]; a count waits for the summary, agents are known already
  const stats = [
    ['AI agents', agentCount, Bot, 'agent-control', '#6366f1', '#a855f7'],
    ['Open tasks', summary?.tasks?.open, ListChecks, 'tasks', '#16a34a', '#22c55e'],
    ['Running now', summary ? running : undefined, Workflow, 'jobs', '#f97316', '#fb923c'],
    ['Approvals', summary ? approvals : undefined, ShieldCheck, 'approvals', '#f59e0b', '#ef4444'],
    ['Chats this week', summary?.stats?.conversations_week, MessagesSquare, 'workspace', '#0ea5e9', '#3b82f6'],
  ].filter(([, , , id]) => allowed(user, id))
  const today = upNext(summary, now).filter(([, , id]) => allowed(user, id))
  const tip = nextStep(summary)
  const caughtUp = !approvals && !running && !summary?.tasks?.open
  const convs = (summary?.conversations || []).slice(0, 4)
  const offline = health === 'offline'
  const ready = !offline && llm?.available

  return (
    <div className="jhs">
      <header className="jhs-hero">
        <img
          className="jhs-sky"
          src={SKY_SMALL}
          srcSet={`${SKY_SMALL} 900w, ${SKY} 1800w`}
          sizes="(max-width: 720px) 900px, 100vw"
          alt=""
          decoding="async"
          fetchpriority="high"
        />
        <div className="jhs-hero-text">
          <p className="jhs-greet">
            <span className="jhs-hello">
              <Sparkles size={14} aria-hidden="true" />
              {greeting(now)}
              {first ? `, ${first}` : ''}
            </span>
            <time dateTime={now.toISOString().slice(0, 10)}>
              {now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
            </time>
          </p>
          <h1 className="jhs-title">Tell Autopilot what to do</h1>
          <p className="jhs-sub">
            {brief(summary, now) ||
              'It plans the steps, runs them with your AI agents and asks you before anything risky.'}
          </p>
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
                  ? 'Ready · AI connected'
                  : 'Connect an AI model to get real answers'}
            </button>
          ) : (
            <span className="jhs-state wait">
              <i aria-hidden="true" /> Checking…
            </span>
          )}
          <ul className="jhs-stats" aria-label="At a glance">
            {stats.map(([label, value, Icon, view, c1, c2]) => (
              <li key={label}>
                <button type="button" onClick={() => go(view)} style={{ '--c1': c1, '--c2': c2 }}>
                  <span className="jhs-stat-ico" aria-hidden="true">
                    <Icon size={16} strokeWidth={2.2} />
                  </span>
                  <b>{value ?? '–'}</b>
                  <small>{label}</small>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <span className="jhs-mark" aria-hidden="true">
          <i className="jhs-aura" />
          <i className="jhs-ring" />
          <i className="jhs-ring two" />
          <i className="jhs-orbit">
            <b />
            <b />
            <b />
          </i>
          <span className="jhs-ball">
            <img
              src={ORB}
              srcSet={`${ORB} 480w, ${ORB_LARGE} 1000w`}
              sizes="(max-width: 520px) 170px, 260px"
              width={260}
              height={260}
              alt=""
              decoding="async"
            />
          </span>
        </span>
      </header>

      <div className="jhs-ask">{composer}</div>

      <nav className="jhs-apps" aria-label="Apps">
        {apps.map(([id, label, sub, Icon, c1, c2]) => (
          <button key={id} type="button" onClick={() => go(id)} style={{ '--c1': c1, '--c2': c2 }} title={sub}>
            <span className="jhs-pic" aria-hidden="true">
              <img src={picture(id)} width={480} height={240} alt="" loading="lazy" decoding="async" />
              <span className="jhs-ico">
                <Icon size={20} strokeWidth={2.1} />
              </span>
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
            <Clock3 size={16} aria-hidden="true" /> Up next
          </h2>
          {!summary ? (
            <Rows />
          ) : (
            <ul>
              {today.length === 0 && (
                <li className="jhs-clear">
                  <ShieldCheck size={16} aria-hidden="true" />
                  {caughtUp ? 'You’re all caught up. Nothing is waiting for you.' : 'Nothing else needs you right now.'}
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
    </div>
  )
}

/** Open tasks that are late or due today; `due` is your own local time. Free text ("next week") is left out. */
function dueTasks(summary, now) {
  const end = new Date(now).setHours(24, 0, 0, 0)
  const timed = (summary?.tasks?.due || [])
    .map((t) => {
      const day = /^\d{4}-\d{2}-\d{2}$/.test(t.due) // a day without a time is late only when that day is over
      return { ...t, at: new Date(day ? `${t.due}T23:59:59` : t.due).getTime() }
    })
    .filter((t) => !Number.isNaN(t.at))
    .sort((a, b) => a.at - b.at)
  return { late: timed.filter((t) => t.at < now), today: timed.filter((t) => t.at >= now && t.at < end) }
}
const failedToday = (summary, now) =>
  (summary?.jobs?.recent || []).filter((j) => j.status === 'failed' && now - new Date(j.finished_at) < 86400000)

/** What needs you, the most urgent first: [icon, text, page, tone]. */
export function upNext(summary, now = new Date()) {
  if (!summary) return []
  const { late, today } = dueTasks(summary, now)
  const failed = failedToday(summary, now)
  const approvals = summary.approvals_pending || 0
  const unread = summary.notifications_unread || 0
  const flow = (summary.automations || [])
    .filter((w) => w.enabled && w.next_run_at)
    .sort((a, b) => new Date(a.next_run_at) - new Date(b.next_run_at))[0]
  return [
    late.length > 0 && [
      CircleAlert,
      late.length === 1 ? `Late: ${late[0].title}` : `${late.length} tasks are late, first: ${late[0].title}`,
      'tasks',
      'warn',
    ],
    approvals > 0 && [ShieldCheck, `${approvals} waiting for your approval`, 'approvals', 'warn'],
    failed.length > 0 && [CircleAlert, `Did not finish: ${failed[0].title}`, 'jobs', 'warn'],
    today.length > 0 && [ListChecks, `${today[0].title} · ${inTime(today[0].at, now)}`, 'tasks'],
    flow && [Clock3, `${flow.name} · ${inTime(flow.next_run_at, now)}`, 'jobs'],
    unread > 0 && [BellRing, `${unread} unread notification${unread === 1 ? '' : 's'}`, 'notifications'],
  ].filter(Boolean)
}

/** The day in one sentence, from your real tasks and jobs; empty when nothing is waiting. */
export function brief(summary, now = new Date()) {
  if (!summary) return ''
  const { late, today } = dueTasks(summary, now)
  const failed = failedToday(summary, now).length
  const n = (count, one, many) => count > 0 && `${count} ${count === 1 ? one : many}`
  const parts = [
    n(late.length, 'late task', 'late tasks'),
    n(today.length, 'task due today', 'tasks due today'),
    n(summary.approvals_pending || 0, 'approval waiting', 'approvals waiting'),
    n(failed, 'job to look at', 'jobs to look at'),
  ].filter(Boolean)
  if (!parts.length) return ''
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]
  return `You have ${list}. Tell me what to do first.`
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

function inTime(iso, now = Date.now()) {
  const ms = new Date(iso) - now
  if (Number.isNaN(ms)) return ''
  if (ms <= 60000) return 'now'
  const m = Math.round(ms / 60000)
  if (m < 60) return `in ${m} min`
  const h = Math.round(m / 60)
  return h < 24 ? `in ${h} h` : `in ${Math.round(h / 24)} d`
}

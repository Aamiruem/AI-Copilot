// The 12 home agents with their live state from the control center, plus active/completed/pending counts,
// recent agent-to-agent communication and the progress of running tasks. Nothing here is simulated.
import { ArrowRight, Bot, MessagesSquare, Play } from 'lucide-react'
import { useEffect } from 'react'
import { live } from '../../lib/live'
import { HOME_AGENTS } from './homeData'
import { Card, Empty, ErrorNote, Pill, Skeleton, ago, capState, useLoad } from './kit'

const STATUS = {
  working: ['Working', 'info'],
  idle: ['Available', 'ok'],
  waiting: ['Waiting', 'off'],
  awaiting_approval: ['Needs approval', 'warn'],
  failed: ['Last task failed', 'bad'],
  paused: ['Paused', 'warn'],
  stopped: ['Stopped', 'bad'],
}

export function HomeAgents({ go, caps, onMissing }) {
  const [ov, reload, error] = useLoad('/api/fleet/overview', { every: 10 })
  const [msgs, reloadMsgs] = useLoad('/api/fleet/messages?limit=8', { every: 15 })
  const [runs, reloadRuns] = useLoad('/api/command-center', { every: 10 })
  useEffect(() => {
    let timer = null
    const again = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        void reload()
        void reloadMsgs()
        void reloadRuns()
      }, 800)
    }
    const offs = ['job', 'job_event'].map((t) => live.on(t, again))
    return () => {
      clearTimeout(timer)
      offs.forEach((off) => off())
    }
  }, [reload, reloadMsgs, reloadRuns])

  const byId = Object.fromEntries((ov?.agents || []).map((a) => [a.id, a]))
  const names = Object.fromEntries((ov?.agents || []).map((a) => [a.id, a.name]))
  const k = ov?.kpis
  const launch = (a) => {
    if (a.missing) return onMissing(a.name, a.missing)
    if (a.jarvis) return go('jarvis')
    sessionStorage.setItem('mac.page', 'agent')
    sessionStorage.setItem('mac.agent', a.fleet)
    go('agent-control')
  }
  const active = runs?.active || []

  return (
    <Card
      id="jh-agents"
      title="AI agents"
      icon={Bot}
      sub="Live status from the multi-agent control center"
      actions={
        <button className="jh-btn ghost sm" onClick={() => go('agent-control')}>
          All 27 agents <ArrowRight size={14} aria-hidden="true" />
        </button>
      }
    >
      <ErrorNote error={error} onRetry={reload} />
      {k && (
        <dl className="jh-kpis">
          <div>
            <dt>Active agents</dt>
            <dd>{k.busy}</dd>
          </div>
          <div>
            <dt>Running tasks</dt>
            <dd>{k.running_tasks}</dd>
          </div>
          <div>
            <dt>Pending tasks</dt>
            <dd>{k.queued_tasks}</dd>
          </div>
          <div>
            <dt>Completed</dt>
            <dd>{k.completed_tasks}</dd>
          </div>
          <div>
            <dt>Failed</dt>
            <dd>{k.failed_tasks}</dd>
          </div>
          <div>
            <dt>Awaiting approval</dt>
            <dd>{ov.pending_approvals}</dd>
          </div>
        </dl>
      )}
      {!ov && !error ? (
        <Skeleton rows={4} height={60} />
      ) : (
        <ul className="jh-agent-grid">
          {HOME_AGENTS.map((a) => {
            const f = a.fleet ? byId[a.fleet] : null
            const cap = capState(caps, a.cap)
            const [label, tone] = a.missing
              ? ['Not connected', 'off']
              : a.jarvis
                ? ['Available', 'ok']
                : f
                  ? STATUS[f.status] || [f.status, 'off']
                  : ['Loading…', 'off']
            const Icon = a.icon
            return (
              <li key={a.name} className={`jh-agent ${a.missing ? 'missing' : ''}`}>
                <div className="jh-agent-top">
                  <span className="jh-agent-icon" aria-hidden="true">
                    <Icon size={18} />
                  </span>
                  <div>
                    <b>{a.name}</b>
                    <Pill tone={tone}>{label}</Pill>
                  </div>
                </div>
                <p>
                  {a.missing ||
                    (a.jarvis ? 'Your voice and chat assistant with memory, reminders and briefings.' : f?.summary) ||
                    ''}
                </p>
                {f?.current_task && (
                  <p className="jh-agent-now">
                    <span className="jh-dot" aria-hidden="true" /> {f.current_task}
                  </p>
                )}
                {cap && !cap.ok && <p className="jh-note">{cap.setup || cap.detail}</p>}
                <ul className="jh-tags" aria-label="Capabilities">
                  {a.caps.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
                <div className="jh-agent-foot">
                  <small className="jh-muted">
                    {f ? (f.last_activity ? `Last active ${ago(f.last_activity)}` : 'No runs yet') : ''}
                  </small>
                  <button className="jh-btn sm" onClick={() => launch(a)} aria-label={`Launch ${a.name}`}>
                    <Play size={13} aria-hidden="true" /> {a.missing ? 'Details' : 'Launch'}
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      <div className="jh-split">
        <div>
          <h3>Task progress</h3>
          {active.length === 0 ? (
            <p className="jh-muted">No task is running right now.</p>
          ) : (
            <ul className="jh-progress">
              {active.map((j) => (
                <li key={j.id}>
                  <div>
                    <b>{j.title}</b>
                    <small className="jh-muted">
                      {names[j.agent] || j.agent || 'Orchestrator'} · started {ago(j.started_at)}
                      {j.max_attempts > 1 ? ` · attempt ${j.attempts} of ${j.max_attempts}` : ''}
                    </small>
                  </div>
                  <div className="jh-indeterminate" role="progressbar" aria-label={`${j.title}: running`} />
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <h3>
            <MessagesSquare size={15} aria-hidden="true" /> Agent communication
          </h3>
          {!msgs ? (
            <Skeleton rows={3} />
          ) : msgs.length === 0 ? (
            <Empty title="No messages yet">Agents talk to each other when you dispatch a multi-step task.</Empty>
          ) : (
            <ul className="jh-msgs">
              {msgs.map((m) => (
                <li key={m.id}>
                  <small>
                    <b>{names[m.source] || m.source}</b> → {names[m.target] || m.target} · {m.type} ·{' '}
                    {ago(m.created_at)}
                  </small>
                  <span>{m.content.slice(0, 160)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Card>
  )
}

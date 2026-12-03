// Task Orchestrator, Task Queue, Workflow Builder and Agent Communication.
import {
  ArrowRight,
  GitBranch,
  ListOrdered,
  MessagesSquare,
  Network,
  Play,
  Plus,
  Send,
  Trash2,
  Workflow,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../../lib/api'
import { TASK_STATUS, ago, fleetApi, pad2, stamp } from '../../lib/fleet'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import { ActionButton, AgentAvatar, Empty, ErrorNote, Section, Skeleton, Tone } from './ui'

const nameOf = (data, id) => data?.agents?.find((a) => a.id === id)?.name || id
const agentOf = (data, id) => data?.agents?.find((a) => a.id === id)

function useList(loader, deps = []) {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState(null)
  const load = useCallback(async () => {
    try {
      setRows(await loader())
      setError(null)
    } catch (e) {
      setError(e)
    }
  }, deps)
  useEffect(() => {
    load()
  }, [load])
  return [rows, load, error]
}

// ------------------------------------------------------------------ orchestrator
export function OrchestratorPage({ data, go, focusTask, reload }) {
  const [runs, load, error] = useList(() => fleetApi.runs())
  const [steps, setSteps] = useState({}) // job id -> live events
  const [text, setText] = useState('')
  useEffect(() => {
    const offJob = live.on('job', (e) => e.data?.agent?.startsWith('ma-') && load())
    const offEvt = live.on('job_event', (e) => {
      const ev = e.event || {}
      if (!['plan', 'step_started', 'step_completed', 'tool_call', 'approval_required', 'review'].includes(ev.type))
        return
      setSteps((s) => ({ ...s, [e.job_id]: [...(s[e.job_id] || []), ev].slice(-40) }))
      if (ev.type === 'plan') load()
    })
    return () => {
      offJob()
      offEvt()
    }
  }, [load])
  const lead = agentOf(data, 'ma-orchestrator')
  return (
    <div className="mac-page">
      <div className="mac-page-head">
        <div>
          <h2>Task orchestrator</h2>
          <p className="mac-muted">
            The Central Orchestrator understands the objective, splits it into subtasks, picks specialists, runs
            independent steps in parallel and passes results along dependencies. The Quality and Verification agent
            reviews before delivery.
          </p>
        </div>
        {lead && (
          <button className="mac-btn" onClick={() => go('agent', lead.id)}>
            <AgentAvatar agent={lead} size={22} /> Orchestrator: {lead.status.replace('_', ' ')}
          </button>
        )}
      </div>
      <Section title="New objective" icon={Send}>
        <form
          className="mac-form"
          onSubmit={async (e) => {
            e.preventDefault()
            try {
              const t = await fleetApi.dispatch(text.trim())
              toast.ok(`Dispatched: ${t.title}`)
              setText('')
              load()
              reload()
            } catch (err) {
              toast.err(err)
            }
          }}
        >
          <textarea
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Describe a task for your AI agents..."
            aria-label="Objective"
          />
          <button className="mac-btn primary" disabled={text.trim().length < 3}>
            <Network size={15} aria-hidden="true" /> Plan and run
          </button>
        </form>
      </Section>
      <ErrorNote error={error} onRetry={load} />
      {!runs ? (
        <Skeleton rows={3} />
      ) : runs.length === 0 ? (
        <Empty icon={Network} title="No orchestrated tasks yet">
          Dispatch an objective above or from the command bar.
        </Empty>
      ) : (
        <div className="mac-runs">
          {runs.map((r) => (
            <RunCard key={r.id} run={r} data={data} live={steps[r.id]} focus={focusTask === r.id} go={go} />
          ))}
        </div>
      )}
    </div>
  )
}

function waves(plan) {
  const done = new Set()
  let rest = [...plan]
  const out = []
  while (rest.length) {
    let wave = rest.filter((s) => (s.depends_on || []).every((d) => done.has(d)))
    if (!wave.length) wave = rest.slice(0, 1)
    out.push(wave)
    wave.forEach((s) => done.add(s.id))
    rest = rest.filter((s) => !wave.includes(s))
  }
  return out
}

function RunCard({ run, data, live: events, focus, go }) {
  const [open, setOpen] = useState(focus)
  const st = TASK_STATUS[run.status] || TASK_STATUS.queued
  const plan = run.plan || []
  return (
    <article className={`mac-run ${focus ? 'focus' : ''}`}>
      <header>
        <button className="mac-run-title" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <Tone tone={st.tone}>{st.label}</Tone>
          <b>{run.title}</b>
          <small>
            {nameOf(data, run.agent)} · {ago(run.created_at)}
            {run.duration_ms ? ` · ${(run.duration_ms / 1000).toFixed(1)}s` : ''}
          </small>
        </button>
      </header>
      {plan.length > 0 ? (
        <div className="mac-plan" aria-label="Execution plan">
          {waves(plan).map((wave, i) => (
            <div className="mac-wave" key={i}>
              <span className="mac-wave-label">{wave.length > 1 ? `Parallel · wave ${i + 1}` : `Step ${i + 1}`}</span>
              {wave.map((s) => {
                const a = agentOf(data, s.agent)
                return (
                  <button key={s.id} className="mac-plan-step" onClick={() => a && go('agent', a.id)}>
                    {a && <AgentAvatar agent={a} size={24} />}
                    <span>
                      <b>{a ? `${pad2(a.number)} ${a.name}` : s.agent}</b>
                      <small>{s.task}</small>
                      {s.depends_on?.length > 0 && <em>needs {s.depends_on.join(', ')}</em>}
                    </span>
                  </button>
                )
              })}
              {i < waves(plan).length - 1 && <ArrowRight size={16} className="mac-wave-arrow" aria-hidden="true" />}
            </div>
          ))}
        </div>
      ) : (
        <p className="mac-muted small">
          {run.status === 'queued' || run.status === 'paused'
            ? 'Waiting to start — the plan appears when the orchestrator runs.'
            : run.status === 'running'
              ? 'Planning…'
              : 'No plan recorded.'}
        </p>
      )}
      {events?.length > 0 && (
        <ol className="mac-live-steps" aria-live="polite">
          {events.slice(-8).map((ev, i) => (
            <li key={i}>
              <Tone tone="gray">{ev.type.replace('_', ' ')}</Tone> {ev.data?.agent_name || ev.data?.agent || ''}{' '}
              {ev.data?.tool ? `· ${ev.data.tool}` : ''}
              {ev.data?.verdict ? `· ${ev.data.verdict}` : ''}
            </li>
          ))}
        </ol>
      )}
      {open && (run.result || run.error) && (
        <div className="mac-run-result">
          {run.error && <p className="mac-error-text">{run.error}</p>}
          {run.result && <pre>{run.result}</pre>}
        </div>
      )}
    </article>
  )
}

// ------------------------------------------------------------------ queue
export function QueuePage({ data, reload, confirm }) {
  const [status, setStatus] = useState('')
  const [agent, setAgent] = useState('')
  const [rows, load, error] = useList(
    () => fleetApi.tasks(`?${new URLSearchParams({ ...(status && { status }), ...(agent && { agent }) })}`),
    [status, agent],
  )
  useEffect(() => live.on('job', (e) => e.data?.agent?.startsWith('ma-') && load()), [load])
  const act = async (t, action) => {
    if (action === 'cancel') {
      const ok = await confirm({
        title: `Cancel “${t.title}”?`,
        body: t.status === 'running' ? 'The running task stops now. You can retry it later.' : 'It will not run.',
        confirm: 'Cancel task',
        danger: true,
      })
      if (!ok) return
    }
    try {
      await fleetApi.taskAction(t.id, action)
      toast.ok(`Task ${action === 'retry' ? 're-queued' : `${action}d`}`)
      load()
      reload()
    } catch (e) {
      toast.err(e)
    }
  }
  return (
    <div className="mac-page">
      <div className="mac-page-head">
        <div>
          <h2>Task queue</h2>
          <p className="mac-muted">
            Persistent queue: priority first, then age. Tasks survive restarts; failed tasks retry automatically.
          </p>
        </div>
      </div>
      <div className="mac-filters">
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">All statuses</option>
          {Object.entries(TASK_STATUS).map(([id, s]) => (
            <option key={id} value={id}>
              {s.label}
            </option>
          ))}
        </select>
        <select value={agent} onChange={(e) => setAgent(e.target.value)} aria-label="Agent">
          <option value="">All agents</option>
          {(data?.agents || []).map((a) => (
            <option key={a.id} value={a.id}>
              {pad2(a.number)} {a.name}
            </option>
          ))}
        </select>
      </div>
      <ErrorNote error={error} onRetry={load} />
      {!rows ? (
        <Skeleton rows={4} height={44} />
      ) : rows.length === 0 ? (
        <Empty icon={ListOrdered} title="The queue is empty" />
      ) : (
        <div className="mac-table-wrap">
          <table className="mac-table">
            <thead>
              <tr>
                <th>Task</th>
                <th>Agent</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Attempts</th>
                <th>Created</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id}>
                  <td>
                    <b>{t.title}</b>
                    {t.error && <small className="mac-error-text block">{t.error}</small>}
                  </td>
                  <td>{nameOf(data, t.agent)}</td>
                  <td>{t.priority <= 3 ? 'High' : t.priority >= 7 ? 'Low' : 'Normal'}</td>
                  <td>
                    <Tone tone={TASK_STATUS[t.status]?.tone}>{TASK_STATUS[t.status]?.label}</Tone>
                  </td>
                  <td>
                    {t.attempts}/{t.max_attempts}
                  </td>
                  <td title={stamp(t.created_at)}>{ago(t.created_at)}</td>
                  <td className="mac-actions-cell">
                    {t.status === 'queued' && (
                      <button className="mac-btn sm" onClick={() => act(t, 'pause')}>
                        Pause
                      </button>
                    )}
                    {t.status === 'paused' && (
                      <button className="mac-btn sm" onClick={() => act(t, 'resume')}>
                        Resume
                      </button>
                    )}
                    {['queued', 'paused', 'running'].includes(t.status) && (
                      <button className="mac-btn sm danger" onClick={() => act(t, 'cancel')}>
                        Cancel
                      </button>
                    )}
                    {['failed', 'cancelled'].includes(t.status) && (
                      <button className="mac-btn sm" onClick={() => act(t, 'retry')}>
                        Retry
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ workflows
const blankStep = () => ({ title: '', agent: 'ma-research', prompt: '', parallel: false, checkpoint: false })

export function WorkflowsPage({ data, confirm }) {
  const [rows, load, error] = useList(() => api('/api/workflows'))
  const [name, setName] = useState('')
  const [trigger, setTrigger] = useState('manual')
  const [steps, setSteps] = useState([blankStep()])
  const fleetFlows = useMemo(() => (rows || []).filter((w) => w.steps.some((s) => s.agent?.startsWith('ma-'))), [rows])
  const setStep = (i, patch) => setSteps((list) => list.map((s, k) => (k === i ? { ...s, ...patch } : s)))
  const save = async () => {
    await api('/api/workflows', {
      method: 'POST',
      json: { name, trigger, steps: steps.map((s, i) => ({ ...s, title: s.title || `Step ${i + 1}` })) },
    })
    setName('')
    setSteps([blankStep()])
    load()
  }
  return (
    <div className="mac-page">
      <div className="mac-page-head">
        <div>
          <h2>Workflow builder</h2>
          <p className="mac-muted">
            Chain specialists into a repeatable workflow. Each step's output is passed to the next; parallel steps run
            together; a checkpoint waits for your approval.
          </p>
        </div>
      </div>
      <Section title="New workflow" icon={Plus}>
        <div className="mac-form">
          <div className="mac-inline-form">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Workflow name" maxLength={120} />
            <select value={trigger} onChange={(e) => setTrigger(e.target.value)} aria-label="Trigger">
              <option value="manual">Run manually</option>
              <option value="interval">Every day (interval)</option>
              <option value="daily">Daily at 09:00</option>
            </select>
          </div>
          <ol className="mac-steps-edit">
            {steps.map((s, i) => (
              <li key={i}>
                <span className="mac-step-n">{i + 1}</span>
                <div className="mac-form">
                  <div className="mac-inline-form">
                    <select value={s.agent} onChange={(e) => setStep(i, { agent: e.target.value })} aria-label="Agent">
                      {(data?.agents || []).map((a) => (
                        <option key={a.id} value={a.id}>
                          {pad2(a.number)} {a.name}
                        </option>
                      ))}
                    </select>
                    <input
                      value={s.title}
                      onChange={(e) => setStep(i, { title: e.target.value })}
                      placeholder={`Step ${i + 1} title`}
                    />
                    {i > 0 && (
                      <label className="mac-check">
                        <input
                          type="checkbox"
                          checked={s.parallel}
                          onChange={(e) => setStep(i, { parallel: e.target.checked })}
                        />
                        Parallel with previous
                      </label>
                    )}
                    <label className="mac-check">
                      <input
                        type="checkbox"
                        checked={s.checkpoint}
                        onChange={(e) => setStep(i, { checkpoint: e.target.checked })}
                      />
                      Approval checkpoint
                    </label>
                    {steps.length > 1 && (
                      <button
                        className="mac-icon-btn"
                        onClick={() => setSteps((l) => l.filter((_, k) => k !== i))}
                        aria-label={`Remove step ${i + 1}`}
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                  <textarea
                    rows={2}
                    value={s.prompt}
                    onChange={(e) => setStep(i, { prompt: e.target.value })}
                    placeholder="What this agent should do"
                    aria-label={`Step ${i + 1} instructions`}
                  />
                </div>
              </li>
            ))}
          </ol>
          <div className="mac-inline-form">
            <button
              className="mac-btn"
              onClick={() => setSteps((l) => [...l, blankStep()])}
              disabled={steps.length >= 10}
            >
              <Plus size={15} aria-hidden="true" /> Add step
            </button>
            <ActionButton
              className="primary"
              disabled={!name.trim() || steps.some((s) => !s.prompt.trim())}
              onAction={save}
              ok="Workflow saved"
            >
              Save workflow
            </ActionButton>
          </div>
        </div>
      </Section>
      <ErrorNote error={error} onRetry={load} />
      <Section title="Fleet workflows" icon={Workflow}>
        {!rows ? (
          <Skeleton rows={2} />
        ) : fleetFlows.length === 0 ? (
          <Empty icon={GitBranch} title="No fleet workflows yet" />
        ) : (
          <ul className="mac-list">
            {fleetFlows.map((w) => (
              <li key={w.id} className="mac-flow">
                <div>
                  <b>{w.name}</b>
                  <small className="mac-muted">
                    {w.trigger} · {w.runs_count} runs · last {w.last_status || 'never run'}
                  </small>
                  <div className="mac-flow-steps">
                    {w.steps.map((s, i) => (
                      <span key={i} className="mac-pill">
                        {i + 1}. {nameOf(data, s.agent)}
                        {s.parallel ? ' ∥' : ''}
                        {s.checkpoint ? ' ⏸' : ''}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="mac-actions-cell">
                  <ActionButton
                    className="sm primary"
                    icon={Play}
                    onAction={async () => {
                      await api(`/api/workflows/${w.id}/run`, { method: 'POST' })
                      load()
                    }}
                    ok="Workflow started — see the Task Queue"
                  >
                    Run
                  </ActionButton>
                  <ActionButton
                    className="sm danger"
                    icon={Trash2}
                    onAction={async () => {
                      const ok = await confirm({
                        title: `Delete “${w.name}”?`,
                        body: 'The workflow and its schedule are removed. Past task results stay in the queue.',
                        confirm: 'Delete',
                        danger: true,
                      })
                      if (!ok) return
                      await api(`/api/workflows/${w.id}`, { method: 'DELETE' })
                      load()
                    }}
                  >
                    Delete
                  </ActionButton>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  )
}

// ------------------------------------------------------------------ communication
export function CommsPage({ data }) {
  const [agent, setAgent] = useState('')
  const [rows, load, error] = useList(() => fleetApi.messages(agent ? `?agent=${agent}` : ''), [agent])
  useEffect(() => live.on('job_event', (e) => e.event?.type === 'step_completed' && load()), [load])
  return (
    <div className="mac-page">
      <div className="mac-page-head">
        <div>
          <h2>Agent communication</h2>
          <p className="mac-muted">
            Agents talk only through authorised channels: the Central Orchestrator delegates a step, the specialist
            returns its result, results flow to the steps that depend on them, and the Quality and Verification agent
            reviews. No agent can message another outside the plan.
          </p>
        </div>
      </div>
      <div className="mac-filters">
        <select value={agent} onChange={(e) => setAgent(e.target.value)} aria-label="Agent">
          <option value="">All agents</option>
          {(data?.agents || []).map((a) => (
            <option key={a.id} value={a.id}>
              {pad2(a.number)} {a.name}
            </option>
          ))}
        </select>
      </div>
      <ErrorNote error={error} onRetry={load} />
      {!rows ? (
        <Skeleton rows={4} height={60} />
      ) : rows.length === 0 ? (
        <Empty icon={MessagesSquare} title="No agent messages yet">
          Messages appear when the orchestrator delegates work.
        </Empty>
      ) : (
        <ol className="mac-msgs">
          {rows.map((m) => (
            <li key={m.id}>
              <header>
                <b>
                  {nameOf(data, m.source)} <ArrowRight size={12} aria-label="to" /> {nameOf(data, m.target)}
                </b>
                <Tone tone={m.type === 'delegate' ? 'blue' : m.type === 'review' ? 'orange' : 'green'}>{m.type}</Tone>
                <time title={stamp(m.created_at)}>{ago(m.created_at)}</time>
              </header>
              <p>{m.content}</p>
              {m.payload?.ms != null && (
                <small className="mac-muted">
                  {(m.payload.ms / 1000).toFixed(1)}s ·{' '}
                  {Object.values(m.payload.tokens || {}).reduce((s, n) => s + n, 0)} tokens
                </small>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

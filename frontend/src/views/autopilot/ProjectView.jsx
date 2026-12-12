import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  CircleDashed,
  ClipboardCopy,
  Code2,
  Coins,
  Download,
  ExternalLink,
  FileCode2,
  FlaskConical,
  History,
  LayoutGrid,
  Loader2,
  MessageCircleQuestion,
  PackageCheck,
  Play,
  RotateCcw,
  Save,
  Settings2,
  ShieldAlert,
  Square,
  Trash2,
  XCircle,
  Zap,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useConfirm } from '../../components/chat/ChatModal'
import { autopilot, isRunning, timeAgo } from '../../lib/autopilot'
import { toast } from '../../lib/toast'
import { ProjectCover, StackBadge } from './art'
import { CodeWorkspace } from './CodeWorkspace'
import { Pipeline, Progress, StatusChip, Timeline, fmtBytes } from './common'

const TABS = [
  ['overview', 'Overview', LayoutGrid],
  ['code', 'Code', Code2],
  ['runs', 'Builds & tests', FlaskConical],
  ['versions', 'Versions', History],
  ['settings', 'Settings', Settings2],
]

/** One project: live pipeline, questions, tasks, verification, code workspace, runs, versions and settings. */
export function ProjectView({ id, go }) {
  const [p, setP] = useState(null)
  const [events, setEvents] = useState([])
  const [tab, setTab] = useState(() => sessionStorage.getItem('ap.tab') || 'overview')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [dialog, confirm] = useConfirm()
  const lastAt = useRef('')

  const load = useCallback(async () => {
    try {
      const [proj, ev] = await Promise.all([autopilot.project(id), autopilot.events(id, lastAt.current)])
      setP(proj)
      if (ev.length) {
        lastAt.current = ev[ev.length - 1].at
        setEvents((old) => [...old, ...ev].slice(-400))
      }
      setError('')
    } catch (e) {
      setError(e.message)
    }
  }, [id])
  useEffect(() => {
    lastAt.current = ''
    setEvents([])
    setP(null)
  }, [id])
  const running = isRunning(p)
  useEffect(() => {
    load()
    const t = setInterval(load, running ? 1500 : 10000)
    return () => clearInterval(t)
  }, [load, running])

  const pickTab = (t) => {
    setTab(t)
    sessionStorage.setItem('ap.tab', t)
  }

  async function act(kind, fn) {
    setBusy(kind)
    try {
      await fn()
      await load()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }

  if (error && !p)
    return (
      <div className="ap">
        <div className="ap-alert" role="alert">
          <AlertTriangle size={16} /> {error}
        </div>
        <button className="btn" onClick={() => go('projects')}>
          <ArrowLeft size={15} /> My Projects
        </button>
      </div>
    )
  if (!p) return <p className="muted">Loading project…</p>

  const canStart = !running && !p.archived
  const startLabel =
    p.status === 'draft'
      ? 'Start Autopilot'
      : ['completed', 'failed'].includes(p.status)
        ? 'Run Autopilot again'
        : 'Resume'
  return (
    <div className="ap">
      {dialog}
      <header className="ap-project-head">
        <div className="ap-ph-lead">
          <button className="ap-back" onClick={() => go('projects')} aria-label="Back to My Projects">
            <ArrowLeft size={16} />
          </button>
          <ProjectCover
            seed={p.id}
            name={p.name}
            description={p.description}
            stack={p.stack}
            className="ap-ph-cover"
          />
        </div>
        <div className="ap-ph-main">
          <div className="ap-ph-title">
            <h1>{p.name}</h1>
            <StatusChip project={p} />
            <StackBadge stack={p.stack} label={p.stack_label} />
          </div>
          <p className="muted">
            {p.stack_label || 'Stack chosen by the Autopilot'} · updated {timeAgo(p.updated_at)} ·{' '}
            <code>{p.folder}</code>
          </p>
          <Progress value={p.progress} live={running} label="Project progress" />
          <p className="ap-now">
            {running ? (
              <>
                <Loader2 size={13} className="ap-spin" /> <b>{p.current_agent || 'Project Manager'}</b>:{' '}
                {p.current_task || 'Working…'} · {p.progress}%
              </>
            ) : (
              <>{p.verified || p.current_task || 'Not started yet.'}</>
            )}
          </p>
        </div>
        <div className="ap-ph-actions">
          {running ? (
            <button className="btn" onClick={() => act('stop', () => autopilot.stop(p.id))} disabled={busy === 'stop'}>
              {busy === 'stop' ? <Loader2 size={15} className="ap-spin" /> : <Square size={15} />} Stop
            </button>
          ) : (
            p.status !== 'needs_input' && (
              <button
                className="btn primary"
                disabled={!canStart || busy === 'start'}
                onClick={() => act('start', () => autopilot.start(p.id))}
              >
                {busy === 'start' ? <Loader2 size={15} className="ap-spin" /> : <Play size={15} />} {startLabel}
              </button>
            )
          )}
          <button
            className="btn"
            disabled={running || !p.stack || busy === 'test'}
            onClick={() =>
              act('test', async () => {
                const r = await autopilot.test(p.id)
                ;(r.ok ? toast.ok : toast.err)(r.summary)
              })
            }
          >
            {busy === 'test' ? <Loader2 size={15} className="ap-spin" /> : <FlaskConical size={15} />} Run tests
          </button>
          <button className="btn ghost" onClick={() => act('export', () => autopilot.exportZip(p.id, p.name))}>
            <Download size={15} /> Export
          </button>
        </div>
      </header>

      <div className="ap-tabs big" role="tablist" aria-label="Project sections">
        {TABS.map(([t, label, Icon]) => {
          const n = t === 'runs' ? p.runs.length : t === 'versions' ? p.checkpoints.length : 0
          return (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => pickTab(t)}>
              <Icon size={15} aria-hidden="true" /> {label}
              {n > 0 && (
                <span className="ap-count-badge" aria-hidden="true">
                  {n}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {tab === 'overview' && <Overview p={p} events={events} reload={load} openTab={pickTab} />}
      {tab === 'code' && <CodeWorkspace project={p} reload={load} />}
      {tab === 'runs' && <Runs p={p} />}
      {tab === 'versions' && <Versions p={p} reload={load} confirm={confirm} />}
      {tab === 'settings' && <ProjectSettings p={p} reload={load} confirm={confirm} go={go} />}
    </div>
  )
}

const EVENT_FILTERS = [
  ['all', 'All'],
  ['file', 'Files'],
  ['test', 'Tests'],
  ['error', 'Errors'],
]

function Overview({ p, events, reload, openTab }) {
  const plan = p.plan || {}
  const v = plan.verification
  const review = plan.review || []
  const tasks = plan.tasks || []
  const [evFilter, setEvFilter] = useState('all')
  const shownEvents = [...events]
    .reverse()
    .filter((e) => evFilter === 'all' || e.kind === evFilter || (evFilter === 'test' && e.kind === 'success'))
  const testState = v ? (v.ok ? 'Passed' : 'Failing') : isRunning(p) ? 'Running…' : 'Not run'
  return (
    <div className="ap-overview">
      <div className="ap-ov-main">
        <div className="ap-stats">
          <Stat icon={FileCode2} label="Files written" value={`${p.tasks_done}/${p.tasks_total}`} />
          <Stat icon={FlaskConical} label="Verification" value={testState} tone={v ? (v.ok ? 'green' : 'red') : ''} />
          <Stat icon={Zap} label="Tokens used" value={p.tokens.toLocaleString()} />
          <Stat icon={Coins} label="Model cost" value={p.cost ? `$${p.cost.toFixed(4)}` : '$0'} />
          <Stat icon={History} label="Checkpoints" value={p.checkpoints.length} />
        </div>
        {p.status === 'needs_input' && <Questions p={p} reload={reload} />}
        <section className="panel">
          <div className="panel-head">
            <h3>Development pipeline</h3>
            <span className="muted small">
              {p.tasks_done}/{p.tasks_total} files · {p.tokens.toLocaleString()} tokens
              {p.cost ? ` · $${p.cost.toFixed(4)}` : ''}
            </span>
          </div>
          <Pipeline pipeline={p.pipeline} project={p} />
        </section>

        {v && (
          <section className={`panel ap-verify ${v.ok ? 'ok' : 'bad'}`}>
            <div className="panel-head">
              <h3>{v.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />} Verification</h3>
              <span className="muted small">level: {v.level}</span>
            </div>
            <p>{v.summary}</p>
            {v.steps?.length > 0 && (
              <ul className="ap-steps">
                {v.steps.map((s, i) => (
                  <li key={i} className={s.ok ? 'ok' : 'bad'}>
                    <code>{s.command}</code> → exit {s.exit_code} · {(s.duration_ms / 1000).toFixed(1)} s
                  </li>
                ))}
              </ul>
            )}
            {v.errors?.length > 0 && (
              <details open={!v.ok}>
                <summary>{v.errors.length} problem(s)</summary>
                <pre className="ap-pre">{v.errors.join('\n\n')}</pre>
              </details>
            )}
            {v.warnings?.length > 0 && (
              <details>
                <summary>{v.warnings.length} warning(s)</summary>
                <pre className="ap-pre">{v.warnings.join('\n')}</pre>
              </details>
            )}
          </section>
        )}

        {review.length > 0 && (
          <section className="panel">
            <div className="panel-head">
              <h3>
                <ShieldAlert size={15} /> Security & performance review
              </h3>
            </div>
            <ul className="ap-findings">
              {review.map((f, i) => (
                <li key={i} className={`sev-${f.severity}`}>
                  <span className="ap-sev">{f.severity}</span> <code>{f.file}</code> {f.message}
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="panel">
          <div className="panel-head">
            <h3>Tasks</h3>
          </div>
          {tasks.length ? (
            <ul className="ap-tasks">
              {tasks.map((t) => (
                <li key={t.id} className={t.status}>
                  {t.status === 'done' ? (
                    <CheckCircle2 size={14} />
                  ) : t.status === 'skipped' ? (
                    <XCircle size={14} />
                  ) : (
                    <CircleDashed size={14} />
                  )}
                  <span>{t.title}</span>
                  <small>{t.agent}</small>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted small">The Software Architect lists the tasks after planning.</p>
          )}
        </section>
      </div>

      <aside className="ap-ov-side">
        <section className="panel">
          <div className="panel-head">
            <h3>Project</h3>
          </div>
          <dl className="ap-facts">
            <dt>Category</dt>
            <dd>{p.category || '—'}</dd>
            <dt>Stack</dt>
            <dd>{p.stack_label || '—'}</dd>
            {plan.stack_reason && (
              <>
                <dt>Why</dt>
                <dd>{plan.stack_reason}</dd>
              </>
            )}
            {plan.design?.style && plan.design.style !== 'n/a' && (
              <>
                <dt>Design</dt>
                <dd>
                  {plan.design.style}
                  <span className="ap-swatches">
                    {Object.entries(plan.design.palette || {}).map(([k, c]) => (
                      <i key={k} title={`${k} ${c}`} style={{ background: c }} />
                    ))}
                  </span>
                </dd>
              </>
            )}
            {plan.run_command && (
              <>
                <dt>Run</dt>
                <dd>
                  <code>{plan.run_command}</code>
                </dd>
              </>
            )}
          </dl>
          {plan.analysis?.features?.length > 0 && (
            <>
              <h4 className="ap-sub">Features</h4>
              <ul className="ap-bullets">
                {plan.analysis.features.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </>
          )}
          <h4 className="ap-sub">Requirement</h4>
          <p className="ap-req">{p.requirement}</p>
        </section>
        <Deliverables p={p} openTab={openTab} />
        <section className="panel">
          <div className="panel-head">
            <h3>Agent activity</h3>
            <div className="ap-tabs small" role="tablist" aria-label="Filter activity">
              {EVENT_FILTERS.map(([id, label]) => (
                <button key={id} role="tab" aria-selected={evFilter === id} onClick={() => setEvFilter(id)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="ap-tl-scroll">
            <Timeline events={shownEvents} empty="No events of this kind yet." />
          </div>
        </section>
      </aside>
    </div>
  )
}

function Stat({ icon: Icon, label, value, tone = '' }) {
  return (
    <div className={`ap-stat${tone ? ` t-${tone}` : ''}`}>
      <Icon size={16} aria-hidden="true" />
      <div>
        <b>{value}</b>
        <small>{label}</small>
      </div>
    </div>
  )
}

async function copy(text, what) {
  try {
    await navigator.clipboard.writeText(text)
    toast.ok(`${what} copied`)
  } catch {
    toast.err('Copy failed: your browser blocked the clipboard.')
  }
}

/** What the project hands over: the ZIP, a live preview, how to run it, and where the docs are. */
function Deliverables({ p, openTab }) {
  const [busy, setBusy] = useState('')
  const plan = p.plan || {}
  const done = p.status === 'completed'
  async function preview() {
    setBusy('preview')
    try {
      const r = await autopilot.previewUrl(p.id)
      window.open(r.url, '_blank', 'noopener,noreferrer')
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  async function zip() {
    setBusy('zip')
    try {
      await autopilot.exportZip(p.id, p.name)
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  return (
    <section className={`panel ap-deliver${done ? ' ready' : ''}`}>
      <div className="panel-head">
        <h3>
          <PackageCheck size={15} /> Deliverables
        </h3>
        <span className="muted small">{done ? 'Ready' : 'Available as files are written'}</span>
      </div>
      <div className="ap-deliver-grid">
        <button className="ap-deliver-btn" onClick={zip} disabled={busy === 'zip'}>
          {busy === 'zip' ? <Loader2 size={16} className="ap-spin" /> : <Download size={16} />}
          <span>
            <b>Download ZIP</b>
            <small>Source, README, Dockerfile</small>
          </span>
        </button>
        {p.preview && (
          <button className="ap-deliver-btn" onClick={preview} disabled={busy === 'preview' || !p.tasks_done}>
            {busy === 'preview' ? <Loader2 size={16} className="ap-spin" /> : <ExternalLink size={16} />}
            <span>
              <b>Open live preview</b>
              <small>New tab, sandboxed</small>
            </span>
          </button>
        )}
        <button className="ap-deliver-btn" onClick={() => openTab('code')}>
          <Code2 size={16} />
          <span>
            <b>Open the code</b>
            <small>Editor, terminal, AI edits</small>
          </span>
        </button>
        {plan.run_command && (
          <button className="ap-deliver-btn" onClick={() => copy(plan.run_command, 'Run command')}>
            <ClipboardCopy size={16} />
            <span>
              <b>Copy run command</b>
              <small>
                <code>{plan.run_command}</code>
              </small>
            </span>
          </button>
        )}
      </div>
    </section>
  )
}

function Questions({ p, reload }) {
  const [answers, setAnswers] = useState({})
  const [busy, setBusy] = useState(false)
  async function send(skip) {
    setBusy(true)
    try {
      await autopilot.answer(p.id, answers, skip)
      toast.ok(skip ? 'Continuing with the Autopilot’s assumptions' : 'Thanks: the Autopilot continues')
      await reload()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="panel ap-questions">
      <div className="panel-head">
        <h3>
          <MessageCircleQuestion size={15} /> The Requirements Analyst needs a few details
        </h3>
      </div>
      {p.questions
        .filter((q) => !q.answer)
        .map((q) => (
          <label key={q.id} className="ap-field">
            <b>{q.q}</b>
            {q.why && <small className="muted">{q.why}</small>}
            <input
              value={answers[q.id] || ''}
              onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))}
              placeholder="Your answer"
            />
          </label>
        ))}
      <div className="ap-row">
        <button className="btn primary" disabled={busy} onClick={() => send(false)}>
          {busy ? <Loader2 size={15} className="ap-spin" /> : <Play size={15} />} Continue
        </button>
        <button className="btn ghost" disabled={busy} onClick={() => send(true)}>
          Skip: use sensible assumptions
        </button>
      </div>
    </section>
  )
}

function Runs({ p }) {
  const [open, setOpen] = useState(null)
  const [detail, setDetail] = useState(null)
  useEffect(() => {
    if (!open) return
    setDetail(null)
    autopilot
      .run(p.id, open)
      .then(setDetail)
      .catch((e) => toast.err(e))
  }, [open, p.id])
  if (!p.runs.length) return <p className="muted">No builds, tests or commands yet.</p>
  return (
    <div className="ap-runs">
      <ul className="ap-run-list">
        {p.runs.map((r) => (
          <li key={r.id}>
            <button className={open === r.id ? 'on' : ''} onClick={() => setOpen(r.id)}>
              <span className={`ap-dot s-${r.status}`} aria-hidden="true" />
              <div>
                <b>{r.title || r.kind}</b>
                <small>
                  {r.kind} · {r.status} · {timeAgo(r.started_at)}
                </small>
              </div>
            </button>
          </li>
        ))}
      </ul>
      <section className="panel ap-run-log">
        {!open ? (
          <p className="muted">Choose a run to see its log.</p>
        ) : !detail ? (
          <p className="muted">Loading log…</p>
        ) : (
          <>
            <div className="panel-head">
              <h3>{detail.title || detail.kind}</h3>
              <span className="muted small">{detail.status}</span>
            </div>
            {detail.result?.reply && <p>{detail.result.reply}</p>}
            <pre className="ap-pre tall">{detail.log || 'No output.'}</pre>
          </>
        )}
      </section>
    </div>
  )
}

function Versions({ p, reload, confirm }) {
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState('')
  async function run(kind, fn) {
    setBusy(kind)
    try {
      await fn()
      await reload()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>
          <History size={15} /> Versions (checkpoints)
        </h3>
      </div>
      <div className="ap-row">
        <input
          className="ap-text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Name this version (optional)"
          aria-label="Checkpoint name"
        />
        <button
          className="btn primary"
          disabled={busy === 'new'}
          onClick={() =>
            run('new', async () => {
              await autopilot.checkpoint(p.id, label)
              setLabel('')
              toast.ok('Checkpoint saved')
            })
          }
        >
          <Save size={15} /> Save checkpoint
        </button>
      </div>
      {p.checkpoints.length ? (
        <ul className="ap-versions">
          {p.checkpoints.map((c) => (
            <li key={c.id}>
              <div>
                <b>{c.label}</b>
                <small>
                  {new Date(c.created_at).toLocaleString()} · {c.file_count} files · {fmtBytes(c.size)}
                </small>
              </div>
              <button
                className="btn sm"
                disabled={isRunning(p) || busy === c.id}
                onClick={async () => {
                  const ok = await confirm({
                    title: `Restore “${c.label}”?`,
                    body: 'The current files are saved as a new checkpoint first, then replaced by this version.',
                    confirmLabel: 'Restore',
                  })
                  if (ok)
                    run(c.id, async () => toast.ok(`Restored ${(await autopilot.restore(p.id, c.id)).files} files`))
                }}
              >
                <RotateCcw size={13} /> Restore
              </button>
              <button
                className="ap-icon-btn danger"
                aria-label={`Delete ${c.label}`}
                title="Delete checkpoint"
                onClick={() => run(`d${c.id}`, () => autopilot.dropCheckpoint(p.id, c.id))}
              >
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">The Autopilot saves a checkpoint after every build; you can add your own.</p>
      )}
    </section>
  )
}

function ProjectSettings({ p, reload, confirm, go }) {
  const [form, setForm] = useState(() => ({
    name: p.name,
    description: p.description,
    requirement: p.requirement,
    stack: p.plan?.stack_locked ? p.stack : '',
    ...p.settings,
  }))
  const [models, setModels] = useState([])
  const [styles, setStyles] = useState([])
  const [busy, setBusy] = useState('')
  useEffect(() => {
    autopilot
      .router()
      .then((r) => setModels(r.models || []))
      .catch(() => setModels([]))
    autopilot
      .overview()
      .then((o) => setStyles(o.design_styles || []))
      .catch(() => setStyles([]))
  }, [])
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))
  async function save() {
    setBusy('save')
    try {
      await autopilot.update(p.id, {
        name: form.name,
        description: form.description,
        requirement: form.requirement,
        stack: form.stack,
        settings: {
          ask_questions: form.ask_questions,
          auto_install: form.auto_install,
          run_tests: form.run_tests,
          max_fix_rounds: Number(form.max_fix_rounds),
          model: form.model,
          design_style: form.design_style || '',
        },
      })
      toast.ok('Settings saved')
      await reload()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  async function restart() {
    const ok = await confirm({
      title: 'Rebuild from scratch?',
      body: 'The Autopilot analyses the requirement again and rewrites every planned file. Save a checkpoint first if you want to keep the current files.',
      confirmLabel: 'Rebuild',
      danger: true,
    })
    if (!ok) return
    setBusy('restart')
    try {
      await autopilot.start(p.id, { restart: true })
      await reload()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  return (
    <div className="ap-settings">
      <section className="panel">
        <div className="panel-head">
          <h3>
            <Settings2 size={15} /> Project settings
          </h3>
        </div>
        <label className="ap-field">
          Name
          <input value={form.name} onChange={(e) => set('name', e.target.value)} maxLength={200} />
        </label>
        <label className="ap-field">
          Description
          <textarea value={form.description} onChange={(e) => set('description', e.target.value)} rows={3} />
        </label>
        <label className="ap-field">
          Requirement (what the Autopilot builds)
          <textarea value={form.requirement} onChange={(e) => set('requirement', e.target.value)} rows={5} />
        </label>
        <div className="ap-two">
          <label className="ap-field">
            Stack
            <select value={form.stack} onChange={(e) => set('stack', e.target.value)} disabled={isRunning(p)}>
              <option value="">Let the architect choose</option>
              {(p.stacks || []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label className="ap-field">
            Model for this project
            <select value={form.model || ''} onChange={(e) => set('model', e.target.value)}>
              <option value="">Model router decides per task</option>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id} ({m.kind})
                </option>
              ))}
            </select>
          </label>
        </div>
        {(!p.stack || p.preview) && styles.length > 0 && (
          <label className="ap-field">
            Design style (used on the next build)
            <select value={form.design_style || ''} onChange={(e) => set('design_style', e.target.value)}>
              <option value="">The UI/UX Designer decides</option>
              {styles.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="ap-check">
          <input
            type="checkbox"
            checked={form.ask_questions}
            onChange={(e) => set('ask_questions', e.target.checked)}
          />{' '}
          Ask me about missing details before planning
        </label>
        <label className="ap-check">
          <input type="checkbox" checked={form.run_tests} onChange={(e) => set('run_tests', e.target.checked)} /> Run
          the tests and builds (needs permission to run code)
        </label>
        <label className="ap-check">
          <input
            type="checkbox"
            checked={form.auto_install}
            disabled={!p.can_exec}
            onChange={(e) => set('auto_install', e.target.checked)}
          />{' '}
          Install packages automatically (pip into the project’s .deps, npm into node_modules)
        </label>
        {!p.can_exec && (
          <p className="ap-fine">
            Your role cannot run code on this server, so the Autopilot verifies with static checks. An admin can grant
            the Developer role.
          </p>
        )}
        <label className="ap-field narrow">
          Automatic fix rounds
          <input
            type="number"
            min={0}
            max={5}
            value={form.max_fix_rounds}
            onChange={(e) => set('max_fix_rounds', e.target.value)}
          />
        </label>
        <div className="ap-row">
          <button className="btn primary" onClick={save} disabled={busy === 'save'}>
            {busy === 'save' ? <Loader2 size={15} className="ap-spin" /> : <Save size={15} />} Save settings
          </button>
        </div>
      </section>
      <section className="panel ap-danger">
        <div className="panel-head">
          <h3>Start over</h3>
        </div>
        <p className="muted small">Re-run requirement analysis and planning, and rewrite every file.</p>
        <div className="ap-row">
          <button className="btn" onClick={restart} disabled={isRunning(p) || busy === 'restart'}>
            <RotateCcw size={15} /> Rebuild from scratch
          </button>
          <button className="btn ghost" onClick={() => go('projects')}>
            Archive or delete in My Projects
          </button>
        </div>
      </section>
    </div>
  )
}

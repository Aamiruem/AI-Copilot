import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  FileUp,
  FolderKanban,
  FolderPlus,
  GitBranch,
  Layers,
  Loader2,
  Rocket,
  Sparkles,
  Users,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { autopilot } from '../../lib/autopilot'
import { toast } from '../../lib/toast'
import { Progress, StatusChip, Timeline } from './common'

const EXAMPLES = [
  'A modern landing page for a coffee shop with a menu, opening hours and a contact form',
  'A REST API for a library: books, members and loans, with validation and tests',
  'A React dashboard to track daily habits with streaks and a dark mode',
  'A Python command line tool that renames photos by their date',
  'An Express API for a URL shortener with click counts',
]

/** AI Autopilot home: describe a project, start the autonomous build, watch live activity. */
export function AutopilotHome({ go }) {
  const [ov, setOv] = useState(null)
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const [stack, setStack] = useState('')
  const [ask, setAsk] = useState(true)
  // Package installs default to on for roles that may run commands (they only ever go into the project's .deps).
  const [installPick, setInstall] = useState(null)
  const install = installPick ?? Boolean(ov?.can_exec)
  const [busy, setBusy] = useState('')
  const zipRef = useRef(null)
  const docRef = useRef(null)

  const load = useCallback(
    () =>
      autopilot
        .overview()
        .then((o) => {
          setOv(o)
          setError('')
        })
        .catch((e) => setError(e.message)),
    [],
  )
  const active = ov?.counts?.active || 0
  useEffect(() => {
    load()
    const t = setInterval(load, active ? 2500 : 15000)
    return () => clearInterval(t)
  }, [load, active])

  async function create(start) {
    if (text.trim().length < 3) {
      toast.err('Describe what you want to build first.')
      return
    }
    setBusy(start ? 'start' : 'create')
    try {
      const p = await autopilot.create({
        requirement: text.trim(),
        start,
        stack,
        settings: { ask_questions: ask, auto_install: install },
      })
      toast.ok(start ? 'Autopilot started' : 'Project created')
      go('project', p.id)
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }

  async function importZip(file) {
    if (!file) return
    setBusy('import')
    try {
      const p = await autopilot.importZip(file)
      toast.ok(`Imported ${p.name}`)
      go('project', p.id)
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
      if (zipRef.current) zipRef.current.value = ''
    }
  }

  async function uploadDoc(file) {
    if (!file) return
    setBusy('doc')
    try {
      const r = await autopilot.extract(file)
      setText(r.text)
      toast.ok(r.truncated ? 'Requirements loaded (trimmed to 20,000 characters)' : 'Requirements loaded')
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
      if (docRef.current) docRef.current.value = ''
    }
  }

  const c = ov?.counts || {}
  const model = ov?.model
  return (
    <div className="ap">
      <section className="ap-hero">
        <div className="ap-hero-glow" aria-hidden="true" />
        <div className="ap-eyebrow">
          <Rocket size={14} /> AI Autopilot
        </div>
        <h1>What do you want to build?</h1>
        <p className="ap-lead">
          Describe what you want to build. AI Autopilot will plan, design, develop, test, and prepare your project.
        </p>
        <label className="sr-only" htmlFor="ap-req">
          Project description
        </label>
        <textarea
          id="ap-req"
          className="ap-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="e.g. An online store for handmade candles with a product grid, cart and checkout form…"
          rows={5}
          maxLength={20000}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) create(true)
          }}
        />
        <div className="ap-examples" aria-label="Examples">
          {EXAMPLES.map((ex) => (
            <button key={ex} type="button" className="ap-example" onClick={() => setText(ex)}>
              <Sparkles size={12} /> {ex.split(' ').slice(0, 6).join(' ')}…
            </button>
          ))}
        </div>
        <div className="ap-options">
          <label>
            Stack
            <select value={stack} onChange={(e) => setStack(e.target.value)}>
              <option value="">Choose automatically</option>
              {(ov?.stacks || []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label className="ap-check">
            <input type="checkbox" checked={ask} onChange={(e) => setAsk(e.target.checked)} /> Ask me about missing
            details
          </label>
          <label className="ap-check" title={ov && !ov.can_exec ? 'Your role cannot run commands on the server' : ''}>
            <input
              type="checkbox"
              checked={install}
              disabled={ov && !ov.can_exec}
              onChange={(e) => setInstall(e.target.checked)}
            />{' '}
            Install packages automatically
          </label>
        </div>
        <div className="ap-actions">
          <button className="btn primary ap-go" onClick={() => create(true)} disabled={Boolean(busy)}>
            {busy === 'start' ? <Loader2 size={16} className="ap-spin" /> : <Rocket size={16} />} Start Autopilot
          </button>
          <button className="btn" onClick={() => create(false)} disabled={Boolean(busy)}>
            <FolderPlus size={15} /> Create New Project
          </button>
          <button className="btn" onClick={() => zipRef.current?.click()} disabled={Boolean(busy)}>
            {busy === 'import' ? <Loader2 size={15} className="ap-spin" /> : <GitBranch size={15} />} Import Repository
          </button>
          <button className="btn" onClick={() => docRef.current?.click()} disabled={Boolean(busy)}>
            {busy === 'doc' ? <Loader2 size={15} className="ap-spin" /> : <FileUp size={15} />} Upload Requirements
          </button>
          <button className="btn ghost" onClick={() => go('projects')}>
            <FolderKanban size={15} /> View Projects
          </button>
          <input
            ref={zipRef}
            type="file"
            accept=".zip,application/zip"
            hidden
            aria-label="Repository ZIP"
            onChange={(e) => importZip(e.target.files?.[0])}
          />
          <input
            ref={docRef}
            type="file"
            accept=".txt,.md,.markdown,.pdf"
            hidden
            aria-label="Requirements document"
            onChange={(e) => uploadDoc(e.target.files?.[0])}
          />
        </div>
        <p className="ap-fine">
          Import takes a ZIP (for GitHub: Code → Download ZIP). Ctrl+Enter starts the Autopilot.
          {ov && !ov.can_exec && ' Your role cannot run code on this server, so projects get static checks only.'}
        </p>
      </section>

      {error && (
        <div className="ap-alert" role="alert">
          <AlertTriangle size={16} /> {error}
        </div>
      )}

      <section className="ap-kpis" aria-label="Project counts">
        <Kpi icon={Layers} label="Total projects" value={c.total} />
        <Kpi icon={Loader2} label="Active" value={c.active} tone="blue" spin={c.active > 0} />
        <Kpi icon={CheckCircle2} label="Completed" value={c.completed} tone="green" />
        <Kpi icon={XCircle} label="Failed builds" value={c.failed_builds} tone="red" />
        <Kpi icon={Users} label="Agents working" value={c.agents_working} tone="violet" />
        <button
          className={`ap-kpi model ${model?.available ? 't-green' : 't-amber'}`}
          onClick={() => go('model-router')}
        >
          <Cpu size={18} aria-hidden="true" />
          <b>{model ? (model.available ? model.coding_model : 'Demo mode') : '…'}</b>
          <span>{model ? (model.available ? `Model · ${model.provider}` : 'No AI model connected') : 'Model'}</span>
        </button>
      </section>

      {model && !model.available && (
        <div className="ap-note">
          <AlertTriangle size={16} />
          <div>
            <b>No AI model is connected.</b> The Autopilot still builds a real, tested starter project for the chosen
            stack, and tells you it did. Connect a model (for example a free Groq or Gemini key in the server's LLM_*
            settings) for custom code written from your description.
          </div>
        </div>
      )}

      <div className="ap-cols">
        <section className="panel">
          <div className="panel-head">
            <h3>
              <Loader2 size={14} className={active ? 'ap-spin' : ''} /> Current Autopilot activity
            </h3>
          </div>
          {!ov ? (
            <p className="muted small">Loading…</p>
          ) : ov.activity.length ? (
            <div className="ap-activity">
              {ov.activity.map((p) => (
                <button key={p.id} className="ap-act" onClick={() => go('project', p.id)}>
                  <div className="ap-act-top">
                    <b>{p.name}</b>
                    <StatusChip project={p} />
                  </div>
                  <Progress value={p.progress} live label={`${p.name} progress`} />
                  <small>
                    {p.current_agent ? `${p.current_agent}: ` : ''}
                    {p.current_task || 'Starting…'} · {p.progress}%
                  </small>
                </button>
              ))}
            </div>
          ) : (
            <p className="muted small">
              No project is being built right now.
              {c.needs_input ? ` ${c.needs_input} project(s) are waiting for your answers in My Projects.` : ''}
            </p>
          )}
          <div className="panel-head ap-gap">
            <h3>Recent events</h3>
          </div>
          <Timeline events={ov?.recent_events} empty="Start the Autopilot to see your agents work." />
        </section>

        <section className="panel">
          <div className="panel-head">
            <h3>
              <Users size={14} /> Your AI development team
            </h3>
            <span className="muted small">{ov?.agents?.length || 16} specialists</span>
          </div>
          <ul className="ap-team">
            {(ov?.agents || []).map((a) => (
              <li key={a.id} className={a.working ? 'working' : ''} title={a.role}>
                <span className="ap-avatar" aria-hidden="true">
                  {a.name
                    .split(/[\s/]+/)
                    .map((w) => w[0])
                    .join('')
                    .slice(0, 2)}
                </span>
                <div>
                  <b>{a.name}</b>
                  <small>{a.working ? 'Working now' : a.role}</small>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  )
}

function Kpi({ icon: Icon, label, value, tone = '', spin = false }) {
  return (
    <div className={`ap-kpi${tone ? ` t-${tone}` : ''}`}>
      <Icon size={18} className={spin ? 'ap-spin' : ''} aria-hidden="true" />
      <b>{value ?? '–'}</b>
      <span>{label}</span>
    </div>
  )
}

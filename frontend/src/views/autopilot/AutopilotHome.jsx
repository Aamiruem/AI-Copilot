import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  FileUp,
  FolderKanban,
  FolderPlus,
  GitBranch,
  History,
  Layers,
  Loader2,
  MessageSquareText,
  PackageCheck,
  PenTool,
  Rocket,
  ShieldCheck,
  Sparkles,
  Users,
  Wrench,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { autopilot, timeAgo } from '../../lib/autopilot'
import { toast } from '../../lib/toast'
import {
  AgentAvatar,
  HeroArt,
  ProjectCover,
  STACK_META,
  StackBadge,
  TEMPLATES,
  coachRequirement,
  stackMeta,
} from './art'
import { Progress, StatusChip, Timeline } from './common'

const STEPS = [
  { icon: MessageSquareText, title: 'Describe', text: 'Say what you want in plain words, or upload a brief.' },
  { icon: PenTool, title: 'Plan & design', text: 'Analyst, architect and designer agree the stack, files and look.' },
  { icon: Wrench, title: 'Build & self-heal', text: 'Developers write the code; tests run and failures get fixed.' },
  { icon: PackageCheck, title: 'Deliver', text: 'Security review, README, deploy notes, a checkpoint and a ZIP.' },
]

/** AI Autopilot home: describe a project, start the autonomous build, watch live activity. */
export function AutopilotHome({ go }) {
  const [ov, setOv] = useState(null)
  const [recent, setRecent] = useState([])
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const [stack, setStack] = useState('')
  const [style, setStyle] = useState('')
  const [ask, setAsk] = useState(true)
  // Package installs default to on for roles that may run commands (they only ever go into the project's .deps).
  const [installPick, setInstall] = useState(null)
  const install = installPick ?? Boolean(ov?.can_exec)
  const [busy, setBusy] = useState('')
  const zipRef = useRef(null)
  const docRef = useRef(null)
  const inputRef = useRef(null)
  const composerRef = useRef(null)

  const load = useCallback(
    () =>
      Promise.all([autopilot.overview(), autopilot.projects(false, '').catch(() => [])])
        .then(([o, rows]) => {
          setOv(o)
          setRecent(rows.slice(0, 4))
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

  const ui = !stack || Boolean(stackMeta(stack).ui)
  const coach = useMemo(() => coachRequirement(text, { ui, style }), [text, ui, style])
  const stacks = ov?.stacks || []
  const styles = ov?.design_styles || []
  const palettes = ov?.style_palettes || {}
  const workingIds = (ov?.agents || []).filter((a) => a.working).map((a) => a.id)

  async function create(start) {
    if (text.trim().length < 3) {
      toast.err('Describe what you want to build first.')
      inputRef.current?.focus()
      return
    }
    setBusy(start ? 'start' : 'create')
    try {
      const p = await autopilot.create({
        requirement: text.trim(),
        start,
        stack,
        settings: { ask_questions: ask, auto_install: install, design_style: ui ? style : '' },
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

  function applyTemplate(t) {
    setText(t.text)
    setStack(t.stack)
    setStyle(t.style)
    composerRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
    setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 300)
  }

  function addHint(phrase) {
    setText((t) => `${t.trimEnd()}${t.trim() ? (/[.!?]$/.test(t.trim()) ? '' : '.') : ''}${phrase}`.trimStart())
    setTimeout(() => {
      const el = inputRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    }, 0)
  }

  const c = ov?.counts || {}
  const model = ov?.model
  return (
    <div className="ap">
      <section className="ap-hero ap-hero-grid" ref={composerRef}>
        <div className="ap-hero-glow" aria-hidden="true" />
        <div className="ap-hero-main">
          <div className="ap-eyebrow">
            <Rocket size={14} /> AI Autopilot
            <span className={`ap-model-pill ${model?.available ? 'on' : ''}`}>
              <i aria-hidden="true" /> {model ? (model.available ? model.coding_model : 'Demo mode') : 'Connecting…'}
            </span>
          </div>
          <h1>What do you want to build?</h1>
          <p className="ap-lead">
            Describe your idea. Sixteen AI specialists plan it, design it, write the code, test it, fix what breaks and
            hand you a documented project ready to deploy.
          </p>

          <div className="ap-composer">
            <label className="sr-only" htmlFor="ap-req">
              Project description
            </label>
            <textarea
              id="ap-req"
              ref={inputRef}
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
            <div className="ap-composer-bar">
              <button
                type="button"
                className="ap-chip-btn"
                onClick={() => docRef.current?.click()}
                disabled={Boolean(busy)}
              >
                {busy === 'doc' ? <Loader2 size={13} className="ap-spin" /> : <FileUp size={13} />} Upload brief
              </button>
              <button
                type="button"
                className="ap-chip-btn"
                onClick={() => zipRef.current?.click()}
                disabled={Boolean(busy)}
              >
                {busy === 'import' ? <Loader2 size={13} className="ap-spin" /> : <GitBranch size={13} />} Import ZIP
              </button>
              <div className={`ap-coach l-${coach.level}`} title="How complete your description is">
                <span className="ap-coach-meter" aria-hidden="true">
                  <span style={{ width: `${coach.score}%` }} />
                </span>
                <span>
                  {text.trim()
                    ? `${coach.level === 'great' ? 'Great brief' : coach.level === 'good' ? 'Good brief' : 'Add detail'} · ${coach.score}%`
                    : 'Brief quality'}
                </span>
              </div>
              <span className="ap-count">{text.length.toLocaleString()} / 20,000</span>
            </div>
            {text.trim() && coach.tips.length > 0 && (
              <div className="ap-tips" aria-label="Suggestions">
                <Sparkles size={13} aria-hidden="true" />
                {coach.tips.slice(0, 4).map((t) => (
                  <button key={t.tip} type="button" onClick={() => addHint(t.add)}>
                    + {t.tip}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="ap-pick">
            <h2 className="ap-pick-title">Technology</h2>
            <div className="ap-stack-grid" role="radiogroup" aria-label="Stack">
              {[{ id: '' }, ...stacks].map((s) => {
                const m = stackMeta(s.id)
                const Icon = m.icon
                return (
                  <button
                    key={s.id || 'auto'}
                    type="button"
                    role="radio"
                    aria-checked={stack === s.id}
                    className={`ap-stack${stack === s.id ? ' on' : ''}`}
                    style={{ '--h': m.hue }}
                    onClick={() => setStack(s.id)}
                    title={s.label || m.blurb}
                  >
                    <span className="ap-stack-ic">
                      <Icon size={18} />
                    </span>
                    <b>{m.name}</b>
                    <small>{m.blurb}</small>
                  </button>
                )
              })}
            </div>
          </div>

          {ui && styles.length > 0 && (
            <div className="ap-pick">
              <h2 className="ap-pick-title">Design style</h2>
              <div className="ap-styles" role="radiogroup" aria-label="Design style">
                <button
                  type="button"
                  role="radio"
                  aria-checked={!style}
                  className={`ap-style${!style ? ' on' : ''}`}
                  onClick={() => setStyle('')}
                >
                  <span className="ap-style-sw auto" aria-hidden="true">
                    <Sparkles size={12} />
                  </span>
                  Designer decides
                </button>
                {styles.map((s) => {
                  const pal = palettes[s]
                  return (
                    <button
                      key={s}
                      type="button"
                      role="radio"
                      aria-checked={style === s}
                      className={`ap-style${style === s ? ' on' : ''}`}
                      onClick={() => setStyle(s)}
                    >
                      <span
                        className="ap-style-sw"
                        aria-hidden="true"
                        style={
                          pal
                            ? {
                                background: `linear-gradient(135deg, ${pal.background} 0 45%, ${pal.primary} 45% 75%, ${pal.accent} 75%)`,
                              }
                            : undefined
                        }
                      />
                      {s}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          <div className="ap-options">
            <label className="ap-switch">
              <input type="checkbox" checked={ask} onChange={(e) => setAsk(e.target.checked)} />
              <span aria-hidden="true" /> Ask me about missing details
            </label>
            <label
              className="ap-switch"
              title={ov && !ov.can_exec ? 'Your role cannot run commands on the server' : ''}
            >
              <input
                type="checkbox"
                checked={install}
                disabled={ov && !ov.can_exec}
                onChange={(e) => setInstall(e.target.checked)}
              />
              <span aria-hidden="true" /> Install packages automatically
            </label>
          </div>
          <div className="ap-actions">
            <button className="btn primary ap-go" onClick={() => create(true)} disabled={Boolean(busy)}>
              {busy === 'start' ? <Loader2 size={16} className="ap-spin" /> : <Rocket size={16} />} Start Autopilot
            </button>
            <button className="btn" onClick={() => create(false)} disabled={Boolean(busy)}>
              {busy === 'create' ? <Loader2 size={15} className="ap-spin" /> : <FolderPlus size={15} />} Save as draft
            </button>
            <button className="btn ghost" onClick={() => go('projects')}>
              <FolderKanban size={15} /> My Projects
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
            <kbd>Ctrl</kbd> + <kbd>Enter</kbd> starts the Autopilot. Briefs: TXT, Markdown or PDF. Import: a ZIP (on
            GitHub: Code → Download ZIP).
            {ov && !ov.can_exec && ' Your role cannot run code on this server, so projects get static checks only.'}
          </p>
        </div>

        <div className="ap-hero-art">
          <ul className="ap-hero-badges">
            <li className="b1">
              <Users size={14} /> 16 AI specialists
            </li>
            <li className="b2">
              <ShieldCheck size={14} /> Tested & security reviewed
            </li>
            <li className="b3">
              <History size={14} /> Versioned checkpoints
            </li>
          </ul>
          <HeroArt working={workingIds} />
        </div>
      </section>

      {error && (
        <div className="ap-alert" role="alert">
          <AlertTriangle size={16} /> {error}
        </div>
      )}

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

      <section className="ap-kpis" aria-label="Project counts">
        <Kpi icon={Layers} label="Total projects" value={c.total} />
        <Kpi icon={Activity} label="Building now" value={c.active} tone="blue" />
        <Kpi icon={CheckCircle2} label="Completed" value={c.completed} tone="green" />
        <Kpi icon={XCircle} label="Failed builds" value={c.failed_builds} tone="red" />
        <Kpi icon={Users} label="Agents working" value={c.agents_working} tone="violet" />
        <button
          className={`ap-kpi model ${model?.available ? 't-green' : 't-amber'}`}
          onClick={() => go('model-router')}
          title="Open the model router"
        >
          <span className="ap-kpi-ic" aria-hidden="true">
            <Cpu size={18} />
          </span>
          <b>{model ? (model.available ? model.coding_model : 'Demo mode') : '…'}</b>
          <span>{model ? (model.available ? `Model · ${model.provider}` : 'No AI model connected') : 'Model'}</span>
        </button>
      </section>

      <section className="ap-how" aria-label="How the Autopilot works">
        {STEPS.map((s, i) => (
          <div key={s.title} className="ap-how-step">
            <span className="ap-how-ic" aria-hidden="true">
              <s.icon size={18} />
            </span>
            <div>
              <small>Step {i + 1}</small>
              <b>{s.title}</b>
              <p>{s.text}</p>
            </div>
          </div>
        ))}
      </section>

      {recent.length > 0 && (
        <section>
          <div className="ap-section-head">
            <h2>Continue where you left off</h2>
            <button className="btn ghost sm" onClick={() => go('projects')}>
              All projects <ArrowRight size={14} />
            </button>
          </div>
          <div className="ap-recent">
            {recent.map((p) => (
              <button key={p.id} className="ap-mini" onClick={() => go('project', p.id)}>
                <ProjectCover seed={p.id} stack={p.stack} />
                <div className="ap-mini-body">
                  <div className="ap-mini-top">
                    <b>{p.name}</b>
                    <StatusChip project={p} />
                  </div>
                  <Progress value={p.progress} live={p.running} label={`${p.name} progress`} />
                  <small>
                    <StackBadge stack={p.stack} label={p.stack_label} /> · {timeAgo(p.updated_at)}
                  </small>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      <section>
        <div className="ap-section-head">
          <h2>Start from a template</h2>
          <span className="muted small">Fills the description, stack and style. Edit anything before you start.</span>
        </div>
        <div className="ap-templates">
          {TEMPLATES.map((t) => {
            const m = STACK_META[t.stack]
            return (
              <button key={t.id} className="ap-tpl" style={{ '--h': m.hue }} onClick={() => applyTemplate(t)}>
                <span className="ap-tpl-ic" aria-hidden="true">
                  <t.icon size={22} />
                </span>
                <b>{t.title}</b>
                <p>{t.text}</p>
                <span className="ap-tpl-foot">
                  <StackBadge stack={t.stack} />
                  {t.style && <span className="ap-tpl-style">{t.style}</span>}
                </span>
              </button>
            )
          })}
        </div>
      </section>

      <div className="ap-cols">
        <section className="panel">
          <div className="panel-head">
            <h3>
              <Loader2 size={14} className={active ? 'ap-spin' : ''} /> Live Autopilot activity
            </h3>
            {active > 0 && <span className="ap-live-dot">Live</span>}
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
                <AgentAvatar id={a.id} working={a.working} />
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

function Kpi({ icon: Icon, label, value, tone = '' }) {
  return (
    <div className={`ap-kpi${tone ? ` t-${tone}` : ''}`}>
      <span className="ap-kpi-ic" aria-hidden="true">
        <Icon size={18} />
      </span>
      <b>{value ?? '–'}</b>
      <span>{label}</span>
    </div>
  )
}

// ULTRON AI Automation: one request (typed or spoken, English or Hindi) goes to the Central Orchestrator, which plans the
// steps, picks the agents, runs independent steps at the same time and writes the final report. The fifteen agents
// show their state measured by the server, each with the page that does the work and the fix when something is missing.
import {
  AudioLines,
  BarChart3,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ArrowRight,
  CircleDashed,
  Clapperboard,
  Code2,
  FileText,
  FolderOpen,
  GitFork,
  Globe,
  Headphones,
  Loader2,
  Mail,
  Megaphone,
  MessageCircle,
  MessagesSquare,
  Mic,
  MicOff,
  Monitor,
  OctagonX,
  Plug,
  Play,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Sun,
  Volume2,
  VolumeX,
  XCircle,
  Zap,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Markdown } from '../../components/Markdown'
import { api } from '../../lib/api'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import './automation-hub.css'
import { setSound, sfx, soundOn } from './ultronSfx'
import { useUltronVoice } from './ultronTalk'

const AGENT_LOOK = {
  voice: [Mic, '#f43f5e'],
  computer: [Monitor, '#6366f1'],
  whatsapp: [MessageCircle, '#22c55e'],
  social: [Megaphone, '#ec4899'],
  video: [Clapperboard, '#f97316'],
  audio: [AudioLines, '#a855f7'],
  text: [FileText, '#38bdf8'],
  email: [Mail, '#ef4444'],
  research: [Globe, '#14b8a6'],
  coding: [Code2, '#818cf8'],
  data: [BarChart3, '#eab308'],
  files: [FolderOpen, '#f59e0b'],
  scheduling: [CalendarClock, '#10b981'],
  support: [Headphones, '#06b6d4'],
  security: [ShieldCheck, '#64748b'],
}
const RECIPE_ICON = {
  sun: Sun,
  mail: Mail,
  search: Search,
  megaphone: Megaphone,
  clapperboard: Clapperboard,
  messages: MessagesSquare,
}
const STATE_TEXT = { online: 'Ready', limited: 'Limited', offline: 'Not connected', halted: 'Stopped' }
const JOB_TEXT = {
  queued: 'Queued',
  running: 'Working',
  paused: 'Waiting',
  completed: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
}

/** Group plan steps into waves: steps in the same wave have no dependency on each other and run at the same time. */
export function waves(plan) {
  const level = {}
  const byId = Object.fromEntries(plan.map((s) => [s.id, s]))
  const depth = (s, seen = new Set()) => {
    if (level[s.id] != null) return level[s.id]
    if (seen.has(s.id)) return 0
    seen.add(s.id)
    const deps = (s.depends_on || []).map((d) => byId[d]).filter(Boolean)
    level[s.id] = deps.length ? 1 + Math.max(...deps.map((d) => depth(d, seen))) : 0
    return level[s.id]
  }
  const out = []
  for (const s of plan) (out[depth(s)] ||= []).push(s)
  return out.filter(Boolean)
}

const ago = (iso) => {
  if (!iso) return ''
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return new Date(iso).toLocaleDateString()
}

const LINES = {
  en: {
    run: 'Understood. Planning the task now.',
    done: 'Task complete. The report is ready.',
    fail: 'The task did not finish. The details are on your screen.',
    stop: 'Emergency stop engaged. All agents are halted.',
    resume: 'Systems back online.',
  },
  hi: {
    run: 'समझ गया। काम की योजना बना रहा हूँ।',
    done: 'काम पूरा हुआ। रिपोर्ट तैयार है।',
    fail: 'काम पूरा नहीं हो सका। जानकारी स्क्रीन पर है।',
    stop: 'इमरजेंसी स्टॉप चालू। सभी एजेंट रुक गए हैं।',
    resume: 'सिस्टम फिर से ऑनलाइन है।',
  },
}
const CAPABILITIES = [
  ['voice', 'Voice control'],
  ['scheduling', 'Smart automation'],
  ['research', 'Web research'],
  ['computer', 'PC control'],
]
const BLOCKING = ['offline', 'halted']

/** The agent a ready-made job cannot run without, when that agent is not connected. */
export function blockerOf(recipe, agents) {
  return (recipe.agents || []).map((id) => agents.find((a) => a.id === id)).find((a) => a && BLOCKING.includes(a.state))
}

export function UltronAutomation({ go, onView }) {
  const [hub, setHub] = useState(null)
  const [jobs, setJobs] = useState(null)
  const [health, setHealth] = useState(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState('')
  const [open, setOpen] = useState(null)
  const [need, setNeed] = useState(null)
  const [lang, setLang] = useState(() => localStorage.getItem('ultron.auto.lang') || 'en-IN')
  const [sound, setSoundState] = useState(soundOn)
  const box = useRef(null)
  const seen = useRef(null)
  const { jv } = useUltronVoice()

  const say = useCallback(
    (key) => {
      if (!soundOn()) return
      const hindi = lang === 'hi-IN'
      void jv.speak(LINES[hindi ? 'hi' : 'en'][key], hindi ? { lang: 'hi-IN' } : undefined)
    },
    [jv, lang],
  )

  const loadHub = useCallback(
    () =>
      api('/api/ultron/automation')
        .then(setHub)
        .catch((e) => toast.err(e)),
    [],
  )
  const loadJobs = useCallback(
    () =>
      api('/api/ultron/automation/jobs')
        .then(setJobs)
        .catch(() => setJobs((j) => j || [])),
    [],
  )
  const loadHealth = useCallback(
    () =>
      api('/api/control/health')
        .then(setHealth)
        .catch(() => {}),
    [],
  )
  useEffect(() => {
    loadHub()
    loadJobs()
    loadHealth()
    const t = setInterval(loadHealth, 15000)
    const off = live.on('job', () => loadJobs())
    return () => {
      clearInterval(t)
      off?.()
    }
  }, [loadHub, loadJobs, loadHealth])
  const working = (jobs || []).some((j) => ['queued', 'running'].includes(j.status))
  useEffect(() => {
    if (!working) return undefined
    const t = setInterval(loadJobs, 4000)
    return () => clearInterval(t)
  }, [working, loadJobs])

  // a job that was working and has now finished: chime (or buzz) and say so, once
  useEffect(() => {
    if (!jobs) return
    const before = seen.current
    seen.current = Object.fromEntries(jobs.map((j) => [j.id, j.status]))
    if (!before) return
    const ended = jobs.find(
      (j) => ['queued', 'running'].includes(before[j.id]) && !['queued', 'running'].includes(j.status),
    )
    if (!ended) return
    if (ended.status === 'completed') {
      sfx.complete()
      say('done')
    } else {
      sfx.fail()
      say('fail')
    }
  }, [jobs, say])

  const agents = hub?.agents || []
  const run = async (value = text) => {
    const job = value.trim()
    if (job.length < 3) return box.current?.focus()
    setBusy('run')
    setNeed(null)
    try {
      const out = await api('/api/ultron/automation/run', { method: 'POST', json: { text: job } })
      sfx.engage()
      say('run')
      setText('')
      setOpen(out.id)
      loadJobs()
    } catch (e) {
      if (e.status === 409 && /Email Agent/.test(e.message || '')) {
        // the server's message carries the fix, so it reads right even before the agent list has loaded
        const fix = e.message.replace(/^This job needs the Email Agent\.\s*/, '')
        setNeed({ recipe: { title: 'This job' }, agent: { name: 'Email Agent', fix, view: 'altron' } })
        sfx.fail()
      } else toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const pick = (r) => {
    sfx.tick()
    const blocker = blockerOf(r, agents)
    if (blocker) {
      setNeed({ recipe: r, agent: blocker })
      return
    }
    setNeed(null)
    setText(r.prompt)
    box.current?.focus()
  }

  const stop = async () => {
    if (!window.confirm('Stop every agent and cancel running work now?')) return
    setBusy('stop')
    try {
      await api('/api/control/emergency-stop', {
        method: 'POST',
        json: { reason: 'Emergency stop from ULTRON AI Automation' },
      })
      sfx.alarm()
      say('stop')
      loadHub()
      loadJobs()
      loadHealth()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const resume = async () => {
    setBusy('stop')
    try {
      await api('/api/control/resume', { method: 'POST' })
      sfx.engage()
      say('resume')
      loadHub()
      loadHealth()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const toggleSound = () => {
    const next = !sound
    setSound(next)
    setSoundState(next)
    if (next) sfx.tick()
    else jv.stop?.()
  }

  const state = hub?.halted ? 'halted' : working || busy === 'run' ? 'engaged' : 'standby'
  const byId = Object.fromEntries(agents.map((a) => [a.id, a]))
  return (
    <div className={`ua ua-${state}`}>
      <section className="ua-hero">
        <div className="ua-hero-left">
          <h2>
            ULTRON <span>AI</span>
          </h2>
          <p className="ua-tag">Think · Act · Automate</p>
          <ul className="ua-caps">
            {CAPABILITIES.map(([id, label]) => {
              const a = byId[id]
              const ok = a?.state === 'online'
              return (
                <li key={id} className={ok ? 'ok' : 'off'}>
                  {ok ? <CheckCircle2 size={16} /> : <CircleDashed size={16} />} {label}
                  {!ok && a && <small>{a.state === 'halted' ? 'stopped' : 'needs setup'}</small>}
                </li>
              )
            })}
          </ul>
          {hub && (
            <div className="ua-meter" aria-label={`${hub.ready} of ${hub.total} agents ready`}>
              <div className="ua-meter-bar">
                {agents.map((a) => (
                  <i key={a.id} className={a.state} title={`${a.name}: ${STATE_TEXT[a.state]}`} />
                ))}
              </div>
              <span>
                <b>{hub.ready}</b> of {hub.total} agents ready{hub.model ? ` · thinking with ${hub.model}` : ''}
              </span>
            </div>
          )}
        </div>

        <div className="ua-core" aria-hidden="true">
          <span className="ua-ring r1" />
          <span className="ua-ring r2" />
          <span className="ua-ring r3" />
          <span className="ua-face">
            <img src="/images/ultron-prime.webp" alt="" />
            <i className="ua-scan" />
          </span>
          <b className="ua-core-state">
            {state === 'halted' ? 'HALTED' : state === 'engaged' ? 'ENGAGED' : 'STANDING BY'}
          </b>
        </div>

        <div className="ua-hero-right">
          <div className="ua-sys-head">
            <h3>System status</h3>
            <button
              className={`ua-icon${sound ? ' on' : ''}`}
              onClick={toggleSound}
              aria-label={sound ? 'Turn ULTRON sound and voice off' : 'Turn ULTRON sound and voice on'}
              title={sound ? 'Sound and voice on' : 'Sound and voice off'}
            >
              {sound ? <Volume2 size={15} /> : <VolumeX size={15} />}
            </button>
          </div>
          <SystemRings health={health} />
          {hub?.can_stop &&
            (hub.halted ? (
              <button className="ua-resume" onClick={resume} disabled={busy === 'stop'}>
                <Play size={16} /> Resume operations
              </button>
            ) : (
              <button className="ua-stop" onClick={stop} disabled={busy === 'stop'}>
                <OctagonX size={18} /> STOP
              </button>
            ))}
        </div>
      </section>

      <section className="ua-command">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            run()
          }}
        >
          <textarea
            ref={box}
            value={text}
            rows={2}
            maxLength={4000}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                run()
              }
            }}
            placeholder="Tell ULTRON what to do. For example: “Research the best CRM for a small shop and write a report”"
            aria-label="Job for ULTRON"
          />
          <Dictate
            lang={lang}
            setLang={(l) => {
              setLang(l)
              localStorage.setItem('ultron.auto.lang', l)
            }}
            onText={(t) => setText((old) => (old ? `${old} ${t}` : t))}
          />
          <button type="submit" className="ua-run" disabled={busy === 'run' || hub?.halted}>
            {busy === 'run' ? <Loader2 size={17} className="spin" /> : <Send size={17} />} Run
          </button>
        </form>
        {hub && (
          <div className="ua-recipes">
            {hub.recipes.map((r) => {
              const Icon = RECIPE_ICON[r.icon] || Play
              const blocked = blockerOf(r, agents)
              return (
                <button
                  key={r.id}
                  className={blocked ? 'need' : ''}
                  onClick={() => pick(r)}
                  title={blocked ? `Needs the ${blocked.name}` : r.prompt}
                >
                  <Icon size={14} /> {r.title}
                </button>
              )
            })}
          </div>
        )}
        {need && (
          <div className="ua-need" role="status">
            <CircleDashed size={15} />
            <span>
              <b>{need.recipe.title}</b> needs the {need.agent.name}. {need.agent.fix}
            </span>
            {go && (
              <button className="ua-open" onClick={() => go(need.agent.view)}>
                Fix
              </button>
            )}
          </div>
        )}
        <p className="ua-fine">
          Risky actions (sending, publishing, deleting, buying) always stop for your approval on the Approvals page.
        </p>
      </section>

      <CommandGrid go={go} onView={onView} hub={hub} />

      <div className="ua-cols">
        <section className="ua-panel">
          <header>
            <h3>Jobs</h3>
            <button className="ua-icon" onClick={loadJobs} aria-label="Refresh jobs">
              <RefreshCw size={14} />
            </button>
          </header>
          {jobs === null ? (
            <div className="ua-skel" />
          ) : jobs.length === 0 ? (
            <p className="ua-empty">No jobs yet. Pick a ready-made job above or type your own.</p>
          ) : (
            <ul className="ua-jobs">
              {jobs.map((j) => (
                <Job key={j.id} job={j} open={open === j.id} toggle={() => setOpen(open === j.id ? null : j.id)} />
              ))}
            </ul>
          )}
        </section>

        <section className="ua-panel">
          <header>
            <h3>Agents</h3>
            <button className="ua-icon" onClick={loadHub} aria-label="Check agents again">
              <RefreshCw size={14} />
            </button>
          </header>
          {!hub ? (
            <div className="ua-skel" />
          ) : (
            <ul className="ua-agents">
              {agents.map((a, i) => {
                const [Icon, hue] = AGENT_LOOK[a.id] || [ShieldCheck, '#ef4444']
                return (
                  <li key={a.id} className={`ua-agent ${a.state}`} style={{ '--ua-hue': hue, '--ua-i': i }}>
                    <span className="ua-agent-ic">
                      <Icon size={17} />
                    </span>
                    <div className="ua-agent-body">
                      <div className="ua-agent-top">
                        <b>{a.name}</b>
                        <span className={`ua-dot ${a.state}`}>{STATE_TEXT[a.state]}</span>
                      </div>
                      <small>{a.state === 'online' ? a.detail : a.fix || a.detail}</small>
                    </div>
                    {go && (
                      <button className="ua-open" onClick={() => go(a.view)} title={a.duty}>
                        {a.state === 'online' || !a.fix ? 'Open' : 'Fix'}
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}

const QUICK = [
  ['deck', 'Voice command', Mic, '#ef4444'],
  ['jiwa', 'PC control', Monitor, '#6366f1'],
  ['jobs', 'Automations', CalendarClock, '#10b981'],
  ['social', 'Social media', Megaphone, '#ec4899'],
  ['creator', 'Multimedia', Clapperboard, '#f97316'],
  ['approvals', 'Approvals', ShieldCheck, '#eab308'],
]
const TOOL_ICON = { AI: Sparkles, Data: Globe, Communication: Mail, Tools: Plug }

/** The ULTRON home grid: quick actions, connected tools, projects, numbers and automations, all from real data. */
export function CommandGrid({ go, onView, hub }) {
  const [tools, setTools] = useState(null)
  const [projects, setProjects] = useState(null)
  const [flows, setFlows] = useState(null)
  const [stats, setStats] = useState(null)
  useEffect(() => {
    api('/api/integrations')
      .then(setTools)
      .catch(() => setTools([]))
    api('/api/autopilot/projects')
      .then(setProjects)
      .catch(() => setProjects([]))
    api('/api/workflows')
      .then(setFlows)
      .catch(() => setFlows([]))
    api('/api/jobs-stats')
      .then(setStats)
      .catch(() => setStats(null))
  }, [])
  const open = (v) => (v === 'deck' ? onView?.('deck') : go?.(v))
  const active = (flows || []).filter((w) => w.enabled).length
  const connected = (tools || []).filter((t) => t.connected).length
  return (
    <section className="ua-grid" aria-label="ULTRON command center">
      <div className="ua-card ua-quick">
        <h3>
          <Zap size={15} /> Quick actions
        </h3>
        <div className="ua-quick-grid">
          {QUICK.map(([v, label, Icon, hue]) => (
            <button key={v} style={{ '--ua-hue': hue }} onClick={() => open(v)}>
              <Icon size={22} />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="ua-card">
        <h3>
          <Plug size={15} /> Tools &amp; integrations
          {go && (
            <button className="ua-more" onClick={() => go('integrations')}>
              All tools <ArrowRight size={13} />
            </button>
          )}
        </h3>
        {!tools ? (
          <div className="ua-skel ua-skel-sm" />
        ) : (
          <>
            <p className="ua-sub">
              {connected} of {tools.length} connected
            </p>
            <ul className="ua-tools">
              {tools.slice(0, 8).map((t) => {
                const Icon = TOOL_ICON[t.category] || Plug
                return (
                  <li key={t.key} className={t.connected ? 'on' : ''} title={t.detail}>
                    <Icon size={16} />
                    <span>{t.name}</span>
                    <i aria-label={t.connected ? 'connected' : 'not set up'} />
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </div>

      <div className="ua-card">
        <h3>
          <FolderOpen size={15} /> My projects
          {go && (
            <button className="ua-more" onClick={() => go('projects')}>
              View all <ArrowRight size={13} />
            </button>
          )}
        </h3>
        {!projects ? (
          <div className="ua-skel ua-skel-sm" />
        ) : projects.length === 0 ? (
          <p className="ua-empty">
            No projects yet.{' '}
            {go && (
              <button className="ua-link" onClick={() => go('autopilot')}>
                Build one with Autopilot
              </button>
            )}
          </p>
        ) : (
          <ul className="ua-projects">
            {projects.slice(0, 5).map((p) => (
              <li key={p.id}>
                <span>
                  <b>{p.name}</b>
                  <small>{p.stack_label || p.category || p.status}</small>
                </span>
                <span className="ua-prog" aria-label={`${p.progress || 0}% done`}>
                  <i style={{ width: `${Math.min(100, p.progress || 0)}%` }} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="ua-card">
        <h3>
          <BarChart3 size={15} /> Quick info
        </h3>
        <dl className="ua-info">
          <div>
            <dt>Projects</dt>
            <dd>{projects ? projects.length : '–'}</dd>
          </div>
          <div>
            <dt>Agents ready</dt>
            <dd>{hub ? `${hub.ready}/${hub.total}` : '–'}</dd>
          </div>
          <div>
            <dt>Tasks done</dt>
            <dd>{stats ? stats.by_status?.completed || 0 : '–'}</dd>
          </div>
          <div>
            <dt>Automations on</dt>
            <dd>{flows ? active : '–'}</dd>
          </div>
        </dl>
      </div>

      <div className="ua-card">
        <h3>
          <CalendarClock size={15} /> Automation control
          {go && (
            <button className="ua-more" onClick={() => go('jobs')}>
              Manage <ArrowRight size={13} />
            </button>
          )}
        </h3>
        {!flows ? (
          <div className="ua-skel ua-skel-sm" />
        ) : flows.length === 0 ? (
          <p className="ua-empty">No automations yet. Set one up on the Automation page.</p>
        ) : (
          <ul className="ua-flows">
            {flows.slice(0, 5).map((w) => (
              <li key={w.id}>
                {w.enabled ? <CheckCircle2 size={15} className="on" /> : <CircleDashed size={15} />}
                <span>{w.name}</span>
                <em className={w.enabled ? 'on' : ''}>{w.enabled ? 'ON' : 'OFF'}</em>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}

/** CPU, memory and disk of the server as three rings, measured by /api/control/health. */
export function SystemRings({ health }) {
  const r = health?.resources
  if (!health) return <div className="ua-skel ua-rings-skel" />
  if (!r?.available) return <p className="ua-empty">{r?.reason || 'Server metrics are not available here.'}</p>
  const up = health.uptime_seconds || 0
  return (
    <>
      <div className="ua-rings">
        <Ring label="CPU" value={r.cpu_percent} />
        <Ring label="RAM" value={r.memory_percent} />
        <Ring label="Disk" value={r.disk_percent} />
      </div>
      <p className="ua-uptime">
        Up {Math.floor(up / 3600)} h {Math.floor((up % 3600) / 60)} min
        {health.database?.ok ? ` · database ${health.database.latency_ms} ms` : ' · database error'}
      </p>
    </>
  )
}

export function ringWord(v) {
  return v >= 90 ? 'High' : v >= 75 ? 'Busy' : 'Good'
}

function Ring({ label, value }) {
  const v = Math.max(0, Math.min(100, Number(value) || 0))
  const C = 2 * Math.PI * 34
  const tone = v >= 90 ? 'bad' : v >= 75 ? 'warn' : 'ok'
  return (
    <div
      className={`ua-ring-g ${tone}`}
      role="meter"
      aria-label={label}
      aria-valuenow={v}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <svg viewBox="0 0 80 80">
        <circle cx="40" cy="40" r="34" className="track" />
        <circle cx="40" cy="40" r="34" className="val" strokeDasharray={`${(v / 100) * C} ${C}`} />
      </svg>
      <span>
        <small>{label}</small>
        <b>{Math.round(v)}%</b>
        <em>{ringWord(v)}</em>
      </span>
    </div>
  )
}

function Job({ job, open, toggle }) {
  const steps = waves(job.plan || [])
  const live = ['queued', 'running'].includes(job.status)
  return (
    <li className={`ua-job ${job.status}${open ? ' open' : ''}`}>
      <button className="ua-job-head" onClick={toggle} aria-expanded={open}>
        <span className={`ua-badge ${job.status}`}>
          {live ? (
            <Loader2 size={12} className="spin" />
          ) : job.status === 'completed' ? (
            <Check size={12} />
          ) : job.status === 'failed' ? (
            <XCircle size={12} />
          ) : null}
          {JOB_TEXT[job.status] || job.status}
        </span>
        <b>{job.title}</b>
        <small>
          {ago(job.created_at)}
          {job.duration_ms ? ` · ${(job.duration_ms / 1000).toFixed(1)} s` : ''}
        </small>
        <ChevronDown size={15} className="ua-chev" />
      </button>
      {steps.length > 0 && (
        <div className="ua-plan" aria-label="Plan">
          {steps.map((wave, i) => (
            <div key={i} className="ua-wave">
              {i > 0 && <span className="ua-then">then</span>}
              {wave.map((s) => (
                <span key={s.id} className="ua-step" title={s.task}>
                  {s.agent_name || s.agent}
                </span>
              ))}
              {wave.length > 1 && (
                <em className="ua-par">
                  <GitFork size={11} /> together
                </em>
              )}
            </div>
          ))}
        </div>
      )}
      {open && (
        <div className="ua-report">
          {job.status === 'failed' || job.status === 'cancelled' ? (
            <p className="ua-error">{job.error || 'The job stopped before it finished.'}</p>
          ) : job.result ? (
            <Markdown text={job.result} />
          ) : (
            <p className="ua-empty">
              {live ? 'Working on it. The report appears here when it is done.' : 'No report was written.'}
            </p>
          )}
        </div>
      )}
    </li>
  )
}

/** Dictation in English or Hindi with the browser's speech recognition (nothing is recorded or uploaded by us). */
function Dictate({ onText, lang, setLang }) {
  const [on, setOn] = useState(false)
  const rec = useRef(null)
  const SR = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)
  useEffect(() => () => rec.current?.abort?.(), [])
  if (!SR) return null
  const toggle = () => {
    if (on) {
      rec.current?.stop()
      return
    }
    const r = new SR()
    r.lang = lang
    r.interimResults = false
    r.onresult = (e) => onText(Array.from(e.results, (x) => x[0].transcript).join(' '))
    r.onend = () => setOn(false)
    r.onerror = () => setOn(false)
    rec.current = r
    r.start()
    setOn(true)
  }
  return (
    <div className="ua-mic">
      <button
        type="button"
        className={on ? 'on' : ''}
        onClick={toggle}
        aria-label={on ? 'Stop dictation' : 'Speak the job'}
      >
        {on ? <MicOff size={17} /> : <Mic size={17} />}
      </button>
      <select value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Dictation language">
        <option value="en-IN">EN</option>
        <option value="hi-IN">हिं</option>
      </select>
    </div>
  )
}

// ULTRON AI Automation: one request (typed or spoken, English or Hindi) goes to the Central Orchestrator, which plans the
// steps, picks the agents, runs independent steps at the same time and writes the final report. The fifteen agents
// show their state measured by the server, each with the page that does the work and the fix when something is missing.
import {
  AudioLines,
  BarChart3,
  CalendarClock,
  Check,
  ChevronDown,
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
  Play,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sun,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Markdown } from '../../components/Markdown'
import { api } from '../../lib/api'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import './automation-hub.css'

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

export function UltronAutomation({ go }) {
  const [hub, setHub] = useState(null)
  const [jobs, setJobs] = useState(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState('')
  const [open, setOpen] = useState(null)
  const box = useRef(null)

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
  useEffect(() => {
    loadHub()
    loadJobs()
    return live.on('job', () => loadJobs())
  }, [loadHub, loadJobs])
  const working = (jobs || []).some((j) => ['queued', 'running'].includes(j.status))
  useEffect(() => {
    if (!working) return undefined
    const t = setInterval(loadJobs, 4000)
    return () => clearInterval(t)
  }, [working, loadJobs])

  const run = async (value = text) => {
    const job = value.trim()
    if (job.length < 3) return box.current?.focus()
    setBusy('run')
    try {
      const out = await api('/api/ultron/automation/run', { method: 'POST', json: { text: job } })
      toast.ok('ULTRON is on it. Watch the plan below.')
      setText('')
      setOpen(out.id)
      loadJobs()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }

  const stop = async () => {
    if (!window.confirm('Stop every agent and cancel running work now?')) return
    setBusy('stop')
    try {
      await api('/api/control/emergency-stop', {
        method: 'POST',
        json: { reason: 'Emergency stop from ULTRON AI Automation' },
      })
      toast.ok('Emergency stop on. Every agent has stopped.')
      loadHub()
      loadJobs()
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
      toast.ok('Operations resumed.')
      loadHub()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }

  const agents = hub?.agents || []
  return (
    <div className="ua">
      <section className="ua-hero">
        <div className="ua-hero-text">
          <h2>AI Automation</h2>
          <p>Ask once. ULTRON plans the steps, picks the agents, runs what it can at the same time and reports back.</p>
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
          <Dictate onText={(t) => setText((old) => (old ? `${old} ${t}` : t))} />
          <button type="submit" className="ua-run" disabled={busy === 'run' || hub?.halted}>
            {busy === 'run' ? <Loader2 size={17} className="spin" /> : <Send size={17} />} Run
          </button>
        </form>
        {hub && (
          <div className="ua-recipes">
            {hub.recipes.map((r) => {
              const Icon = RECIPE_ICON[r.icon] || Play
              return (
                <button
                  key={r.id}
                  onClick={() => {
                    setText(r.prompt)
                    box.current?.focus()
                  }}
                  title={r.prompt}
                >
                  <Icon size={14} /> {r.title}
                </button>
              )
            })}
          </div>
        )}
        <p className="ua-fine">
          Risky actions (sending, publishing, deleting, buying) always stop for your approval on the Approvals page.
        </p>
      </section>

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
              {agents.map((a) => {
                const [Icon, hue] = AGENT_LOOK[a.id] || [ShieldCheck, '#6366f1']
                return (
                  <li key={a.id} className={`ua-agent ${a.state}`} style={{ '--ua-hue': hue }}>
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
function Dictate({ onText }) {
  const [on, setOn] = useState(false)
  const [lang, setLang] = useState(() => localStorage.getItem('ultron.auto.lang') || 'en-IN')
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
      <select
        value={lang}
        onChange={(e) => {
          setLang(e.target.value)
          localStorage.setItem('ultron.auto.lang', e.target.value)
        }}
        aria-label="Dictation language"
      >
        <option value="en-IN">EN</option>
        <option value="hi-IN">हिं</option>
      </select>
    </div>
  )
}

// Shared pieces of Creator Studio: stage names and agents (mirroring backend/app/creator/pipeline.py), live polling
// of a package while its agents work, and the quality-report and media widgets.
import {
  AlertTriangle,
  BadgeCheck,
  CheckCircle2,
  Compass,
  Film,
  Loader2,
  PenLine,
  Scissors,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, getBlob } from '../../lib/api'

export const STEPS = ['understanding', 'researching', 'planning', 'generating', 'editing', 'producing', 'validating']
export const RUNNING = new Set(STEPS)
export const LABELS = {
  understanding: 'Understanding',
  researching: 'Researching',
  planning: 'Planning',
  generating: 'Generating',
  editing: 'Editing',
  producing: 'Producing media',
  validating: 'Validating',
  waiting_for_approval: 'Waiting for approval',
  needs_revision: 'Needs revision',
  approved: 'Approved',
  published: 'Published',
  rejected: 'Rejected',
  paused: 'Paused',
  cancelled: 'Cancelled',
  failed: 'Failed',
}
export const DECIDE = new Set(['waiting_for_approval', 'needs_revision'])
export const LANGS = [
  ['en', 'English'],
  ['hi', 'Hindi'],
  ['hinglish', 'Hinglish'],
]
export const LANG_NAME = Object.fromEntries(LANGS)

/** The agents of one package, in order. `stages` are the backend stages each agent owns. */
export const AGENTS = [
  { id: 'research', name: 'Research agent', icon: Search, stages: ['understanding', 'researching'], does: 'Sources' },
  { id: 'plan', name: 'Planning agent', icon: Compass, stages: ['planning'], does: 'Brief and structure' },
  { id: 'script', name: 'Script agent', icon: PenLine, stages: ['generating'], does: 'Script, titles, captions' },
  { id: 'edit', name: 'Editor agent', icon: Scissors, stages: ['editing'], does: 'Platform limits, chapters' },
  { id: 'media', name: 'Media agent', icon: Film, stages: ['producing'], does: 'Voice, thumbnail, videos' },
  { id: 'qa', name: 'QA agent', icon: ShieldCheck, stages: ['validating'], does: 'Quality report' },
  {
    id: 'approval',
    name: 'Your approval',
    icon: BadgeCheck,
    stages: ['waiting_for_approval', 'needs_revision', 'approved', 'published', 'rejected'],
    does: 'Nothing publishes without it',
  },
]

export const mmss = (s) => (s == null ? '—' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`)
export const pct = (g) => (g == null ? '—' : `${g > 0 ? '+' : ''}${Math.round(g * 100)}%`)
export const mb = (b) => (b == null ? '—' : `${(b / 1048576).toFixed(1)} MB`)

export function stageTone(stage) {
  if (RUNNING.has(stage)) return 'run'
  if (stage === 'waiting_for_approval') return 'wait'
  if (stage === 'approved' || stage === 'published') return 'ok'
  if (stage === 'needs_revision' || stage === 'paused') return 'warn'
  return 'bad'
}

export function StageChip({ stage }) {
  return (
    <span className={`cs-stage ${stageTone(stage)}`}>
      {RUNNING.has(stage) && <Loader2 size={12} className="cs-spin" aria-hidden="true" />}
      {LABELS[stage] || stage}
    </span>
  )
}

/** Where each agent is for this package: done, active, paused, failed, pending or skipped. */
export function agentStates(p) {
  const stage = p.stage
  const at = RUNNING.has(stage) ? stage : ['paused', 'failed', 'cancelled'].includes(stage) ? p.resume_from : null
  const idx = at ? STEPS.indexOf(at) : stage === 'understanding' ? 0 : STEPS.length
  return AGENTS.map((a) => {
    if (a.id === 'media' && !p.full) return 'skipped'
    if (a.id === 'approval') {
      if (stage === 'approved' || stage === 'published') return 'done'
      if (stage === 'rejected') return 'failed'
      if (DECIDE.has(stage)) return 'active'
      return 'pending'
    }
    const first = STEPS.indexOf(a.stages[0])
    const last = STEPS.indexOf(a.stages[a.stages.length - 1])
    if (idx > last) return 'done'
    if (idx < first) return 'pending'
    if (stage === 'paused') return 'paused'
    if (stage === 'failed' || stage === 'cancelled') return 'failed'
    return 'active'
  })
}

/** The latest stage-log line written by this agent (the log records which agent wrote each line). */
export function agentNote(p, agent) {
  const log = p.stage_log || []
  for (let i = log.length - 1; i >= 0; i--) if (agent.stages.includes(log[i].stage)) return log[i]
  return null
}

/** Load one package and keep it fresh while its agents are working (1.5 s), stopping as soon as it settles. */
export function usePackage(id, onStageChange) {
  const [p, setP] = useState(null)
  const [error, setError] = useState('')
  const cb = useRef(onStageChange)
  const lastStage = useRef('')
  cb.current = onStageChange
  const load = useCallback(
    () =>
      api(`/api/creator/packages/${id}`)
        .then((d) => {
          setP(d)
          setError('')
          return d
        })
        .catch((e) => {
          setError(e.message)
          return null
        }),
    [id],
  )
  useEffect(() => {
    setP(null)
    lastStage.current = ''
    load()
  }, [load])
  const live = Boolean(p && (p.running || RUNNING.has(p.stage)))
  useEffect(() => {
    if (!live) return undefined
    let stop = false
    let t
    const tick = async () => {
      if (document.visibilityState !== 'hidden') await load()
      if (!stop) t = setTimeout(tick, 1500)
    }
    t = setTimeout(tick, 1500)
    return () => {
      stop = true
      clearTimeout(t)
    }
  }, [live, load])
  useEffect(() => {
    if (!p) return
    if (lastStage.current && lastStage.current !== p.stage) cb.current?.(p)
    lastStage.current = p.stage
  }, [p])
  return { p, setP, load, error, live }
}

/** An authenticated media file as an object URL (released when the component goes away or the file changes). */
export function useBlobUrl(path, enabled = true) {
  const [state, setState] = useState({ url: '', error: '' })
  useEffect(() => {
    if (!enabled || !path) {
      setState({ url: '', error: '' })
      return undefined
    }
    let alive = true
    let url = ''
    setState({ url: '', error: '' })
    getBlob(path)
      .then((b) => {
        if (!alive) return
        url = URL.createObjectURL(b)
        setState({ url, error: '' })
      })
      .catch((e) => alive && setState({ url: '', error: e.message }))
    return () => {
      alive = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [path, enabled])
  return state
}

const LEVEL = {
  critical: ['Critical', XCircle],
  warning: ['Warning', AlertTriangle],
  ok: ['Passed', CheckCircle2],
}

export function QualityReport({ q, compact = false }) {
  if (!q || !q.items) return <p className="cs-dim">The QA agent has not checked this package yet.</p>
  const items = compact ? q.items.filter((i) => i.level !== 'ok') : q.items
  const order = { critical: 0, warning: 1, ok: 2 }
  const sorted = [...items].sort((a, b) => order[a.level] - order[b.level])
  return (
    <div className="cs-qa">
      <div className={`cs-qa-head ${q.status}`}>
        <b>{q.score}</b>
        <span>
          {q.status === 'pass' ? 'Passed' : q.status === 'warn' ? 'Passed with warnings' : 'Critical problems'}
          <small>
            {q.critical} critical · {q.warnings} warnings ·{' '}
            {q.ai_reviewed ? 'rules + model review' : 'rule checks only (no model review)'}
          </small>
        </span>
      </div>
      {sorted.length > 0 && (
        <ul className="cs-qa-list">
          {sorted.map((i, n) => {
            const [label, Icon] = LEVEL[i.level] || LEVEL.warning
            return (
              <li key={n} className={i.level}>
                <Icon size={14} aria-label={label} />
                <span>
                  <b>{i.area}</b> {i.text}
                  {i.how === 'model' && <em className="cs-how"> model opinion: verify it</em>}
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {compact && sorted.length === 0 && <p className="cs-dim">Every check passed.</p>}
    </div>
  )
}

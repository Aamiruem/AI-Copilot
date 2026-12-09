// Live task monitor with voice reports: every package being prepared, with its task ID, real per-step progress
// (GET /api/creator/packages: a step counts only once it has finished; media counts the files that exist) and a
// spoken update in the JARVIS voice each time a package really moves to a new stage. Narration can be muted;
// "Speak full status" reads the server's status report; "Stop all automations" is the emergency stop.
import { Loader2, OctagonX, Pause, Radio, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { useJarvisVoice } from '../../lib/jarvisVoice'
import { toast } from '../../lib/toast'
import { DEFAULT_VOICE } from '../jarvis/VoiceCenter'
import { RUNNING } from './shared'

const NARRATE_KEY = 'creator.narrate'
const RECENT_MS = 3 * 60 * 1000

/** What to say when a package moves into `stage` (only transitions seen live are spoken). */
export function announcement(p) {
  const name = p.title || p.topic
  const pct = p.progress?.percent
  const done = pct != null ? ` ${pct} percent done.` : ''
  switch (p.stage) {
    case 'researching':
      return `Understood. I am researching ${p.topic}.`
    case 'planning':
      return `Research completed for ${p.topic}. Planning the content.${done}`
    case 'generating':
      return `The brief is ready. Writing the script for ${p.topic}.${done}`
    case 'editing':
      return `The script is written. Checking platform limits, chapters and SEO.${done}`
    case 'producing':
      return p.full
        ? `Producing the voiceover, thumbnail and videos for ${p.topic}.${done}`
        : `Script package for ${p.topic} is nearly done.${done}`
    case 'validating':
      return `Running quality verification on ${name}.${done}`
    case 'waiting_for_approval':
      return `${name} is ready for your approval${p.quality_score != null ? `, quality score ${p.quality_score}` : ''}.`
    case 'needs_revision':
      return `Quality verification found critical problems in ${name}. It needs revision before approval.`
    case 'approved':
      return `${name} was approved under your publishing policy.`
    case 'paused':
      return `${p.topic} is paused.`
    case 'failed':
      return `${p.topic} stopped at ${p.progress?.current || 'a step'}${p.error ? `: ${p.error}` : ''}.`
    case 'cancelled':
      return `${p.topic} was cancelled.`
    default:
      return ''
  }
}

function readNarrate() {
  try {
    return localStorage.getItem(NARRATE_KEY) !== 'off'
  } catch {
    return true
  }
}

export function LiveTasks({ packages, onTab, reload }) {
  const [prefs, setPrefs] = useState(DEFAULT_VOICE)
  const [narrate, setNarrate] = useState(readNarrate)
  const [busy, setBusy] = useState('')
  const [lastSaid, setLastSaid] = useState('')
  const jv = useJarvisVoice(prefs)
  const seen = useRef(new Map()) // id -> stage, as first seen in this session
  const recent = useRef(new Map()) // id -> time it settled while we watched

  useEffect(() => {
    api('/api/jarvis/settings')
      .then((s) => s?.voice && setPrefs({ ...DEFAULT_VOICE, ...s.voice }))
      .catch(() => {})
  }, [])

  useEffect(() => {
    const lines = []
    for (const p of packages) {
      const before = seen.current.get(p.id)
      seen.current.set(p.id, p.stage)
      if (before === undefined || before === p.stage) continue
      if (!RUNNING.has(p.stage)) recent.current.set(p.id, Date.now())
      const line = announcement(p)
      if (line) lines.push(line)
    }
    if (!lines.length) return
    const text = lines.slice(-2).join(' ')
    setLastSaid(text)
    if (narrate) jv.speak(text)
  }, [packages]) // eslint-disable-line react-hooks/exhaustive-deps -- speak once per real change

  const now = Date.now()
  const shown = packages.filter(
    (p) => RUNNING.has(p.stage) || p.stage === 'paused' || now - (recent.current.get(p.id) || 0) < RECENT_MS,
  )
  if (!shown.length) return null

  const toggle = () => {
    const next = !narrate
    setNarrate(next)
    if (!next) jv.stop()
    try {
      localStorage.setItem(NARRATE_KEY, next ? 'on' : 'off')
    } catch {
      /* storage unavailable */
    }
  }
  const details = async () => {
    try {
      const r = await api('/api/creator/status-report')
      setLastSaid(r.text)
      jv.speak(r.text)
    } catch (e) {
      toast.err(e)
    }
  }
  const pause = async (id) => {
    setBusy(id)
    try {
      const r = await api(`/api/creator/packages/${id}/pause`, { method: 'POST' })
      toast.ok(r.message || 'Pausing after the current step.')
      reload()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const stopAll = async () => {
    setBusy('all')
    try {
      const r = await api('/api/creator/emergency-stop', { method: 'POST' })
      toast.ok(r.summary)
      setLastSaid(r.summary)
      jv.speak(r.summary)
      window.dispatchEvent(new Event('publishing-changed'))
      reload()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }

  return (
    <section className="cs-card cs-live" aria-label="Live tasks">
      <div className="cs-live-head">
        <span className={`cs-live-dot${jv.speaking ? ' speaking' : ''}`} aria-hidden="true" />
        <h3>
          <Radio size={13} aria-hidden="true" /> Live tasks · {shown.filter((p) => RUNNING.has(p.stage)).length} running
        </h3>
        <div className="cs-row">
          <button className="btn ghost sm" onClick={toggle} aria-pressed={narrate}>
            {narrate ? <Volume2 size={14} aria-hidden="true" /> : <VolumeX size={14} aria-hidden="true" />} Voice
            reports {narrate ? 'on' : 'off'}
          </button>
          <button className="btn ghost sm" onClick={details}>
            Speak full status
          </button>
          <button className="btn ghost danger sm" onClick={stopAll} disabled={busy === 'all'}>
            <OctagonX size={14} aria-hidden="true" /> Stop all automations
          </button>
        </div>
      </div>
      {lastSaid && (
        <p className="cs-live-said" role="status" aria-live="polite">
          “{lastSaid}”
        </p>
      )}
      <ul className="cs-live-list">
        {shown.map((p) => {
          const pr = p.progress || { percent: 0, steps: [] }
          return (
            <li key={p.id} className="cs-live-task">
              <div className="cs-live-top">
                <button className="cs-textbtn" onClick={() => onTab('pipeline', p.id)}>
                  {p.title || p.topic}
                </button>
                <code title="Task ID">#{pr.task_id}</code>
                <b className="cs-live-pct">{pr.percent}%</b>
                {RUNNING.has(p.stage) && (
                  <button
                    className="btn ghost sm"
                    onClick={() => pause(p.id)}
                    disabled={busy === p.id}
                    aria-label={`Pause ${p.topic}`}
                  >
                    {busy === p.id ? (
                      <Loader2 size={13} className="cs-spin" aria-hidden="true" />
                    ) : (
                      <Pause size={13} aria-hidden="true" />
                    )}
                  </button>
                )}
              </div>
              <span
                className="cs-meter"
                role="progressbar"
                aria-valuenow={pr.percent}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`${p.topic}: ${pr.percent}%`}
              >
                <i style={{ width: `${pr.percent}%` }} />
              </span>
              <ol className="cs-live-steps">
                {pr.steps.map((s) => (
                  <li key={s.id} className={s.state}>
                    <span>{s.label}</span>
                    <b>
                      {s.state === 'skipped'
                        ? 'skipped'
                        : s.state === 'active'
                          ? s.percent
                            ? `${s.percent}%`
                            : 'working'
                          : s.state === 'pending'
                            ? '0%'
                            : s.state === 'done'
                              ? '100%'
                              : s.state}
                    </b>
                  </li>
                ))}
                <li className="publish">
                  <span>Publishing</span>
                  <b>{pr.publishing}</b>
                </li>
              </ol>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

// The conversation: your request, and JIWA's answer to each part of it. A goal handed to the agent team stays here as
// a live card: it follows the real job (waiting, working, done) and shows the result when it is ready.
import { Check, Copy, Loader2, RotateCcw, Sparkles, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Markdown } from '../../components/Markdown'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { took } from '../skydive/SkydivePanels'
import { turnStatus } from '../skydive/useSkydive'
import { Result } from '../ultron/UltronDeck'

const OPEN = ['queued', 'running', 'paused']
const STEPS = ['Waiting', 'Working', 'Done']
const SAYS = {
  queued: 'Waiting for a free agent',
  running: 'The agents are working on it',
  paused: 'Paused',
  completed: 'Finished',
  failed: 'It did not work',
  cancelled: 'Cancelled',
}
const clock = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

export function Turn({ turn, go, again, stop, setHud, onChange }) {
  const many = turn.parts.length > 1
  const busy = turnStatus(turn) === 'wait'
  const [copied, setCopied] = useState(false)
  const answer = turn.parts
    .map((p) => (p.r?.task ? '' : p.r?.reply)) // a job card shows its own result
    .filter(Boolean)
    .join('\n\n')
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(answer)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.err('This browser did not allow copying.')
    }
  }
  return (
    <article className="jx-turn">
      <div className="jx-you">
        <p className="jx-q">{turn.q}</p>
        <time>{clock(turn.at)}</time>
      </div>
      <div className="jx-reply">
        <span className={`jx-face ${busy ? 'busy' : ''}`} aria-hidden="true">
          <Sparkles size={16} />
        </span>
        <div className="jx-reply-body">
          <div className={many ? 'jx-lanes' : ''}>
            {turn.parts.map((p, i) => (
              <Answer key={i} part={p} title={many ? p.q : ''} {...{ go, setHud, onChange }} />
            ))}
          </div>
          <div className="jx-acts">
            {busy ? (
              <button type="button" onClick={() => stop(turn.id)}>
                <XCircle size={15} /> Stop
              </button>
            ) : (
              <>
                {answer && (
                  <button type="button" onClick={copy}>
                    {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Copied' : 'Copy'}
                  </button>
                )}
                <button type="button" onClick={() => again(turn.q)}>
                  <RotateCcw size={15} /> Ask again
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </article>
  )
}

/** One task's answer: written while it arrives, then the result with how long it took. */
function Answer({ part, title, go, setHud, onChange }) {
  const { r, live, ms } = part
  const chat = r && (r.kind === 'chat' || !r.kind)
  return (
    <div className={`jx-a s-${r?.status || 'wait'}`}>
      <span className="jx-who">
        {title || 'JIWA'}
        {ms > 0 && !r?.task && <em>{r?.desktop ? `PC · ${took(ms)}` : took(ms)}</em>}
      </span>
      {!r && !live && (
        <p className="jx-wait">
          <Loader2 size={16} className="jx-spin" /> Working on it…
        </p>
      )}
      {(live || chat) && <Markdown text={r ? r.reply || '' : live} streaming={!r} />}
      {r?.task ? (
        <JobCard task={r.task} go={go} onChange={onChange} />
      ) : (
        r && !chat && <Result r={r} go={go} onClose={() => {}} setHud={setHud} onChange={onChange} />
      )}
    </div>
  )
}

/** A goal the agent team works on in the background, followed until it ends. */
export function JobCard({ task, go, onChange }) {
  const [job, setJob] = useState(task)
  const open = OPEN.includes(job.status)
  useEffect(() => {
    if (!open) return undefined
    const id = setInterval(() => {
      if (document.hidden) return
      api(`/api/jobs/${task.id}`)
        .then((j) => {
          setJob(j)
          if (!OPEN.includes(j.status)) onChange?.()
        })
        .catch(() => {}) // the next look tries again
    }, 3000)
    return () => clearInterval(id)
  }, [open, task.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (action) => {
    try {
      setJob(await api(`/api/jobs/${task.id}/action`, { method: 'POST', json: { action } }))
      onChange?.()
    } catch (e) {
      toast.err(e.message)
    }
  }
  const ended = job.status === 'failed' || job.status === 'cancelled'
  const at = job.status === 'completed' ? 2 : job.status === 'running' ? 1 : 0
  return (
    <div className={`jx-job j-${job.status}`}>
      <p className="jx-job-now" role="status">
        {job.status === 'running' && <Loader2 size={16} className="jx-spin" />} {SAYS[job.status] || job.status}
      </p>
      {!ended && (
        <ol className="jx-steps">
          {STEPS.map((s, i) => (
            <li key={s} className={i < at || at === 2 ? 'done' : i === at ? 'now' : ''}>
              {s}
            </li>
          ))}
        </ol>
      )}
      {job.result && <Markdown text={job.result} />}
      {job.status === 'failed' && job.error && <p className="t-fail">{job.error.slice(0, 300)}</p>}
      {open && <p className="jx-muted">You can keep talking. Sensitive steps wait for your approval.</p>}
      <div className="jx-row">
        <button type="button" className="jx-btn on" onClick={() => go('agent-control')}>
          See the agents
        </button>
        {open && (
          <button type="button" className="jx-btn" onClick={() => act('cancel')}>
            Cancel
          </button>
        )}
        {job.status === 'failed' && (
          <button type="button" className="jx-btn" onClick={() => act('retry')}>
            Try again
          </button>
        )}
      </div>
    </div>
  )
}

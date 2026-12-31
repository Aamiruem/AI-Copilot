// Pieces of the Freefall page: the drop, the live screen, the steps, the question, the queue and the examples.
import {
  AppWindow,
  ArrowUp,
  Calculator,
  Check,
  Keyboard,
  ListPlus,
  Loader2,
  MonitorPlay,
  MousePointerClick,
  Play,
  ScrollText,
  X,
  Youtube,
} from 'lucide-react'
import { stepText } from '../../lib/desktopAgents'

export const CONFIRM_SECONDS = 60
export const STATUS = {
  idle: ['Ready', 'idle'],
  running: ['Working', 'work'],
  waiting: ['Waiting for you', 'wait'],
  done: ['Done', 'done'],
  failed: ['Failed', 'err'],
  stopped: ['Stopped', 'err'],
  elsewhere: ['Busy in another window', 'work'],
}
export const EXAMPLES = [
  [Keyboard, 'Write a note', 'Open Notepad and type hello from Freefall'],
  [Calculator, 'Work it out', 'Open Calculator and work out 128 times 24'],
  [Youtube, 'Find a video', 'Search YouTube for lofi music'],
  [ScrollText, 'Read on', 'Scroll down'],
  [AppWindow, 'Next window', 'Switch window'],
  [MousePointerClick, 'Use an app', 'Open Settings and turn on dark mode'],
]

/** Freefall's drop, animated for its state: idle, listen, think, work, wait, done, err. */
export function Drop({ size = 26, state = 'idle' }) {
  return (
    <span className={`ffp-drop ${state}`} style={{ '--s': `${size}px` }} aria-hidden="true">
      <svg viewBox="0 0 32 32" width={size} height={size}>
        <path d="M4 4 L15.2 7.4 A10.5 10.5 0 1 1 7.4 15.2 Z" />
        <circle cx="14.5" cy="14.5" r="3" />
      </svg>
    </span>
  )
}

export const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

const ANSWER = /^cmd\s+\S+\s+answer\s+"(.*)"\s*$/s
/** What Freefall answered in words, when the task was a question. */
export function replyIn(lines) {
  const m = lines.map((ln) => ANSWER.exec(ln.text)).findLast(Boolean)
  return m ? m[1].replaceAll('\\n', ' ').replaceAll('\\"', '"') : ''
}

/** The story of a run: what it heard, looked at and did, as steps a person reads. */
export function toSteps(lines, running, waiting) {
  const steps = []
  for (const ln of lines) {
    let text = null
    if (ln.text.startsWith('⚡ ')) text = 'Instant route: done on this PC, no AI planning'
    else if (/^instant \d+: /.test(ln.text)) text = ln.text.replace(/^instant \d+: /, '')
    else if (ANSWER.test(ln.text)) text = 'Answered'
    else if (ln.kind === 'cmd') text = stepText(ln.text)
    else if (ln.kind === 'turn') text = 'Looked at the screen'
    else if (ln.kind === 'error') text = ln.text
    else if (ln.kind === 'say' && /^(heard|you said):/i.test(ln.text))
      text = `Heard ${ln.text.split(':').slice(1).join(':').trim()}`
    else if (ln.kind === 'say' && ln.text.startsWith('say:')) text = ln.text.slice(4).trim().replace(/^"|"$/g, '')
    if (text) steps.push({ n: ln.n, text, t: ln.t, kind: ln.kind === 'error' ? 'err' : 'done' })
  }
  if (running && steps.length) {
    const last = steps.at(-1)
    last.kind = waiting ? 'wait' : 'now'
    if (last.text === 'Looked at the screen') last.text = 'Looking at the screen…'
  }
  return steps
}

export function Steps({ steps, running, left }) {
  return (
    <ol className="ffp-steps" aria-label="Steps">
      {steps.map((s) => (
        <li key={s.n} className={s.kind}>
          <span className="ffp-dot" aria-hidden="true">
            {s.kind === 'done' && <Check size={12} strokeWidth={3} />}
            {s.kind === 'err' && <X size={12} strokeWidth={3} />}
          </span>
          <span className="ffp-steptext">{s.text}</span>
          <span className="ffp-steptime">
            {s.kind === 'wait' ? `${left} s left` : s.t != null ? `${s.t.toFixed(1)} s` : ''}
          </span>
        </li>
      ))}
      {running && !steps.length && (
        <li className="now">
          <span className="ffp-dot" aria-hidden="true" />
          <span className="ffp-steptext">Getting ready…</span>
        </li>
      )}
    </ol>
  )
}

/** A risky step waits here. `spoken`: a spoken yes or no works too. */
export function Question({ text, left, spoken, busy, onAnswer }) {
  return (
    <div className="ffp-confirm" role="alertdialog" aria-labelledby="ffp-confirm-text">
      <span className="ffp-ring" style={{ '--p': left / CONFIRM_SECONDS }} aria-hidden="true" />
      <span id="ffp-confirm-text" className="ffp-confirm-text">
        <b>{text}</b>
        <small>
          {spoken ? 'Say “yes” or “no”, or press a button. ' : ''}No answer in {left} s counts as Cancel.
        </small>
      </span>
      <button type="button" className="ffp-cancel" onClick={() => onAnswer(false)} disabled={busy}>
        Cancel
      </button>
      <button type="button" className="ffp-yes" onClick={() => onAnswer(true)} disabled={busy}>
        Yes, do it
      </button>
    </div>
  )
}

export function LiveScreen({ shot, error, live, onHide }) {
  return (
    <section className={`ffp-card ffp-screen ${live ? 'live' : ''}`} aria-label="Live screen">
      <div className="ffp-sidehead">
        <MonitorPlay size={16} aria-hidden="true" />
        <h2>Your screen</h2>
        {live && !error && <span className="ffp-live">Live</span>}
        <span className="ffp-push" />
        <button type="button" className="ffp-link" onClick={onHide}>
          Hide
        </button>
      </div>
      {error ? (
        <p className="ffp-empty">{error}</p>
      ) : shot ? (
        <img src={shot.image} width={shot.w} height={shot.h} alt="Live picture of your screen" />
      ) : (
        <div className="ffp-noshot">
          <Loader2 size={20} className="spin" /> Getting the picture…
        </div>
      )}
      <p className="ffp-hint">This picture stays on your PC.</p>
    </section>
  )
}

export function Queue({ queue, setQueue, autoNext, setAutoNext, paused, running, canStart, runItem }) {
  const moveUp = (i) =>
    setQueue((q) => {
      if (i < 1) return q
      const next = [...q]
      ;[next[i - 1], next[i]] = [next[i], next[i - 1]]
      return next
    })
  return (
    <section className="ffp-card" aria-label="Up next">
      <div className="ffp-sidehead">
        <h2>Up next</h2>
        {queue.length > 0 && <span className="ffp-count">{queue.length}</span>}
        <span className="ffp-push" />
        {queue.length > 0 && (
          <button type="button" className="ffp-link" onClick={() => setQueue([])}>
            Clear
          </button>
        )}
      </div>
      {queue.length === 0 ? (
        <p className="ffp-empty">
          Add several tasks with the <ListPlus size={13} aria-label="queue" /> button, or say “next, open Paint” while
          one runs. Freefall does them one after another.
        </p>
      ) : (
        <ol className="ffp-queue">
          {queue.map((q, i) => (
            <li key={q.id}>
              <span className="ffp-qn">{i + 1}</span>
              <span className="ffp-qtext">
                {q.text}
                <small>{q.live ? 'Drive' : 'Dry-run'}</small>
              </span>
              {i > 0 && (
                <button type="button" onClick={() => moveUp(i)} aria-label={`Move up: ${q.text}`} title="Move up">
                  <ArrowUp size={14} />
                </button>
              )}
              <button
                type="button"
                onClick={() => runItem(q)}
                disabled={!canStart}
                aria-label={`Run now: ${q.text}`}
                title="Run now"
              >
                <Play size={14} />
              </button>
              <button
                type="button"
                onClick={() => setQueue((all) => all.filter((x) => x.id !== q.id))}
                aria-label={`Remove: ${q.text}`}
                title="Remove"
              >
                <X size={14} />
              </button>
            </li>
          ))}
        </ol>
      )}
      {queue.length > 0 && (
        <div className="ffp-qfoot">
          <label className="ffp-toggle">
            <input type="checkbox" checked={autoNext} onChange={(e) => setAutoNext(e.target.checked)} />
            Run one after another
          </label>
          {!running && (
            <button type="button" className="ffp-btn" onClick={() => runItem(queue[0])} disabled={!canStart}>
              <Play size={13} /> {paused ? 'Resume queue' : 'Run queue'}
            </button>
          )}
        </div>
      )}
      {paused && queue.length > 0 && <p className="ffp-hint">Paused because you stopped the last task.</p>}
    </section>
  )
}

// ALTRON's task board for a multi-task request: every task in the order you gave it, its state, what it waited for,
// its priority and how far its result was checked. Also the "did you say …?" card for unclear speech.
import { Ban, Check, CircleAlert, Clock, Link2, Loader2, Mic, X } from 'lucide-react'
import { TASK_STATE, taskSummary } from './logic'

const ICON = { done: Check, failed: X, blocked: Ban, running: Loader2, pending: Clock }

export function TaskBoard({ tasks, summary }) {
  if (!tasks?.length) return null
  return (
    <section className="al-tasks" aria-label="Task board">
      <header>
        <b>Task board</b>
        <span>{taskSummary(summary)}</span>
      </header>
      <ol>
        {tasks.map((t) => {
          const Icon = ICON[t.status] || CircleAlert
          return (
            <li key={t.id || t.n} className={`al-task s-${t.status}`}>
              <i className="al-task-icon" aria-hidden="true">
                <Icon size={14} />
              </i>
              <div>
                <p className="al-task-head">
                  <code>{t.id || `T${t.n}`}</code>
                  <b>{t.text}</b>
                  <span className={`al-task-state s-${t.status}`}>{TASK_STATE[t.status] || t.status}</span>
                  {t.priority === 'high' && <span className="al-task-prio">High priority</span>}
                </p>
                {t.depends_on?.length ? (
                  <p className="al-task-dep">
                    <Link2 size={12} /> After {t.depends_on.join(', ')}
                    {t.status === 'blocked' ? ' — did not run' : ''}
                  </p>
                ) : null}
                {t.reply && <p className="al-task-reply">{t.reply}</p>}
                {t.verify && <p className="al-task-verify">{t.verify}</p>}
              </div>
              {t.ms >= 100 && <small>{(t.ms / 1000).toFixed(1)} s</small>}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/** Speech the recogniser wasn't sure about: confirm, fix or drop it instead of acting on a guess. */
export function HeardCheck({ heard, onYes, onEdit, onCancel }) {
  if (!heard) return null
  return (
    <div className="al-heard" role="alertdialog" aria-label="Confirm what you said">
      <Mic size={15} />
      <div>
        <b>I may have misheard. Did you say:</b>
        <q>{heard.text}</q>
        <small>Speech confidence {Math.round(heard.conf * 100)}%</small>
      </div>
      <div className="al-heard-btns">
        <button className="al-primary" onClick={onYes}>
          <Check size={14} /> Yes, do it
        </button>
        <button onClick={onEdit}>Let me correct it</button>
        <button onClick={onCancel} aria-label="Ignore it">
          <X size={14} />
        </button>
      </div>
    </div>
  )
}

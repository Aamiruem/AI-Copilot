// The multi-task board in the JARVIS console and Command Center: every task in the order you gave it, its live
// state, which earlier task it waited for, and how far its result was checked.
import { Ban, CheckCircle2, Clock, Link2, Loader2, ShieldAlert, XCircle } from 'lucide-react'

export const TASK_STATES = {
  pending: ['Pending', Clock],
  planning: ['Planning', Loader2],
  running: ['Running', Loader2],
  verifying: ['Verifying', Loader2],
  done: ['Completed', CheckCircle2],
  failed: ['Failed', XCircle],
  blocked: ['Blocked', Ban],
  waiting_approval: ['Needs approval', ShieldAlert],
}

export function TaskList({ tasks }) {
  return (
    <ol className="jv-hud-tasks">
      {tasks.map((t) => {
        const [label, Icon] = TASK_STATES[t.status] || [t.status, Clock]
        return (
          <li key={t.id || t.n} className={t.status}>
            <Icon size={14} aria-hidden="true" />
            <div>
              <b>
                {t.id && <code>{t.id}</code>} {t.text} <em className={`st ${t.status}`}>{label}</em>
                {t.priority === 'high' && <em className="st prio">High priority</em>}
              </b>
              {t.depends_on?.length > 0 && (
                <span className="dep">
                  <Link2 size={11} /> after {t.depends_on.join(', ')}
                </span>
              )}
              <span>{t.reply}</span>
              {t.verify && <span className="verify">{t.verify}</span>}
            </div>
            <small>
              {t.engine === 'builtin' ? 'instant' : t.engine}
              {t.ms ? ` · ${t.ms} ms` : ''}
            </small>
          </li>
        )
      })}
    </ol>
  )
}

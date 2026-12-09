// Tasks, follow-ups and callbacks. "automation" tasks come from the CRM worker (no reply from a lead, scheduled
// lead follow-ups); each is created once.
import { Check, Plus, RotateCcw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Chip, Empty, PRIORITY_TONE, when } from './shared'

const SCOPES = [
  ['open', 'Open'],
  ['overdue', 'Overdue'],
  ['today', 'Due in 24 h'],
  ['upcoming', 'Upcoming'],
  ['done', 'Done'],
]

export function Tasks() {
  const [scope, setScope] = useState('open')
  const [rows, setRows] = useState(null)
  const [form, setForm] = useState(null)

  const load = useCallback(
    () =>
      api(`/api/crm/tasks?scope=${scope}`)
        .then(setRows)
        .catch((e) => toast.err(e.message)),
    [scope],
  )
  useEffect(() => {
    void load()
  }, [load])

  const patch = async (id, json) => {
    try {
      await api(`/api/crm/tasks/${id}`, { method: 'PATCH', json })
      void load()
    } catch (e) {
      toast.err(e.message)
    }
  }
  const create = async (e) => {
    e.preventDefault()
    try {
      await api('/api/crm/tasks', {
        method: 'POST',
        json: { ...form, due_at: form.due_at ? new Date(form.due_at).toISOString() : null },
      })
      setForm(null)
      void load()
    } catch (err) {
      toast.err(err.message)
    }
  }

  return (
    <div className="crm-stack">
      <div className="crm-toolbar">
        <div className="crm-filters" role="group" aria-label="Task filter">
          {SCOPES.map(([id, label]) => (
            <button
              key={id}
              className={`crm-pill${scope === id ? ' active' : ''}`}
              aria-pressed={scope === id}
              onClick={() => setScope(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          className="btn sm primary"
          onClick={() => setForm(form ? null : { title: '', kind: 'task', due_at: '', priority: 'medium' })}
        >
          <Plus size={14} aria-hidden="true" /> New task
        </button>
      </div>
      {form && (
        <form className="crm-card crm-form" onSubmit={(e) => void create(e)} aria-label="New task">
          <label>
            Title
            <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </label>
          <label>
            Type
            <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
              <option value="task">Task</option>
              <option value="follow_up">Follow-up</option>
              <option value="callback">Callback</option>
              <option value="meeting">Meeting</option>
            </select>
          </label>
          <label>
            Due
            <input
              type="datetime-local"
              value={form.due_at}
              onChange={(e) => setForm({ ...form, due_at: e.target.value })}
            />
          </label>
          <label>
            Priority
            <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
              {['critical', 'high', 'medium', 'low'].map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <div className="crm-row">
            <button className="btn sm primary" disabled={!form.title.trim()}>
              Add task
            </button>
            <button type="button" className="btn sm ghost" onClick={() => setForm(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {rows === null && <p className="crm-empty">Loading tasks…</p>}
      {rows?.length === 0 && <Empty>Nothing here.</Empty>}
      <ul className="crm-list">
        {rows?.map((t) => (
          <li key={t.id}>
            <div>
              <strong className={t.status === 'done' ? 'crm-done' : ''}>{t.title}</strong>
              <div className="crm-row">
                <Chip tone="violet">{t.kind.replace('_', ' ')}</Chip>
                <Chip tone={PRIORITY_TONE[t.priority]}>{t.priority}</Chip>
                {t.overdue && <Chip tone="red">overdue</Chip>}
                {t.origin !== 'manual' && <Chip>{t.origin}</Chip>}
                {t.due_at && <span className="crm-sub">due {when(t.due_at)}</span>}
                {t.customer && <span className="crm-sub">{t.customer.name}</span>}
                {t.assignee && <span className="crm-sub">· {t.assignee}</span>}
              </div>
              {t.notes && <p className="crm-sub">{t.notes}</p>}
            </div>
            {t.status === 'open' ? (
              <button
                className="btn sm"
                aria-label={`Mark "${t.title}" done`}
                onClick={() => void patch(t.id, { status: 'done' })}
              >
                <Check size={14} aria-hidden="true" /> Done
              </button>
            ) : (
              <button
                className="btn sm ghost"
                aria-label={`Reopen "${t.title}"`}
                onClick={() => void patch(t.id, { status: 'open' })}
              >
                <RotateCcw size={14} aria-hidden="true" /> Reopen
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

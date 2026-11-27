import { CalendarClock, Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { timeAgo } from '../lib/agents'
export function Tasks() {
  const [tasks, setTasks] = useState([])
  const [title, setTitle] = useState('')
  const [due, setDue] = useState('')
  const [priority, setPriority] = useState('normal')
  const [error, setError] = useState('')
  const load = useCallback(() => {
    api('/api/tasks')
      .then(setTasks)
      .catch((e) => setError(e.message))
  }, [])
  useEffect(load, [load])
  async function add(e) {
    e.preventDefault()
    if (!title.trim()) return
    try {
      await api('/api/tasks', { method: 'POST', json: { title, due, priority } })
      setTitle('')
      setDue('')
      setPriority('normal')
      load()
    } catch (err) {
      setError(err.message)
    }
  }
  async function toggle(t) {
    await api(`/api/tasks/${t.id}`, { method: 'PATCH', json: { status: t.status === 'done' ? 'open' : 'done' } }).catch(
      (e) => setError(e.message),
    )
    load()
  }
  async function remove(id) {
    await api(`/api/tasks/${id}`, { method: 'DELETE' }).catch((e) => setError(e.message))
    load()
  }
  const open = tasks.filter((t) => t.status === 'open')
  const done = tasks.filter((t) => t.status === 'done')
  return (
    <div className="page narrow">
      <header className="page-head">
        <div>
          <div className="eyebrow">Scheduling agent</div>
          <h1>Tasks & reminders</h1>
          <p className="sub">Add tasks yourself or ask the copilot — e.g. “remind me to send the invoice on Friday”.</p>
        </div>
      </header>
      {error && <div className="alert">{error}</div>}

      <form className="panel task-form" onSubmit={add}>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="New task…"
          aria-label="Task title"
        />
        <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due" />
        <select value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Priority">
          <option value="low">Low</option>
          <option value="normal">Normal</option>
          <option value="high">High</option>
        </select>
        <button className="btn primary" disabled={!title.trim()}>
          <Plus size={15} /> Add
        </button>
      </form>

      {[
        ['Open', open],
        ['Completed', done],
      ].map(([label, list]) => (
        <section key={label} className="task-section">
          <h4 className="trace-h">
            {label} <em>{list.length}</em>
          </h4>
          {list.length === 0 && <p className="muted small">Nothing here.</p>}
          {list.map((t) => (
            <div key={t.id} className={`panel task ${t.status}`}>
              <input
                type="checkbox"
                checked={t.status === 'done'}
                onChange={() => void toggle(t)}
                aria-label={`Complete ${t.title}`}
              />
              <div className="task-body">
                <b>{t.title}</b>
                <small className="muted">
                  <span className={`prio ${t.priority}`}>{t.priority}</span>
                  {t.due && (
                    <>
                      {' '}
                      · <CalendarClock size={11} />{' '}
                      {new Date(t.due).toString() !== 'Invalid Date' ? new Date(t.due).toLocaleString() : t.due}
                    </>
                  )}{' '}
                  · by {t.created_by} · {timeAgo(t.created_at)}
                </small>
                {t.notes && <p className="muted small">{t.notes}</p>}
              </div>
              <button className="icon-btn" aria-label="Delete task" onClick={() => void remove(t.id)}>
                <Trash2 size={15} />
              </button>
            </div>
          ))}
        </section>
      ))}
    </div>
  )
}

// Productivity: today's tasks (add, edit, complete, delete), a month calendar of real due dates and scheduled
// runs, reminders, notes, recent conversations and projects, saved documents, automations and weekly stats.
import {
  BarChart3,
  Bell,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  FolderOpen,
  ListChecks,
  MessageSquare,
  Pencil,
  Pin,
  PinOff,
  Plus,
  StickyNote,
  Trash2,
  Workflow,
} from 'lucide-react'
import { forwardRef, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Card, Empty, ErrorNote, Modal, Pill, Skeleton, ago, bytes, useLoad } from './kit'

const dayKey = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** A task's due string ("2026-12-04" or "2026-12-04T10:00") as a local Date, or null. */
function dueDate(due) {
  if (!due) return null
  const d = new Date(due.length <= 10 ? `${due}T23:59` : due)
  return Number.isNaN(d.getTime()) ? null : d
}
const dueText = (due) => {
  const d = dueDate(due)
  if (!d) return due || ''
  const hasTime = due.length > 10
  return d.toLocaleString(
    [],
    hasTime
      ? { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
      : { weekday: 'short', day: 'numeric', month: 'short' },
  )
}

export const HomeProductivity = forwardRef(function HomeProductivity(
  { go, confirm, summary, reloadSummary, openConversation },
  ref,
) {
  const [tasks, reloadTasks, taskErr] = useLoad('/api/tasks')
  const [notes, reloadNotes, noteErr] = useLoad('/api/notes')
  const [editing, setEditing] = useState(null) // task being added/edited: {} for new
  const [noteDraft, setNoteDraft] = useState('')
  const [noteEdit, setNoteEdit] = useState(null)
  const [showDone, setShowDone] = useState(false)
  const [month, setMonth] = useState(() => {
    const d = new Date()
    return new Date(d.getFullYear(), d.getMonth(), 1)
  })
  const [picked, setPicked] = useState(() => dayKey(new Date()))
  const noteInput = useRef(null)
  useImperativeHandle(ref, () => ({
    addTask: () => setEditing({ due: '' }),
    newNote: () => {
      noteInput.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      noteInput.current?.focus()
    },
  }))

  const act = async (fn, ok) => {
    try {
      await fn()
      if (ok) toast.ok(ok)
      void reloadTasks()
      void reloadSummary?.()
    } catch (e) {
      toast.err(e)
    }
  }
  const saveTask = (t) =>
    act(
      async () => {
        const body = { title: t.title.trim(), notes: t.notes || '', due: t.due || '', priority: t.priority || 'normal' }
        if (t.id) await api(`/api/tasks/${t.id}`, { method: 'PATCH', json: body })
        else await api('/api/tasks', { method: 'POST', json: body })
        setEditing(null)
      },
      t.id ? 'Task updated' : 'Task added',
    )
  const toggleTask = (t) =>
    act(() => api(`/api/tasks/${t.id}`, { method: 'PATCH', json: { status: t.status === 'done' ? 'open' : 'done' } }))
  const deleteTask = async (t) => {
    const ok = await confirm({
      title: 'Delete this task?',
      danger: true,
      confirm: 'Delete',
      body: <p>“{t.title}” will be removed.</p>,
    })
    if (ok) await act(() => api(`/api/tasks/${t.id}`, { method: 'DELETE' }), 'Task deleted')
  }
  const noteAct = async (fn, ok) => {
    try {
      await fn()
      if (ok) toast.ok(ok)
      void reloadNotes()
    } catch (e) {
      toast.err(e)
    }
  }

  const today = dayKey(new Date())
  const now = Date.now()
  const open = (tasks || []).filter((t) => t.status !== 'done')
  const done = (tasks || []).filter((t) => t.status === 'done')
  const todays = open.filter((t) => !t.due || dayKey(dueDate(t.due) || new Date(0)) <= today)
  const later = open.filter((t) => t.due && dayKey(dueDate(t.due) || new Date(0)) > today)
  const overdue = open.filter((t) => dueDate(t.due) && dueDate(t.due).getTime() < now)
  const upcoming = open
    .filter((t) => dueDate(t.due) && dueDate(t.due).getTime() >= now && dueDate(t.due).getTime() < now + 7 * 864e5)
    .sort((a, b) => dueDate(a.due) - dueDate(b.due))

  // calendar: real task due dates and scheduled automation runs
  const events = useMemo(() => {
    const map = {}
    const add = (k, e) => (map[k] = [...(map[k] || []), e])
    for (const t of tasks || []) {
      const d = dueDate(t.due)
      if (d) add(dayKey(d), { kind: 'task', label: t.title, done: t.status === 'done', id: t.id })
    }
    for (const w of summary?.automations || []) {
      if (w.enabled && w.next_run_at) add(dayKey(new Date(w.next_run_at)), { kind: 'run', label: w.name, id: w.id })
    }
    return map
  }, [tasks, summary])
  const cells = useMemo(() => {
    const start = new Date(month)
    start.setDate(1 - ((month.getDay() + 6) % 7)) // weeks start Monday
    return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i))
  }, [month])
  const stats = summary?.stats

  const taskRow = (t) => (
    <li key={t.id} className={`jh-task ${t.status === 'done' ? 'done' : ''} p-${t.priority}`}>
      <button
        className="jh-check"
        onClick={() => toggleTask(t)}
        aria-pressed={t.status === 'done'}
        aria-label={t.status === 'done' ? `Mark “${t.title}” as not done` : `Complete “${t.title}”`}
      >
        {t.status === 'done' && <Check size={13} />}
      </button>
      <div>
        <span>{t.title}</span>
        <small className="jh-muted">
          {[
            t.due &&
              (dueDate(t.due)?.getTime() < now && t.status !== 'done' ? `Overdue · ${dueText(t.due)}` : dueText(t.due)),
            t.priority !== 'normal' && `${t.priority} priority`,
            t.created_by !== 'user' && `added by ${t.created_by}`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </small>
      </div>
      <button className="jh-icon-btn" aria-label={`Edit “${t.title}”`} onClick={() => setEditing(t)}>
        <Pencil size={14} />
      </button>
      <button className="jh-icon-btn" aria-label={`Delete “${t.title}”`} onClick={() => deleteTask(t)}>
        <Trash2 size={14} />
      </button>
    </li>
  )

  return (
    <Card
      id="jh-productivity"
      title="Productivity"
      icon={ListChecks}
      sub="Your tasks, calendar, notes and recent work"
      actions={
        <button className="jh-btn primary sm" onClick={() => setEditing({ due: '' })}>
          <Plus size={14} aria-hidden="true" /> Add task
        </button>
      }
    >
      <div className="jh-prod-grid">
        <section className="jh-panel" aria-labelledby="jh-tasks-h">
          <h3 id="jh-tasks-h">
            <ListChecks size={15} aria-hidden="true" /> Today&apos;s tasks
          </h3>
          <ErrorNote error={taskErr} onRetry={reloadTasks} />
          {!tasks && !taskErr ? (
            <Skeleton rows={3} />
          ) : todays.length === 0 ? (
            <Empty
              title="Nothing due today"
              action={
                <button className="jh-btn sm" onClick={() => setEditing({ due: today })}>
                  Add a task for today
                </button>
              }
            />
          ) : (
            <ul className="jh-tasks">{todays.map(taskRow)}</ul>
          )}
          {later.length > 0 && (
            <>
              <h4>Later</h4>
              <ul className="jh-tasks">{later.slice(0, 5).map(taskRow)}</ul>
            </>
          )}
          {done.length > 0 && (
            <button className="jh-link" onClick={() => setShowDone((s) => !s)} aria-expanded={showDone}>
              {showDone ? 'Hide' : 'Show'} {done.length} completed
            </button>
          )}
          {showDone && <ul className="jh-tasks">{done.slice(0, 10).map(taskRow)}</ul>}
        </section>

        <section className="jh-panel" aria-labelledby="jh-cal-h">
          <div className="jh-cal-head">
            <h3 id="jh-cal-h">
              <CalendarDays size={15} aria-hidden="true" />{' '}
              {month.toLocaleDateString([], { month: 'long', year: 'numeric' })}
            </h3>
            <div className="jh-row">
              <button
                className="jh-icon-btn"
                aria-label="Previous month"
                onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
              >
                <ChevronLeft size={16} />
              </button>
              <button
                className="jh-btn sm ghost"
                onClick={() => {
                  const d = new Date()
                  setMonth(new Date(d.getFullYear(), d.getMonth(), 1))
                  setPicked(today)
                }}
              >
                Today
              </button>
              <button
                className="jh-icon-btn"
                aria-label="Next month"
                onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
          <div className="jh-cal" role="grid" aria-label="Calendar">
            {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => (
              <span key={d} className="jh-cal-dow" role="columnheader">
                {d}
              </span>
            ))}
            {cells.map((d) => {
              const k = dayKey(d)
              const ev = events[k] || []
              return (
                <button
                  key={k}
                  role="gridcell"
                  className={`jh-cal-day ${d.getMonth() !== month.getMonth() ? 'out' : ''} ${k === today ? 'today' : ''} ${k === picked ? 'on' : ''}`}
                  aria-selected={k === picked}
                  aria-label={`${d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}${ev.length ? `, ${ev.length} item${ev.length > 1 ? 's' : ''}` : ''}`}
                  onClick={() => setPicked(k)}
                >
                  {d.getDate()}
                  {ev.length > 0 && (
                    <i aria-hidden="true">
                      {ev.slice(0, 3).map((e, i) => (
                        <b key={i} className={e.kind} />
                      ))}
                    </i>
                  )}
                </button>
              )
            })}
          </div>
          <div className="jh-cal-day-list">
            <b>
              {new Date(`${picked}T12:00`).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}
            </b>
            {(events[picked] || []).length === 0 ? (
              <p className="jh-muted">Nothing scheduled.</p>
            ) : (
              <ul className="jh-mini">
                {events[picked].map((e) => (
                  <li key={`${e.kind}-${e.id}`}>
                    <span className={e.done ? 'jh-strike' : ''}>{e.label}</span>
                    <small className="jh-muted">
                      {e.kind === 'task' ? (e.done ? 'task · done' : 'task') : 'scheduled run'}
                    </small>
                  </li>
                ))}
              </ul>
            )}
            <button className="jh-btn sm" onClick={() => setEditing({ due: picked })}>
              <Plus size={13} aria-hidden="true" /> Task on this day
            </button>
          </div>
        </section>

        <section className="jh-panel" aria-labelledby="jh-rem-h">
          <h3 id="jh-rem-h">
            <Bell size={15} aria-hidden="true" /> Reminders
          </h3>
          {!tasks ? (
            <Skeleton rows={2} />
          ) : overdue.length + upcoming.length === 0 ? (
            <p className="jh-muted">
              No reminders in the next 7 days. Add a due date to a task, or tell the command center “remind me to …
              tomorrow at 9am”.
            </p>
          ) : (
            <ul className="jh-mini">
              {overdue.map((t) => (
                <li key={t.id}>
                  <span>{t.title}</span>
                  <Pill tone="bad">Overdue · {dueText(t.due)}</Pill>
                </li>
              ))}
              {upcoming.map((t) => (
                <li key={t.id}>
                  <span>{t.title}</span>
                  <Pill tone="info">{dueText(t.due)}</Pill>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="jh-panel" aria-labelledby="jh-notes-h">
          <h3 id="jh-notes-h">
            <StickyNote size={15} aria-hidden="true" /> Notes
          </h3>
          <form
            className="jh-inline"
            onSubmit={(e) => {
              e.preventDefault()
              const text = noteDraft.trim()
              if (!text) return
              void noteAct(async () => {
                await api('/api/notes', { method: 'POST', json: { text } })
                setNoteDraft('')
              }, 'Note saved')
            }}
          >
            <textarea
              ref={noteInput}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder="Write a quick note…"
              aria-label="New note"
              rows={2}
              maxLength={10000}
            />
            <button className="jh-btn sm primary" disabled={!noteDraft.trim()}>
              Save
            </button>
          </form>
          <ErrorNote error={noteErr} onRetry={reloadNotes} />
          {notes?.length === 0 && <p className="jh-muted">No notes yet.</p>}
          <ul className="jh-note-list">
            {(notes || []).slice(0, 8).map((n) => (
              <li key={n.id} className={n.pinned ? 'pinned' : ''}>
                {noteEdit?.id === n.id ? (
                  <form
                    className="jh-inline"
                    onSubmit={(e) => {
                      e.preventDefault()
                      void noteAct(async () => {
                        await api(`/api/notes/${n.id}`, { method: 'PATCH', json: { text: noteEdit.text } })
                        setNoteEdit(null)
                      }, 'Note updated')
                    }}
                  >
                    <textarea
                      value={noteEdit.text}
                      onChange={(e) => setNoteEdit({ ...noteEdit, text: e.target.value })}
                      aria-label="Edit note"
                      rows={3}
                      autoFocus
                    />
                    <div className="jh-row">
                      <button className="jh-btn sm primary" disabled={!noteEdit.text.trim()}>
                        Save
                      </button>
                      <button type="button" className="jh-btn sm" onClick={() => setNoteEdit(null)}>
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <p>{n.text}</p>
                    <div className="jh-note-foot">
                      <small className="jh-muted">{ago(n.updated_at)}</small>
                      <button
                        className="jh-icon-btn"
                        aria-label={n.pinned ? 'Unpin note' : 'Pin note'}
                        onClick={() =>
                          noteAct(() => api(`/api/notes/${n.id}`, { method: 'PATCH', json: { pinned: !n.pinned } }))
                        }
                      >
                        {n.pinned ? <PinOff size={13} /> : <Pin size={13} />}
                      </button>
                      <button
                        className="jh-icon-btn"
                        aria-label="Edit note"
                        onClick={() => setNoteEdit({ id: n.id, text: n.text })}
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        className="jh-icon-btn"
                        aria-label="Delete note"
                        onClick={async () => {
                          const ok = await confirm({
                            title: 'Delete this note?',
                            danger: true,
                            confirm: 'Delete',
                            body: <p>{n.text.slice(0, 160)}</p>,
                          })
                          if (ok) await noteAct(() => api(`/api/notes/${n.id}`, { method: 'DELETE' }), 'Note deleted')
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>

        <section className="jh-panel" aria-labelledby="jh-convs-h">
          <h3 id="jh-convs-h">
            <MessageSquare size={15} aria-hidden="true" /> Recent conversations
          </h3>
          {!summary ? (
            <Skeleton rows={3} />
          ) : summary.conversations.length === 0 ? (
            <p className="jh-muted">No conversations yet.</p>
          ) : (
            <ul className="jh-mini">
              {summary.conversations.slice(0, 6).map((c) => (
                <li key={c.id}>
                  <button className="jh-link" onClick={() => openConversation(c.id)}>
                    {c.title || 'Untitled'}
                  </button>
                  <small className="jh-muted">{ago(c.updated_at)}</small>
                </li>
              ))}
            </ul>
          )}
          <h3>
            <FolderOpen size={15} aria-hidden="true" /> Projects
          </h3>
          {summary?.projects?.length ? (
            <ul className="jh-mini">
              {summary.projects.slice(0, 5).map((p) => (
                <li key={p.name}>
                  <button className="jh-link" onClick={() => go('workspace')}>
                    {p.name}
                  </button>
                  <small className="jh-muted">
                    {p.count} chat{p.count === 1 ? '' : 's'} · {ago(p.updated_at)}
                  </small>
                </li>
              ))}
            </ul>
          ) : (
            <p className="jh-muted">No projects yet — group chats into a project from AI Chat.</p>
          )}
        </section>

        <section className="jh-panel" aria-labelledby="jh-docs-h">
          <h3 id="jh-docs-h">
            <FileText size={15} aria-hidden="true" /> Saved documents
          </h3>
          {!summary ? (
            <Skeleton rows={3} />
          ) : summary.documents.length === 0 ? (
            <p className="jh-muted">No documents in your knowledge base yet.</p>
          ) : (
            <ul className="jh-mini">
              {summary.documents.slice(0, 5).map((d) => (
                <li key={d.id}>
                  <button className="jh-link" onClick={() => go('knowledge')}>
                    {d.title || d.filename}
                  </button>
                  <small className="jh-muted">
                    {[d.size_bytes ? bytes(d.size_bytes) : '', `${d.chunks} parts`, ago(d.created_at)]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </li>
              ))}
            </ul>
          )}
          <h3>
            <Workflow size={15} aria-hidden="true" /> Scheduled automations
          </h3>
          {summary?.automations?.length ? (
            <ul className="jh-mini">
              {summary.automations.slice(0, 5).map((w) => (
                <li key={w.id}>
                  <span>{w.name}</span>
                  <Pill tone={w.enabled ? 'ok' : 'off'}>
                    {w.enabled ? (w.next_run_at ? `Next ${ago(w.next_run_at)}` : w.trigger) : 'Paused'}
                  </Pill>
                </li>
              ))}
            </ul>
          ) : (
            <p className="jh-muted">
              No scheduled automations.{' '}
              <button className="jh-link" onClick={() => go('jobs')}>
                Create one
              </button>
            </p>
          )}
        </section>

        <section className="jh-panel jh-stats-panel" aria-labelledby="jh-stats-h">
          <h3 id="jh-stats-h">
            <BarChart3 size={15} aria-hidden="true" /> Your last 7 days
          </h3>
          {!stats ? (
            <Skeleton rows={2} />
          ) : (
            <dl className="jh-kpis">
              <div>
                <dt>Conversations</dt>
                <dd>{stats.conversations_week}</dd>
              </div>
              <div>
                <dt>Messages</dt>
                <dd>{stats.messages_week}</dd>
              </div>
              <div>
                <dt>Agent runs</dt>
                <dd>{stats.runs_week}</dd>
              </div>
              <div>
                <dt>Tasks completed</dt>
                <dd>{stats.jobs_completed_week}</dd>
              </div>
              <div>
                <dt>Tasks added</dt>
                <dd>{stats.tasks_created_week}</dd>
              </div>
              <div>
                <dt>Tokens used</dt>
                <dd>{stats.tokens_week.toLocaleString()}</dd>
              </div>
            </dl>
          )}
        </section>
      </div>
      {editing && <TaskModal task={editing} onClose={() => setEditing(null)} onSave={saveTask} />}
    </Card>
  )
})

function TaskModal({ task, onClose, onSave }) {
  const [t, setT] = useState({ title: '', notes: '', priority: 'normal', ...task })
  const [busy, setBusy] = useState(false)
  const date = (t.due || '').slice(0, 10)
  const time = (t.due || '').length > 10 ? t.due.slice(11, 16) : ''
  const setDue = (d, tm) => setT({ ...t, due: d ? (tm ? `${d}T${tm}` : d) : '' })
  const submit = async (e) => {
    e.preventDefault()
    if (!t.title.trim()) return
    setBusy(true)
    await onSave(t)
    setBusy(false)
  }
  return (
    <Modal title={t.id ? 'Edit task' : 'New task'} icon={ListChecks} onClose={onClose} size="sm">
      <form className="jh-form" onSubmit={submit}>
        <label className="jh-field">
          <span>Title</span>
          <input
            value={t.title}
            onChange={(e) => setT({ ...t, title: e.target.value })}
            maxLength={300}
            required
            autoFocus
          />
        </label>
        <div className="jh-row">
          <label className="jh-field">
            <span>Due date</span>
            <input type="date" value={date} onChange={(e) => setDue(e.target.value, time)} />
          </label>
          <label className="jh-field">
            <span>Time</span>
            <input type="time" value={time} disabled={!date} onChange={(e) => setDue(date, e.target.value)} />
          </label>
          <label className="jh-field">
            <span>Priority</span>
            <select value={t.priority} onChange={(e) => setT({ ...t, priority: e.target.value })}>
              <option value="low">Low</option>
              <option value="normal">Normal</option>
              <option value="high">High</option>
            </select>
          </label>
        </div>
        <label className="jh-field">
          <span>Notes</span>
          <textarea
            value={t.notes || ''}
            onChange={(e) => setT({ ...t, notes: e.target.value })}
            rows={3}
            maxLength={4000}
          />
        </label>
        <div className="jh-row end">
          <button type="button" className="jh-btn" onClick={onClose}>
            Cancel
          </button>
          <button className="jh-btn primary" disabled={!t.title.trim() || busy}>
            {t.id ? 'Save changes' : 'Add task'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

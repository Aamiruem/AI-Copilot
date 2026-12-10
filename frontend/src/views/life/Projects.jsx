// Projects: software and personal projects with progress, the next step, a repository link and a due date.
import { ExternalLink, FolderGit2, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { AREAS, Bar, Empty, label, Section, save, shortDay, useLife } from './shared'

const STATUSES = ['idea', 'active', 'paused', 'done']
const BLANK = { name: '', area: 'work', status: 'active', progress: 0, repo: '', next_step: '', due: '' }

export function Projects({ version, refresh }) {
  const { data, error, reload } = useLife('/api/life/projects', version)
  const [form, setForm] = useState(BLANK)
  const [filter, setFilter] = useState('open')
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const done = () => {
    reload()
    refresh()
  }
  const add = async (e) => {
    e.preventDefault()
    const body = { ...form, progress: Number(form.progress) || 0 }
    if (!body.due) delete body.due
    if (await save('projects', body, { ok: 'Project added.', done })) setForm(BLANK)
  }
  const patch = (p, body) => save('projects', body, { id: p.id, done })
  const remove = (p) =>
    window.confirm(`Delete the project “${p.name}”?`) && save('projects', null, { id: p.id, method: 'DELETE', done })

  if (error) return <p className="lf-note warn">{error}</p>
  const rows = (data || []).filter((p) =>
    filter === 'open' ? p.status !== 'done' : filter === 'all' || p.status === filter,
  )
  const active = (data || []).filter((p) => p.status === 'active')
  const avg = active.length ? Math.round(active.reduce((s, p) => s + p.progress, 0) / active.length) : 0
  return (
    <div className="lfx-page">
      <section className="lfx-kpis" aria-label="Projects at a glance">
        <div>
          <b>{active.length}</b>
          <span>Active</span>
        </div>
        <div>
          <b>{avg}%</b>
          <span>Average progress</span>
        </div>
        <div>
          <b>{(data || []).filter((p) => p.status === 'done').length}</b>
          <span>Finished</span>
        </div>
        <div>
          <b>
            {
              (data || []).filter((p) => p.status !== 'done' && p.due && p.due < new Date().toISOString().slice(0, 10))
                .length
            }
          </b>
          <span>Overdue</span>
        </div>
      </section>

      <Section
        title="Projects"
        icon={FolderGit2}
        action={
          <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter projects">
            <option value="open">Not finished</option>
            <option value="all">All</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {label(s)}
              </option>
            ))}
          </select>
        }
      >
        {!data ? (
          <Empty>Loading…</Empty>
        ) : rows.length === 0 ? (
          <Empty>No projects here yet. Add one below — the Project tracker automation watches them for you.</Empty>
        ) : (
          <ul className="lfx-projects">
            {rows.map((p) => (
              <li key={p.id} className={`st-${p.status}`}>
                <div className="lfx-proj-top">
                  <strong>{p.name}</strong>
                  <span className="lfx-badge muted">{label(p.area)}</span>
                  <select
                    value={p.status}
                    onChange={(e) =>
                      void patch(p, { status: e.target.value, ...(e.target.value === 'done' ? { progress: 100 } : {}) })
                    }
                    aria-label={`Status of ${p.name}`}
                  >
                    {STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {label(s)}
                      </option>
                    ))}
                  </select>
                  <button className="btn sm ghost icon" onClick={() => void remove(p)} aria-label={`Delete ${p.name}`}>
                    <Trash2 size={13} />
                  </button>
                </div>
                <div className="lfx-proj-progress">
                  <Bar pct={p.progress} state={p.progress >= 100 ? 'ok' : ''} />
                  <input
                    key={`${p.id}-${p.progress}`}
                    type="range"
                    min="0"
                    max="100"
                    step="5"
                    defaultValue={p.progress}
                    onMouseUp={(e) => void patch(p, { progress: Number(e.currentTarget.value) })}
                    onKeyUp={(e) => void patch(p, { progress: Number(e.currentTarget.value) })}
                    onTouchEnd={(e) => void patch(p, { progress: Number(e.currentTarget.value) })}
                    aria-label={`Progress of ${p.name}`}
                  />
                  <b>{p.progress}%</b>
                </div>
                <div className="lfx-proj-meta">
                  {p.next_step && <span>Next: {p.next_step}</span>}
                  {p.due && <span>Due {shortDay(p.due)}</span>}
                  {p.repo && (
                    <a href={p.repo} target="_blank" rel="noreferrer noopener">
                      <ExternalLink size={12} aria-hidden="true" /> Repository
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Add a project" icon={Plus}>
        <form className="lfx-form" onSubmit={add}>
          <label>
            Name
            <input value={form.name} onChange={set('name')} required maxLength={160} placeholder="JARVIS Life OS" />
          </label>
          <label>
            Area
            <select value={form.area} onChange={set('area')}>
              {AREAS.map((a) => (
                <option key={a} value={a}>
                  {label(a)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Progress %
            <input type="number" min="0" max="100" value={form.progress} onChange={set('progress')} />
          </label>
          <label>
            Due
            <input type="date" value={form.due} onChange={set('due')} />
          </label>
          <label className="wide">
            Next step
            <input
              value={form.next_step}
              onChange={set('next_step')}
              maxLength={200}
              placeholder="Write the API tests"
            />
          </label>
          <label className="wide">
            Repository link
            <input
              value={form.repo}
              onChange={set('repo')}
              type="url"
              placeholder="https://github.com/…"
              maxLength={300}
            />
          </label>
          <button className="btn primary" disabled={!form.name.trim()}>
            <Plus size={14} aria-hidden="true" /> Add project
          </button>
        </form>
      </Section>
    </div>
  )
}

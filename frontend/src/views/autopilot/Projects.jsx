import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  Copy,
  Download,
  FolderOpen,
  GitBranch,
  LayoutGrid,
  List,
  Loader2,
  Plus,
  Search,
  Trash2,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useConfirm } from '../../components/chat/ChatModal'
import { autopilot, isRunning, timeAgo } from '../../lib/autopilot'
import { toast } from '../../lib/toast'
import { ProjectCover, projectMeta, StackBadge, stackMeta } from './art'
import { Progress, StatusChip } from './common'

const FILTERS = [
  ['all', 'All'],
  ['active', 'Building'],
  ['needs', 'Need attention'],
  ['completed', 'Completed'],
  ['archived', 'Archived'],
]
const NEEDS = ['failed', 'needs_input', 'stopped']
const SORTS = {
  recent: ['Recently updated', (a, b) => (b.updated_at || '').localeCompare(a.updated_at || '')],
  created: ['Newest first', (a, b) => (b.created_at || '').localeCompare(a.created_at || '')],
  name: ['Name A–Z', (a, b) => a.name.localeCompare(b.name)],
  progress: ['Progress', (a, b) => b.progress - a.progress],
}

/** My Projects: every Autopilot project with its cover, status, progress and actions. */
export function Projects({ go }) {
  const [rows, setRows] = useState(null)
  const [filter, setFilter] = useState('all')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState(() => localStorage.getItem('ap.sort') || 'recent')
  const [view, setView] = useState(() => localStorage.getItem('ap.view') || 'grid')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [dialog, confirm] = useConfirm()
  const zipRef = useRef(null)
  const archived = filter === 'archived'

  const load = useCallback(
    () =>
      autopilot
        .projects(archived, q)
        .then((r) => {
          setRows(r)
          setError('')
        })
        .catch((e) => setError(e.message)),
    [archived, q],
  )
  const anyRunning = rows?.some(isRunning)
  useEffect(() => {
    const t0 = setTimeout(load, q ? 250 : 0)
    const t = setInterval(load, anyRunning ? 3000 : 20000)
    return () => {
      clearTimeout(t0)
      clearInterval(t)
    }
  }, [load, anyRunning, q])

  const counts = useMemo(() => {
    if (!rows || archived) return {}
    return {
      all: rows.length,
      active: rows.filter(isRunning).length,
      needs: rows.filter((p) => NEEDS.includes(p.status)).length,
      completed: rows.filter((p) => p.status === 'completed').length,
    }
  }, [rows, archived])

  const shown = useMemo(() => {
    if (!rows) return []
    let list = rows
    if (filter === 'active') list = rows.filter(isRunning)
    else if (filter === 'needs') list = rows.filter((p) => NEEDS.includes(p.status))
    else if (filter === 'completed') list = rows.filter((p) => p.status === 'completed')
    return [...list].sort((SORTS[sort] || SORTS.recent)[1])
  }, [rows, filter, sort])

  const pickSort = (v) => {
    setSort(v)
    localStorage.setItem('ap.sort', v)
  }
  const pickView = (v) => {
    setView(v)
    localStorage.setItem('ap.view', v)
  }

  async function act(p, kind) {
    setBusy(`${p.id}:${kind}`)
    try {
      if (kind === 'duplicate') {
        const d = await autopilot.duplicate(p.id)
        toast.ok(`Created ${d.name}`)
      } else if (kind === 'export') {
        await autopilot.exportZip(p.id, p.name)
      } else if (kind === 'archive') {
        await autopilot.archive(p.id, !p.archived)
        toast.ok(p.archived ? 'Restored from the archive' : 'Archived')
      } else if (kind === 'delete') {
        const ok = await confirm({
          title: `Delete ${p.name}?`,
          body: 'Its files, checkpoints and history are removed for good. Export it first if you may need it.',
          confirmLabel: 'Delete project',
          danger: true,
        })
        if (!ok) return
        await autopilot.remove(p.id)
        toast.ok('Project deleted')
      }
      await load()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }

  async function importZip(file) {
    if (!file) return
    setBusy('import')
    try {
      const p = await autopilot.importZip(file)
      toast.ok(`Imported ${p.name}`)
      go('project', p.id)
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
      if (zipRef.current) zipRef.current.value = ''
    }
  }

  const actions = (p) => (
    <>
      <IconBtn label="Duplicate" icon={Copy} busy={busy === `${p.id}:duplicate`} onClick={() => act(p, 'duplicate')} />
      <IconBtn label="Export ZIP" icon={Download} busy={busy === `${p.id}:export`} onClick={() => act(p, 'export')} />
      <IconBtn
        label={p.archived ? 'Restore' : 'Archive'}
        icon={p.archived ? ArchiveRestore : Archive}
        busy={busy === `${p.id}:archive`}
        onClick={() => act(p, 'archive')}
      />
      <IconBtn label="Delete" icon={Trash2} danger busy={busy === `${p.id}:delete`} onClick={() => act(p, 'delete')} />
    </>
  )

  return (
    <div className="ap">
      {dialog}
      <header className="ap-pagehead ap-pagehead-art">
        <div>
          <div className="ap-eyebrow">
            <FolderOpen size={14} /> Workspace
          </div>
          <h1>My Projects</h1>
          <p className="muted">
            Everything the Autopilot has built for you, with live status.
            {counts.all ? ` ${counts.all} project${counts.all === 1 ? '' : 's'}` : ''}
            {counts.active ? `, ${counts.active} building now` : ''}
            {counts.all ? '.' : ''}
          </p>
        </div>
        <div className="ap-row">
          <button className="btn" onClick={() => zipRef.current?.click()} disabled={busy === 'import'}>
            {busy === 'import' ? <Loader2 size={15} className="ap-spin" /> : <GitBranch size={15} />} Import ZIP
          </button>
          <button className="btn primary" onClick={() => go('autopilot')}>
            <Plus size={15} /> New Project
          </button>
          <input
            ref={zipRef}
            type="file"
            accept=".zip"
            hidden
            aria-label="Project ZIP"
            onChange={(e) => importZip(e.target.files?.[0])}
          />
        </div>
      </header>

      <div className="ap-toolbar">
        <div className="ap-tabs" role="tablist" aria-label="Filter projects">
          {FILTERS.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={filter === id} onClick={() => setFilter(id)}>
              {label}
              {counts[id] > 0 && (
                <span className="ap-count-badge" aria-hidden="true">
                  {counts[id]}
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="ap-row">
          <label className="ap-search">
            <Search size={14} aria-hidden="true" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search projects" aria-label="Search" />
          </label>
          <select className="ap-select" value={sort} onChange={(e) => pickSort(e.target.value)} aria-label="Sort by">
            {Object.entries(SORTS).map(([k, [label]]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
          <div className="ap-seg" role="group" aria-label="Layout">
            <button aria-pressed={view === 'grid'} onClick={() => pickView('grid')} title="Grid" aria-label="Grid">
              <LayoutGrid size={15} />
            </button>
            <button aria-pressed={view === 'list'} onClick={() => pickView('list')} title="List" aria-label="List">
              <List size={15} />
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="ap-alert" role="alert">
          <AlertTriangle size={16} /> {error}
        </div>
      )}

      {!rows ? (
        <div className="ap-grid" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="ap-card ap-skeleton" />
          ))}
        </div>
      ) : !shown.length ? (
        <div className="ap-empty">
          <span className="ap-empty-art" aria-hidden="true">
            <FolderOpen size={30} />
          </span>
          <b>{archived ? 'No archived projects' : q ? 'No projects match your search' : 'No projects here yet'}</b>
          <p>
            {archived
              ? 'Projects you archive are kept here, out of the way.'
              : 'Describe an idea and the Autopilot builds, tests and documents it for you.'}
          </p>
          {!archived && (
            <button className="btn primary" onClick={() => go('autopilot')}>
              <Plus size={15} /> Start a project
            </button>
          )}
        </div>
      ) : view === 'list' ? (
        <div className="ap-list" role="list">
          {shown.map((p) => {
            const Icon = projectMeta(p.name, p.description, p.stack).icon
            const meta = projectMeta(p.name, p.description, p.stack)
            return (
              <div key={p.id} className="ap-list-row" role="listitem">
                <button className="ap-list-main" onClick={() => go('project', p.id)}>
                  <span className="ap-list-ic" style={{ '--h': meta.hue }} aria-hidden="true">
                    <Icon size={18} />
                  </span>
                  <span className="ap-list-name">
                    <b>{p.name}</b>
                    <small>{p.description || p.stack_label || 'No description yet.'}</small>
                  </span>
                  <StatusChip project={p} />
                  <span className="ap-list-prog">
                    <Progress value={p.progress} live={isRunning(p)} label={`${p.name} progress`} />
                    <small>{p.progress}%</small>
                  </span>
                  <small className="ap-list-time">{timeAgo(p.updated_at)}</small>
                </button>
                <div className="ap-list-actions">{actions(p)}</div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="ap-grid">
          {shown.map((p) => {
            const meta = projectMeta(p.name, p.description, p.stack)
            const Icon = meta.icon
            return (
              <article key={p.id} className="ap-card">
                <button className="ap-card-main" onClick={() => go('project', p.id)}>
                  <div className="ap-card-cover">
                    <ProjectCover seed={p.id} name={p.name} description={p.description} stack={p.stack} />
                    <span className="ap-card-type-icon" style={{ '--h': meta.hue }} aria-hidden="true">
                      <Icon size={18} />
                    </span>
                    <span className="ap-card-status">
                      <StatusChip project={p} />
                    </span>
                  </div>
                  <div className="ap-card-body">
                    <div className="ap-card-top">
                      <h3>{p.name}</h3>
                      <StackBadge stack={p.stack} label={p.stack_label} />
                    </div>
                    <p className="ap-card-desc">{p.description || 'No description yet.'}</p>
                    <div className="ap-card-prog">
                      <Progress value={p.progress} live={isRunning(p)} label={`${p.name} progress`} />
                      <small>{p.progress}%</small>
                    </div>
                    <div className="ap-card-meta">
                      <span>
                        {p.tasks_done}/{p.tasks_total} files
                      </span>
                      <span>Updated {timeAgo(p.updated_at)}</span>
                    </div>
                    {p.verified && <small className="ap-verified">{p.verified}</small>}
                  </div>
                </button>
                <div className="ap-card-actions">{actions(p)}</div>
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function IconBtn({ label, icon: Icon, onClick, busy, danger, disabled }) {
  return (
    <button
      className={`ap-icon-btn${danger ? ' danger' : ''}`}
      onClick={onClick}
      disabled={busy || disabled}
      title={label}
      aria-label={label}
    >
      {busy ? <Loader2 size={15} className="ap-spin" /> : <Icon size={15} />}
    </button>
  )
}

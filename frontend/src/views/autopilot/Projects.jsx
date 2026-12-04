import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  Copy,
  Download,
  FolderOpen,
  GitBranch,
  Loader2,
  Plus,
  Search,
  Trash2,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useConfirm } from '../../components/chat/ChatModal'
import { autopilot, isRunning, timeAgo } from '../../lib/autopilot'
import { toast } from '../../lib/toast'
import { Progress, StatusChip } from './common'

const FILTERS = [
  ['all', 'All'],
  ['active', 'Active'],
  ['needs', 'Need attention'],
  ['completed', 'Completed'],
  ['archived', 'Archived'],
]

/** My Projects: every Autopilot project with its status, progress and actions. */
export function Projects({ go }) {
  const [rows, setRows] = useState(null)
  const [filter, setFilter] = useState('all')
  const [q, setQ] = useState('')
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

  const shown = useMemo(() => {
    if (!rows) return []
    if (filter === 'active') return rows.filter(isRunning)
    if (filter === 'needs') return rows.filter((p) => ['failed', 'needs_input', 'stopped'].includes(p.status))
    if (filter === 'completed') return rows.filter((p) => p.status === 'completed')
    return rows
  }, [rows, filter])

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

  return (
    <div className="ap">
      {dialog}
      <header className="ap-pagehead">
        <div>
          <h1>My Projects</h1>
          <p className="muted">Everything the Autopilot has built for you, with live status.</p>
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
            </button>
          ))}
        </div>
        <label className="ap-search">
          <Search size={14} aria-hidden="true" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search projects" aria-label="Search" />
        </label>
      </div>

      {error && (
        <div className="ap-alert" role="alert">
          <AlertTriangle size={16} /> {error}
        </div>
      )}

      {!rows ? (
        <p className="muted">Loading projects…</p>
      ) : !shown.length ? (
        <div className="ap-empty">
          <FolderOpen size={30} />
          <p>{archived ? 'No archived projects.' : 'No projects here yet.'}</p>
          {!archived && (
            <button className="btn primary" onClick={() => go('autopilot')}>
              Start your first project
            </button>
          )}
        </div>
      ) : (
        <div className="ap-grid">
          {shown.map((p) => (
            <article key={p.id} className="ap-card">
              <button className="ap-card-main" onClick={() => go('project', p.id)}>
                <div className="ap-card-top">
                  <h3>{p.name}</h3>
                  <StatusChip project={p} />
                </div>
                <p className="ap-card-desc">{p.description || 'No description yet.'}</p>
                <Progress value={p.progress} live={isRunning(p)} label={`${p.name} progress`} />
                <div className="ap-card-meta">
                  <span>{p.stack_label || 'Stack not chosen yet'}</span>
                  <span>
                    {p.tasks_done}/{p.tasks_total} files · {timeAgo(p.updated_at)}
                  </span>
                </div>
                {p.verified && <small className="ap-verified">{p.verified}</small>}
              </button>
              <div className="ap-card-actions">
                <IconBtn
                  label="Duplicate"
                  icon={Copy}
                  busy={busy === `${p.id}:duplicate`}
                  onClick={() => act(p, 'duplicate')}
                />
                <IconBtn
                  label="Export ZIP"
                  icon={Download}
                  busy={busy === `${p.id}:export`}
                  onClick={() => act(p, 'export')}
                />
                <IconBtn
                  label={p.archived ? 'Restore' : 'Archive'}
                  icon={p.archived ? ArchiveRestore : Archive}
                  busy={busy === `${p.id}:archive`}
                  onClick={() => act(p, 'archive')}
                />
                <IconBtn
                  label="Delete"
                  icon={Trash2}
                  danger
                  busy={busy === `${p.id}:delete`}
                  onClick={() => act(p, 'delete')}
                />
              </div>
            </article>
          ))}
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

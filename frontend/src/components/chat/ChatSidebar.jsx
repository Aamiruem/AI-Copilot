import {
  Archive,
  ArchiveRestore,
  Bookmark,
  ChevronLeft,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FolderInput,
  FolderOpen,
  Gauge,
  Keyboard,
  LifeBuoy,
  MessageSquare,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  Pin,
  PinOff,
  Search,
  Settings,
  SlidersHorizontal,
  SquarePen,
  Trash2,
  UserRound,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, download } from '../../lib/api'
import { timeAgo } from '../../lib/agents'
import { BRAND } from '../../lib/brand'
import { groupByDate, safeName } from '../../lib/chatHistory'
import { toast } from '../../lib/toast'
import { Markdown } from '../Markdown'
import { AiOrb } from './AiOrb'
import { ChatModal, useDismiss } from './ChatModal'

const VIEWS = [
  ['recent', 'Recent chats', Clock],
  ['pinned', 'Pinned', Pin],
  ['projects', 'Projects', FolderOpen],
  ['saved', 'Saved responses', Bookmark],
  ['archived', 'Archived', Archive],
]

/**
 * AI Chat sidebar: brand, new chat, search, navigation (recent / pinned / projects / saved / archived), history grouped
 * by date with a preview of each chat's latest message, per-chat actions (rename, pin, move to project, archive,
 * export, delete), and the profile section. Every action calls the API.
 */
export function ChatSidebar({
  conversationId,
  onOpen,
  onNew,
  onDeleted,
  onChanged,
  busy,
  refreshKey,
  savedKey,
  onClose,
  onCollapse,
  user,
  go,
  onSettings,
  onUsage,
  onShortcuts,
  confirm,
}) {
  const [view, setView] = useState('recent')
  const [q, setQ] = useState('')
  const [rows, setRows] = useState(null)
  const [projects, setProjects] = useState(null)
  const [project, setProject] = useState('') // open project
  const [saved, setSaved] = useState(null)
  const [menu, setMenu] = useState(null)
  const [renaming, setRenaming] = useState(null)
  const [moving, setMoving] = useState(null)
  const [viewing, setViewing] = useState(null) // saved response open in a dialog
  const [profileOpen, setProfileOpen] = useState(false)
  const profileRef = useRef(null)
  useDismiss(profileOpen, setProfileOpen, profileRef)

  const listPath = useCallback(() => {
    const p = new URLSearchParams()
    if (q.trim()) p.set('q', q.trim())
    if (view === 'archived') p.set('archived', 'true')
    if (view === 'projects' && project) p.set('project', project)
    const s = p.toString()
    return `/api/conversations${s ? `?${s}` : ''}`
  }, [q, view, project])

  const load = useCallback(() => {
    if (view === 'saved') {
      return api('/api/chat/saved')
        .then(setSaved)
        .catch(() => setSaved((s) => s || []))
    }
    if (view === 'projects' && !project) {
      return api('/api/chat/projects')
        .then(setProjects)
        .catch(() => setProjects((p) => p || []))
    }
    return api(listPath())
      .then(setRows)
      .catch(() => setRows((r) => r || []))
  }, [view, project, listPath])

  useEffect(() => {
    const t = setTimeout(() => void load(), q ? 250 : 0)
    return () => clearTimeout(t)
  }, [load, q, refreshKey, savedKey])
  useEffect(() => {
    setRows(null)
  }, [view, project])
  useEffect(() => {
    if (!menu) return undefined
    const close = (e) => {
      if (e.type === 'keydown' ? e.key === 'Escape' : !e.target.closest?.('.ac-item-menu, .ac-item-more')) setMenu(null)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [menu])

  async function patch(c, body, msg) {
    setMenu(null)
    try {
      const updated = await api(`/api/conversations/${c.id}`, { method: 'PATCH', json: body })
      if (msg) toast.ok(msg)
      onChanged?.(updated)
      void load()
    } catch (e) {
      toast.err(e)
    }
  }
  async function remove(c) {
    setMenu(null)
    const ok = await confirm({
      title: 'Delete this chat?',
      body: `“${c.title}” and all its messages will be permanently deleted. This cannot be undone.`,
      confirmLabel: 'Delete chat',
      danger: true,
      icon: Trash2,
    })
    if (!ok) return
    try {
      await api(`/api/conversations/${c.id}`, { method: 'DELETE' })
      toast.ok('Chat deleted')
      onDeleted?.(c.id)
      void load()
    } catch (e) {
      toast.err(e)
    }
  }
  async function exportAs(c, format) {
    setMenu(null)
    try {
      await download(`/api/conversations/${c.id}/export?format=${format}`, `${safeName(c.title)}.${format}`)
    } catch (e) {
      toast.err(e)
    }
  }
  async function unsave(s) {
    try {
      await api(`/api/chat/saved/${s.id}`, { method: 'DELETE' })
      toast.ok('Removed from saved responses')
      setViewing(null)
      void load()
    } catch (e) {
      toast.err(e)
    }
  }

  const item = (c) => (
    <li key={c.id} className={`ac-item ${c.id === conversationId ? 'on' : ''}`}>
      {renaming === c.id ? (
        <form
          className="ac-item-edit"
          onSubmit={(e) => {
            e.preventDefault()
            const title = new FormData(e.currentTarget).get('title')?.toString().trim()
            setRenaming(null)
            if (title && title !== c.title) void patch(c, { title }, 'Renamed')
          }}
        >
          <input
            name="title"
            defaultValue={c.title}
            maxLength={200}
            autoFocus
            aria-label="Chat name"
            onBlur={(e) => e.currentTarget.form.requestSubmit()}
            onKeyDown={(e) => e.key === 'Escape' && setRenaming(null)}
          />
        </form>
      ) : moving === c.id ? (
        <form
          className="ac-item-edit"
          onSubmit={(e) => {
            e.preventDefault()
            const name = new FormData(e.currentTarget).get('project')?.toString() ?? ''
            setMoving(null)
            void patch(c, { project: name }, name.trim() ? `Moved to ${name.trim()}` : 'Removed from project')
          }}
        >
          <input
            name="project"
            defaultValue={c.project}
            maxLength={80}
            autoFocus
            list="ac-project-names"
            placeholder="Project name (empty = none)"
            aria-label="Project name"
            onKeyDown={(e) => e.key === 'Escape' && setMoving(null)}
          />
        </form>
      ) : (
        <button
          className="ac-item-open"
          disabled={busy}
          onClick={() => onOpen(c.id)}
          onDoubleClick={() => setRenaming(c.id)}
          aria-current={c.id === conversationId ? 'true' : undefined}
        >
          <span className="ac-item-title">
            {c.pinned && <Pin size={12} className="ac-item-pin" aria-label="Pinned" />}
            <b>{c.title}</b>
            <time dateTime={c.updated_at}>{timeAgo(c.updated_at)}</time>
          </span>
          {c.preview && <span className="ac-item-preview">{c.preview}</span>}
          {c.project && view !== 'projects' && (
            <span className="ac-item-tag">
              <FolderOpen size={11} /> {c.project}
            </span>
          )}
        </button>
      )}
      <button
        className="ac-item-more"
        aria-label={`Options for ${c.title}`}
        aria-haspopup="menu"
        aria-expanded={menu === c.id}
        onClick={() => setMenu(menu === c.id ? null : c.id)}
      >
        <MoreHorizontal size={16} />
      </button>
      {menu === c.id && (
        <div className="ac-menu ac-item-menu" role="menu">
          <button
            role="menuitem"
            onClick={() => {
              setMenu(null)
              setRenaming(c.id)
            }}
          >
            <Pencil size={15} /> Rename
          </button>
          {!c.archived && (
            <button
              role="menuitem"
              onClick={() => void patch(c, { pinned: !c.pinned }, c.pinned ? 'Unpinned' : 'Pinned')}
            >
              {c.pinned ? <PinOff size={15} /> : <Pin size={15} />} {c.pinned ? 'Unpin' : 'Pin'}
            </button>
          )}
          <button
            role="menuitem"
            onClick={() => {
              setMenu(null)
              setMoving(c.id)
              if (projects === null) api('/api/chat/projects').then(setProjects, () => setProjects([]))
            }}
          >
            <FolderInput size={15} /> {c.project ? 'Change project' : 'Move to project'}
          </button>
          <button
            role="menuitem"
            onClick={() => void patch(c, { archived: !c.archived }, c.archived ? 'Restored' : 'Archived')}
          >
            {c.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />} {c.archived ? 'Restore' : 'Archive'}
          </button>
          <div className="ac-menu-sep" />
          {[
            ['md', 'Markdown'],
            ['txt', 'Text'],
            ['json', 'JSON'],
          ].map(([f, label]) => (
            <button key={f} role="menuitem" onClick={() => void exportAs(c, f)}>
              <Download size={15} /> Export as {label}
            </button>
          ))}
          <div className="ac-menu-sep" />
          <button role="menuitem" className="danger" onClick={() => void remove(c)}>
            <Trash2 size={15} /> Delete…
          </button>
        </div>
      )}
    </li>
  )

  const list = rows || []
  const pinned = list.filter((c) => c.pinned)
  const savedRows = (saved || []).filter(
    (s) => !q.trim() || `${s.title} ${s.content}`.toLowerCase().includes(q.trim().toLowerCase()),
  )
  const name = user?.name || user?.email?.split('@')[0] || 'You'
  const empty = (text) => <p className="ac-side-empty">{text}</p>
  const loading = <div className="ac-skel" aria-label="Loading" role="status" />

  let body
  if (view === 'saved') {
    body =
      saved === null
        ? loading
        : savedRows.length === 0
          ? empty(q ? `No saved response matches “${q}”.` : 'Save an answer with the bookmark button to keep it here.')
          : (
              <ul className="ac-list">
                {savedRows.map((s) => (
                  <li key={s.id} className="ac-item">
                    <button className="ac-item-open" onClick={() => setViewing(s)}>
                      <span className="ac-item-title">
                        <Bookmark size={12} className="ac-item-pin" aria-hidden="true" />
                        <b>{s.title}</b>
                        <time dateTime={s.created_at}>{timeAgo(s.created_at)}</time>
                      </span>
                      <span className="ac-item-preview">{s.content.replace(/[#*_`>|]+/g, '').slice(0, 140)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )
  } else if (view === 'projects' && !project) {
    body =
      projects === null
        ? loading
        : projects.length === 0
          ? empty('No projects yet. Use “Move to project” on any chat to start one.')
          : (
              <ul className="ac-list">
                {projects.map((p) => (
                  <li key={p.name} className="ac-item">
                    <button className="ac-item-open ac-project" onClick={() => setProject(p.name)}>
                      <span className="ac-item-title">
                        <FolderOpen size={15} className="ac-project-ico" aria-hidden="true" />
                        <b>{p.name}</b>
                        <small className="ac-count">{p.count}</small>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )
  } else if (rows === null) {
    body = loading
  } else if (view === 'recent') {
    const rest = list.filter((c) => !c.pinned)
    body =
      list.length === 0 ? (
        empty(q ? `Nothing matches “${q}”.` : 'No chats yet. Ask anything to start one.')
      ) : (
        <>
          {pinned.length > 0 && !q && (
            <section>
              <h3 className="ac-group">Pinned</h3>
              <ul className="ac-list">{pinned.map(item)}</ul>
            </section>
          )}
          {groupByDate(q ? list : rest).map(([label, group]) => (
            <section key={label}>
              <h3 className="ac-group">{q ? 'Results' : label}</h3>
              <ul className="ac-list">{group.map(item)}</ul>
            </section>
          ))}
        </>
      )
  } else {
    const shown = view === 'pinned' ? pinned : list
    body =
      shown.length === 0 ? (
        empty(
          view === 'pinned'
            ? 'Pin a chat to keep it at the top.'
            : view === 'archived'
              ? 'Nothing archived.'
              : 'No chats in this project yet.',
        )
      ) : (
        <ul className="ac-list">{shown.map(item)}</ul>
      )
  }

  return (
    <nav className="ac-side" aria-label="Chats">
      <div className="ac-side-top">
        <div className="ac-brand">
          <AiOrb size={34} />
          <span className="ac-brand-text">
            <b>{BRAND.name}</b>
            <small>AI Chat</small>
          </span>
        </div>
        {onClose ? (
          <button className="ac-icon-btn" aria-label="Close chat list" data-tip="Close" onClick={onClose}>
            <X size={18} />
          </button>
        ) : (
          <button
            className="ac-icon-btn"
            aria-label="Collapse sidebar"
            data-tip="Collapse sidebar (Ctrl+Shift+S)"
            onClick={onCollapse}
          >
            <PanelLeftClose size={18} />
          </button>
        )}
      </div>
      <button className="ac-new" onClick={onNew} disabled={busy}>
        <SquarePen size={17} /> <span>New chat</span>
        <kbd>Ctrl ⇧ O</kbd>
      </button>
      <label className="ac-side-search">
        <Search size={15} aria-hidden="true" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search conversations"
          aria-label="Search conversations"
          type="search"
        />
      </label>
      <div className="ac-side-nav" role="tablist" aria-label="Chat lists">
        {VIEWS.map(([id, label, Icon]) => (
          <button
            key={id}
            role="tab"
            aria-selected={view === id}
            className={view === id ? 'on' : ''}
            onClick={() => {
              setView(id)
              setProject('')
            }}
          >
            <Icon size={15} aria-hidden="true" /> {label}
          </button>
        ))}
      </div>
      <datalist id="ac-project-names">
        {(projects || []).map((p) => (
          <option key={p.name} value={p.name} />
        ))}
      </datalist>
      <div className="ac-side-scroll">
        {view === 'projects' && project && (
          <button className="ac-back" onClick={() => setProject('')}>
            <ChevronLeft size={15} /> All projects <b>· {project}</b>
          </button>
        )}
        {body}
      </div>

      <div className="ac-side-foot" ref={profileRef}>
        {profileOpen && (
          <div className="ac-menu ac-profile-menu" role="menu">
            <button role="menuitem" onClick={() => (setProfileOpen(false), go?.('profile'))}>
              <UserRound size={15} /> Account settings
            </button>
            <button role="menuitem" onClick={() => (setProfileOpen(false), onSettings('ai'))}>
              <SlidersHorizontal size={15} /> AI preferences
            </button>
            <button role="menuitem" onClick={() => (setProfileOpen(false), onUsage())}>
              <Gauge size={15} /> Usage
            </button>
            <button role="menuitem" onClick={() => (setProfileOpen(false), onShortcuts())}>
              <Keyboard size={15} /> Keyboard shortcuts
            </button>
            <div className="ac-menu-sep" />
            <button role="menuitem" onClick={() => (setProfileOpen(false), go?.('help'))}>
              <LifeBuoy size={15} /> Help and support
            </button>
          </div>
        )}
        <button
          className="ac-profile"
          aria-haspopup="menu"
          aria-expanded={profileOpen}
          onClick={() => setProfileOpen((o) => !o)}
        >
          <span className="ac-avatar-sm">{name[0].toUpperCase()}</span>
          <span className="ac-profile-text">
            <b>{name}</b>
            <small>{user?.email}</small>
          </span>
          <MoreHorizontal size={16} aria-hidden="true" />
        </button>
        <button className="ac-icon-btn" aria-label="Chat settings" data-tip="Chat settings" onClick={() => onSettings()}>
          <Settings size={17} />
        </button>
      </div>

      {viewing && (
        <ChatModal
          title={viewing.title}
          icon={Bookmark}
          size="lg"
          onClose={() => setViewing(null)}
          footer={
            <>
              <button className="ac-btn ghost danger-text" onClick={() => void unsave(viewing)}>
                <Trash2 size={15} /> Remove
              </button>
              <span className="ac-spacer" />
              <button
                className="ac-btn ghost"
                onClick={() =>
                  navigator.clipboard?.writeText(viewing.content).then(
                    () => toast.ok('Copied to clipboard'),
                    () => toast.err('Copy failed: the browser blocked clipboard access.'),
                  )
                }
              >
                <Copy size={15} /> Copy
              </button>
              {viewing.conversation_id && (
                <button
                  className="ac-btn primary"
                  onClick={() => {
                    const id = viewing.conversation_id
                    setViewing(null)
                    onOpen(id)
                  }}
                >
                  <ExternalLink size={15} /> Open chat
                </button>
              )}
            </>
          }
        >
          <p className="ac-muted ac-small">
            <MessageSquare size={13} /> Saved {timeAgo(viewing.created_at)}
          </p>
          <div className="ac-saved-body">
            <Markdown text={viewing.content} />
          </div>
        </ChatModal>
      )}
    </nav>
  )
}

import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  Download,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, download } from '../../lib/api'
import { timeAgo } from '../../lib/agents'
import { toast } from '../../lib/toast'

/**
 * Conversation sidebar: new chat, search (titles and message text), pinned, recent and archived chats, and per-chat
 * rename / pin / archive / export / delete. Every action calls the API; nothing is only cosmetic.
 */
export function ChatSidebar({ conversationId, onOpen, onNew, onDeleted, onSettings, busy, refreshKey, onClose }) {
  const [q, setQ] = useState('')
  const [rows, setRows] = useState(null)
  const [archived, setArchived] = useState(null) // null = collapsed
  const [menu, setMenu] = useState(null) // conversation id whose menu is open
  const [renaming, setRenaming] = useState(null)
  const [confirmDel, setConfirmDel] = useState(null)
  const timer = useRef(null)

  const load = useCallback(
    (term = q) =>
      api(`/api/conversations${term.trim() ? `?q=${encodeURIComponent(term.trim())}` : ''}`)
        .then(setRows)
        .catch(() => setRows((r) => r || [])),
    [q],
  )
  const loadArchived = useCallback(
    () =>
      api('/api/conversations?archived=true')
        .then(setArchived)
        .catch(() => setArchived([])),
    [],
  )
  useEffect(() => {
    void load()
    if (archived) void loadArchived()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey])
  useEffect(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void load(q), 250)
    return () => clearTimeout(timer.current)
  }, [q, load])
  useEffect(() => {
    if (!menu) return undefined
    const close = (e) => {
      if (e.type === 'keydown' ? e.key === 'Escape' : !e.target.closest?.('.cs-menu, .cs-more')) {
        setMenu(null)
        setConfirmDel(null)
      }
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
      await api(`/api/conversations/${c.id}`, { method: 'PATCH', json: body })
      if (msg) toast.ok(msg)
      void load()
      if (archived || body.archived !== undefined) void loadArchived()
    } catch (e) {
      toast.err(e)
    }
  }
  async function remove(c) {
    setMenu(null)
    setConfirmDel(null)
    try {
      await api(`/api/conversations/${c.id}`, { method: 'DELETE' })
      toast.ok('Conversation deleted')
      onDeleted?.(c.id)
      void load()
      if (archived) void loadArchived()
    } catch (e) {
      toast.err(e)
    }
  }
  async function exportAs(c, format) {
    setMenu(null)
    const name = `${(c.title || 'conversation').replace(/[^\w.-]+/g, '-').slice(0, 60)}.${format}`
    try {
      await download(`/api/conversations/${c.id}/export?format=${format}`, name)
    } catch (e) {
      toast.err(e)
    }
  }

  const pinned = (rows || []).filter((c) => c.pinned)
  const recent = (rows || []).filter((c) => !c.pinned)

  const item = (c) => (
    <li key={c.id} className={`cs-item ${c.id === conversationId ? 'on' : ''}`}>
      {renaming === c.id ? (
        <form
          className="cs-rename"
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
            aria-label="Conversation name"
            onBlur={(e) => e.currentTarget.form.requestSubmit()}
          />
        </form>
      ) : (
        <button
          className="cs-open"
          disabled={busy}
          onClick={() => onOpen(c.id)}
          onDoubleClick={() => setRenaming(c.id)}
          title={c.title}
        >
          {c.pinned ? <Pin size={13} className="cs-pin" /> : <MessageSquare size={13} />}
          <span>{c.title}</span>
          <small>{timeAgo(c.updated_at)}</small>
        </button>
      )}
      <button
        className="cs-more"
        aria-label={`Options for ${c.title}`}
        aria-haspopup="menu"
        aria-expanded={menu === c.id}
        onClick={() => setMenu(menu === c.id ? null : c.id)}
      >
        <MoreHorizontal size={15} />
      </button>
      {menu === c.id && (
        <div className="cs-menu" role="menu">
          <button
            role="menuitem"
            onClick={() => {
              setMenu(null)
              setRenaming(c.id)
            }}
          >
            <Pencil size={14} /> Rename
          </button>
          {!c.archived && (
            <button
              role="menuitem"
              onClick={() => void patch(c, { pinned: !c.pinned }, c.pinned ? 'Unpinned' : 'Pinned')}
            >
              {c.pinned ? <PinOff size={14} /> : <Pin size={14} />} {c.pinned ? 'Unpin' : 'Pin'}
            </button>
          )}
          <button
            role="menuitem"
            onClick={() => void patch(c, { archived: !c.archived }, c.archived ? 'Restored' : 'Archived')}
          >
            {c.archived ? <ArchiveRestore size={14} /> : <Archive size={14} />} {c.archived ? 'Restore' : 'Archive'}
          </button>
          <div className="cs-sep" />
          {['md', 'txt', 'json'].map((f) => (
            <button key={f} role="menuitem" onClick={() => void exportAs(c, f)}>
              <Download size={14} /> Export .{f}
            </button>
          ))}
          <div className="cs-sep" />
          {confirmDel === c.id ? (
            <button role="menuitem" className="danger" onClick={() => void remove(c)}>
              <Trash2 size={14} /> Yes, delete forever
            </button>
          ) : (
            <button role="menuitem" className="danger" onClick={() => setConfirmDel(c.id)}>
              <Trash2 size={14} /> Delete…
            </button>
          )}
        </div>
      )}
    </li>
  )

  return (
    <nav className="chat-sidebar panel" aria-label="Conversations">
      <div className="cs-top">
        <button className="btn primary cs-new" onClick={onNew} disabled={busy}>
          <Plus size={16} /> New chat
        </button>
        {onClose && (
          <button className="icon-btn cs-close" aria-label="Close conversations" onClick={onClose}>
            <X size={17} />
          </button>
        )}
      </div>
      <label className="cs-search">
        <Search size={14} />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search conversations"
          aria-label="Search conversations"
          type="search"
        />
      </label>
      <div className="cs-scroll">
        {rows === null && <p className="cs-empty">Loading…</p>}
        {rows && rows.length === 0 && (
          <p className="cs-empty">
            {q ? `Nothing matches “${q}”.` : 'No conversations yet. Ask anything to start one.'}
          </p>
        )}
        {pinned.length > 0 && (
          <>
            <h4 className="cs-h">Pinned</h4>
            <ul>{pinned.map(item)}</ul>
          </>
        )}
        {recent.length > 0 && (
          <>
            <h4 className="cs-h">{q ? 'Results' : 'Recent'}</h4>
            <ul>{recent.map(item)}</ul>
          </>
        )}
        <button
          className="cs-h cs-toggle"
          aria-expanded={Boolean(archived)}
          onClick={() => (archived ? setArchived(null) : void loadArchived())}
        >
          {archived ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Archived
          {archived && <small>{archived.length}</small>}
        </button>
        {archived && (
          <ul>
            {archived.length === 0 && <li className="cs-empty">Nothing archived.</li>}
            {archived.map(item)}
          </ul>
        )}
      </div>
      <button className="cs-settings" onClick={onSettings}>
        <Settings size={15} /> Chat settings
      </button>
    </nav>
  )
}

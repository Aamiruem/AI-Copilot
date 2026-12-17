import { MessageSquarePlus, Pencil, Pin, Search, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { formatTime, orderHistory } from './shared'

/** Nova's conversations: search, open, pin, rename, delete. A side column, or a drawer on small screens. */
export function NovaHistory({ history, activeId, loadingId, busy, open, onClose, onNew, onOpen, onPatch, onRemove }) {
  const [query, setQuery] = useState('')
  const [renaming, setRenaming] = useState(null) // { id, title }
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return orderHistory(history).filter((item) =>
      String(item.title || '')
        .toLowerCase()
        .includes(q),
    )
  }, [history, query])

  function rename(item) {
    const title = renaming?.title.trim()
    setRenaming(null)
    if (title && title !== item.title) onPatch(item.id, { title })
  }

  return (
    <>
      {open && <div className="nv-scrim" onClick={onClose} />}
      <aside className={`nv-history${open ? ' open' : ''}`} aria-label="Nova conversations">
        <button type="button" className="nv-btn primary" onClick={onNew} disabled={busy}>
          <MessageSquarePlus size={16} aria-hidden="true" /> New chat
        </button>
        <label className="nv-search">
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search conversations"
            aria-label="Search Nova conversations"
          />
        </label>
        <div className="nv-history-head">
          <h2>Nova history</h2>
          <span>{history.length}</span>
        </div>
        {shown.length === 0 && (
          <p className="nv-muted">
            {history.length ? 'No conversations match that search.' : 'Your Nova conversations will appear here.'}
          </p>
        )}
        <ul className="nv-list">
          {shown.map((item) => (
            <li key={item.id} className={activeId === item.id ? 'active' : ''}>
              {renaming?.id === item.id ? (
                <input
                  autoFocus
                  value={renaming.title}
                  maxLength={200}
                  aria-label="Conversation name"
                  onChange={(e) => setRenaming({ id: item.id, title: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') rename(item)
                    if (e.key === 'Escape') setRenaming(null)
                  }}
                  onBlur={() => rename(item)}
                />
              ) : (
                <>
                  <button
                    type="button"
                    className="nv-open"
                    onClick={() => onOpen(item.id)}
                    disabled={busy || Boolean(loadingId)}
                    aria-current={activeId === item.id ? 'page' : undefined}
                  >
                    <span>{item.title}</span>
                    <small>{loadingId === item.id ? 'Loading…' : formatTime(item.updated_at)}</small>
                  </button>
                  <span className="nv-item-acts">
                    <button
                      type="button"
                      className={item.pinned ? 'on' : ''}
                      aria-pressed={Boolean(item.pinned)}
                      aria-label="Pin conversation"
                      title={item.pinned ? 'Unpin' : 'Pin'}
                      onClick={() => onPatch(item.id, { pinned: !item.pinned })}
                    >
                      <Pin size={13} />
                    </button>
                    <button
                      type="button"
                      aria-label="Rename conversation"
                      title="Rename"
                      onClick={() => setRenaming({ id: item.id, title: item.title })}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      aria-label="Delete conversation"
                      title="Delete"
                      disabled={busy}
                      onClick={() => onRemove(item)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      </aside>
    </>
  )
}

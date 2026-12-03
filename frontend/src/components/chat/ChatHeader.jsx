import {
  Download,
  Eraser,
  FileJson,
  FileText,
  Keyboard,
  ListTree,
  MoreHorizontal,
  PanelLeftOpen,
  Pencil,
  Printer,
  Settings,
  Share2,
  SquarePen,
} from 'lucide-react'
import { useRef, useState } from 'react'
import { useDismiss } from './ChatModal'
import { ModelSelector } from './ModelSelector'

/**
 * Chat top bar. Left: sidebar toggle and the conversation title (click to rename). Centre: model selector with live
 * status. Right: new chat, share, export and more options.
 */
export function ChatHeader({
  title,
  conversationId,
  onRename,
  showSidebarToggle,
  onToggleSidebar,
  caps,
  model,
  setModel,
  onNew,
  onShare,
  shared,
  onExport,
  busy,
  hasMessages,
  trace,
  onToggleTrace,
  onSettings,
  onShortcuts,
  onClear,
}) {
  const [editing, setEditing] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const exportRef = useRef(null)
  const moreRef = useRef(null)
  useDismiss(exportOpen, setExportOpen, exportRef)
  useDismiss(moreOpen, setMoreOpen, moreRef)
  const canExport = Boolean(conversationId && hasMessages)
  const run = (fn) => () => {
    setExportOpen(false)
    setMoreOpen(false)
    fn()
  }

  return (
    <header className="ac-head">
      <div className="ac-head-left">
        {showSidebarToggle && (
          <button
            className="ac-icon-btn"
            aria-label="Show chats"
            data-tip="Show chats (Ctrl+Shift+S)"
            onClick={onToggleSidebar}
          >
            <PanelLeftOpen size={18} />
          </button>
        )}
        {editing && conversationId ? (
          <form
            className="ac-title-edit"
            onSubmit={(e) => {
              e.preventDefault()
              const next = new FormData(e.currentTarget).get('title')?.toString().trim()
              setEditing(false)
              if (next && next !== title) onRename(next)
            }}
          >
            <input
              name="title"
              defaultValue={title}
              maxLength={200}
              autoFocus
              aria-label="Conversation title"
              onBlur={(e) => e.currentTarget.form.requestSubmit()}
              onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}
            />
          </form>
        ) : (
          <button
            className="ac-title"
            disabled={!conversationId}
            onClick={() => setEditing(true)}
            title={conversationId ? 'Rename this conversation' : undefined}
          >
            <span>{title || 'New chat'}</span>
            {conversationId && <Pencil size={13} aria-hidden="true" />}
          </button>
        )}
      </div>

      <div className="ac-head-center">
        <ModelSelector caps={caps} model={model} setModel={setModel} />
      </div>

      <div className="ac-head-right">
        <button className="ac-icon-btn" aria-label="New chat" data-tip="New chat" onClick={onNew} disabled={busy}>
          <SquarePen size={18} />
        </button>
        <button
          className={`ac-icon-btn ${shared ? 'on' : ''}`}
          aria-label="Share conversation"
          data-tip={canExport ? (shared ? 'Shared — manage link' : 'Share') : 'Send a message first'}
          onClick={onShare}
          disabled={!canExport || busy}
        >
          <Share2 size={18} />
        </button>
        <div className="ac-menu-wrap" ref={exportRef}>
          <button
            className="ac-icon-btn"
            aria-label="Export conversation"
            data-tip={canExport ? 'Export' : 'Send a message first'}
            aria-haspopup="menu"
            aria-expanded={exportOpen}
            disabled={!canExport || busy}
            onClick={() => setExportOpen((o) => !o)}
          >
            <Download size={18} />
          </button>
          {exportOpen && (
            <div className="ac-menu ac-menu-right" role="menu">
              <button role="menuitem" onClick={run(() => onExport('pdf'))}>
                <Printer size={15} /> PDF (print / save)
              </button>
              <button role="menuitem" onClick={run(() => onExport('md'))}>
                <FileText size={15} /> Markdown (.md)
              </button>
              <button role="menuitem" onClick={run(() => onExport('txt'))}>
                <FileText size={15} /> Plain text (.txt)
              </button>
              <button role="menuitem" onClick={run(() => onExport('json'))}>
                <FileJson size={15} /> JSON (.json)
              </button>
            </div>
          )}
        </div>
        <div className="ac-menu-wrap" ref={moreRef}>
          <button
            className="ac-icon-btn"
            aria-label="More options"
            data-tip="More"
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((o) => !o)}
          >
            <MoreHorizontal size={18} />
          </button>
          {moreOpen && (
            <div className="ac-menu ac-menu-right" role="menu">
              {conversationId && (
                <button role="menuitem" onClick={run(() => setEditing(true))}>
                  <Pencil size={15} /> Rename
                </button>
              )}
              <button role="menuitemcheckbox" aria-checked={trace} onClick={run(onToggleTrace)}>
                <ListTree size={15} /> {trace ? 'Hide' : 'Show'} live agent trace
              </button>
              <button role="menuitem" onClick={run(onSettings)}>
                <Settings size={15} /> Chat settings
              </button>
              <button role="menuitem" onClick={run(onShortcuts)}>
                <Keyboard size={15} /> Keyboard shortcuts
              </button>
              {conversationId && (
                <>
                  <div className="ac-menu-sep" />
                  <button role="menuitem" className="danger" disabled={busy} onClick={run(onClear)}>
                    <Eraser size={15} /> Clear this conversation…
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  )
}

import { Copy, Download, Gauge, Keyboard, Link2, Link2Off, Loader2, Maximize2, Share2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { ChatModal } from './ChatModal'

const shareUrl = (token) => `${window.location.origin}/share/${token}`

/** Create, copy and revoke the read-only link to a conversation. */
export function ShareDialog({ conversationId, title, onClose, onChanged }) {
  const [token, setToken] = useState(null) // null = loading, '' = not shared
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api(`/api/conversations/${conversationId}`)
      .then((d) => setToken(d.share_token || ''))
      .catch(() => setToken(''))
  }, [conversationId])
  async function create() {
    setBusy(true)
    try {
      const r = await api(`/api/conversations/${conversationId}/share`, { method: 'POST' })
      setToken(r.token)
      onChanged(true)
      await navigator.clipboard?.writeText(shareUrl(r.token)).then(
        () => toast.ok('Link created and copied'),
        () => toast.ok('Link created'),
      )
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  async function revoke() {
    setBusy(true)
    try {
      await api(`/api/conversations/${conversationId}/share`, { method: 'DELETE' })
      setToken('')
      onChanged(false)
      toast.ok('Link turned off. Anyone who had it can no longer open it.')
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  const url = token ? shareUrl(token) : ''
  return (
    <ChatModal title="Share conversation" icon={Share2} size="sm" onClose={onClose}>
      <p className="ac-muted">
        Anyone with the link can read <b>“{title || 'this conversation'}”</b> — including messages added later. They
        cannot reply or see your other chats. You can turn the link off at any time.
      </p>
      {token === null ? (
        <div className="ac-skel" role="status" aria-label="Loading" />
      ) : token ? (
        <>
          <div className="ac-share-link">
            <Link2 size={16} aria-hidden="true" />
            <input readOnly value={url} aria-label="Share link" onFocus={(e) => e.target.select()} />
            <button
              className="ac-btn primary sm"
              onClick={() =>
                navigator.clipboard?.writeText(url).then(
                  () => toast.ok('Link copied'),
                  () => toast.err('Copy failed: the browser blocked clipboard access.'),
                )
              }
            >
              <Copy size={14} /> Copy
            </button>
          </div>
          <div className="ac-row">
            {navigator.share && (
              <button
                className="ac-btn ghost"
                onClick={() => navigator.share({ title: title || 'Conversation', url }).catch(() => {})}
              >
                <Share2 size={15} /> Share via…
              </button>
            )}
            <span className="ac-spacer" />
            <button className="ac-btn ghost danger-text" onClick={() => void revoke()} disabled={busy}>
              <Link2Off size={15} /> Turn off link
            </button>
          </div>
        </>
      ) : (
        <button className="ac-btn primary wide" onClick={() => void create()} disabled={busy}>
          {busy ? <Loader2 size={16} className="ac-spin" /> : <Link2 size={16} />} Create read-only link
        </button>
      )}
    </ChatModal>
  )
}

/** Full-screen image viewer with zoom and download. */
export function ImageViewer({ src, name, onClose }) {
  const [big, setBig] = useState(false)
  return (
    <ChatModal title={name} size="xl" onClose={onClose} className="ac-viewer">
      <div className={`ac-viewer-stage ${big ? 'big' : ''}`}>
        <img src={src} alt={name} onClick={() => setBig(!big)} />
      </div>
      <div className="ac-row">
        <button className="ac-btn ghost" onClick={() => setBig(!big)}>
          <Maximize2 size={15} /> {big ? 'Fit to screen' : 'Actual size'}
        </button>
        <a className="ac-btn ghost" href={src} download={name}>
          <Download size={15} /> Download
        </a>
      </div>
    </ChatModal>
  )
}

/** Real usage numbers for this account (GET /api/metrics). */
export function UsageDialog({ onClose, go }) {
  const [m, setM] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    api('/api/metrics').then(setM, (e) => setError(e.message))
  }, [])
  const tile = (label, value) => (
    <div className="ac-stat">
      <b>{value ?? '—'}</b>
      <small>{label}</small>
    </div>
  )
  return (
    <ChatModal title="Usage" icon={Gauge} size="sm" onClose={onClose}>
      {error ? (
        <p className="ac-error">{error}</p>
      ) : !m ? (
        <div className="ac-skel" role="status" aria-label="Loading" />
      ) : (
        <>
          <div className="ac-stats">
            {tile('AI runs · last 24 h', m.runs_24h)}
            {tile('AI runs · all time', m.runs_total)}
            {tile('Success rate', m.success_rate != null ? `${m.success_rate}%` : null)}
            {tile(
              'Average answer time',
              m.avg_duration_ms != null ? `${(m.avg_duration_ms / 1000).toFixed(1)} s` : null,
            )}
            {tile('Tool calls · 24 h', m.tool_calls_24h)}
            {tile('Waiting for approval', m.pending_approvals)}
          </div>
          {go && (
            <button
              className="ac-btn ghost wide"
              onClick={() => {
                onClose()
                go('analytics')
              }}
            >
              Open full analytics
            </button>
          )}
        </>
      )}
    </ChatModal>
  )
}

export const SHORTCUTS = [
  ['Enter', 'Send the message'],
  ['Shift + Enter', 'New line'],
  ['Esc', 'Stop generating'],
  ['Ctrl / ⌘ + Shift + O', 'New chat'],
  ['Ctrl / ⌘ + Shift + S', 'Show or hide the chat list'],
  ['Ctrl / ⌘ + Shift + L', 'Focus the message box'],
  ['Ctrl / ⌘ + Shift + ;', 'Copy the last answer'],
  ['Ctrl / ⌘ + K', 'Search everything'],
]

export function ShortcutsDialog({ onClose }) {
  return (
    <ChatModal title="Keyboard shortcuts" icon={Keyboard} size="sm" onClose={onClose}>
      <dl className="ac-keys">
        {SHORTCUTS.map(([k, v]) => (
          <div key={k}>
            <dt>
              {k.split(' + ').map((p, i) => (
                <kbd key={i}>{p}</kbd>
              ))}
            </dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </ChatModal>
  )
}

export function DropOverlay() {
  return (
    <div className="ac-drop" aria-hidden="true">
      <div>
        <Download size={30} />
        <b>Drop files to attach</b>
        <span>Documents, spreadsheets, images, audio and video</span>
      </div>
    </div>
  )
}

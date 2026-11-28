import { Bell, CheckCheck, CheckCircle2, PlugZap, ShieldAlert, X, XCircle } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../lib/api'
import { timeAgo } from '../lib/agents'
import { live } from '../lib/live'

const ICON = {
  'job.completed': CheckCircle2,
  'job.failed': XCircle,
  'approval.required': ShieldAlert,
  'mcp.offline': PlugZap,
}
const TONE = { 'job.completed': 'green', 'job.failed': 'red', 'approval.required': 'amber', 'mcp.offline': 'red' }

/** Bell + dropdown notification center, plus transient toasts for new notifications. */
export function Notifications({ go }) {
  const [items, setItems] = useState([])
  const [open, setOpen] = useState(false)
  const [toasts, setToasts] = useState([])
  const panelRef = useRef(null)
  const browserAlerts = useRef(true)
  const goRef = useRef(go)
  goRef.current = go

  const load = useCallback(() => {
    api('/api/notifications')
      .then(setItems)
      .catch(() => {})
  }, [])

  useEffect(() => {
    const loadPrefs = () =>
      api('/api/notifications/preferences')
        .then((p) => (browserAlerts.current = p.browser))
        .catch(() => {})
    load()
    loadPrefs()
    const offChanged = live.on('notifications-changed', load)
    const offPrefs = live.on('notification-prefs', loadPrefs)
    const offNew = live.on('notification', ({ data }) => {
      setItems((list) => [data, ...list].slice(0, 100))
      setToasts((t) => [...t, data].slice(-4))
      setTimeout(() => setToasts((t) => t.filter((x) => x.id !== data.id)), 6000)
      // OS-level alert only when the tab is in the background and the user allowed it
      if (
        browserAlerts.current &&
        document.hidden &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        try {
          const alert = new Notification(data.title, { body: data.body, tag: data.id })
          alert.onclick = () => {
            window.focus()
            if (data.link) goRef.current(data.link)
          }
        } catch {
          /* some platforms only allow notifications from a service worker */
        }
      }
    })
    return () => {
      offChanged()
      offPrefs()
      offNew()
    }
  }, [load])

  useEffect(() => {
    if (!open) return undefined
    const onDoc = (e) => !panelRef.current?.contains(e.target) && setOpen(false)
    const onKey = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDoc)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const unread = items.filter((n) => !n.read).length

  async function markAll() {
    await api('/api/notifications/read-all', { method: 'POST' }).catch(() => {})
    setItems((list) => list.map((n) => ({ ...n, read: true })))
  }

  async function openItem(n) {
    if (!n.read) {
      await api(`/api/notifications/${n.id}/read`, { method: 'POST' }).catch(() => {})
      setItems((list) => list.map((x) => (x.id === n.id ? { ...x, read: true } : x)))
    }
    setOpen(false)
    setToasts((t) => t.filter((x) => x.id !== n.id))
    if (n.link) go(n.link)
  }

  const row = (n, compact = false) => {
    const Icon = ICON[n.kind] || Bell
    return (
      <button
        key={n.id}
        className={`notif ${n.read ? '' : 'unread'} ${compact ? 'toast' : ''}`}
        onClick={() => void openItem(n)}
      >
        <span className={`notif-ico ${TONE[n.kind] || 'blue'}`}>
          <Icon size={15} />
        </span>
        <span className="notif-body">
          <b>{n.title}</b>
          {n.body && <small>{n.body}</small>}
          {!compact && <small className="muted">{timeAgo(n.created_at)}</small>}
        </span>
      </button>
    )
  }

  return (
    <>
      <div className="notif-wrap" ref={panelRef}>
        <button
          className="icon-btn"
          aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Bell size={18} />
          {unread > 0 && <em className="dot-badge">{unread > 9 ? '9+' : unread}</em>}
        </button>
        {open && (
          <div className="notif-panel" role="dialog" aria-label="Notifications">
            <div className="notif-head">
              <b>Notifications</b>
              <button className="link-btn" onClick={() => void markAll()} disabled={!unread}>
                <CheckCheck size={13} /> Mark all read
              </button>
            </div>
            <div className="notif-list">
              {items.length === 0 ? (
                <p className="muted small pad">You're all caught up.</p>
              ) : (
                items.slice(0, 20).map((n) => row(n))
              )}
            </div>
            <div className="notif-head" style={{ borderTop: '1px solid var(--line)', borderBottom: 0 }}>
              <button
                className="link-btn"
                onClick={() => {
                  setOpen(false)
                  go('notifications')
                }}
              >
                View all & preferences
              </button>
            </div>
          </div>
        )}
      </div>
      {createPortal(
        <div className="toasts" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className="toast-wrap">
              {row(t, true)}
              <button
                className="toast-close"
                aria-label="Dismiss"
                onClick={() => setToasts((list) => list.filter((x) => x.id !== t.id))}
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>,
        document.body,
      )}
    </>
  )
}

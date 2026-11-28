import { Bell, BellOff, CheckCheck, Loader2, Mail, MonitorSmartphone, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { timeAgo } from '../lib/agents'
import { live } from '../lib/live'
import { toast } from '../lib/toast'

export function NotificationCenter({ go }) {
  const [items, setItems] = useState(null)
  const [filter, setFilter] = useState('all')
  const [prefs, setPrefs] = useState(null)
  const [saving, setSaving] = useState(false)
  const [permission, setPermission] = useState(
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  )

  const load = useCallback(() => {
    api('/api/notifications')
      .then(setItems)
      .catch((e) => {
        toast.err(e)
        setItems([])
      })
    api('/api/notifications/preferences')
      .then(setPrefs)
      .catch(() => {})
  }, [])

  useEffect(() => {
    load()
    return live.on('notification', ({ data }) => setItems((list) => [data, ...(list || [])].slice(0, 100)))
  }, [load])

  async function markRead(n) {
    try {
      await api(`/api/notifications/${n.id}/read`, { method: 'POST' })
      setItems((list) => list.map((x) => (x.id === n.id ? { ...x, read: true } : x)))
      live.emit({ type: 'notifications-changed' })
    } catch (e) {
      toast.err(e)
    }
  }
  async function markAll() {
    try {
      const r = await api('/api/notifications/read-all', { method: 'POST' })
      setItems((list) => list.map((x) => ({ ...x, read: true })))
      live.emit({ type: 'notifications-changed' })
      toast.ok(`Marked ${r.updated} as read`)
    } catch (e) {
      toast.err(e)
    }
  }
  async function remove(n) {
    try {
      await api(`/api/notifications/${n.id}`, { method: 'DELETE' })
      setItems((list) => list.filter((x) => x.id !== n.id))
      live.emit({ type: 'notifications-changed' })
    } catch (e) {
      toast.err(e)
    }
  }
  async function clearRead() {
    try {
      const r = await api('/api/notifications?read_only=true', { method: 'DELETE' })
      setItems((list) => list.filter((x) => !x.read))
      live.emit({ type: 'notifications-changed' })
      toast.ok(`Deleted ${r.deleted} read notification${r.deleted === 1 ? '' : 's'}`)
    } catch (e) {
      toast.err(e)
    }
  }
  async function savePrefs(next) {
    const previous = prefs
    setPrefs({ ...prefs, ...next })
    setSaving(true)
    try {
      const body = {
        muted: next.muted ?? prefs.muted,
        email: next.email ?? prefs.email,
        browser: next.browser ?? prefs.browser,
      }
      setPrefs(await api('/api/notifications/preferences', { method: 'PUT', json: body }))
      live.emit({ type: 'notification-prefs' })
      toast.ok('Preferences saved')
    } catch (e) {
      setPrefs(previous)
      toast.err(e)
    } finally {
      setSaving(false)
    }
  }
  async function askPermission() {
    if (typeof Notification === 'undefined') return
    const result = await Notification.requestPermission()
    setPermission(result)
    if (result === 'granted') toast.ok('Browser alerts allowed')
    else toast.err('Browser alerts were not allowed. You can change this in your browser’s site settings.')
  }
  const toggle = (list, kind, on) => (on ? [...new Set([...list, kind])] : list.filter((k) => k !== kind))

  const kinds = prefs?.kinds || []
  const shown = (items || []).filter((n) =>
    filter === 'all' ? true : filter === 'unread' ? !n.read : n.kind === filter,
  )
  const unread = (items || []).filter((n) => !n.read).length

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Alerts</div>
          <h1>Notifications</h1>
          <p className="sub">
            Task results, approvals and system alerts, delivered live. Choose what reaches you and how.
          </p>
        </div>
        <div className="row">
          <button className="btn ghost" onClick={() => void clearRead()} disabled={!items?.some((n) => n.read)}>
            <Trash2 size={15} /> Clear read
          </button>
          <button className="btn primary" onClick={() => void markAll()} disabled={!unread}>
            <CheckCheck size={15} /> Mark all read
          </button>
        </div>
      </header>

      <div className="grid-main">
        <section className="panel" style={{ padding: 0 }}>
          <div className="row" style={{ padding: 12, borderBottom: '1px solid var(--line)' }}>
            {[
              ['all', `All ${items ? items.length : ''}`],
              ['unread', `Unread ${unread}`],
              ...kinds.map((k) => [k.kind, k.label]),
            ].map(([id, label]) => (
              <button key={id} className={`pill-btn ${filter === id ? 'on' : ''}`} onClick={() => setFilter(id)}>
                {label}
              </button>
            ))}
          </div>
          {items === null ? (
            <div className="pad">
              <div className="skeleton" style={{ height: 160 }} />
            </div>
          ) : shown.length === 0 ? (
            <div className="empty">
              <Bell size={24} />
              <b>You’re all caught up</b>
              <span>New alerts appear here instantly.</span>
            </div>
          ) : (
            shown.map((n) => (
              <div key={n.id} className="list-row">
                <span className={`unread-dot ${n.read ? 'read' : ''}`} aria-label={n.read ? 'Read' : 'Unread'} />
                <div className="grow">
                  <b>{n.title}</b>
                  {n.body && <small className="muted">{n.body}</small>}
                  <div className="row" style={{ marginTop: 6, gap: 8 }}>
                    <small className="muted">
                      {timeAgo(n.created_at)} · {kinds.find((k) => k.kind === n.kind)?.label || n.kind}
                    </small>
                    {n.link && (
                      <button
                        className="link-btn"
                        onClick={() => {
                          if (!n.read) void markRead(n)
                          go(n.link)
                        }}
                      >
                        Open
                      </button>
                    )}
                    {!n.read && (
                      <button className="link-btn" onClick={() => void markRead(n)}>
                        Mark read
                      </button>
                    )}
                  </div>
                </div>
                <button className="icon-btn" aria-label="Delete notification" onClick={() => void remove(n)}>
                  <Trash2 size={15} />
                </button>
              </div>
            ))
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <h3>Preferences</h3>
            {saving && <Loader2 size={14} className="spin" />}
          </div>
          {!prefs ? (
            <div className="skeleton" style={{ height: 200 }} />
          ) : (
            <div className="stack">
              {kinds.map((k) => {
                const muted = prefs.muted.includes(k.kind)
                return (
                  <div key={k.kind} className="stack" style={{ gap: 6 }}>
                    <b className="small">{k.label}</b>
                    <small className="muted">{k.description}</small>
                    <div className="row" style={{ gap: 16 }}>
                      <label className="toggle">
                        <input
                          type="checkbox"
                          checked={!muted}
                          disabled={saving}
                          onChange={(e) => void savePrefs({ muted: toggle(prefs.muted, k.kind, !e.target.checked) })}
                        />
                        {muted ? <BellOff size={13} /> : <Bell size={13} />} In app
                      </label>
                      <label
                        className="toggle"
                        title={prefs.email_available ? `Send to ${prefs.email_to}` : 'SMTP is not configured'}
                      >
                        <input
                          type="checkbox"
                          checked={prefs.email.includes(k.kind)}
                          disabled={saving || muted || !prefs.email_available}
                          onChange={(e) => void savePrefs({ email: toggle(prefs.email, k.kind, e.target.checked) })}
                        />
                        <Mail size={13} /> Email
                      </label>
                    </div>
                  </div>
                )
              })}
              {!prefs.email_available && (
                <small className="muted">Email alerts need SMTP settings in backend/.env (see Integrations).</small>
              )}
              <hr style={{ border: 0, borderTop: '1px solid var(--line)', width: '100%' }} />
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={prefs.browser}
                  disabled={saving}
                  onChange={(e) => void savePrefs({ browser: e.target.checked })}
                />
                <MonitorSmartphone size={13} /> Browser alerts while this tab is in the background
              </label>
              {prefs.browser && permission === 'default' && (
                <button className="btn ghost sm" onClick={() => void askPermission()}>
                  Allow browser alerts
                </button>
              )}
              {prefs.browser && permission === 'denied' && (
                <small className="muted">
                  Your browser blocks alerts for this site. Change it in the site settings.
                </small>
              )}
              {permission === 'unsupported' && <small className="muted">This browser does not support alerts.</small>}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

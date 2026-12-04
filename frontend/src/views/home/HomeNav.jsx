// The home page's JARVIS bar: logo with live status, the main navigation, global search, theme switcher,
// quick actions, notification drawer and the profile menu. Every item opens a real page, section or action.
import {
  Bell,
  CheckCheck,
  ChevronDown,
  Keyboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Orbit,
  Search,
  SlidersHorizontal,
  Sun,
  Trash2,
  UserRound,
  Zap,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, logout } from '../../lib/api'
import { live } from '../../lib/live'
import { navigate } from '../../lib/router'
import { getTheme, onThemeChange, setThemeMode } from '../../lib/theme'
import { toast } from '../../lib/toast'
import { NAV } from './homeData'
import { Empty, ago, useDismiss } from './kit'

const THEMES = [
  ['dark', 'Dark', Moon],
  ['light', 'Light', Sun],
  ['jarvis', 'JARVIS', Orbit],
  ['system', 'Auto', Monitor],
]

export function HomeNav({ go, user, online, model, actions, onSettings, onShortcuts, unread, reloadSummary }) {
  const [menu, setMenu] = useState(false)
  const [quick, setQuick] = useState(false)
  const [profile, setProfile] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const [theme, setTheme] = useState(() => getTheme().mode)
  useEffect(() => onThemeChange((t) => setTheme(t.mode)), [])
  const quickRef = useRef(null)
  const profileRef = useRef(null)
  useDismiss(quick, () => setQuick(false), quickRef)
  useDismiss(profile, () => setProfile(false), profileRef)

  const run = (action) => {
    setMenu(false)
    if (action.section) {
      document.getElementById(action.section)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      return
    }
    if (action.page) sessionStorage.setItem('mac.page', action.page)
    go(action.view)
  }
  const nextTheme = () => {
    const i = THEMES.findIndex(([id]) => id === theme)
    const [id, label] = THEMES[(i + 1) % THEMES.length]
    setThemeMode(id)
    toast.ok(`Theme: ${label}`)
  }
  const ThemeIcon = (THEMES.find(([id]) => id === theme) || THEMES[0])[2]
  const name = user?.name || user?.email?.split('@')[0] || 'You'

  return (
    <header className="jh-nav">
      <div className="jh-nav-row">
        <button className="jh-brand" onClick={() => run({ section: 'jh-top' })} aria-label="JARVIS AI home">
          <span className="jh-brand-mark" aria-hidden="true">
            <Orbit size={18} />
          </span>
          <span className="jh-brand-text">
            <b>JARVIS AI</b>
            <small className={online ? 'ok' : 'bad'}>
              <i aria-hidden="true" />
              {online ? (model ? 'Online' : 'Online · demo mode') : 'Offline'}
            </small>
          </span>
        </button>
        <nav className={`jh-nav-links ${menu ? 'open' : ''}`} aria-label="JARVIS">
          {NAV.map(([id, label, Icon, action]) => (
            <button key={id} onClick={() => run(action)} className={id === 'home' ? 'on' : ''}>
              <Icon size={15} aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>
        <div className="jh-nav-tools">
          <button
            className="jh-icon-btn"
            onClick={() => live.emit({ type: 'open-search', data: {} })}
            aria-label="Search (Ctrl+K)"
            data-tip="Search · Ctrl K"
          >
            <Search size={17} />
          </button>
          <button
            className="jh-icon-btn"
            onClick={nextTheme}
            aria-label={`Theme: ${theme}. Switch theme`}
            data-tip="Theme"
          >
            <ThemeIcon size={17} />
          </button>
          <div className="jh-pop-wrap" ref={quickRef}>
            <button
              className="jh-icon-btn"
              onClick={() => setQuick((o) => !o)}
              aria-haspopup="menu"
              aria-expanded={quick}
              aria-label="Quick actions"
              data-tip="Quick actions"
            >
              <Zap size={17} />
            </button>
            {quick && (
              <div className="jh-pop" role="menu">
                {actions.map(([label, Icon, fn, key]) => (
                  <button
                    key={label}
                    role="menuitem"
                    onClick={() => {
                      setQuick(false)
                      fn()
                    }}
                  >
                    <Icon size={15} aria-hidden="true" />
                    <span>{label}</span>
                    {key && <kbd>{key}</kbd>}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            className="jh-icon-btn"
            onClick={() => setDrawer(true)}
            aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
            data-tip="Notifications"
          >
            <Bell size={17} />
            {unread > 0 && <em className="jh-count">{unread > 9 ? '9+' : unread}</em>}
          </button>
          <div className="jh-pop-wrap" ref={profileRef}>
            <button
              className="jh-profile"
              onClick={() => setProfile((o) => !o)}
              aria-haspopup="menu"
              aria-expanded={profile}
              aria-label={`Account: ${name}`}
            >
              <span className="jh-avatar" aria-hidden="true">
                {name[0]?.toUpperCase()}
              </span>
              <ChevronDown size={14} aria-hidden="true" />
            </button>
            {profile && (
              <div className="jh-pop right" role="menu">
                <div className="jh-pop-head">
                  <b>{name}</b>
                  <small>{user?.email}</small>
                  {user?.role && <small className="jh-cap">{user.role.replace('_', ' ')}</small>}
                </div>
                {[
                  ['Profile & security', UserRound, () => go('profile')],
                  ['Home preferences', SlidersHorizontal, onSettings],
                  ['Keyboard shortcuts', Keyboard, onShortcuts],
                  [
                    'Sign out',
                    LogOut,
                    async () => {
                      await logout()
                      navigate('/login', { replace: true })
                    },
                  ],
                ].map(([label, Icon, fn]) => (
                  <button
                    key={label}
                    role="menuitem"
                    onClick={() => {
                      setProfile(false)
                      fn()
                    }}
                  >
                    <Icon size={15} aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            className="jh-icon-btn jh-menu-btn"
            onClick={() => setMenu((o) => !o)}
            aria-expanded={menu}
            aria-label="Sections"
          >
            <Menu size={18} />
          </button>
        </div>
      </div>
      {drawer && <NotificationDrawer go={go} onClose={() => setDrawer(false)} onChange={reloadSummary} />}
    </header>
  )
}

function NotificationDrawer({ go, onClose, onChange }) {
  const [items, setItems] = useState(null)
  const [error, setError] = useState('')
  const ref = useRef(null)
  const load = useCallback(
    () =>
      api('/api/notifications')
        .then((r) => {
          setItems(r)
          setError('')
        })
        .catch((e) => setError(e.message)),
    [],
  )
  useEffect(() => {
    void load()
    return live.on('notification', load)
  }, [load])
  useEffect(() => {
    ref.current?.focus()
    const onKey = (e) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  const act = async (fn) => {
    try {
      await fn()
      await load()
      onChange?.()
    } catch (e) {
      toast.err(e)
    }
  }
  return (
    <div className="jh-drawer-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="jh-drawer" role="dialog" aria-modal="true" aria-label="Notifications" tabIndex={-1} ref={ref}>
        <header>
          <h2>
            <Bell size={17} aria-hidden="true" /> Notifications
          </h2>
          <div className="jh-row">
            <button
              className="jh-btn sm"
              disabled={!items?.some((n) => !n.read)}
              onClick={() => act(() => api('/api/notifications/read-all', { method: 'POST' }))}
            >
              <CheckCheck size={14} aria-hidden="true" /> Mark all read
            </button>
            <button className="jh-icon-btn" onClick={onClose} aria-label="Close notifications">
              ×
            </button>
          </div>
        </header>
        {error && <p className="jh-error-text">{error}</p>}
        {items === null && !error && <p className="jh-muted pad">Loading…</p>}
        {items?.length === 0 && <Empty icon={Bell} title="You're all caught up" />}
        <ul className="jh-notes-list">
          {(items || []).map((n) => (
            <li key={n.id} className={n.read ? '' : 'unread'}>
              <button
                className="jh-note-open"
                onClick={() => {
                  if (!n.read) void act(() => api(`/api/notifications/${n.id}/read`, { method: 'POST' }))
                  if (n.link) {
                    onClose()
                    go(n.link)
                  }
                }}
              >
                <b>{n.title}</b>
                {n.body && <span>{n.body}</span>}
                <time>{ago(n.created_at)}</time>
              </button>
              <button
                className="jh-icon-btn"
                aria-label={`Delete notification: ${n.title}`}
                onClick={() => act(() => api(`/api/notifications/${n.id}`, { method: 'DELETE' }))}
              >
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  )
}

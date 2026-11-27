import {
  BookOpen,
  Bot,
  Brain,
  Coins,
  Home as HomeIcon,
  LayoutDashboard,
  ListChecks,
  ListTodo,
  Loader2,
  Menu,
  ScrollText,
  Settings as SettingsIcon,
  Shield,
  ShieldCheck,
  Sparkles,
  UserRound,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Notifications } from './components/Notifications'
import { api, checkHealth, currentUser, onSessionChange, openEventFeed, restoreSession } from './lib/api'
import { live } from './lib/live'
import { Admin } from './views/Admin'
import { Agents } from './views/Agents'
import { Approvals } from './views/Approvals'
import { Audit } from './views/Audit'
import { Home } from './views/Home'
import { Jobs } from './views/Jobs'
import { Knowledge } from './views/Knowledge'
import { Login } from './views/Login'
import { Memory } from './views/Memory'
import { Overview } from './views/Overview'
import { Profile } from './views/Profile'
import { Settings } from './views/Settings'
import { Tasks } from './views/Tasks'
import { Usage } from './views/Usage'
import { Workspace } from './views/Workspace'

const NAV = [
  { id: 'home', label: 'Home', icon: HomeIcon },
  { id: 'overview', label: 'Command Center', icon: LayoutDashboard },
  { id: 'workspace', label: 'AI Workspace', icon: Sparkles },
  { id: 'jobs', label: 'Task Manager', icon: ListTodo },
  { id: 'agents', label: 'Agent Center', icon: Bot },
  { id: 'approvals', label: 'Approvals', icon: ShieldCheck },
  { id: 'tasks', label: 'Reminders', icon: ListChecks },
  { id: 'knowledge', label: 'Knowledge (RAG)', icon: BookOpen },
  { id: 'memory', label: 'Memory', icon: Brain },
  { id: 'usage', label: 'Usage & Costs', icon: Coins },
  { id: 'audit', label: 'Activity log', icon: ScrollText },
  { id: 'settings', label: 'Settings', icon: SettingsIcon },
  { id: 'admin', label: 'Admin', icon: Shield, admin: true },
]
const isDesktop = typeof window !== 'undefined' && 'copilotDesktop' in window

export default function App() {
  const [user, setUser] = useState(currentUser())
  const [booting, setBooting] = useState(true)

  useEffect(() => {
    const off = onSessionChange(setUser)
    restoreSession().finally(() => setBooting(false))
    return off
  }, [])

  if (booting) {
    return (
      <div className="boot">
        <Loader2 size={22} className="spin" /> Loading your workspace…
      </div>
    )
  }
  return user ? <Shell user={user} setUser={setUser} /> : <Login />
}

function Shell({ user, setUser }) {
  const [view, setView] = useState('home')
  const [health, setHealth] = useState('checking')
  const [feed, setFeed] = useState('offline')
  const [system, setSystem] = useState(null)
  const [agents, setAgents] = useState([])
  const [pending, setPending] = useState(0)
  const [activeJobs, setActiveJobs] = useState(0)
  const [agent, setAgent] = useState('auto')
  const [menuOpen, setMenuOpen] = useState(false)
  const [conversationToOpen, setConversationToOpen] = useState(null)

  const refresh = useCallback(async () => {
    const h = await checkHealth()
    setHealth(h ? 'online' : 'offline')
    if (!h) return
    try {
      const [sys, ags, appr, stats] = await Promise.all([
        api('/api/system'),
        api('/api/agents'),
        api('/api/approvals?status=pending'),
        api('/api/jobs-stats'),
      ])
      setSystem(sys)
      setAgents(ags)
      setPending(appr.length)
      const s = stats.by_status || {}
      setActiveJobs((s.queued || 0) + (s.running || 0) + (s.paused || 0))
    } catch {
      /* a 401 that can't be refreshed signs the user out via the session listener */
    }
  }, [])

  useEffect(() => {
    void refresh()
    const t = setInterval(refresh, 15000)
    const close = openEventFeed((ev) => live.emit(ev), setFeed)
    const offJob = live.on('job', () => void refresh())
    const offNotif = live.on('notification', ({ data }) => data.kind === 'approval.required' && void refresh())
    return () => {
      clearInterval(t)
      close()
      offJob()
      offNotif()
    }
  }, [refresh])

  const go = (v) => {
    setView(v)
    setMenuOpen(false)
    window.scrollTo({ top: 0 })
  }
  const pickAgent = (id) => {
    setAgent(id)
    go('workspace')
  }
  const openConversation = (id) => {
    setConversationToOpen(id)
    go('workspace')
  }
  const nav = NAV.filter((n) => !n.admin || user.role === 'admin')
  const title = [...nav, { id: 'profile', label: 'Profile' }].find((n) => n.id === view)?.label

  return (
    <div className="app">
      <aside className={`sidebar ${menuOpen ? 'open' : ''}`}>
        <div className="brand">
          <div className="brand-mark">AI</div>
          <div>
            <b>AAMIR AI</b>
            <small>COPILOT STUDIO</small>
          </div>
          <button className="icon-btn mobile-only" aria-label="Close menu" onClick={() => setMenuOpen(false)}>
            <X size={18} />
          </button>
        </div>
        <nav>
          {nav.map(({ id, label, icon: Icon }) => (
            <button key={id} className={`nav ${view === id ? 'on' : ''}`} onClick={() => go(id)}>
              <Icon size={17} /> <span>{label}</span>
              {id === 'approvals' && pending > 0 && <em className="badge">{pending}</em>}
              {id === 'jobs' && activeJobs > 0 && <em className="badge cyan">{activeJobs}</em>}
            </button>
          ))}
        </nav>
        <div className="status-card">
          <div>
            <span className={`led ${health}`} /> Backend {health}
            <span className={`led ${feed === 'live' ? 'online' : 'checking'} ml`} title="Live updates" />
          </div>
          <small>
            {system ? (system.model_available ? `${system.provider} · ${system.model}` : 'demo mode — no model') : '—'}
          </small>
          {isDesktop && <small className="cyan-t">Desktop app</small>}
        </div>
        <button className={`user-chip ${view === 'profile' ? 'on' : ''}`} onClick={() => go('profile')}>
          <span className="avatar-sm">{(user.name || user.email)[0].toUpperCase()}</span>
          <span className="user-chip-text">
            <b>{user.name || user.email.split('@')[0]}</b>
            <small>{user.role === 'admin' ? 'Administrator' : user.email}</small>
          </span>
          <UserRound size={15} />
        </button>
      </aside>
      {menuOpen && <div className="scrim" onClick={() => setMenuOpen(false)} />}

      <main className="main">
        <header className="topbar">
          <button className="icon-btn mobile-only" aria-label="Open menu" onClick={() => setMenuOpen(true)}>
            <Menu size={19} />
          </button>
          <span className="crumb">
            Copilot <i>/</i> {title}
          </span>
          <div className="topbar-right">
            <span className={`pill ${health}`}>
              <span className={`led ${health}`} />
              <span>
                {health === 'online' ? 'System online' : health === 'checking' ? 'Connecting' : 'Backend offline'}
              </span>
            </span>
            <Notifications go={go} />
          </div>
        </header>

        {health === 'offline' && (
          <div className="banner">
            Cannot reach the backend. Start it with <code>uvicorn app.main:app --reload</code> in /backend, or change
            the server URL in Settings.
            <button className="btn ghost sm" onClick={() => go('settings')}>
              Settings
            </button>
          </div>
        )}

        <div className="content">
          {view === 'home' && <Home go={go} agentsCount={agents.length} />}
          {view === 'overview' && <Overview agents={agents} system={system} go={go} pickAgent={pickAgent} />}
          <div hidden={view !== 'workspace'} className="workspace-host">
            <Workspace
              agents={agents}
              agent={agent}
              setAgent={setAgent}
              visible={view === 'workspace'}
              conversationToOpen={conversationToOpen}
              onConversationOpened={() => setConversationToOpen(null)}
              onOpenApprovals={() => go('approvals')}
              onRunFinished={() => void refresh()}
            />
          </div>
          {view === 'jobs' && <Jobs agents={agents} openConversation={openConversation} />}
          {view === 'agents' && <Agents pickAgent={pickAgent} isAdmin={user.role === 'admin'} />}
          {view === 'approvals' && <Approvals onChange={() => void refresh()} />}
          {view === 'tasks' && <Tasks />}
          {view === 'knowledge' && <Knowledge />}
          {view === 'memory' && <Memory />}
          {view === 'usage' && <Usage />}
          {view === 'audit' && <Audit />}
          {view === 'settings' && <Settings system={system} onSaved={() => void refresh()} />}
          {view === 'profile' && <Profile me={user} onUpdated={setUser} />}
          {view === 'admin' && user.role === 'admin' && <Admin me={user} />}
        </div>
      </main>
    </div>
  )
}

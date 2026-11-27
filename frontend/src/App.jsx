import {
  BookOpen,
  Home as HomeIcon,
  Bot,
  LayoutDashboard,
  ListChecks,
  Menu,
  ScrollText,
  Settings as SettingsIcon,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, checkHealth } from './lib/api'
import { Agents } from './views/Agents'
import { Home } from './views/Home'
import { Approvals } from './views/Approvals'
import { Audit } from './views/Audit'
import { Knowledge } from './views/Knowledge'
import { Overview } from './views/Overview'
import { Settings } from './views/Settings'
import { Tasks } from './views/Tasks'
import { Workspace } from './views/Workspace'
const NAV = [
  { id: 'home', label: 'Home', icon: HomeIcon },
  { id: 'overview', label: 'Command Center', icon: LayoutDashboard },
  { id: 'workspace', label: 'AI Workspace', icon: Sparkles },
  { id: 'agents', label: 'Agents & Tools', icon: Bot },
  { id: 'approvals', label: 'Approvals', icon: ShieldCheck },
  { id: 'tasks', label: 'Tasks', icon: ListChecks },
  { id: 'knowledge', label: 'Knowledge', icon: BookOpen },
  { id: 'audit', label: 'Audit log', icon: ScrollText },
  { id: 'settings', label: 'Settings', icon: SettingsIcon },
]
const isDesktop = typeof window !== 'undefined' && 'copilotDesktop' in window
export default function App() {
  const [view, setView] = useState('home')
  const [health, setHealth] = useState('checking')
  const [authError, setAuthError] = useState('')
  const [system, setSystem] = useState(null)
  const [agents, setAgents] = useState([])
  const [pending, setPending] = useState(0)
  const [agent, setAgent] = useState('auto')
  const [menuOpen, setMenuOpen] = useState(false)
  const refresh = useCallback(async () => {
    const h = await checkHealth()
    setHealth(h ? 'online' : 'offline')
    if (!h) return
    try {
      const [sys, ags, appr] = await Promise.all([
        api('/api/system'),
        api('/api/agents'),
        api('/api/approvals?status=pending'),
      ])
      setSystem(sys)
      setAgents(ags)
      setPending(appr.length)
      setAuthError('')
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 503)) setAuthError(e.message)
    }
  }, [])
  useEffect(() => {
    void refresh()
    const t = setInterval(refresh, 10000)
    return () => clearInterval(t)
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
  const title = NAV.find((n) => n.id === view)?.label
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
          {NAV.map(({ id, label, icon: Icon }) => (
            <button key={id} className={`nav ${view === id ? 'on' : ''}`} onClick={() => go(id)}>
              <Icon size={17} /> <span>{label}</span>
              {id === 'approvals' && pending > 0 && <em className="badge">{pending}</em>}
            </button>
          ))}
        </nav>
        <div className="evolution">
          <small>AGENT MODE</small>
          <div className="evo-row">
            <span className="evo-dot" />{' '}
            <div>
              <b>Hybrid autonomy</b>
              <p>Agents act freely on safe tools and pause for approval on risky ones.</p>
            </div>
          </div>
        </div>
        <div className="status-card">
          <div>
            <span className={`led ${health}`} /> Backend {health}
          </div>
          <small>
            {system ? (system.model_available ? `${system.provider} · ${system.model}` : 'demo mode — no model') : '—'}
          </small>
          {isDesktop && <small className="cyan-t">Desktop app</small>}
        </div>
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
              {health === 'online' ? 'System online' : health === 'checking' ? 'Connecting' : 'Backend offline'}
            </span>
          </div>
        </header>

        {(health === 'offline' || authError) && (
          <div className="banner">
            {health === 'offline'
              ? 'Cannot reach the backend. Start it with: uvicorn app.main:app --reload (in /backend), or set the URL in Settings.'
              : `${authError} Open Settings to enter the API key.`}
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
              onOpenApprovals={() => go('approvals')}
              onRunFinished={() => void refresh()}
            />
          </div>
          {view === 'agents' && <Agents agents={agents} pickAgent={pickAgent} />}
          {view === 'approvals' && <Approvals onChange={() => void refresh()} />}
          {view === 'tasks' && <Tasks />}
          {view === 'knowledge' && <Knowledge />}
          {view === 'audit' && <Audit />}
          {view === 'settings' && <Settings system={system} onSaved={() => void refresh()} />}
        </div>
      </main>
    </div>
  )
}

import {
  AlertTriangle,
  Atom,
  Mic,
  Power,
  MessageSquareText,
  History,
  UsersRound,
  Building2,
  Target,
  Activity,
  BrainCircuit,
  Orbit,
  Bug,
  Library,
  MonitorSmartphone,
  Siren,
  Waypoints,
  BookOpenCheck,
  Crosshair,
  FileWarning,
  FlaskRound,
  Radar,
  ShieldHalf,
  SquareTerminal,
  Wrench,
  Zap,
  BarChart3,
  Command as CommandIcon,
  Gauge,
  Compass,
  Plane,
  ReceiptText,
  Scale,
  Search as SearchIcon,
  SlidersHorizontal,
  CalendarDays,
  ClipboardCheck,
  Handshake,
  LineChart,
  Link2,
  Palette,
  PenSquare,
  FlaskConical,
  Newspaper,
  ClipboardList,
  Headset,
  PhoneCall,
  Settings2,
  Users,
  Bell,
  BookOpen,
  Bot,
  Brain,
  CheckCircle2,
  Cpu,
  LayoutDashboard,
  LifeBuoy,
  ListChecks,
  Loader2,
  Menu,
  MessageSquare,
  Moon,
  Plug,
  Puzzle,
  ScrollText,
  Search,
  Settings as SettingsIcon,
  Share2,
  Shield,
  ShieldCheck,
  Sun,
  UserRound,
  IdCard,
  Clapperboard,
  Wand2,
  Workflow,
  X,
  XCircle,
  Network,
  House,
  Rocket,
  FolderKanban,
  Route,
  Contact,
} from 'lucide-react'
import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react'
import { ConsentBanner } from './components/ConsentBanner'
import { JarvisDock } from './components/JarvisDock'
import { Logo } from './components/Logo'
import { Notifications } from './components/Notifications'
import { AccountMenu } from './components/AccountMenu'
import { SearchPalette } from './components/SearchPalette'
import {
  api,
  can,
  checkHealth,
  currentUser,
  getApiBase,
  onSessionChange,
  openEventFeed,
  restoreSession,
  serverUnreachable,
} from './lib/api'
import { trackPage } from './lib/analytics'
import { navigate, usePath } from './lib/router'
import { PublicSite } from './site/PublicSite'

// the projects showcase (/projects) is its own chunk, so the app and public site don't download it
const Portfolio = lazy(() => import('./site/portfolio/Portfolio').then((m) => ({ default: m.Portfolio })))
import { BRAND } from './lib/brand'
import { HUES, PAGES } from './lib/pages'
import { useI18n } from './lib/i18n'
import { live } from './lib/live'
import { ThemeMenu } from './components/ThemeMenu'
import { BottomNav } from './components/BottomNav'
import { Admin } from './views/Admin'
import { Agents } from './views/Agents'
import { Analytics } from './views/Analytics'
import { Approvals } from './views/Approvals'
import { Audit } from './views/Audit'
import { Help } from './views/Help'
import { Home } from './views/Home'
import { JarvisHome } from './views/home/JarvisHome'
import { Integrations } from './views/Integrations'
import { Automation } from './views/Automation'
import { MlStudio } from './views/MlStudio'
import { SiteContent } from './views/SiteContent'
import { CallCenter } from './views/support/CallCenter'
import { SalesLeads } from './views/support/SalesLeads'
import { CallCatalog } from './views/support/CallCatalog'
import { SupportCases } from './views/support/SupportCases'
import { SupportCustomers } from './views/support/SupportCustomers'
import { SupportOverview } from './views/support/SupportOverview'
import { SupportSettings } from './views/support/SupportSettings'
import { AssistantDashboard } from './views/assistant/AssistantDashboard'
import { AssistantInstructions } from './views/assistant/AssistantInstructions'
import { CallHistory } from './views/assistant/CallHistory'
import { FollowUps } from './views/assistant/FollowUps'
import { HumanAgents } from './views/assistant/HumanAgents'
import { CallAnalytics } from './views/assistant/CallAnalytics'
import { CommandCenter } from './views/control/CommandCenter'
import { CyberAcademy } from './views/cyber/CyberAcademy'
import { CyberControl } from './views/cyber/CyberControl'
import { CyberDashboard } from './views/cyber/CyberDashboard'
import { CyberDevices } from './views/cyber/CyberDevices'
import { CyberIncidents } from './views/cyber/CyberIncidents'
import { CyberLibrary } from './views/cyber/CyberLibrary'
import { CyberNetworkMap } from './views/cyber/CyberNetworkMap'
import { CyberVulns } from './views/cyber/CyberVulns'
import { CyberLab } from './views/cyber/CyberLab'
import { CyberReports } from './views/cyber/CyberReports'
import { CyberSoc } from './views/cyber/CyberSoc'
import { CyberAlerts } from './views/cyber/CyberAlerts'
import { CyberTargets } from './views/cyber/CyberTargets'
import { CyberTerminal } from './views/cyber/CyberTerminal'
import { CyberTools } from './views/cyber/CyberTools'
import { HackCenter } from './views/cyber/HackCenter'
import { Jarvis } from './views/jarvis/Jarvis'
import { ControlCenter } from './views/control/ControlCenter'
import { FleetCenter } from './views/fleet/FleetCenter'
import { AgentNetwork } from './views/fleet/AgentNetwork'
import { AgentObservability } from './views/fleet/AgentObservability'
import { UltronCore } from './views/ultron/UltronCore'
import { Altron } from './views/altron/Altron'
import { MyProfile } from './views/myprofile/MyProfile'
import { CreatorStudio } from './views/creator/CreatorStudio'
import { CrmStudio } from './views/crm/CrmStudio'
import { AutopilotHome } from './views/autopilot/AutopilotHome'
import { ModelRouter } from './views/autopilot/ModelRouter'
import { ProjectView } from './views/autopilot/ProjectView'
import { Projects } from './views/autopilot/Projects'
import { SocialAccounts } from './views/social/SocialAccounts'
import { TravelBookings } from './views/travel/TravelBookings'
import { TravelCompare } from './views/travel/TravelCompare'
import { TravelDestinations } from './views/travel/TravelDestinations'
import { TravelOverview } from './views/travel/TravelOverview'
import { TravelSearch } from './views/travel/TravelSearch'
import { TravelSettings } from './views/travel/TravelSettings'
import { SocialAnalytics } from './views/social/SocialAnalytics'
import { SocialCalendar } from './views/social/SocialCalendar'
import { SocialCreate } from './views/social/SocialCreate'
import { SocialLeads } from './views/social/SocialLeads'
import { SocialOverview } from './views/social/SocialOverview'
import { SocialPosts } from './views/social/SocialPosts'
import { SocialSettings } from './views/social/SocialSettings'
import { Knowledge } from './views/Knowledge'
import { Login } from './views/Login'
import { Mcp } from './views/Mcp'
import { Memory } from './views/Memory'
import { MemoryGraph } from './views/MemoryGraph'
import { Models } from './views/Models'
import { NotificationCenter } from './views/NotificationCenter'
import { Overview } from './views/Overview'
import { Profile } from './views/Profile'
import { Settings } from './views/Settings'
import { SharedConversation } from './views/SharedConversation'
import { Tasks } from './views/Tasks'
import { Workspace } from './views/Workspace'

// Sidebar: the 15 primary sections, grouped, plus approvals/reminders/memory/activity/admin.
const NAV_GROUPS = [
  {
    label: 'JARVIS',
    items: [
      {
        id: 'altron',
        label: 'ALTRON',
        icon: Radar,
        hint: 'Your personal AI: greets you, asks what to do, solves PC, social media and Gmail tasks',
      },
      { id: 'jarvis', label: 'JARVIS', icon: Orbit, hint: 'Local-first voice assistant, briefing, research, monitors' },
      { id: 'ultron', label: 'ULTRON Core', icon: Atom, hint: 'Command dashboard: live core, objectives, health' },
    ],
  },
  {
    label: 'AI Autopilot',
    items: [
      {
        id: 'autopilot',
        label: 'Autopilot',
        icon: Rocket,
        hint: 'Describe a project: AI plans, builds, tests and fixes it',
      },
      {
        id: 'projects',
        label: 'My Projects',
        icon: FolderKanban,
        hint: 'Projects, progress, code, builds and versions',
      },
      {
        id: 'model-router',
        label: 'Model router',
        icon: Route,
        hint: 'Which AI model does which task; usage and cost',
      },
    ],
  },
  {
    label: 'Workspace',
    items: [
      { id: 'home', label: 'Home', icon: House, hint: 'Your JARVIS home: chat, voice, agents, monitoring, tasks' },
      { id: 'overview', label: 'Dashboard', icon: LayoutDashboard, hint: 'Live system overview and analytics' },
      { id: 'command', label: 'Command Center', icon: CommandIcon, hint: 'Voice or text: one command, real execution' },
      {
        id: 'control',
        label: 'Control Center',
        icon: Gauge,
        hint: 'Tasks, agents, automations, health, emergency stop',
      },
      { id: 'workspace', label: 'AI Chat', icon: MessageSquare, hint: 'Chat with the multi-agent orchestrator' },
      { id: 'knowledge', label: 'Knowledge Base', icon: BookOpen, hint: 'Upload and search documents (RAG)' },
      { id: 'memory', label: 'Memory', icon: Brain, hint: 'Long-term memory you approved' },
      {
        id: 'memory-center',
        label: 'Memory Center',
        icon: BrainCircuit,
        hint: 'Memories, documents and projects as one brain map',
      },
    ],
  },
  {
    label: 'Agents & automation',
    items: [
      { id: 'agents', label: 'AI Agents', icon: Bot, hint: 'Specialist agents, status and tools' },
      {
        id: 'agent-control',
        label: 'Multi-Agent Control',
        icon: Network,
        hint: '27 specialist agents: tasks, tools, permissions and approvals',
      },
      {
        id: 'agent-network',
        label: 'Agent Network',
        icon: Share2,
        hint: 'Live topology: agents, models, MCP servers, knowledge',
      },
      {
        id: 'agent-observability',
        label: 'Agent Observability',
        icon: Activity,
        hint: 'Per-agent latency, p95, throughput and failures',
      },
      { id: 'builder', label: 'Agent Builder', icon: Wand2, hint: 'Create custom agents with roles and tools' },
      { id: 'jobs', label: 'Automation', icon: Workflow, hint: 'Background tasks: queue, priorities, retries' },
      { id: 'ml', label: 'ML Studio', icon: FlaskConical, hint: 'Train, evaluate and use machine-learning models' },
      { id: 'approvals', label: 'Approvals', icon: ShieldCheck, hint: 'Sensitive actions waiting for you' },
      { id: 'tasks', label: 'Reminders', icon: ListChecks, hint: 'Tasks and reminders' },
    ],
  },
  {
    label: 'Cyber Command',
    items: [
      {
        id: 'cyber',
        label: 'Security command',
        icon: ShieldHalf,
        hint: 'Topology, incidents, posture and live alerts',
      },
      {
        id: 'cyber-alerts',
        label: 'Critical alerts',
        icon: AlertTriangle,
        hint: 'Live threat wall: alerts by severity',
      },
      { id: 'cyber-hack', label: '⚡ HACK', icon: Zap, hint: 'Authorized security assessments with live control' },
      { id: 'cyber-network', label: 'Network map', icon: Waypoints, hint: 'Force-directed map and device list' },
      {
        id: 'cyber-devices',
        label: 'Devices',
        icon: MonitorSmartphone,
        hint: 'Consent-based device enrollment and health',
      },
      { id: 'cyber-vulns', label: 'Vulnerabilities', icon: Bug, hint: 'Findings, CVE/CVSS (NVD) and CISA KEV' },
      { id: 'cyber-incidents', label: 'Incidents', icon: Siren, hint: 'Detect → contain → recover with playbooks' },
      { id: 'cyber-soc', label: 'SOC monitor', icon: Activity, hint: 'Live host, network and sign-in monitoring' },
      { id: 'cyber-targets', label: 'Targets & scope', icon: Crosshair, hint: 'Authorize what may be tested' },
      { id: 'cyber-tools', label: 'Tool center', icon: Wrench, hint: 'Security tools with real install status' },
      {
        id: 'cyber-terminal',
        label: 'Security terminal',
        icon: SquareTerminal,
        hint: 'Sandboxed allowlisted terminal',
      },
      {
        id: 'cyber-library',
        label: 'Command library',
        icon: Library,
        hint: 'Syntax, parameters, risk and permissions',
      },
      { id: 'cyber-lab', label: 'Lab center', icon: FlaskRound, hint: 'Practice containers and analysis toolkit' },
      { id: 'cyber-academy', label: 'Academy & intel', icon: BookOpenCheck, hint: 'Lessons, CTF, MITRE ATT&CK' },
      { id: 'cyber-reports', label: 'Security reports', icon: FileWarning, hint: 'Findings, evidence and exports' },
      { id: 'cyber-control', label: 'Cyber control', icon: Radar, hint: 'Agents, jobs, policy, emergency stop' },
    ],
  },
  {
    label: 'CRM',
    items: [
      {
        id: 'crm',
        label: 'UltraCRM',
        icon: Contact,
        hint: 'WhatsApp AI inbox, leads, deals pipeline, tickets with SLAs, tasks and voice commands',
      },
    ],
  },
  {
    label: 'Customer support',
    items: [
      {
        id: 'support',
        label: 'Support overview',
        icon: Headset,
        hint: 'Detected problems, KPIs and the priority queue',
      },
      { id: 'support-issues', label: 'Cases', icon: ClipboardList, hint: 'Customer issues and their full lifecycle' },
      { id: 'support-customers', label: 'Customers', icon: Users, hint: 'Customer records, consent and preferences' },
      { id: 'support-calls', label: 'Call center', icon: PhoneCall, hint: 'Live calls, transcripts and test calls' },
      {
        id: 'support-leads',
        label: 'Leads & bookings',
        icon: Target,
        hint: 'Leads the AI call agent qualified, visits booked, follow-ups',
      },
      {
        id: 'support-catalog',
        label: 'Catalog & pricing',
        icon: Building2,
        hint: 'Projects, services and products with live price and availability',
      },
      {
        id: 'support-settings',
        label: 'Support settings',
        icon: Settings2,
        hint: 'Calling rules, priorities and integrations',
      },
    ],
  },
  {
    label: 'AI call assistant',
    items: [
      { id: 'assistant', label: 'Call assistant', icon: Power, hint: 'Turn the AI on or off; live calls; setup' },
      {
        id: 'assistant-instructions',
        label: 'AI instructions',
        icon: MessageSquareText,
        hint: 'Tell your AI how to handle calls',
      },
      { id: 'assistant-history', label: 'Call history', icon: History, hint: 'Search, filter, export every call' },
      { id: 'assistant-followups', label: 'Follow-ups', icon: ClipboardCheck, hint: 'Approve post-call actions' },
      { id: 'assistant-agents', label: 'Human agents', icon: UsersRound, hint: 'Who takes over from the AI' },
      { id: 'assistant-analytics', label: 'Call analytics', icon: BarChart3, hint: 'Numbers from real calls' },
    ],
  },
  {
    label: 'Travel & bookings',
    items: [
      { id: 'travel', label: 'Travel overview', icon: Plane, hint: 'Trips, bookings, spending and activity' },
      {
        id: 'travel-search',
        label: 'Search & book',
        icon: SearchIcon,
        hint: 'Flights, hotels, trains, cabs, food, shopping',
      },
      { id: 'travel-compare', label: 'Price comparison', icon: Scale, hint: 'Compare by final payable amount' },
      {
        id: 'travel-destinations',
        label: 'Destinations & trips',
        icon: Compass,
        hint: 'Research places, plan itineraries',
      },
      {
        id: 'travel-bookings',
        label: 'My bookings',
        icon: ReceiptText,
        hint: 'Status, verification, cancellations, refunds',
      },
      {
        id: 'travel-settings',
        label: 'Travel settings',
        icon: SlidersHorizontal,
        hint: 'Permission, limits, travellers',
      },
    ],
  },
  {
    label: 'Social media',
    items: [
      { id: 'social', label: 'Social overview', icon: Share2, hint: 'Posts, accounts, weekly targets and activity' },
      {
        id: 'creator',
        label: 'Creator Studio',
        icon: Clapperboard,
        hint: 'YouTube & Instagram: scored content opportunities, scripts, voiceover, thumbnails',
      },
      {
        id: 'social-create',
        label: 'Create content',
        icon: PenSquare,
        hint: 'Research, AI writing and branded graphics',
      },
      {
        id: 'social-posts',
        label: 'Posts & approvals',
        icon: ClipboardCheck,
        hint: 'Approve, publish, verify, history',
      },
      { id: 'social-calendar', label: 'Content calendar', icon: CalendarDays, hint: 'Scheduled and published posts' },
      { id: 'social-accounts', label: 'Social accounts', icon: Link2, hint: 'Connect platforms with official APIs' },
      {
        id: 'social-analytics',
        label: 'Social analytics',
        icon: LineChart,
        hint: 'Real metrics, reports and insights',
      },
      { id: 'social-leads', label: 'Leads', icon: Handshake, hint: 'Enquiries from social media and reply drafts' },
      {
        id: 'social-settings',
        label: 'Brand & automation',
        icon: Palette,
        hint: 'Brand facts, approval mode, autopilot',
      },
    ],
  },
  {
    label: 'Platform',
    items: [
      { id: 'models', label: 'AI Models', icon: Cpu, hint: 'Language models and per-agent models' },
      { id: 'mcp', label: 'MCP Servers', icon: Plug, hint: 'Model Context Protocol connections and tools' },
      { id: 'integrations', label: 'Integrations', icon: Puzzle, hint: 'Connection status of external services' },
      { id: 'analytics', label: 'Analytics', icon: BarChart3, hint: 'Performance, usage and costs' },
      { id: 'notifications', label: 'Notifications', icon: Bell, hint: 'Alerts and notification preferences' },
    ],
  },
  {
    label: 'Account',
    items: [
      { id: 'settings', label: 'Settings', icon: SettingsIcon, hint: 'Appearance and connection' },
      { id: 'help', label: 'Help & Support', icon: LifeBuoy, hint: 'Guides, shortcuts and diagnostics' },
      { id: 'profile', label: 'Profile', icon: UserRound, hint: 'Your account and data' },
      {
        id: 'my-profile',
        label: 'My public profile',
        icon: IdCard,
        hint: 'Your portfolio site, GitHub and LeetCode in one place, refreshed daily',
      },
      { id: 'audit', label: 'Activity log', icon: ScrollText, hint: 'Audit trail of actions' },
      {
        id: 'admin-content',
        label: 'Website content',
        icon: Newspaper,
        hint: 'Blog posts and the contact inbox',
        permission: 'content.manage',
      },
      { id: 'admin', label: 'Admin', icon: Shield, hint: 'Users and system administration', permission: 'users.view' },
    ],
  },
]
// sidebar colours for items without their own page entry
const NAV_HUES = { workspace: 'violet', overview: 'blue', 'cyber-hack': 'rose', jarvis: 'cyan' }
const LEGACY = { home: 'Home', usage: 'Analytics', project: 'Project' }
const isDesktop = typeof window !== 'undefined' && 'copilotDesktop' in window

const AUTH_ROUTES = {
  '/login': 'login',
  '/register': 'register',
  '/forgot-password': 'forgot',
  '/reset-password': 'forgot',
}

function Redirect({ to }) {
  useEffect(() => navigate(to, { replace: true }), [to])
  return null
}

/** Web: public site, sign-in pages and the signed-in app under /app. Desktop: straight into the app. */
function Routes({ user, setUser }) {
  const path = usePath()
  // a read-only conversation someone shared (public link, no sign-in)
  if (path.startsWith('/share/')) return <SharedConversation token={decodeURIComponent(path.slice('/share/'.length))} />
  // projects showcase: public, no sign-in, on web and desktop
  if (path === '/projects' || path.startsWith('/projects/')) {
    return (
      <Suspense
        fallback={
          <div className="boot" role="status">
            <Loader2 size={22} className="spin" aria-hidden="true" />
          </div>
        }
      >
        <Portfolio />
      </Suspense>
    )
  }
  if (isDesktop) return user ? <Shell user={user} setUser={setUser} /> : <Login />
  if (path === '/app' || path.startsWith('/app/')) {
    return user ? <Shell user={user} setUser={setUser} /> : <Redirect to="/login" />
  }
  if (AUTH_ROUTES[path]) return user ? <Redirect to="/app" /> : <Login key={path} initialMode={AUTH_ROUTES[path]} />
  return <PublicSite user={user} />
}

export default function App() {
  const [user, setUser] = useState(currentUser())
  const [booting, setBooting] = useState(true)
  const [slow, setSlow] = useState(false)
  const [offline, setOffline] = useState(false)
  const { t } = useI18n()

  const boot = useCallback(() => {
    setSlow(false)
    const timer = setTimeout(() => setSlow(true), 4000)
    // restoreSession always settles (its request times out), so the app can never stay on this screen
    return restoreSession().finally(() => {
      clearTimeout(timer)
      setOffline(serverUnreachable)
      setBooting(false)
    })
  }, [])

  useEffect(() => {
    const off = onSessionChange(setUser)
    void boot()
    return off
  }, [boot])

  if (booting) {
    return (
      <div className="boot" role="status" aria-live="polite">
        <div className="boot-row">
          <Loader2 size={22} className="spin" aria-hidden="true" />
          <span>{t('Loading your workspace…')}</span>
        </div>
        {slow && (
          <div className="boot-slow">
            <p>{t('Still waiting for the server at {url}. It may be starting up or stuck.', { url: getApiBase() })}</p>
            <button className="btn" onClick={() => setBooting(false)}>
              {t('Continue without waiting')}
            </button>
          </div>
        )}
      </div>
    )
  }
  return (
    <>
      {offline && (
        <ServerOfflineBanner
          onRetry={async () => {
            await restoreSession()
            setOffline(serverUnreachable || !(await checkHealth()))
          }}
          onDismiss={() => setOffline(false)}
        />
      )}
      <Routes user={user} setUser={setUser} />
      <ConsentBanner />
    </>
  )
}

/** Shown when the API could not be reached at start-up, instead of hanging on the loading screen. */
function ServerOfflineBanner({ onRetry, onDismiss }) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  return (
    <div className="server-offline" role="alert">
      <span>
        {t(
          'Cannot reach the Autopilot server at {url}. Start the backend (python run.py in the backend folder), then retry.',
          {
            url: getApiBase(),
          },
        )}
      </span>
      <div className="server-offline-actions">
        <button
          className="btn"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              await onRetry()
            } finally {
              setBusy(false)
            }
          }}
        >
          {busy ? <Loader2 size={16} className="spin" aria-hidden="true" /> : null} {t('Retry')}
        </button>
        <button className="btn ghost" onClick={onDismiss} aria-label={t('Dismiss')}>
          {t('Dismiss')}
        </button>
      </div>
    </div>
  )
}

function Toaster() {
  const [items, setItems] = useState([])
  useEffect(
    () =>
      live.on('toast', ({ data }) => {
        setItems((list) => [...list, data].slice(-3))
        setTimeout(() => setItems((list) => list.filter((t) => t.id !== data.id)), data.tone === 'err' ? 7000 : 3500)
      }),
    [],
  )

  return (
    <div className="app-toasts" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`app-toast ${t.tone}`} role={t.tone === 'err' ? 'alert' : 'status'}>
          {t.tone === 'ok' ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
          <span>{t.text}</span>
          <button
            className="icon-btn"
            aria-label="Dismiss"
            onClick={() => setItems((l) => l.filter((x) => x.id !== t.id))}
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}

function Shell({ user, setUser }) {
  const path = usePath()
  const view = isDesktop && !path.startsWith('/app') ? 'home' : path.split('/')[2] || 'home'
  const [health, setHealth] = useState('checking')
  const [feed, setFeed] = useState('offline')
  const [system, setSystem] = useState(null)
  const [agents, setAgents] = useState([])
  const [pending, setPending] = useState(0)
  const [activeJobs, setActiveJobs] = useState(0)
  const [agent, setAgent] = useState('auto')
  const [menuOpen, setMenuOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const voiceSearchSupported =
    typeof window !== 'undefined' && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)
  const [searchVoice, setSearchVoice] = useState(false) // open search already listening (mic in the search pill)
  const [conversationToOpen, setConversationToOpen] = useState(null)
  const [promptToSend, setPromptToSend] = useState(null)
  const [draftToFill, setDraftToFill] = useState(null)
  const { t, lang } = useI18n()
  const allowed = useCallback((permission) => can(user, permission), [user])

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
    const offNav = live.on('navigate', ({ data }) => go(data.view, data.target))
    const offSearch = live.on('open-search', () => setSearchOpen(true))
    const offCompose = live.on('compose', ({ data }) => {
      setAgent(data.agent || 'auto')
      setDraftToFill({ text: data.text, at: Date.now() })
      go('workspace')
    })
    const offNotif = live.on('notification', ({ data }) => data.kind === 'approval.required' && void refresh())
    return () => {
      clearInterval(t)
      close()
      offJob()
      offNotif()
      offNav()
      offCompose()
      offSearch()
    }
  }, [refresh])

  useEffect(() => {
    const onKey = (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchOpen((o) => !o)
      } else if (e.key === '/' && !typing) {
        e.preventDefault()
        setSearchOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const [supportIssue, setSupportIssue] = useState(null)
  const [socialTarget, setSocialTarget] = useState(null)
  const [travelTarget, setTravelTarget] = useState(null)
  const [supportCall, setSupportCall] = useState(null)
  const [cyberTarget, setCyberTarget] = useState(null)
  const [historyBox, setHistoryBox] = useState(null)
  const go = useCallback((v, target) => {
    if (['cyber-hack', 'cyber-reports', 'cyber-devices', 'cyber-incidents'].includes(v)) setCyberTarget(target ?? null)
    if (v === 'support-issues') setSupportIssue(target ?? null)
    if (v === 'social-posts') setSocialTarget(target ?? null)
    if (v === 'travel-search' || v === 'travel-bookings') setTravelTarget(target ?? null)
    if (v === 'support-calls' && target !== undefined) setSupportCall(target)
    if (v === 'assistant-history') setHistoryBox(target ?? null)
    navigate(v === 'project' && target ? `/app/project/${target}` : `/app/${v === 'usage' ? 'analytics' : v}`)
    setMenuOpen(false)
    window.scrollTo({ top: 0 })
  }, [])
  const pickAgent = (id) => {
    setAgent(id)
    go('workspace')
  }
  const openConversation = (id) => {
    setConversationToOpen(id)
    go('workspace')
  }
  const askAI = (question) => {
    setAgent('auto')
    setPromptToSend(`Search my workspace records and answer with references: ${question}`)
    go('workspace')
  }

  const groups = useMemo(
    () =>
      NAV_GROUPS.map((g) => ({
        ...g,
        label: t(g.label),
        items: g.items.filter((n) => !n.permission || allowed(n.permission)).map((n) => ({ ...n, label: t(n.label) })),
      })).filter((g) => g.items.length),
    [allowed, lang], // eslint-disable-line react-hooks/exhaustive-deps -- t is stable; lang drives re-translation
  )
  const pages = useMemo(
    () => [
      { id: 'tour', label: t('Product tour'), icon: Compass, hint: 'What the product does, with screenshots' },
      ...groups.flatMap((g) => g.items),
    ],
    [groups, lang], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const title = pages.find((n) => n.id === view)?.label || LEGACY[view]
  useEffect(() => {
    document.title = `${title ? `${title} · ` : ''}${BRAND.name} — ${BRAND.fullTagline}`
    trackPage(view, title) // no-op unless the visitor accepted analytics
  }, [view, title])

  return (
    <div className="app">
      <aside className={`sidebar ${menuOpen ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <Logo onClick={() => go('home')} />
          <button className="icon-btn mobile-only" aria-label={t('Close menu')} onClick={() => setMenuOpen(false)}>
            <X size={18} />
          </button>
        </div>
        <nav aria-label="Main">
          {groups.map((g) => (
            <div key={g.label} className="nav-group">
              <div className="nav-group-label">{g.label}</div>
              {g.items.map(({ id, label, icon: Icon, soon }) => (
                <button
                  key={id}
                  className={`nav ${view === id ? 'on' : ''}`}
                  aria-current={view === id ? 'page' : undefined}
                  onClick={() => go(id)}
                  style={{ '--hue': PAGES[id]?.hue || HUES[NAV_HUES[id]] || HUES.blue }}
                >
                  <span className="nav-ico" aria-hidden="true">
                    <Icon size={17} />
                  </span>{' '}
                  <span>{label}</span>
                  {soon && <em className="soon">{t('Soon')}</em>}
                  {id === 'approvals' && pending > 0 && <em className="badge">{pending}</em>}
                  {id === 'jobs' && activeJobs > 0 && <em className="badge cyan">{activeJobs}</em>}
                </button>
              ))}
            </div>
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
            <small>{user.role === 'user' ? user.email : user.role_label}</small>
          </span>
          <UserRound size={15} />
        </button>
      </aside>
      {menuOpen && <div className="scrim" onClick={() => setMenuOpen(false)} />}

      <main className="main">
        <header className="topbar">
          <button className="icon-btn mobile-only" aria-label={t('Open menu')} onClick={() => setMenuOpen(true)}>
            <Menu size={19} />
          </button>
          <span className="crumb">
            {BRAND.name} <i>/</i> {title}
          </span>
          <div className="search-pill">
            <button className="search-trigger" onClick={() => setSearchOpen(true)} aria-label="Search (Ctrl+K)">
              <Search size={15} />
              <span>{t('Search or ask anything…')}</span>
              <kbd>Ctrl K</kbd>
            </button>
            {voiceSearchSupported && (
              <button
                className="search-mic"
                aria-label={t('Voice search')}
                title={t('Voice search')}
                onClick={() => {
                  setSearchVoice(true)
                  setSearchOpen(true)
                }}
              >
                <Mic size={16} />
              </button>
            )}
          </div>
          <div className="topbar-right">
            <button
              className="jarvis-top"
              onClick={() => go('jarvis')}
              title="Open JARVIS (Ctrl+J for the quick panel)"
            >
              <Orbit size={16} /> <span className="lbl">JARVIS</span>
            </button>
            <button
              className="hack-top"
              aria-label="HACK"
              onClick={() => go('cyber-hack')}
              title="Open the HACK execution center"
            >
              <Zap size={14} /> <span className="lbl">HACK</span>
            </button>
            <span className={`pill ${health}`}>
              <span className={`led ${health}`} />
              <span>
                {health === 'online'
                  ? t('System online')
                  : health === 'checking'
                    ? t('Connecting')
                    : t('Backend offline')}
              </span>
            </span>
            <ThemeMenu />
            <Notifications go={go} />
            <AccountMenu user={user} go={go} />
          </div>
        </header>

        {health === 'offline' && (
          <div className="banner">
            Cannot reach the backend. Start it with <code>python run.py</code> in backend/ (or{' '}
            <code>start-dev.ps1</code>), or change the server URL in Settings.
            <button className="btn ghost sm" onClick={() => go('settings')}>
              Settings
            </button>
          </div>
        )}

        <div className="content">
          {view === 'home' && (
            <JarvisHome
              go={go}
              user={user}
              health={health}
              feed={feed}
              agents={agents}
              agent={agent}
              setAgent={setAgent}
              openConversation={openConversation}
            />
          )}
          {view === 'tour' && <Home go={go} agentsCount={agents.length} />}
          {view === 'overview' && (
            <Overview agents={agents} system={system} go={go} pickAgent={pickAgent} user={user} pending={pending} />
          )}
          <div hidden={view !== 'workspace'} className="workspace-host">
            <Workspace
              agents={agents}
              agent={agent}
              setAgent={setAgent}
              visible={view === 'workspace'}
              conversationToOpen={conversationToOpen}
              onConversationOpened={() => setConversationToOpen(null)}
              promptToSend={promptToSend}
              draftToFill={draftToFill}
              onPromptSent={() => setPromptToSend(null)}
              onOpenApprovals={() => go('approvals')}
              onRunFinished={() => void refresh()}
            />
          </div>
          {view === 'jobs' && <Automation agents={agents} openConversation={openConversation} />}
          {view === 'support' && <SupportOverview go={go} openIssue={(id) => go('support-issues', id)} />}
          {view === 'support-issues' && <SupportCases issueId={supportIssue} setIssueId={setSupportIssue} go={go} />}
          {view === 'support-customers' && <SupportCustomers openIssue={(id) => go('support-issues', id)} />}
          {view === 'support-calls' && <CallCenter callId={supportCall} setCallId={setSupportCall} />}
          {view === 'support-leads' && <SalesLeads openCall={(id) => go('support-calls', id)} />}
          {view === 'support-catalog' && <CallCatalog />}
          {view === 'support-settings' && <SupportSettings />}
          {view === 'assistant' && <AssistantDashboard go={go} />}
          {view === 'assistant-instructions' && <AssistantInstructions />}
          {view === 'assistant-history' && <CallHistory box={historyBox} go={go} />}
          {view === 'assistant-followups' && <FollowUps />}
          {view === 'assistant-agents' && <HumanAgents />}
          {view === 'assistant-analytics' && <CallAnalytics />}
          {view === 'ml' && <MlStudio />}
          {view === 'autopilot' && <AutopilotHome go={go} />}
          {view === 'projects' && <Projects go={go} />}
          {view === 'project' &&
            (path.split('/')[3] ? <ProjectView id={path.split('/')[3]} go={go} /> : <Projects go={go} />)}
          {view === 'model-router' && <ModelRouter />}
          {view === 'admin-content' && allowed('content.manage') && <SiteContent />}
          {view === 'agents' && (
            <Agents pickAgent={pickAgent} isAdmin={allowed('agents.manage')} canEditModel={allowed('models.manage')} />
          )}
          {view === 'builder' && <ControlCenter key="builder" go={go} user={user} initialTab="agents" />}
          {view === 'command' && <CommandCenter go={go} openConversation={openConversation} />}
          {view === 'control' && <ControlCenter key="control" go={go} user={user} />}
          {view === 'approvals' && <Approvals onChange={() => void refresh()} />}
          {view === 'tasks' && <Tasks />}
          {view === 'knowledge' && <Knowledge />}
          {view === 'memory' && <Memory />}
          {view === 'models' && <Models system={system} isAdmin={allowed('models.manage')} />}
          {view === 'mcp' && <Mcp isAdmin={allowed('mcp.manage')} />}
          {view === 'integrations' && <Integrations go={go} />}
          {view === 'jarvis' && <Jarvis go={go} />}
          {view === 'agent-control' && <FleetCenter go={go} user={user} visible />}
          {view === 'cyber' && <CyberDashboard go={go} />}
          {view === 'cyber-hack' && <HackCenter go={go} initialAssessment={cyberTarget} />}
          {view === 'cyber-soc' && <CyberSoc go={go} />}
          {view === 'cyber-alerts' && <CyberAlerts go={go} />}
          {view === 'agent-network' && <AgentNetwork go={go} />}
          {view === 'agent-observability' && <AgentObservability go={go} />}
          {view === 'memory-center' && <MemoryGraph go={go} />}
          {view === 'ultron' && <UltronCore go={go} />}
          {view === 'altron' && <Altron go={go} />}
          {view === 'cyber-network' && <CyberNetwork Map go={go} />}
          {view === 'cyber-devices' && <CyberDevices key={cyberTarget || 'all'} go={go} initialDevice={cyberTarget} />}
          {view === 'cyber-vulns' && <CyberVulns go={go} />}
          {view === 'cyber-incidents' && (
            <CyberIncidents key={cyberTarget || 'all'} go={go} initialIncident={cyberTarget} />
          )}
          {view === 'cyber-library' && <CyberLibrary go={go} />}
          {view === 'cyber-targets' && <CyberTargets go={go} />}
          {view === 'cyber-tools' && <CyberTools go={go} />}
          {view === 'cyber-terminal' && <CyberTerminal go={go} />}
          {view === 'cyber-lab' && <CyberLab go={go} />}
          {view === 'cyber-academy' && <CyberAcademy go={go} />}
          {view === 'cyber-reports' && (
            <CyberReports key={cyberTarget || 'all'} go={go} initialAssessment={cyberTarget} />
          )}
          {view === 'cyber-control' && <CyberControl go={go} />}
          {view === 'travel' && <TravelOverview go={go} />}
          {view === 'travel-search' && <TravelSearch go={go} initialCategory={travelTarget} />}
          {view === 'travel-compare' && <TravelCompare />}
          {view === 'travel-destinations' && <TravelDestinations />}
          {view === 'travel-bookings' && <TravelBookings key={travelTarget || 'all'} initialStatus={travelTarget} />}
          {view === 'travel-settings' && <TravelSettings />}
          {view === 'social' && <SocialOverview go={go} />}
          {view === 'creator' && <CreatorStudio go={go} />}
          {view === 'crm' && <CrmStudio />}
          {view === 'social-create' && <SocialCreate go={go} />}
          {view === 'social-posts' && <SocialPosts initialStatus={socialTarget} />}
          {view === 'social-calendar' && <SocialCalendar />}
          {view === 'social-accounts' && <SocialAccounts />}
          {view === 'social-analytics' && <SocialAnalytics />}
          {view === 'social-leads' && <SocialLeads />}
          {view === 'social-settings' && <SocialSettings />}
          {view === 'analytics' && <Analytics />}
          {view === 'notifications' && <NotificationCenter go={go} />}
          {view === 'audit' && <Audit />}
          {view === 'settings' && <Settings system={system} onSaved={() => void refresh()} go={go} />}
          {view === 'help' && <Help go={go} system={system} user={user} />}
          {view === 'profile' && <Profile me={user} onUpdated={setUser} />}
          {view === 'my-profile' && <MyProfile />}
          {view === 'admin' && allowed('users.view') && <Admin me={user} />}
        </div>
      </main>

      <SearchPalette
        open={searchOpen}
        listen={searchVoice}
        onClose={() => {
          setSearchOpen(false)
          setSearchVoice(false)
        }}
        pages={pages}
        go={go}
        openConversation={openConversation}
        askAI={askAI}
      />
      <JarvisDock go={go} hidden={view === 'jarvis' || view === 'workspace' || view === 'project'} />
      <BottomNav view={view} go={go} openMenu={() => setMenuOpen(true)} />
      <Toaster />
    </div>
  )
}

import {
  Mic,
  AudioLines,
  Compass,
  CheckCircle2,
  Loader2,
  Menu,
  Search,
  UserRound,
  X,
  XCircle,
  ChevronDown,
  Sparkles,
  Pin,
  PinOff,
  LayoutGrid,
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
  claimOwner,
  currentUser,
  getApiBase,
  linkSetupCode,
  onSessionChange,
  openEventFeed,
  restoreSession,
  serverIsRemote,
  serverUnreachable,
  wakeServer,
} from './lib/api'
import { trackPage } from './lib/analytics'
import { navigate, usePath } from './lib/router'

// the projects showcase (/projects) is its own chunk, so the app and public site don't download it
const Portfolio = lazy(() => import('./site/portfolio/Portfolio').then((m) => ({ default: m.Portfolio })))
import { BRAND } from './lib/brand'
import { CATEGORY_OF, NAV_CATEGORIES } from './lib/nav'
import { AppMark } from './components/AppMark'
import { useI18n } from './lib/i18n'
import { live } from './lib/live'
import { ThemeMenu } from './components/ThemeMenu'
import { readJSON, saveJSON, useClean } from './lib/layout'
import { toast } from './lib/toast'
import './shell-clean.css'
import './topbar.css'
import { BottomNav } from './components/BottomNav'
import { loadPage, PageGuard } from './components/PageGuard'
import { JarvisHome } from './views/home/JarvisHome'

// Signed-in people never need the public site, the sign-in screen or a shared conversation, so those are their own
// chunks and the app's first download stays small.
const named = (load, name) => lazy(() => loadPage(load).then((m) => ({ default: m[name] })))
const PublicSite = named(() => import('./site/PublicSite'), 'PublicSite')
const Login = named(() => import('./views/Login'), 'Login')
const SharedConversation = named(() => import('./views/SharedConversation'), 'SharedConversation')

// Pages load when first opened (the app starts with a small bundle), then the rest are fetched in the background
// while the browser is idle, so moving between pages stays instant.
const VIEW_LOADERS = []
function lazyView(load, name) {
  VIEW_LOADERS.push(load)
  return lazy(() => loadPage(load).then((m) => ({ default: m[name] })))
}
// AI Chat first: it is the page most people open next, so the idle prefetch fetches it before the others.
const Workspace = lazyView(() => import('./views/Workspace'), 'Workspace')
const Home = lazyView(() => import('./views/Home'), 'Home')
const Admin = lazyView(() => import('./views/Admin'), 'Admin')
const Agents = lazyView(() => import('./views/Agents'), 'Agents')
const Analytics = lazyView(() => import('./views/Analytics'), 'Analytics')
const Approvals = lazyView(() => import('./views/Approvals'), 'Approvals')
const Audit = lazyView(() => import('./views/Audit'), 'Audit')
const Help = lazyView(() => import('./views/Help'), 'Help')
const Integrations = lazyView(() => import('./views/Integrations'), 'Integrations')
const Automation = lazyView(() => import('./views/Automation'), 'Automation')
const MlStudio = lazyView(() => import('./views/MlStudio'), 'MlStudio')
const SiteContent = lazyView(() => import('./views/SiteContent'), 'SiteContent')
const CallCenter = lazyView(() => import('./views/support/CallCenter'), 'CallCenter')
const SalesLeads = lazyView(() => import('./views/support/SalesLeads'), 'SalesLeads')
const CallCatalog = lazyView(() => import('./views/support/CallCatalog'), 'CallCatalog')
const SupportCases = lazyView(() => import('./views/support/SupportCases'), 'SupportCases')
const SupportCustomers = lazyView(() => import('./views/support/SupportCustomers'), 'SupportCustomers')
const SupportOverview = lazyView(() => import('./views/support/SupportOverview'), 'SupportOverview')
const SupportSettings = lazyView(() => import('./views/support/SupportSettings'), 'SupportSettings')
const AssistantDashboard = lazyView(() => import('./views/assistant/AssistantDashboard'), 'AssistantDashboard')
const AssistantInstructions = lazyView(() => import('./views/assistant/AssistantInstructions'), 'AssistantInstructions')
const CallHistory = lazyView(() => import('./views/assistant/CallHistory'), 'CallHistory')
const FollowUps = lazyView(() => import('./views/assistant/FollowUps'), 'FollowUps')
const HumanAgents = lazyView(() => import('./views/assistant/HumanAgents'), 'HumanAgents')
const CallAnalytics = lazyView(() => import('./views/assistant/CallAnalytics'), 'CallAnalytics')
const CommandCenter = lazyView(() => import('./views/control/CommandCenter'), 'CommandCenter')
const CyberAcademy = lazyView(() => import('./views/cyber/CyberAcademy'), 'CyberAcademy')
const CyberControl = lazyView(() => import('./views/cyber/CyberControl'), 'CyberControl')
const CyberDashboard = lazyView(() => import('./views/cyber/CyberDashboard'), 'CyberDashboard')
const CyberDevices = lazyView(() => import('./views/cyber/CyberDevices'), 'CyberDevices')
const CyberIncidents = lazyView(() => import('./views/cyber/CyberIncidents'), 'CyberIncidents')
const CyberLibrary = lazyView(() => import('./views/cyber/CyberLibrary'), 'CyberLibrary')
const CyberNetworkMap = lazyView(() => import('./views/cyber/CyberNetworkMap'), 'CyberNetworkMap')
const CyberVulns = lazyView(() => import('./views/cyber/CyberVulns'), 'CyberVulns')
const CyberLab = lazyView(() => import('./views/cyber/CyberLab'), 'CyberLab')
const CyberReports = lazyView(() => import('./views/cyber/CyberReports'), 'CyberReports')
const CyberSoc = lazyView(() => import('./views/cyber/CyberSoc'), 'CyberSoc')
const CyberAlerts = lazyView(() => import('./views/cyber/CyberAlerts'), 'CyberAlerts')
const CyberTargets = lazyView(() => import('./views/cyber/CyberTargets'), 'CyberTargets')
const CyberTerminal = lazyView(() => import('./views/cyber/CyberTerminal'), 'CyberTerminal')
const CyberTools = lazyView(() => import('./views/cyber/CyberTools'), 'CyberTools')
const HackCenter = lazyView(() => import('./views/cyber/HackCenter'), 'HackCenter')
const Jarvis = lazyView(() => import('./views/jarvis/Jarvis'), 'Jarvis')
const ControlCenter = lazyView(() => import('./views/control/ControlCenter'), 'ControlCenter')
const FleetCenter = lazyView(() => import('./views/fleet/FleetCenter'), 'FleetCenter')
const AgentNetwork = lazyView(() => import('./views/fleet/AgentNetwork'), 'AgentNetwork')
const AgentObservability = lazyView(() => import('./views/fleet/AgentObservability'), 'AgentObservability')
const UltronCore = lazyView(() => import('./views/ultron/UltronCore'), 'UltronCore')
const Altron = lazyView(() => import('./views/altron/Altron'), 'Altron')
const MyProfile = lazyView(() => import('./views/myprofile/MyProfile'), 'MyProfile')
const CreatorStudio = lazyView(() => import('./views/creator/CreatorStudio'), 'CreatorStudio')
const NexoraStudio = lazyView(() => import('./views/nexora/NexoraStudio'), 'NexoraStudio')
const CrmStudio = lazyView(() => import('./views/crm/CrmStudio'), 'CrmStudio')
const LifeOS = lazyView(() => import('./views/life/LifeOS'), 'LifeOS')
const AutopilotHome = lazyView(() => import('./views/autopilot/AutopilotHome'), 'AutopilotHome')
const ModelRouter = lazyView(() => import('./views/autopilot/ModelRouter'), 'ModelRouter')
const ProjectView = lazyView(() => import('./views/autopilot/ProjectView'), 'ProjectView')
const Projects = lazyView(() => import('./views/autopilot/Projects'), 'Projects')
const SocialAccounts = lazyView(() => import('./views/social/SocialAccounts'), 'SocialAccounts')
const TravelBookings = lazyView(() => import('./views/travel/TravelBookings'), 'TravelBookings')
const TravelCompare = lazyView(() => import('./views/travel/TravelCompare'), 'TravelCompare')
const TravelDestinations = lazyView(() => import('./views/travel/TravelDestinations'), 'TravelDestinations')
const TravelOverview = lazyView(() => import('./views/travel/TravelOverview'), 'TravelOverview')
const TravelSearch = lazyView(() => import('./views/travel/TravelSearch'), 'TravelSearch')
const TravelSettings = lazyView(() => import('./views/travel/TravelSettings'), 'TravelSettings')
const SocialAnalytics = lazyView(() => import('./views/social/SocialAnalytics'), 'SocialAnalytics')
const SocialCalendar = lazyView(() => import('./views/social/SocialCalendar'), 'SocialCalendar')
const SocialCreate = lazyView(() => import('./views/social/SocialCreate'), 'SocialCreate')
const SocialLeads = lazyView(() => import('./views/social/SocialLeads'), 'SocialLeads')
const SocialOverview = lazyView(() => import('./views/social/SocialOverview'), 'SocialOverview')
const SocialPosts = lazyView(() => import('./views/social/SocialPosts'), 'SocialPosts')
const SocialVideo = lazyView(() => import('./views/social/SocialVideo'), 'SocialVideo')
const SocialSettings = lazyView(() => import('./views/social/SocialSettings'), 'SocialSettings')
const Knowledge = lazyView(() => import('./views/Knowledge'), 'Knowledge')
const Mcp = lazyView(() => import('./views/Mcp'), 'Mcp')
const Memory = lazyView(() => import('./views/Memory'), 'Memory')
const MemoryGraph = lazyView(() => import('./views/MemoryGraph'), 'MemoryGraph')
const Models = lazyView(() => import('./views/Models'), 'Models')
const NotificationCenter = lazyView(() => import('./views/NotificationCenter'), 'NotificationCenter')
const Overview = lazyView(() => import('./views/Overview'), 'Overview')
const Profile = lazyView(() => import('./views/Profile'), 'Profile')
const Settings = lazyView(() => import('./views/Settings'), 'Settings')
const Tasks = lazyView(() => import('./views/Tasks'), 'Tasks')
const NovaAI = lazyView(() => import('./views/NovaAI'), 'NovaAI')
const JiwaPage = lazyView(() => import('./views/desktop/JiwaPage'), 'JiwaPage')
const JiwaAI = lazyView(() => import('./views/jiwa-ai/JiwaAI'), 'JiwaAI')
const AlexaNexus = lazyView(() => import('./views/alexa/AlexaNexus'), 'AlexaNexus')
const SkyDive = lazyView(() => import('./views/skydive/SkyDive'), 'SkyDive')
const VisionX = lazyView(() => import('./views/visionx/VisionX'), 'VisionX')
const Fairness = lazyView(() => import('./views/fairness/Fairness'), 'Fairness')
const FreefallPage = lazyView(() => import('./views/desktop/FreefallPage'), 'FreefallPage')
const OpenUltron = lazyView(() => import('./views/open-ultron/OpenUltron'), 'OpenUltron')
const FreefallAI = lazyView(() => import('./views/freefall-ai/FreefallAI'), 'FreefallAI')

// sidebar categories open on a first visit; the rest start folded
const NAV_OPEN_BY_DEFAULT = ['assistants', 'life', 'overview']
const NAV_COLLAPSED_KEY = 'copilot.nav.collapsed'
// Clean layout: the sidebar shows your pinned pages and the last few you opened; everything else is under All apps
const NAV_PINS_KEY = 'copilot.nav.pins'
const NAV_ALTRON_KEY = 'copilot.nav.altron'
const NAV_RECENT_KEY = 'copilot.nav.recent'
const NAV_ALL_KEY = 'copilot.nav.all'
// A short list that fits any laptop screen: the everyday pages. Everything else is one click away in All apps,
// in search (Ctrl K) and under Recent once you have opened it.
const DEFAULT_PINS = ['home', 'workspace', 'altron', 'alexa', 'jarvis', 'ultron', 'skydive', 'jiwa', 'approvals']
const MAX_RECENT = 3

/** After the first page is on screen, fetch the other pages one by one while the browser is idle. */
function prefetchViews() {
  const conn = typeof navigator !== 'undefined' ? navigator.connection : null
  if (conn?.saveData || /2g/.test(conn?.effectiveType || '')) return () => {}
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 200))
  const cancelIdle = window.cancelIdleCallback || clearTimeout
  let stopped = false
  let handle = null
  const queue = [...VIEW_LOADERS]
  const next = () => {
    if (stopped || !queue.length) return
    handle = idle(() => {
      queue
        .shift()()
        .catch(() => {})
        .finally(next)
    })
  }
  const start = setTimeout(next, 2500)
  return () => {
    stopped = true
    clearTimeout(start)
    if (handle) cancelIdle(handle)
  }
}

function PageLoading() {
  return (
    <div className="page-loading" role="status" aria-label="Loading page">
      <div className="skeleton" style={{ height: 120 }} />
      <div className="skeleton" style={{ height: 260 }} />
    </div>
  )
}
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
function BootSpinner() {
  return (
    <div className="boot" role="status">
      <Loader2 size={22} className="spin" aria-hidden="true" />
    </div>
  )
}

function Routes(props) {
  return (
    <PageGuard>
      <Suspense fallback={<BootSpinner />}>
        <RoutesInner {...props} />
      </Suspense>
    </PageGuard>
  )
}

function RoutesInner({ user, setUser }) {
  const path = usePath()
  // a read-only conversation someone shared (public link, no sign-in)
  if (path.startsWith('/share/')) return <SharedConversation token={decodeURIComponent(path.slice('/share/'.length))} />
  // projects showcase: public, no sign-in, on web and desktop
  if (path === '/projects' || path.startsWith('/projects/')) {
    return <Portfolio />
  }
  if (isDesktop) return user ? <Shell user={user} setUser={setUser} /> : <Login />
  if (path === '/altron' || path.startsWith('/altron/')) return <Redirect to={`/app${path}`} /> // ALTRON's short address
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
    if (!currentUser()) wakeServer()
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
            <p>
              {serverIsRemote()
                ? t('The server was asleep and is starting. This can take up to a minute.')
                : t('Still waiting for the server at {url}. It may be starting up or stuck.', { url: getApiBase() })}
            </p>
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
        {serverIsRemote()
          ? t('The server did not answer. Check your internet connection and try again in a minute.')
          : t(
              'Cannot reach the Autopilot server at {url}. Start the backend (python run.py in the backend folder), then retry.',
              { url: getApiBase() },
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
  // signed in, then opened the owner's private link: this account becomes the Super Admin
  useEffect(() => {
    if (!linkSetupCode || ['super_admin', 'guest'].includes(user.role)) return
    claimOwner(linkSetupCode)
      .then((u) => {
        setUser(u)
        toast.ok('You are now the owner (Super Admin) of this site')
      })
      .catch((e) => e.status !== 409 && toast.err(e.message)) // 409: the site already has its owner
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- once, with the link the page was opened with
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
  const [videoTarget, setVideoTarget] = useState(null)
  const [createTarget, setCreateTarget] = useState(null) // the day picked in the calendar
  const [travelTarget, setTravelTarget] = useState(null)
  const [supportCall, setSupportCall] = useState(null)
  const [cyberTarget, setCyberTarget] = useState(null)
  const [historyBox, setHistoryBox] = useState(null)
  // AI Chat loads the first time it is opened, then stays mounted so a running answer survives a page change
  const [chatOpened, setChatOpened] = useState(view === 'workspace')
  useEffect(() => {
    if (view === 'workspace') setChatOpened(true)
  }, [view])
  const go = useCallback((v, target) => {
    if (['cyber-hack', 'cyber-reports', 'cyber-devices', 'cyber-incidents'].includes(v)) setCyberTarget(target ?? null)
    if (v === 'support-issues') setSupportIssue(target ?? null)
    if (v === 'social-posts') setSocialTarget(target ?? null)
    if (v === 'social-video') setVideoTarget(target ?? null)
    if (v === 'social-create') setCreateTarget(target ?? null)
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

  // Sidebar categories you folded away (remembered); the category of the open page always stays open.
  const [collapsed, setCollapsed] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(NAV_COLLAPSED_KEY))
      if (Array.isArray(saved)) return saved
    } catch {
      /* first visit or unreadable: use the default */
    }
    return NAV_CATEGORIES.filter((c) => !NAV_OPEN_BY_DEFAULT.includes(c.id)).map((c) => c.id)
  })
  const toggleGroup = (id) =>
    setCollapsed((cur) => {
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
      try {
        localStorage.setItem(NAV_COLLAPSED_KEY, JSON.stringify(next))
      } catch {
        /* storage full or blocked: keep it for this session only */
      }
      return next
    })

  // opening a page (from search, a link or a command) unfolds its category so the active item is visible
  const viewCategory = CATEGORY_OF[view]?.id
  useEffect(() => {
    if (viewCategory) setCollapsed((cur) => (cur.includes(viewCategory) ? cur.filter((x) => x !== viewCategory) : cur))
  }, [viewCategory])

  const groups = useMemo(
    () =>
      NAV_CATEGORIES.map((g) => ({
        ...g,
        label: t(g.label),
        blurb: t(g.blurb),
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

  const clean = useClean()
  useEffect(() => prefetchViews(), [])
  // on your PC: link it once by itself, so Freefall and Jiwa also work from your phone and other devices
  const canDesk = can(user, 'desktop.agents')
  useEffect(() => {
    if (!canDesk) return
    const id = setTimeout(() => {
      import('./lib/desktopAgents')
        .then((m) => m.autoLinkThisPc())
        .then(
          (info) => info?.linked && toast.ok('This PC is linked: Freefall and Jiwa now work from your other devices'),
        )
        .catch(() => {})
    }, 4000)
    return () => clearTimeout(id)
  }, [canDesk])
  const [pins, setPins] = useState(() => {
    const saved = readJSON(NAV_PINS_KEY, null)
    if (!Array.isArray(saved)) return DEFAULT_PINS
    // ALTRON became a fixed button later: add it once for people who already chose their pins; they can still unpin it
    if (saved.includes('altron') || readJSON(NAV_ALTRON_KEY, false)) return saved
    saveJSON(NAV_ALTRON_KEY, true)
    const next = [...saved.slice(0, 2), 'altron', ...saved.slice(2)]
    saveJSON(NAV_PINS_KEY, next)
    return next
  })
  const [recent, setRecent] = useState(() => {
    const saved = readJSON(NAV_RECENT_KEY, [])
    return Array.isArray(saved) ? saved : []
  })
  const [showAll, setShowAll] = useState(() => readJSON(NAV_ALL_KEY, false) === true)
  useEffect(() => {
    if (!view || view === 'home') return
    setRecent((cur) => {
      if (cur[0] === view) return cur
      const next = [view, ...cur.filter((x) => x !== view)].slice(0, 8)
      saveJSON(NAV_RECENT_KEY, next)
      return next
    })
  }, [view])
  const togglePin = (id) =>
    setPins((cur) => {
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
      saveJSON(NAV_PINS_KEY, next)
      return next
    })
  const toggleAll = () =>
    setShowAll((cur) => {
      saveJSON(NAV_ALL_KEY, !cur)
      return !cur
    })
  const byId = useMemo(() => new Map(groups.flatMap((g) => g.items.map((n) => [n.id, { ...n, hue: g.hue }]))), [groups])
  const pinned = pins.map((id) => byId.get(id)).filter(Boolean)
  const recentItems = recent
    .filter((id) => !pins.includes(id))
    .map((id) => byId.get(id))
    .filter(Boolean)
    .slice(0, MAX_RECENT)
  const allCount = groups.reduce((n, g) => n + g.items.length, 0)

  const navItem = ({ id, label, icon: Icon, hint, soon, hue }, where) => {
    const isPinned = pins.includes(id)
    return (
      <div key={`${where}-${id}`} className="nav-row" style={hue ? { '--hue': hue } : undefined}>
        <button
          className={`nav ${view === id ? 'on' : ''}`}
          aria-current={view === id ? 'page' : undefined}
          title={hint}
          onClick={() => go(id)}
        >
          <span className="nav-ico has-mark" aria-hidden="true">
            <AppMark id={id} Icon={Icon} size={where === 'pin' || where === 'recent' ? 32 : 28} />
          </span>{' '}
          <span>{label}</span>
          {soon && <em className="soon">{t('Soon')}</em>}
          {id === 'approvals' && pending > 0 && <em className="badge">{pending}</em>}
          {id === 'jobs' && activeJobs > 0 && <em className="badge cyan">{activeJobs}</em>}
        </button>
        {clean && (
          <button
            className={`nav-pin${isPinned ? ' on' : ''}`}
            aria-label={`${isPinned ? t('Unpin') : t('Pin')} ${label}`}
            title={isPinned ? t('Remove from pinned') : t('Pin to the top of the menu')}
            onClick={() => togglePin(id)}
          >
            {isPinned ? <PinOff size={13} /> : <Pin size={13} />}
          </button>
        )}
      </div>
    )
  }
  useEffect(() => {
    document.title = `${title ? `${title} · ` : ''}${BRAND.name} — ${BRAND.fullTagline}`
    trackPage(view, title) // no-op unless the visitor accepted analytics
  }, [view, title])

  return (
    <div className={`app${clean ? ' clean' : ''}`}>
      <aside className={`sidebar ${menuOpen ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <Logo onClick={() => go('home')} />
          <button className="icon-btn mobile-only" aria-label={t('Close menu')} onClick={() => setMenuOpen(false)}>
            <X size={18} />
          </button>
        </div>
        <nav aria-label="Main">
          {clean && (
            <>
              <div className="nav-sec">{t('Pinned')}</div>
              <div className="nav-quick">{pinned.map((n) => navItem(n, 'pin'))}</div>
              {pinned.length === 0 && <p className="nav-empty">{t('Pin pages from All apps to keep them here.')}</p>}
              {recentItems.length > 0 && (
                <>
                  <div className="nav-sec">{t('Recent')}</div>
                  <div className="nav-quick">{recentItems.map((n) => navItem(n, 'recent'))}</div>
                </>
              )}
              <button className="nav-all" aria-expanded={showAll} aria-controls="nav-all-apps" onClick={toggleAll}>
                <LayoutGrid size={15} aria-hidden="true" />
                <span>{t('All apps')}</span>
                <em>{allCount}</em>
                <ChevronDown size={14} className="nav-group-chev" aria-hidden="true" />
              </button>
            </>
          )}
          {(!clean || showAll) && (
            <div id="nav-all-apps" className="nav-all-apps">
              {groups.map((g) => {
                const open = !collapsed.includes(g.id)
                const GroupIcon = g.icon
                return (
                  <div key={g.id} className={`nav-group${open ? ' open' : ''}`} style={{ '--hue': g.hue }}>
                    <button
                      className="nav-group-label"
                      aria-expanded={open}
                      aria-controls={`nav-${g.id}`}
                      title={g.blurb}
                      onClick={() => toggleGroup(g.id)}
                    >
                      <span className="nav-group-ico" aria-hidden="true">
                        <GroupIcon size={12} />
                      </span>
                      <span className="nav-group-name">{g.label}</span>
                      <span className="nav-group-count">{g.items.length}</span>
                      <ChevronDown size={13} className="nav-group-chev" aria-hidden="true" />
                    </button>
                    {open && (
                      <div id={`nav-${g.id}`} className="nav-group-items">
                        {g.items.map((n) => navItem(n, g.id))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </nav>
        {/* only when something needs action: the connection dropped, or an admin still has to connect an AI model */}
        {(health !== 'online' || (system && !system.model_available && allowed('models.manage'))) && (
          <div className="status-card">
            <div>
              <span className={`led ${health}`} />{' '}
              {health === 'online'
                ? t('AI not connected yet')
                : health === 'checking'
                  ? t('Connecting…')
                  : t('Reconnecting…')}
            </div>
            {health === 'online' && system && !system.model_available && allowed('models.manage') && (
              <button className="status-connect" onClick={() => go('models')}>
                <Sparkles size={14} /> Connect free Gemini
              </button>
            )}
          </div>
        )}
        {!clean && (
          <button className={`user-chip ${view === 'profile' ? 'on' : ''}`} onClick={() => go('profile')}>
            <span className="avatar-sm">{(user.name || user.email)[0].toUpperCase()}</span>
            <span className="user-chip-text">
              <b>{user.name || user.email.split('@')[0]}</b>
              <small>{user.role === 'user' ? user.email : user.role_label}</small>
            </span>
            <UserRound size={15} />
          </button>
        )}
      </aside>
      {menuOpen && <div className="scrim" onClick={() => setMenuOpen(false)} />}

      <main className="main">
        <header className="topbar" style={{ '--top-hue': CATEGORY_OF[view]?.hue }}>
          <button className="icon-btn mobile-only" aria-label={t('Open menu')} onClick={() => setMenuOpen(true)}>
            <Menu size={19} />
          </button>
          <span className="crumb" style={{ '--hue': CATEGORY_OF[view]?.hue }}>
            {byId.get(view) && <AppMark id={view} Icon={byId.get(view).icon} size={30} />}
            <span className="crumb-text">
              <b className="crumb-cat">{CATEGORY_OF[view] ? t(CATEGORY_OF[view].label) : BRAND.name}</b>
              <span className="crumb-title">{title}</span>
            </span>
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
              className={`alexa-top ${view === 'alexa' ? 'on' : ''}`}
              onClick={() => go('alexa')}
              title="Open Alexa"
              aria-label="Open Alexa"
              aria-current={view === 'alexa' ? 'page' : undefined}
            >
              <AudioLines size={16} /> <span className="lbl">Alexa</span>
            </button>
            {(!clean || health !== 'online') && (
              <span className={`pill ${health}`}>
                <span className={`led ${health}`} />
                <span>
                  {health === 'online'
                    ? t('System online')
                    : health === 'checking'
                      ? t('Connecting')
                      : t('Reconnecting…')}
                </span>
              </span>
            )}
            <ThemeMenu />
            <Notifications go={go} />
            <AccountMenu user={user} go={go} />
          </div>
        </header>

        {health === 'offline' && (
          <div className="banner">
            <span>
              Cannot reach the backend. Start it with <code>python run.py</code> in backend/ (or{' '}
              <code>start-dev.ps1</code>), or change the server URL in Settings.
            </span>
            <button className="btn ghost sm" onClick={() => go('settings')}>
              Settings
            </button>
          </div>
        )}

        <div className="content">
          {chatOpened && (
            <div hidden={view !== 'workspace'} className="workspace-host">
              <PageGuard>
                <Suspense fallback={view === 'workspace' ? <PageLoading /> : null}>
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
                </Suspense>
              </PageGuard>
            </div>
          )}
          <PageGuard key={view}>
            <Suspense fallback={<PageLoading />}>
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
              {view === 'nova-ai' && <NovaAI go={go} health={health} />}
              {view === 'jiwa-ai' && <JiwaAI go={go} />}
              {view === 'skydive' && <SkyDive go={go} />}
              {view === 'visionx' && <VisionX />}
              {view === 'fairness' && <Fairness />}
              {view === 'alexa' && <AlexaNexus go={go} />}
              {view === 'jiwa' && <JiwaPage go={go} />}
              {view === 'freefall' && <FreefallPage go={go} />}
              {view === 'freefall-ai' && <FreefallAI go={go} user={user} />}
              {view === 'jobs' && <Automation agents={agents} openConversation={openConversation} go={go} />}
              {view === 'support' && <SupportOverview go={go} openIssue={(id) => go('support-issues', id)} />}
              {view === 'support-issues' && (
                <SupportCases issueId={supportIssue} setIssueId={setSupportIssue} go={go} />
              )}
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
                <Agents
                  pickAgent={pickAgent}
                  isAdmin={allowed('agents.manage')}
                  canEditModel={allowed('models.manage')}
                />
              )}
              {view === 'builder' && <ControlCenter key="builder" go={go} user={user} initialTab="agents" />}
              {view === 'command' && <CommandCenter go={go} openConversation={openConversation} />}
              {view === 'control' && (
                <ControlCenter key="control" go={go} user={user} openConversation={openConversation} />
              )}
              {view === 'approvals' && <Approvals onChange={() => void refresh()} />}
              {view === 'tasks' && <Tasks />}
              {view === 'knowledge' && <Knowledge />}
              {view === 'memory' && <Memory />}
              {view === 'models' && (
                <Models system={system} isAdmin={allowed('models.manage')} onModelChanged={refresh} />
              )}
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
              {view === 'open-ultron' && <OpenUltron go={go} />}
              {view === 'ultron' && <UltronCore go={go} />}
              {view === 'altron' && (
                <Altron
                  go={go}
                  section={path.split('/')[3] || ''}
                  agents={agents}
                  openConversation={openConversation}
                />
              )}
              {view === 'cyber-network' && <CyberNetworkMap go={go} />}
              {view === 'cyber-devices' && (
                <CyberDevices key={cyberTarget || 'all'} go={go} initialDevice={cyberTarget} />
              )}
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
              {view === 'travel-bookings' && (
                <TravelBookings key={travelTarget || 'all'} initialStatus={travelTarget} />
              )}
              {view === 'travel-settings' && <TravelSettings />}
              {view === 'social' && <SocialOverview go={go} />}
              {view === 'creator' && <CreatorStudio go={go} />}
              {view === 'nexora' && <NexoraStudio go={go} />}
              {view === 'crm' && <CrmStudio />}
              {(view === 'life' || view.startsWith('life-')) && <LifeOS page={view} />}
              {view === 'social-video' && <SocialVideo go={go} target={videoTarget} />}
              {view === 'social-create' && <SocialCreate go={go} target={createTarget} />}
              {view === 'social-posts' && <SocialPosts initialStatus={socialTarget} />}
              {view === 'social-calendar' && <SocialCalendar go={go} />}
              {view === 'social-accounts' && <SocialAccounts />}
              {view === 'social-analytics' && <SocialAnalytics go={go} />}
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
            </Suspense>
          </PageGuard>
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
      <JarvisDock
        go={go}
        noButton={clean || ['home', 'altron', 'ultron', 'jiwa', 'freefall'].includes(view)} // it covered page content; Ctrl+J still opens the quick panel
        hidden={
          [
            'jarvis',
            'open-ultron',
            'workspace',
            'nova-ai',
            'freefall-ai',
            'jiwa-ai',
            'skydive',
            'alexa',
            'project',
            'life',
            'visionx',
          ].includes(view) || view.startsWith('life-')
        }
      />
      <BottomNav view={view} go={go} openMenu={() => setMenuOpen(true)} />
      <Toaster />
    </div>
  )
}

// Multi-Agent Control Center: 27 specialist agents in one console.
// Layout: left navigation · top command & status bar · main workspace · right approvals/activity · bottom event monitor.
// Every number comes from the backend (/api/fleet/*); nothing is simulated.
import {
  BarChart3,
  Bell,
  Bot,
  Boxes,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  Cpu,
  HeartPulse,
  KeyRound,
  LayoutDashboard,
  ListOrdered,
  Loader2,
  MessagesSquare,
  Network,
  PanelBottomClose,
  PanelBottomOpen,
  PanelRightClose,
  PanelRightOpen,
  ScrollText,
  Search,
  Send,
  Settings,
  ShieldAlert,
  Workflow,
  Wrench,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { ago, fleetApi, pad2 } from '../../lib/fleet'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import { AgentDetail } from './AgentDetail'
import { AnalyticsPage, HealthPage, ModelsPage, SettingsPage } from './FleetSystem'
import { AgentsPage, GroupsPage, OverviewPage } from './FleetPages'
import { ApprovalsPage, LogsPage, PermissionsPage, ToolsPage } from './FleetGovern'
import { CommsPage, OrchestratorPage, QueuePage, WorkflowsPage } from './FleetWork'
import { AgentAvatar, ErrorNote, useConfirm } from './ui'
import './fleet.css'

export const NAV = [
  ['overview', 'Control Center Overview', LayoutDashboard],
  ['agents', 'All 27 Agents', Bot],
  ['groups', 'Agent Groups', Boxes],
  ['orchestrator', 'Task Orchestrator', Network],
  ['queue', 'Task Queue', ListOrdered],
  ['workflows', 'Workflow Builder', Workflow],
  ['tools', 'Tool Registry', Wrench],
  ['permissions', 'Permission Manager', KeyRound],
  ['approvals', 'Approval Center', ShieldAlert],
  ['comms', 'Agent Communication', MessagesSquare],
  ['logs', 'Activity Logs', ScrollText],
  ['analytics', 'Performance Analytics', BarChart3],
  ['health', 'System Health', HeartPulse],
  ['models', 'Model Management', Cpu],
  ['settings', 'Settings', Settings],
]

const PREFS_KEY = 'mac.prefs'
export const DEFAULT_PREFS = { refresh: 5, dock: true, side: true, compact: false, navCollapsed: false }
export function loadPrefs() {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }
  } catch {
    return { ...DEFAULT_PREFS }
  }
}

const EVENT_TEXT = {
  step_started: (d) => `${d.agent_name || d.agent} started: ${d.task || ''}`,
  step_completed: (d) => `${d.agent} finished a step in ${Math.round((d.ms || 0) / 100) / 10}s`,
  tool_call: (d) => `${d.agent} called ${d.tool}`,
  tool_result: (d) => `${d.agent} · ${d.tool} ${d.ok ? 'succeeded' : 'failed'} (${d.ms} ms)`,
  tool_denied: (d) => `${d.agent} was refused ${d.tool} (not permitted)`,
  approval_required: (d) => `${d.agent} is waiting for approval to use ${d.tool}`,
  plan: (d) => `Plan ready: ${(d.steps || []).map((s) => s.agent).join(' → ')}`,
  review: (d) => `Verification: ${d.verdict}${d.issues?.length ? ` (${d.issues.length} issues)` : ''}`,
  error: (d) => `Error: ${d.message}`,
}

export function FleetCenter({ go: appGo, user, visible = true }) {
  const [prefs, setPrefsState] = useState(loadPrefs)
  const setPrefs = (patch) =>
    setPrefsState((p) => {
      const next = { ...p, ...patch }
      localStorage.setItem(PREFS_KEY, JSON.stringify(next))
      return next
    })
  const [page, setPage] = useState(() => sessionStorage.getItem('mac.page') || 'overview')
  const [agentId, setAgentId] = useState(() => sessionStorage.getItem('mac.agent') || '')
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [backend, setBackend] = useState({ ok: null, at: null })
  const [events, setEvents] = useState([])
  const [pending, setPending] = useState([])
  const [recent, setRecent] = useState([])
  const [focusTask, setFocusTask] = useState('')
  const [dialog, confirm] = useConfirm()
  const mainRef = useRef(null)

  const go = useCallback((p, arg) => {
    if (p === 'agent') {
      setAgentId(arg)
      sessionStorage.setItem('mac.agent', arg)
    }
    if (p === 'orchestrator' && arg) setFocusTask(arg)
    setPage(p)
    sessionStorage.setItem('mac.page', p)
    mainRef.current?.scrollTo({ top: 0 })
  }, [])

  const reload = useCallback(async () => {
    try {
      const [ov, ap, logs] = await Promise.all([
        fleetApi.overview(),
        fleetApi.approvals('pending'),
        fleetApi.logs('?limit=14'),
      ])
      setData(ov)
      setPending(ap)
      setRecent(logs)
      setError(null)
      setBackend({ ok: true, at: new Date().toISOString() })
    } catch (e) {
      setError(e)
      setBackend({ ok: false, at: new Date().toISOString() })
    }
  }, [])

  // polling while visible (interval from Settings) + an immediate refresh on live server events
  useEffect(() => {
    if (!visible) return undefined
    reload()
    const id = setInterval(() => document.visibilityState === 'visible' && reload(), prefs.refresh * 1000)
    return () => clearInterval(id)
  }, [visible, reload, prefs.refresh])

  useEffect(() => {
    let t = null
    const soon = () => {
      clearTimeout(t)
      t = setTimeout(reload, 400)
    }
    const offJob = live.on('job', (e) => {
      if (!e.data?.agent?.startsWith('ma-')) return
      soon()
      setEvents((list) =>
        [
          {
            id: `${e.data.id}-${e.data.status}`,
            at: new Date().toISOString(),
            kind: 'task',
            tone: e.data.status,
            text: `Task “${e.data.title}” is ${e.data.status}`,
          },
          ...list,
        ].slice(0, 120),
      )
    })
    const offEvt = live.on('job_event', (e) => {
      const ev = e.event || {}
      const fmt = EVENT_TEXT[ev.type]
      if (!fmt) return
      soon()
      setEvents((list) =>
        [
          {
            id: `${e.job_id}-${ev.type}-${list.length}-${Date.now()}`,
            at: ev.ts || new Date().toISOString(),
            kind: ev.type,
            tone: ev.type,
            text: fmt(ev.data || {}),
          },
          ...list,
        ].slice(0, 120),
      )
    })
    return () => {
      offJob()
      offEvt()
      clearTimeout(t)
    }
  }, [reload])

  const ctx = { data, reload, go, confirm, me: data?.me || {}, user, prefs, setPrefs, appGo, focusTask }
  const k = data?.kpis
  const active = page === 'agent' ? 'agents' : page

  return (
    <div className={`mac ${prefs.compact ? 'compact' : ''}`}>
      <nav className={`mac-nav ${prefs.navCollapsed ? 'collapsed' : ''}`} aria-label="Control center">
        <div className="mac-brand">
          <span className="mac-brand-ico" aria-hidden="true">
            <Network size={18} />
          </span>
          <span className="mac-brand-text">
            <b>Control Center</b>
            <small>27 specialist agents</small>
          </span>
          <button
            className="mac-icon-btn"
            onClick={() => setPrefs({ navCollapsed: !prefs.navCollapsed })}
            aria-label={prefs.navCollapsed ? 'Expand navigation' : 'Collapse navigation'}
            title={prefs.navCollapsed ? 'Expand' : 'Collapse'}
          >
            {prefs.navCollapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
          </button>
        </div>
        <ul>
          {NAV.map(([id, label, Icon]) => {
            const badge =
              id === 'approvals' ? data?.pending_approvals : id === 'queue' ? k?.running_tasks + k?.queued_tasks : 0
            return (
              <li key={id}>
                <button
                  className={active === id ? 'on' : ''}
                  aria-current={active === id ? 'page' : undefined}
                  onClick={() => go(id)}
                  title={label}
                  aria-label={badge > 0 ? `${label} (${badge})` : label}
                >
                  <Icon size={17} aria-hidden="true" />
                  <span>{label}</span>
                  {badge > 0 && <em aria-hidden="true">{badge}</em>}
                </button>
              </li>
            )
          })}
        </ul>
      </nav>

      <div className="mac-body">
        <TopBar data={data} backend={backend} go={go} user={user} appGo={appGo} reload={reload} />
        <ErrorNote error={error} onRetry={reload} />
        <div className={`mac-work ${prefs.side ? '' : 'no-side'}`}>
          <main className="mac-main" ref={mainRef} id="mac-main" tabIndex={-1}>
            {page === 'overview' && <OverviewPage {...ctx} />}
            {page === 'agents' && <AgentsPage {...ctx} />}
            {page === 'agent' && <AgentDetail {...ctx} agentId={agentId} />}
            {page === 'groups' && <GroupsPage {...ctx} />}
            {page === 'orchestrator' && <OrchestratorPage {...ctx} />}
            {page === 'queue' && <QueuePage {...ctx} />}
            {page === 'workflows' && <WorkflowsPage {...ctx} />}
            {page === 'tools' && <ToolsPage {...ctx} />}
            {page === 'permissions' && <PermissionsPage {...ctx} />}
            {page === 'approvals' && <ApprovalsPage {...ctx} />}
            {page === 'comms' && <CommsPage {...ctx} />}
            {page === 'logs' && <LogsPage {...ctx} />}
            {page === 'analytics' && <AnalyticsPage {...ctx} />}
            {page === 'health' && <HealthPage {...ctx} />}
            {page === 'models' && <ModelsPage {...ctx} />}
            {page === 'settings' && <SettingsPage {...ctx} />}
          </main>
          {prefs.side && <SidePanel pending={pending} recent={recent} go={go} reload={reload} data={data} />}
        </div>
        <EventDock events={events} prefs={prefs} setPrefs={setPrefs} recent={recent} />
      </div>
      {dialog}
    </div>
  )
}

// ------------------------------------------------------------------ top bar
function TopBar({ data, backend, go, user, appGo, reload }) {
  const k = data?.kpis
  const llm = data?.system?.llm
  return (
    <header className="mac-top">
      <div className="mac-top-row">
        <h1>Control Center</h1>
        <div className="mac-chips" role="status" aria-live="polite">
          <span className={`mac-chip ${data?.system?.halted ? 't-red' : data ? 't-green' : ''}`}>
            <i aria-hidden="true" />
            {data?.system?.halted ? 'Emergency stop on' : data ? 'System operational' : 'Connecting…'}
          </span>
          <button className="mac-chip" onClick={() => go('agents')} title="Agents taking work">
            <b>{k ? k.active : '—'}</b>/27 active
          </button>
          <button className="mac-chip" onClick={() => go('queue')} title="Tasks running now">
            <b>{k ? k.running_tasks : '—'}</b> running
          </button>
          <button
            className={`mac-chip ${data?.pending_approvals ? 't-orange' : ''}`}
            onClick={() => go('approvals')}
            title="Tool calls waiting for you"
          >
            <b>{data ? data.pending_approvals : '—'}</b> approvals
          </button>
          <button
            className={`mac-chip ${llm ? (llm.available ? 't-green' : 't-orange') : ''}`}
            onClick={() => go('models')}
            title={llm?.available ? `${llm.provider} · ${llm.model}` : 'No language model configured'}
          >
            <i aria-hidden="true" />
            {llm ? (llm.available ? llm.model || llm.provider : 'Demo mode (no model)') : 'Model…'}
          </button>
          <span
            className={`mac-chip ${backend.ok === false ? 't-red' : backend.ok ? 't-green' : ''}`}
            title={backend.at ? `Last checked ${new Date(backend.at).toLocaleTimeString()}` : ''}
          >
            <i aria-hidden="true" />
            {backend.ok === false ? 'Backend unreachable' : backend.ok ? 'Backend connected' : 'Backend…'}
          </span>
        </div>
        <div className="mac-top-tools">
          <GlobalSearch data={data} go={go} />
          <Notifications appGo={appGo} />
          <Profile user={user} appGo={appGo} go={go} />
        </div>
      </div>
      <CommandBar go={go} reload={reload} />
    </header>
  )
}

function CommandBar({ go, reload }) {
  const [text, setText] = useState('')
  const [priority, setPriority] = useState(5)
  const [matches, setMatches] = useState([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (text.trim().length < 4) {
      setMatches([])
      return undefined
    }
    const t = setTimeout(
      () =>
        fleetApi
          .preview(text)
          .then((r) => setMatches(r.matches))
          .catch(() => setMatches([])),
      350,
    )
    return () => clearTimeout(t)
  }, [text])
  const submit = async (e) => {
    e.preventDefault()
    if (text.trim().length < 3) return
    setBusy(true)
    try {
      const task = await fleetApi.dispatch(text.trim(), Number(priority))
      toast.ok(`Sent to the Central Orchestrator: “${task.title}”`)
      setText('')
      setMatches([])
      reload()
      go('orchestrator', task.id)
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="mac-command" onSubmit={submit} role="search" aria-label="Give the agents a task">
      <Network size={18} aria-hidden="true" className="mac-command-ico" />
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Describe a task for your AI agents..."
        aria-label="Describe a task for your AI agents"
        maxLength={12000}
      />
      <label className="mac-select-inline">
        <span className="sr-only">Priority</span>
        <select value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Priority">
          <option value={2}>High</option>
          <option value={5}>Normal</option>
          <option value={8}>Low</option>
        </select>
      </label>
      <button className="mac-btn primary" disabled={busy || text.trim().length < 3}>
        {busy ? <Loader2 size={15} className="spin" /> : <Send size={15} />}
        Dispatch
      </button>
      {matches.length > 0 && (
        <div className="mac-command-hint" aria-live="polite">
          <span>Likely specialists:</span>
          {matches.map((m) => (
            <span key={m.id} className="mac-pill">
              {pad2(m.number)} {m.name}
            </span>
          ))}
          <small>Keyword match — the orchestrator makes the final plan.</small>
        </div>
      )}
    </form>
  )
}

function GlobalSearch({ data, go }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    const onDoc = (e) => !ref.current?.contains(e.target) && setOpen(false)
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [])
  const results = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return []
    const agents = (data?.agents || [])
      .filter((a) => `${a.number} ${a.name} ${a.summary} ${a.responsibilities.join(' ')}`.toLowerCase().includes(s))
      .slice(0, 6)
      .map((a) => ({
        key: a.id,
        label: `${pad2(a.number)} · ${a.name}`,
        sub: a.summary,
        run: () => go('agent', a.id),
        a,
      }))
    const pages = NAV.filter(([, label]) => label.toLowerCase().includes(s)).map(([id, label, Icon]) => ({
      key: id,
      label,
      sub: 'Page',
      Icon,
      run: () => go(id),
    }))
    return [...pages, ...agents].slice(0, 9)
  }, [q, data, go])
  const pick = (r) => {
    r.run()
    setQ('')
    setOpen(false)
  }
  return (
    <div className="mac-search" ref={ref}>
      <Search size={15} aria-hidden="true" />
      <input
        value={q}
        onChange={(e) => {
          setQ(e.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && results[0]) pick(results[0])
          if (e.key === 'Escape') setOpen(false)
        }}
        placeholder="Search agents and pages"
        aria-label="Search agents and pages"
        role="combobox"
        aria-expanded={open && results.length > 0}
        aria-controls="mac-search-list"
      />
      {open && q && (
        <ul className="mac-pop mac-search-pop" id="mac-search-list" role="listbox">
          {results.length === 0 && <li className="mac-muted mac-pop-empty">No agent or page matches “{q}”.</li>}
          {results.map((r) => (
            <li key={r.key} role="option" aria-selected="false">
              <button onClick={() => pick(r)}>
                {r.a ? <AgentAvatar agent={r.a} size={26} /> : r.Icon && <r.Icon size={16} aria-hidden="true" />}
                <span>
                  <b>{r.label}</b>
                  <small>{r.sub}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Notifications({ appGo }) {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState(null)
  const ref = useRef(null)
  const load = useCallback(
    () =>
      api('/api/notifications')
        .then(setItems)
        .catch(() => setItems([])),
    [],
  )
  useEffect(() => {
    load()
    return live.on('notification', load)
  }, [load])
  useEffect(() => {
    const onDoc = (e) => !ref.current?.contains(e.target) && setOpen(false)
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [])
  const unread = (items || []).filter((n) => !n.read).length
  const readAll = async () => {
    try {
      await api('/api/notifications/read-all', { method: 'POST' })
      load()
    } catch (e) {
      toast.err(e)
    }
  }
  return (
    <div className="mac-menu-wrap" ref={ref}>
      <button
        className="mac-icon-btn"
        onClick={() => setOpen((o) => !o)}
        aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
        aria-expanded={open}
      >
        <Bell size={17} />
        {unread > 0 && <em className="mac-dot-count">{unread > 9 ? '9+' : unread}</em>}
      </button>
      {open && (
        <div className="mac-pop mac-notes" role="dialog" aria-label="Notifications">
          <header>
            <b>Notifications</b>
            {unread > 0 && (
              <button className="mac-link" onClick={readAll}>
                Mark all read
              </button>
            )}
          </header>
          {items === null && <p className="mac-muted mac-pop-empty">Loading…</p>}
          {items?.length === 0 && <p className="mac-muted mac-pop-empty">You're all caught up.</p>}
          <ul>
            {(items || []).slice(0, 12).map((n) => (
              <li key={n.id} className={n.read ? '' : 'unread'}>
                <button
                  onClick={() => {
                    setOpen(false)
                    if (n.link) appGo?.(n.link)
                  }}
                >
                  <b>{n.title}</b>
                  {n.body && <small>{n.body}</small>}
                  <time>{ago(n.created_at)}</time>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function Profile({ user, appGo, go }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    const onDoc = (e) => !ref.current?.contains(e.target) && setOpen(false)
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [])
  const name = user?.name || user?.email || 'You'
  return (
    <div className="mac-menu-wrap" ref={ref}>
      <button className="mac-profile" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu">
        <span className="mac-initial" aria-hidden="true">
          {name.slice(0, 1).toUpperCase()}
        </span>
        <span className="mac-profile-text">
          <b>{name}</b>
          <small>{user?.role?.replace('_', ' ') || ''}</small>
        </span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div className="mac-pop mac-menu" role="menu">
          <button role="menuitem" onClick={() => appGo?.('profile')}>
            Account & profile
          </button>
          <button
            role="menuitem"
            onClick={() => {
              setOpen(false)
              go('settings')
            }}
          >
            Control center settings
          </button>
          <button role="menuitem" onClick={() => appGo?.('workspace')}>
            Open AI Chat
          </button>
        </div>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ right panel
function SidePanel({ pending, recent, go, reload, data }) {
  const decide = async (a, decision) => {
    try {
      const r = await fleetApi.decide(a.id, { decision })
      toast.ok(decision === 'deny' ? `Denied ${a.tool}` : `Approved once: ${a.tool} → ${r.status}`)
      reload()
    } catch (e) {
      toast.err(e)
    }
  }
  return (
    <aside className="mac-side" aria-label="Approvals and activity">
      <section>
        <header>
          <h3>
            <ShieldAlert size={15} aria-hidden="true" /> Waiting for you
          </h3>
          <button className="mac-link" onClick={() => go('approvals')}>
            Approval Center
          </button>
        </header>
        {pending.length === 0 && <p className="mac-muted small">No agent is waiting for an approval.</p>}
        {pending.slice(0, 4).map((a) => (
          <article key={a.id} className="mac-side-approval">
            <b>
              {a.agent_name} → <code>{a.tool}</code>
            </b>
            <small>{a.consequence}</small>
            <div>
              <button className="mac-btn sm primary" onClick={() => decide(a, 'once')}>
                Approve once
              </button>
              <button className="mac-btn sm danger" onClick={() => decide(a, 'deny')}>
                Deny
              </button>
              <button className="mac-btn sm" onClick={() => go('approvals')}>
                Details
              </button>
            </div>
          </article>
        ))}
      </section>
      <section>
        <header>
          <h3>
            <ScrollText size={15} aria-hidden="true" /> Recent activity
          </h3>
          <button className="mac-link" onClick={() => go('logs')}>
            All logs
          </button>
        </header>
        {recent.length === 0 && <p className="mac-muted small">No agent activity yet.</p>}
        <ol className="mac-feed">
          {recent.slice(0, 10).map((e) => {
            const agent = data?.agents?.find((x) => x.id === e.actor || e.detail.includes(`agent=${x.id};`))
            return (
              <li key={e.id} className={`lv-${e.level}`}>
                <b>{e.event.replace(/^fleet\./, '').replaceAll('.', ' ')}</b>
                <small>
                  {agent ? agent.name : e.actor} · {ago(e.created_at)}
                </small>
              </li>
            )
          })}
        </ol>
      </section>
    </aside>
  )
}

// ------------------------------------------------------------------ bottom event monitor
function EventDock({ events, prefs, setPrefs, recent }) {
  const rows = events.length
    ? events
    : recent.map((e) => ({
        id: e.id,
        at: e.created_at,
        kind: e.event,
        tone: e.level,
        text: `${e.event} · ${e.detail}`,
      }))
  return (
    <footer className={`mac-dock ${prefs.dock ? '' : 'closed'}`} aria-label="System activity and events">
      <header>
        <h3>
          <span className={`mac-live ${events.length ? 'on' : ''}`} aria-hidden="true" />
          System activity & events
          <small>{events.length ? `${events.length} live events this session` : 'Latest audit events'}</small>
        </h3>
        <div>
          <button
            className="mac-icon-btn"
            onClick={() => setPrefs({ side: !prefs.side })}
            aria-label={prefs.side ? 'Hide the right panel' : 'Show the right panel'}
            title={prefs.side ? 'Hide right panel' : 'Show right panel'}
          >
            {prefs.side ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
          </button>
          <button
            className="mac-icon-btn"
            onClick={() => setPrefs({ dock: !prefs.dock })}
            aria-label={prefs.dock ? 'Collapse the event monitor' : 'Expand the event monitor'}
            aria-expanded={prefs.dock}
          >
            {prefs.dock ? <PanelBottomClose size={16} /> : <PanelBottomOpen size={16} />}
          </button>
        </div>
      </header>
      {prefs.dock && (
        <ol className="mac-dock-list" aria-live="polite">
          {rows.length === 0 && <li className="mac-muted">Waiting for events. Dispatch a task to see agents work.</li>}
          {rows.slice(0, 60).map((e) => (
            <li key={e.id} className={`ev-${e.tone}`}>
              <time>{new Date(e.at).toLocaleTimeString()}</time>
              <span>{e.text}</span>
            </li>
          ))}
        </ol>
      )}
    </footer>
  )
}

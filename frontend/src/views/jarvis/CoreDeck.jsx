// JARVIS AI Core deck: the panels of the Command Center, laid out like the owner's "JARVIS AI Core" concept.
// Every value is measured (HUD telemetry, /api/jarvis/insights, the owner's tasks, the configured models); a panel
// with nothing to show says so and offers the page that fills it. Nothing here pretends to be connected.
import {
  AlertTriangle,
  Bot,
  Brain,
  CalendarDays,
  CheckCircle2,
  Code2,
  Cpu,
  Database,
  FileText,
  Globe,
  Info,
  Lightbulb,
  ListChecks,
  Mic,
  MicOff,
  Network,
  Play,
  Plus,
  Radio,
  Search,
  ShieldCheck,
  Sparkles,
  Wifi,
  WifiOff,
  Workflow,
} from 'lucide-react'
import { useEffect, useState } from 'react'

// ---------------------------------------------------------------- helpers (exported for tests)

const PROVIDERS = [
  ['gemini', 'Gemini', (id) => /gemini/i.test(id)],
  ['openai', 'ChatGPT', (id) => /^(gpt|o\d|chatgpt)/i.test(id)],
  ['claude', 'Claude', (id) => /claude/i.test(id)],
  ['groq', 'Groq', (id, p) => p === 'groq'],
  ['openrouter', 'OpenRouter', (id, p) => p === 'openrouter' || id.includes('/')],
  ['gateway', 'AI gateway', () => false],
  ['ollama', 'Ollama', (id, p, src) => src === 'local' || p === 'ollama'],
]

/** Which model providers this server can really use, from /api/chat/models and the HUD engines. */
export function llmProviders(models, engines) {
  const list = models?.models || []
  const provider = (models?.provider || '').toLowerCase()
  return PROVIDERS.map(([id, name, test]) => {
    const hit = list.filter((m) => test(m.id, provider, m.source))
    const local = id === 'ollama' && engines?.local?.ok
    const brain = engines?.brains?.find((b) => b.id === id) // connected for JARVIS on the AI Models page
    const on = hit.length > 0 || local || brain || (provider && provider === id)
    const detail = on ? hit[0]?.id || brain?.model || engines?.local?.models?.[0] || 'Connected' : 'Not linked'
    return { id, name, on: Boolean(on), detail }
  })
}

const pad = (n) => String(n).padStart(2, '0')
/** Open tasks with a time, soonest first, with how far away each one is. */
export function missionItems(tasks, now = new Date()) {
  return (tasks || [])
    .filter((t) => t.status === 'open' && t.due)
    .map((t) => ({ ...t, at: new Date(t.due) }))
    .filter((t) => !Number.isNaN(t.at.getTime()))
    .sort((a, b) => a.at - b.at)
    .slice(0, 5)
    .map((t) => {
      const mins = Math.round((t.at - now) / 60000)
      const when =
        mins < 0
          ? 'Overdue'
          : mins < 60
            ? `In ${mins}m`
            : mins < 1440
              ? `In ${Math.floor(mins / 60)}h ${mins % 60}m`
              : t.at.toLocaleDateString([], { day: 'numeric', month: 'short' })
      return {
        id: t.id,
        title: t.title,
        time: `${pad(t.at.getHours())}:${pad(t.at.getMinutes())}`,
        when,
        tone: mins < 0 ? 'late' : mins < 60 ? 'soon' : 'later',
      }
    })
}

/** One live feed from the HUD (approvals, monitors, notifications) and the insights alerts. */
export function feedItems(hud, insights) {
  const out = []
  if (hud?.halt?.on) out.push({ tag: 'STOP', tone: 'bad', title: 'Emergency stop is on', body: hud.halt.reason || '' })
  if (hud?.approvals)
    out.push({
      tag: 'WARN',
      tone: 'warn',
      title: `${hud.approvals} action${hud.approvals === 1 ? '' : 's'} waiting for approval`,
      body: 'Review',
      go: 'approvals',
    })
  for (const a of insights?.alerts || [])
    out.push({
      tag: a.level === 'bad' ? 'ALERT' : a.level === 'warn' ? 'WARN' : 'INFO',
      tone: a.level === 'bad' ? 'bad' : a.level === 'warn' ? 'warn' : 'info',
      title: a.title,
      body: a.body,
      action: a.action,
    })
  for (const m of hud?.monitors?.alerts || []) out.push({ tag: 'WARN', tone: 'warn', title: `Monitor: ${m}`, body: '' })
  if (hud?.host)
    out.push({
      tag: 'LIVE',
      tone: 'live',
      title: `CPU usage at ${Math.round(hud.host.cpu)}%`,
      body: hud.host.cpu >= 85 ? 'System load high' : 'System load nominal',
    })
  if (hud && hud.reminders)
    out.push({
      tag: 'TIP',
      tone: 'tip',
      title: `${hud.reminders} open reminder${hud.reminders === 1 ? '' : 's'}`,
      body: 'Say “what are my tasks?”',
      go: 'tasks',
    })
  // the same title twice (an unread notification that is also an alert) shows once
  const seen = new Set()
  return out.filter((x) => !seen.has(x.title) && seen.add(x.title)).slice(0, 7)
}

// ---------------------------------------------------------------- shared pieces

export function CdPanel({ title, children, right, className = '' }) {
  return (
    <section className={`jv-cd-panel ${className}`}>
      <header>
        <h3>{title}</h3>
        <span className="sp" />
        {right}
      </header>
      {children}
    </section>
  )
}

function Ring({ label, pct, tone = 'cyan' }) {
  const v = Math.max(0, Math.min(100, Number(pct) || 0))
  const C = 2 * Math.PI * 30
  return (
    <div
      className={`jv-cd-ring ${tone} ${v >= 90 ? 'crit' : v >= 75 ? 'warn' : ''}`}
      role="meter"
      aria-label={label}
      aria-valuenow={Math.round(v)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <svg viewBox="0 0 72 72" aria-hidden="true">
        <circle cx="36" cy="36" r="30" className="track" />
        <circle
          cx="36"
          cy="36"
          r="30"
          className="val"
          strokeDasharray={`${(v / 100) * C} ${C}`}
          transform="rotate(-90 36 36)"
        />
      </svg>
      <span>
        <small>{label}</small>
        <b>{Math.round(v)}%</b>
      </span>
    </div>
  )
}

// ---------------------------------------------------------------- the globe core

/** The holographic AI core: a wireframe globe in rotating orbits. The arcs show CPU and memory. Tap to talk. */
export function CoreGlobe({ state, cpu, mem, version, onClick }) {
  const arc = (r, pct) => {
    const c = 2 * Math.PI * r
    return { strokeDasharray: `${(Math.min(100, pct) / 100) * c} ${c}` }
  }
  return (
    <button
      type="button"
      className={`jv-cd-globe ${state}`}
      onClick={onClick}
      aria-label={`JARVIS AI core is ${state}. Talk to JARVIS`}
    >
      <svg viewBox="0 0 420 420" aria-hidden="true">
        <defs>
          <radialGradient id="jvCdGlow">
            <stop offset="0%" stopColor="#7dd3fc" stopOpacity="0.55" />
            <stop offset="60%" stopColor="#0ea5e9" stopOpacity="0.12" />
            <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="210" cy="210" r="200" fill="url(#jvCdGlow)" />
        <g className="spin slow">
          <ellipse cx="210" cy="210" rx="196" ry="58" className="orbit" transform="rotate(-18 210 210)" />
          <circle cx="40" cy="250" r="5" className="sat" />
        </g>
        <g className="spin rev">
          <ellipse cx="210" cy="210" rx="180" ry="44" className="orbit dim" transform="rotate(24 210 210)" />
          <circle cx="388" cy="200" r="4" className="sat" />
        </g>
        <circle cx="210" cy="210" r="168" className="track" />
        <circle cx="210" cy="210" r="168" className="val cpu" style={arc(168, cpu)} transform="rotate(-90 210 210)" />
        <circle cx="210" cy="210" r="158" className="track" />
        <circle cx="210" cy="210" r="158" className="val mem" style={arc(158, mem)} transform="rotate(-90 210 210)" />
        <g className="globe">
          <circle cx="210" cy="210" r="132" className="sphere" />
          {[-90, -54, -18, 18, 54, 90].map((y) => {
            const ry = Math.sqrt(132 * 132 - y * y)
            return <ellipse key={`la${y}`} cx="210" cy={210 + y} rx={ry} ry={ry * 0.16} className="grid" />
          })}
          <g className="spin globe-turn">
            {[0, 30, 60, 90, 120, 150].map((a) => (
              <ellipse
                key={`lo${a}`}
                cx="210"
                cy="210"
                rx={Math.abs(Math.cos((a * Math.PI) / 180)) * 132 + 2}
                ry="132"
                className="grid"
              />
            ))}
          </g>
        </g>
        <text x="210" y="200" className="t1">
          JARVIS
        </text>
        <text x="210" y="228" className="t2">
          AI CORE
        </text>
        <text x="210" y="250" className="t3">
          {state === 'idle' ? (version ? `v${version}` : 'ONLINE') : state.toUpperCase()}
        </text>
        <ellipse cx="210" cy="372" rx="120" ry="14" className="base" />
        <ellipse cx="210" cy="372" rx="80" ry="8" className="base inner" />
      </svg>
      <span className="jv-cd-globe-legend">
        <i className="cpu" /> CPU {Math.round(cpu)}% <i className="mem" /> RAM {Math.round(mem)}%
      </span>
    </button>
  )
}

// ---------------------------------------------------------------- panels

export function CoreOverview({ hud, insights, status, providers, jv }) {
  const running = (hud?.tasks?.counts?.running || 0) + (hud?.tasks?.counts?.queued || 0)
  const llms = providers.filter((p) => p.on).length
  const workers = hud?.workers || []
  const stalled = workers.filter((w) => w.state === 'stalled').length
  const rows = [
    {
      icon: Brain,
      label: 'AI Core',
      value: hud ? (hud.engines.cloud.ok || hud.engines.local.ok ? 'Active' : 'Needs a model') : '…',
      ok: hud && (hud.engines.cloud.ok || hud.engines.local.ok),
    },
    {
      icon: Database,
      label: 'Memory',
      value: insights ? `${insights.memory.memories.toLocaleString()} stored` : '…',
      ok: true,
    },
    {
      icon: Mic,
      label: 'Voice',
      value: status.blocked
        ? 'Mic blocked'
        : jv.speaking
          ? 'Speaking'
          : status.listening
            ? 'Listening'
            : status.handsFree
              ? 'Online'
              : 'Mic off',
      ok: !status.blocked && (status.handsFree || status.listening),
    },
    { icon: Bot, label: 'Agents', value: `${running} running`, ok: true },
    { icon: Sparkles, label: 'LLMs', value: `${llms} connected`, ok: llms > 0 },
    {
      icon: ShieldCheck,
      label: 'System',
      value: hud?.halt?.on ? 'Emergency stop' : stalled ? `${stalled} service stalled` : 'Optimal',
      ok: hud && !hud.halt?.on && !stalled,
    },
  ]
  return (
    <CdPanel title="AI core overview" className="jv-cd-overview">
      <ul className="jv-cd-orows">
        {rows.map((r) => (
          <li key={r.label} className={r.ok ? 'ok' : 'off'}>
            <span className="ic" aria-hidden="true">
              <r.icon size={16} />
            </span>
            <div>
              <b>{r.label}</b>
              <small>{r.value}</small>
            </div>
          </li>
        ))}
      </ul>
    </CdPanel>
  )
}

const FEED_ICON = {
  STOP: AlertTriangle,
  ALERT: AlertTriangle,
  WARN: AlertTriangle,
  INFO: Info,
  LIVE: Cpu,
  TIP: Lightbulb,
}
export function LiveFeed({ items, go, openTab, onConnect }) {
  const open = (x) => {
    if (x.go) return go?.(x.go)
    if (x.action === 'connect') return onConnect?.()
    if (['doctor', 'monitors'].includes(x.action)) return openTab?.(x.action)
    if (x.action && !x.action.startsWith('http')) return go?.(x.action)
  }
  return (
    <CdPanel title="Live intelligence feed" right={<b className="jv-cd-live">LIVE</b>} className="jv-cd-feed">
      <ul>
        {items.map((x, i) => {
          const Icon = FEED_ICON[x.tag] || Info
          const clickable = x.go || x.action
          return (
            <li key={`${x.title}-${i}`} className={x.tone}>
              <span className="ic" aria-hidden="true">
                <Icon size={14} />
              </span>
              <div>
                {clickable ? (
                  <button type="button" onClick={() => open(x)}>
                    {x.title}
                  </button>
                ) : (
                  <b>{x.title}</b>
                )}
                {x.body && <small>{x.body}</small>}
              </div>
              <em>{x.tag}</em>
            </li>
          )
        })}
        {!items.length && <li className="info">Connecting to live data…</li>}
      </ul>
    </CdPanel>
  )
}

const AGENT_ICON = {
  core: Brain,
  research: Search,
  coding: Code2,
  memory: Database,
  voice: Mic,
  automation: Workflow,
  vision: Globe,
  browser: Globe,
}
const AGENT_HUE = ['#22d3ee', '#60a5fa', '#a78bfa', '#f59e0b', '#34d399', '#f472b6', '#38bdf8', '#facc15']
export function ActiveAgents({ agents, openTab }) {
  return (
    <CdPanel
      title="Active agents"
      right={
        <button type="button" className="jv-cd-link" onClick={() => openTab?.('engines')}>
          View all
        </button>
      }
      className="jv-cd-agents"
    >
      {!agents ? (
        <div className="jv-cd-skel" />
      ) : (
        <ul>
          {agents.slice(0, 6).map((a, i) => {
            const Icon = AGENT_ICON[a.id] || Bot
            const busy = a.spark?.some(Boolean)
            const max = Math.max(1, ...(a.spark || [0]))
            const label = a.status === 'browser' ? 'In browser' : busy ? 'Active' : 'Standby'
            return (
              <li
                key={a.id}
                style={{ '--h': AGENT_HUE[i % AGENT_HUE.length] }}
                className={busy ? 'on' : ''}
                title={a.about}
              >
                <span className="ic" aria-hidden="true">
                  <Icon size={16} />
                </span>
                <div>
                  <b>{a.name}</b>
                  <small>
                    <i /> {label}
                    {a.requests ? ` · ${a.requests}` : ''}
                  </small>
                </div>
                <span className="wave" aria-hidden="true">
                  {(a.spark?.length ? a.spark : [0, 0, 0, 0, 0, 0, 0]).map((v, k) => (
                    <i key={k} style={{ height: `${18 + (v / max) * 82}%` }} />
                  ))}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </CdPanel>
  )
}

export function MissionTimeline({ items, go, onAdd }) {
  return (
    <CdPanel
      title="Mission timeline"
      right={
        <button type="button" className="jv-cd-link" onClick={onAdd}>
          <Plus size={12} /> Add
        </button>
      }
      className="jv-cd-timeline"
    >
      {!items ? (
        <div className="jv-cd-skel" />
      ) : items.length ? (
        <ol>
          {items.map((m) => (
            <li key={m.id} className={m.tone}>
              <time>{m.time}</time>
              <i aria-hidden="true" />
              <b>{m.title}</b>
              <small>{m.when}</small>
            </li>
          ))}
        </ol>
      ) : (
        <p className="jv-cd-empty">No tasks with a time. Say “remind me to call Ravi at 5 pm”.</p>
      )}
      <button type="button" className="jv-cd-more" onClick={() => go?.('tasks')}>
        View full schedule ›
      </button>
    </CdPanel>
  )
}

export function QuickCommands({ listen, fill, go, openTab }) {
  const cmds = [
    [Plus, 'Start new task', () => fill('Remind me to ')],
    [CalendarDays, 'Open calendar', () => go?.('life-calendar')],
    [Mic, 'Start voice chat', listen],
    [Play, 'Run workflow', () => go?.('jobs')],
    [Search, 'Deep research', () => openTab?.('research')],
    [FileText, 'Executive briefing', () => openTab?.('briefing')],
  ]
  return (
    <CdPanel title="Quick commands" className="jv-cd-quick">
      <ul>
        {cmds.map(([Icon, label, run]) => (
          <li key={label}>
            <button type="button" onClick={run}>
              <Icon size={15} /> {label}
            </button>
          </li>
        ))}
      </ul>
    </CdPanel>
  )
}

export function SystemMonitor({ host, netRate, fmt }) {
  return (
    <CdPanel title="System monitor" right={<small className="jv-cd-dim">API host</small>} className="jv-cd-sys">
      {host ? (
        <>
          <div className="jv-cd-rings">
            <Ring label="CPU" pct={host.cpu} />
            <Ring label="RAM" pct={host.mem.percent} tone="violet" />
            <Ring label="Disk" pct={host.disk.percent} tone="blue" />
          </div>
          <dl className="jv-cd-facts">
            <div>
              <dt>Network</dt>
              <dd>{fmt(netRate)}/s</dd>
            </div>
            <div>
              <dt>Processes</dt>
              <dd>{host.processes}</dd>
            </div>
            {host.battery && (
              <div>
                <dt>Battery</dt>
                <dd>
                  {host.battery.percent}%{host.battery.plugged ? ' ⚡' : ''}
                </dd>
              </div>
            )}
          </dl>
        </>
      ) : (
        <div className="jv-cd-skel" />
      )}
    </CdPanel>
  )
}

// a stable little star map: the same memories always draw the same constellation
function stars(n) {
  let seed = 7
  const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280
  return Array.from({ length: n }, () => [12 + rnd() * 176, 10 + rnd() * 70])
}
export function MemoryInsights({ insights, hud, go }) {
  const m = insights?.memory
  const pts = stars(Math.max(5, Math.min(14, (m?.memories || 0) + 5)))
  return (
    <CdPanel title="Memory insights" className="jv-cd-memory">
      <div className="jv-cd-mem">
        <button type="button" className="jv-cd-stars" onClick={() => go?.('memory')} aria-label="Open the memory map">
          <svg viewBox="0 0 200 90" aria-hidden="true">
            {pts.slice(1).map(([x, y], i) => (
              <line key={`l${i}`} x1={pts[i][0]} y1={pts[i][1]} x2={x} y2={y} />
            ))}
            {pts.map(([x, y], i) => (
              <circle key={i} cx={x} cy={y} r={i % 4 === 0 ? 3 : 2} />
            ))}
          </svg>
          <span>View memory map ›</span>
        </button>
        <dl>
          <div>
            <dt>Memories</dt>
            <dd>{m ? m.memories.toLocaleString() : '—'}</dd>
          </div>
          <div>
            <dt>Documents</dt>
            <dd>{m ? m.documents : '—'}</dd>
          </div>
          <div>
            <dt>Requests today</dt>
            <dd>{hud ? hud.today.requests : '—'}</dd>
          </div>
          <div>
            <dt>Instant skills</dt>
            <dd>{hud ? hud.today.instant : '—'}</dd>
          </div>
        </dl>
      </div>
    </CdPanel>
  )
}

export function LlmStatus({ providers, go }) {
  const on = providers.filter((p) => p.on).length
  return (
    <CdPanel
      title="LLM status"
      right={<small className={on ? 'jv-cd-ok' : 'jv-cd-dim'}>{on} connected</small>}
      className="jv-cd-llm"
    >
      <ul>
        {providers.map((p) => (
          <li key={p.id} className={p.on ? 'on' : ''} title={p.detail}>
            <Sparkles size={14} />
            <div>
              <b>{p.name}</b>
              <small>{p.on ? 'Connected' : 'Not linked'}</small>
            </div>
          </li>
        ))}
      </ul>
      <button type="button" className="jv-cd-more" onClick={() => go?.('models')}>
        Manage providers ›
      </button>
    </CdPanel>
  )
}

export function useOnline() {
  const [net, setNet] = useState(() => ({
    online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    type: typeof navigator !== 'undefined' ? navigator.connection?.effectiveType || '' : '',
  }))
  useEffect(() => {
    const upd = () => setNet({ online: navigator.onLine !== false, type: navigator.connection?.effectiveType || '' })
    window.addEventListener('online', upd)
    window.addEventListener('offline', upd)
    navigator.connection?.addEventListener?.('change', upd)
    return () => {
      window.removeEventListener('online', upd)
      window.removeEventListener('offline', upd)
      navigator.connection?.removeEventListener?.('change', upd)
    }
  }, [])
  return net
}

/** The bottom bar: voice status, the big Talk button and network, like a ship's console. */
export function VoiceBar({ state, status, listen, openTab, setWakeNeeded }) {
  const net = useOnline()
  const live = state === 'listening' || status.pushing
  const line = status.blocked
    ? status.blocked
    : state === 'thinking' || state === 'processing'
      ? 'Working on it…'
      : state === 'speaking'
        ? 'Speaking…'
        : live
          ? status.interim || 'I am listening…'
          : status.handsFree
            ? status.wakeNeeded
              ? `Say “${status.wakeWord || 'Jarvis'}”, then your command`
              : 'Mic on · just speak your command'
            : 'Tap to speak'
  return (
    <div className={`jv-cd-bar ${state}`}>
      <div className="jv-cd-bar-net">
        <span className={net.online ? 'ok' : 'bad'}>{net.online ? <Wifi size={16} /> : <WifiOff size={16} />}</span>
        <div>
          <small>Network</small>
          <b>{net.online ? `Online${net.type ? ` · ${net.type.toUpperCase()}` : ''}` : 'Offline'}</b>
        </div>
      </div>
      <div className="jv-cd-bar-wake">
        <small>Wake word</small>
        <div role="group" aria-label="Wake word">
          <button
            type="button"
            className={status.wakeNeeded ? '' : 'on'}
            aria-pressed={!status.wakeNeeded}
            onClick={() => setWakeNeeded?.(false)}
          >
            Open mic
          </button>
          <button
            type="button"
            className={status.wakeNeeded ? 'on' : ''}
            aria-pressed={Boolean(status.wakeNeeded)}
            onClick={() => setWakeNeeded?.(true)}
          >
            “{status.wakeWord || 'Jarvis'}” first
          </button>
        </div>
      </div>
      <button type="button" className={`jv-cd-talk ${live ? 'live' : ''}`} onClick={listen}>
        <span className="wv l" aria-hidden="true">
          {Array.from({ length: 12 }, (_, i) => (
            <i key={i} style={{ '--i': i }} />
          ))}
        </span>
        <span className="tx">
          <b>{live ? <Radio size={16} /> : status.blocked ? <MicOff size={16} /> : <Mic size={16} />} Talk to JARVIS</b>
          <small>{line}</small>
        </span>
        <span className="wv r" aria-hidden="true">
          {Array.from({ length: 12 }, (_, i) => (
            <i key={i} style={{ '--i': i }} />
          ))}
        </span>
      </button>
      <div className="jv-cd-bar-note" aria-live="polite">
        {status.queued > 0 && (
          <span className="q">
            <ListChecks size={13} /> {status.queued} queued
          </span>
        )}
        {status.ignored && status.wakeNeeded && (
          <span className="ig" title="It did not start with the wake word">
            <Network size={13} /> Heard “{status.ignored.slice(0, 40)}” · start with “{status.wakeWord || 'Jarvis'}”
          </span>
        )}
        {!status.queued && !(status.ignored && status.wakeNeeded) && (
          <span className="ok">
            <CheckCircle2 size={13} /> Ready for commands
          </span>
        )}
      </div>
      <button type="button" className="jv-cd-brief" onClick={() => openTab?.('briefing')}>
        <FileText size={15} /> Executive briefing
      </button>
    </div>
  )
}

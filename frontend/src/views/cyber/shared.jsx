// Shared building blocks for the Cyber Command pages: frame + section tabs, severity chips, live updates,
// the AI command bar (text + voice) and small SVG visualisations. All data comes from /api/cyber.
import {
  Activity,
  BookOpen,
  Bot,
  ChevronRight,
  Cpu,
  FileText,
  FlaskConical,
  Globe,
  LayoutDashboard,
  Loader2,
  Mic,
  MicOff,
  Network,
  Send,
  Server,
  ShieldCheck,
  Target,
  Terminal,
  Wrench,
  Zap,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { live } from '../../lib/live'
import { useSpeech } from '../../lib/useSpeech'
import './cyber.css'

export const SEVS = ['critical', 'high', 'medium', 'low', 'info']
export const SEV_COLOR = {
  critical: '#f43f5e',
  high: '#fb923c',
  medium: '#facc15',
  low: '#60a5fa',
  info: '#94a3b8',
}

export const TABS = [
  { id: 'cyber', label: 'Command Center', icon: LayoutDashboard },
  { id: 'cyber-hack', label: 'HACK', icon: Zap, hack: true },
  { id: 'cyber-soc', label: 'Security Ops (SOC)', icon: Activity },
  { id: 'cyber-targets', label: 'Targets & Scope', icon: Target },
  { id: 'cyber-tools', label: 'Tool Center', icon: Wrench },
  { id: 'cyber-terminal', label: 'Terminal', icon: Terminal },
  { id: 'cyber-lab', label: 'Lab Center', icon: FlaskConical },
  { id: 'cyber-academy', label: 'Academy & Intel', icon: BookOpen },
  { id: 'cyber-reports', label: 'Reports', icon: FileText },
  { id: 'cyber-control', label: 'Control Center', icon: Bot },
]

export function useClock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(t)
  }, [])
  return now
}

/** Page frame: brand header, the five centres as tabs, optional actions. */
export function CyberFrame({ view, go, title, sub, actions, children }) {
  const now = useClock()
  return (
    <div className="cy">
      <header className="cy-head">
        <div className="cy-brand">
          <span className="shield">
            <ShieldCheck size={22} />
          </span>
          <div>
            <b>Cyber Command</b>
            <small>{title}</small>
          </div>
        </div>
        {sub && <span className="cy-dim cy-small">{sub}</span>}
        <span className="spacer" />
        {actions}
        <span className="cy-clock" title="Local time">
          {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
        </span>
      </header>
      <div className="cy-tabs" role="navigation" aria-label="Cyber Command sections">
        {TABS.map(({ id, label, icon: Icon, hack }) => (
          <button
            key={id}
            className={`cy-tab ${hack ? 'hack' : ''} ${view === id ? 'on' : ''}`}
            aria-current={view === id ? 'page' : undefined}
            onClick={() => go(id)}
          >
            <Icon size={14} /> {hack ? '⚡ HACK' : label}
          </button>
        ))}
      </div>
      {children}
    </div>
  )
}

export function Panel({ title, icon: Icon, action, onAction, className = '', children, right }) {
  return (
    <section className={`cy-panel ${className}`}>
      {(title || right) && (
        <div className="cy-ph">
          {Icon && <Icon size={15} className="cy-dim" />}
          {title && <h3>{title}</h3>}
          <span className="spacer" />
          {right}
          {action && (
            <button className="link" onClick={onAction}>
              {action} <ChevronRight size={13} />
            </button>
          )}
        </div>
      )}
      {children}
    </section>
  )
}

export const Sev = ({ s }) => <span className={`sev ${s}`}>{s}</span>
export const St = ({ s }) => <span className={`st ${s}`}>{String(s || '').replaceAll('_', ' ')}</span>

export function ago(iso) {
  if (!iso) return '—'
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return `${Math.floor(s)}s ago`
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return `${Math.floor(s / 86400)} d ago`
}

export function bytes(n) {
  if (n == null) return '—'
  const u = ['B', 'KB', 'MB', 'GB']
  let i = 0
  let v = n
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(v < 10 && i ? 1 : 0)} ${u[i]}`
}

/** Poll an endpoint; also refresh whenever a cyber event arrives over the WebSocket. */
export function useCyberData(path, { interval = 0, events = true } = {}) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    if (!path) return
    try {
      setData(await api(path))
      setError('')
    } catch (e) {
      setError(e.message)
    }
  }, [path])
  useEffect(() => {
    void load()
    const offs = []
    if (events) {
      let pending = null
      const kick = () => {
        clearTimeout(pending)
        pending = setTimeout(load, 400)
      }
      offs.push(live.on('cyber', kick), live.on('cyber_event', kick))
      offs.push(() => clearTimeout(pending))
    }
    const t = interval ? setInterval(load, interval) : null
    return () => {
      offs.forEach((f) => f())
      if (t) clearInterval(t)
    }
  }, [load, interval, events])
  return { data, error, reload: load, setData }
}

export function Ring({ value, color = '#22d3ee', label }) {
  const v = value == null ? 0 : Math.max(0, Math.min(100, value))
  const r = 26
  const c = 2 * Math.PI * r
  return (
    <div className="ring" title={label}>
      <svg width="64" height="64" viewBox="0 0 64 64" aria-hidden="true">
        <circle cx="32" cy="32" r={r} stroke="rgba(148,163,184,.15)" strokeWidth="6" fill="none" />
        <circle
          cx="32"
          cy="32"
          r={r}
          stroke={color}
          strokeWidth="6"
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${(v / 100) * c} ${c}`}
          style={{ filter: `drop-shadow(0 0 5px ${color})`, transition: 'stroke-dasharray .5s' }}
        />
      </svg>
      <b>{value == null ? '—' : `${Math.round(value)}%`}</b>
    </div>
  )
}

/** Stacked bars per day by severity. */
export function SeverityBars({ days }) {
  const max = Math.max(1, ...days.map((d) => SEVS.reduce((a, s) => a + (d[s] || 0), 0)))
  return (
    <div className="cy-bars" role="img" aria-label="Findings per day by severity">
      {days.map((d) => {
        const total = SEVS.reduce((a, s) => a + (d[s] || 0), 0)
        return (
          <div className="col" key={d.day} title={`${d.day}: ${total} finding(s)`}>
            <div className="stack" style={{ height: `${Math.max(6, (total / max) * 100)}%` }}>
              {SEVS.map((s) =>
                d[s] ? (
                  <i
                    key={s}
                    style={{
                      height: `${(d[s] / total) * 100}%`,
                      background: SEV_COLOR[s],
                      boxShadow: `0 0 8px ${SEV_COLOR[s]}`,
                    }}
                  />
                ) : null,
              )}
            </div>
            <small>{new Date(d.day).toLocaleDateString([], { weekday: 'short' })}</small>
          </div>
        )
      })}
    </div>
  )
}

/** Area line for a series of {label, value|null}. */
export function TrendLine({ points, color = '#34d399', height = 90 }) {
  const vals = points.map((p) => p.value)
  const known = vals.filter((v) => v != null)
  if (!known.length) return <div className="cy-empty">No finished assessments yet.</div>
  const w = 300
  const step = w / Math.max(1, points.length - 1)
  const y = (v) => height - 8 - ((v ?? known[0]) / 100) * (height - 16)
  const first = vals.findIndex((v) => v != null) // no line before the first day that has data
  let last = known[0]
  const line = points
    .map((p, i) => {
      if (i < first) return ''
      last = p.value ?? last
      return `${i === first ? 'M' : 'L'}${(i * step).toFixed(1)},${y(last).toFixed(1)}`
    })
    .join(' ')
  return (
    <div>
      <svg viewBox={`0 0 ${w} ${height}`} width="100%" height={height} preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="cy-trend" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity=".45" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={`${line} L${w},${height} L${(first * step).toFixed(1)},${height} Z`} fill="url(#cy-trend)" />
        <path
          d={line}
          fill="none"
          stroke={color}
          strokeWidth="2.2"
          style={{ filter: `drop-shadow(0 0 4px ${color})` }}
        />
        {points.map((p, i) =>
          p.value == null ? null : (
            <circle key={p.label + i} cx={i * step} cy={y(p.value)} r="3.5" fill={color}>
              <title>{`${p.label}: ${p.value}%`}</title>
            </circle>
          ),
        )}
      </svg>
      <div className="cy-row cy-small cy-dim" style={{ justifyContent: 'space-between' }}>
        {points.map((p) => (
          <span key={p.label}>{p.label}</span>
        ))}
      </div>
    </div>
  )
}

const NODE_ICON = { platform: ShieldCheck, target: Target, host: Server, range: Network, asset: Cpu, service: Globe }

/** Network topology of what the platform actually knows: targets, hosts, discovered assets and open services. */
export function Topology({ topology, onNode }) {
  const nodes = topology?.nodes || []
  const links = topology?.links || []
  if (nodes.length <= 1) {
    return (
      <div className="cy-empty" style={{ height: 430, display: 'grid', placeItems: 'center' }}>
        <div>
          <Network size={34} style={{ opacity: 0.5 }} />
          <p>No targets yet. Add an authorized target, then run Network Discovery or a Port audit to map it.</p>
        </div>
      </div>
    )
  }
  const level = { platform: 0, target: 1, host: 2, range: 2, asset: 3, service: 3 }
  const cols = [[], [], [], []]
  nodes.forEach((n) => cols[level[n.type] ?? 3].push(n))
  const W = 1000
  const H = 430
  const used = cols.filter((c) => c.length).length
  const pos = {}
  let ci = 0
  cols.forEach((col) => {
    if (!col.length) return
    const x = 70 + (ci * (W - 140)) / Math.max(1, used - 1)
    col.forEach((n, i) => {
      pos[n.id] = { x, y: ((i + 1) * H) / (col.length + 1) }
    })
    ci++
  })
  const color = (n) =>
    n.severity && n.severity !== 'info'
      ? SEV_COLOR[n.severity]
      : n.type === 'target' || n.type === 'platform'
        ? '#a78bfa'
        : '#22d3ee'
  return (
    <svg className="topo" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Network topology">
      <defs>
        <filter id="cy-glow">
          <feGaussianBlur stdDeviation="4" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      {links.map((l) => {
        const a = pos[l.source]
        const b = pos[l.target]
        if (!a || !b) return null
        const mx = (a.x + b.x) / 2
        return (
          <g key={`${l.source}-${l.target}`}>
            <path
              d={`M${a.x},${a.y} C${mx},${a.y} ${mx},${b.y} ${b.x},${b.y}`}
              stroke="rgba(34,211,238,.25)"
              strokeWidth="1.4"
              fill="none"
            />
            <path
              className="topo-flow"
              d={`M${a.x},${a.y} C${mx},${a.y} ${mx},${b.y} ${b.x},${b.y}`}
              stroke="#22d3ee"
              strokeWidth="1.6"
              fill="none"
              opacity=".8"
            />
          </g>
        )
      })}
      {nodes.map((n) => {
        const p = pos[n.id]
        if (!p) return null
        const Icon = NODE_ICON[n.type] || Server
        const c = color(n)
        const r = n.type === 'platform' ? 26 : n.type === 'service' ? 15 : 21
        return (
          <g key={n.id} style={{ cursor: onNode ? 'pointer' : 'default' }} onClick={() => onNode?.(n)}>
            <title>{`${n.label} (${n.type}${n.severity ? `, worst open finding: ${n.severity}` : ''})`}</title>
            <ellipse cx={p.x} cy={p.y + r * 0.75} rx={r * 1.25} ry={r * 0.38} fill={c} opacity=".18" />
            <circle
              cx={p.x}
              cy={p.y}
              r={r}
              fill="rgba(6,14,24,.92)"
              stroke={c}
              strokeWidth="1.8"
              filter="url(#cy-glow)"
            />
            <Icon x={p.x - r * 0.5} y={p.y - r * 0.5} width={r} height={r} color={c} strokeWidth={1.8} />
            <text x={p.x} y={p.y + r + 15} textAnchor="middle">
              {n.label.length > 22 ? `${n.label.slice(0, 21)}…` : n.label}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

/** AI command bar: natural-language control with optional voice input (Web Speech API). */
export function AskBar({ go, placeholder = 'Ask or command: "check the TLS of 127.0.0.1", "stop all scans"…' }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [reply, setReply] = useState(null)
  const sendRef = useRef(null)
  const { sttSupported, listening, start, stop } = useSpeech((t, final) => {
    setText(t)
    if (final) setTimeout(() => sendRef.current?.(t), 150)
  })
  const send = async (value = text) => {
    const q = value.trim()
    if (!q || busy) return
    setBusy(true)
    try {
      const r = await api('/api/cyber/assistant', { method: 'POST', json: { text: q } })
      setReply(r)
      setText('')
    } catch (e) {
      setReply({ reply: e.message, intent: 'error' })
    } finally {
      setBusy(false)
    }
  }
  sendRef.current = send
  return (
    <div>
      <form
        className="cy-ask"
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        <Bot size={18} className="cy-dim" />
        <input
          className="cy-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={placeholder}
          aria-label="AI security assistant"
        />
        {sttSupported && (
          <button
            type="button"
            className={`cy-btn ${listening ? 'red' : 'ghost'}`}
            onClick={listening ? stop : start}
            aria-label={listening ? 'Stop listening' : 'Voice command'}
            title="Voice command"
          >
            {listening ? <MicOff size={15} /> : <Mic size={15} />}
          </button>
        )}
        <button className="cy-btn primary" disabled={busy || !text.trim()} aria-label="Send">
          {busy ? <Loader2 size={15} className="spin" /> : <Send size={15} />}
        </button>
      </form>
      {reply && (
        <div className="cy-reply">
          {reply.reply}
          <div className="cy-row" style={{ marginTop: 8 }}>
            {reply.assessment && (
              <button className="cy-btn sm" onClick={() => go('cyber-hack', reply.assessment)}>
                Open live console
              </button>
            )}
            {reply.view && !reply.assessment && (
              <button className="cy-btn sm" onClick={() => go(reply.view, reply.report)}>
                Open
              </button>
            )}
            {reply.model && <small className="cy-dim">answered by {reply.model}</small>}
          </div>
        </div>
      )}
    </div>
  )
}

/** Expandable finding with evidence, confidence, ATT&CK mapping and remediation. */
export function FindingCard({ f, onStatus, open = false }) {
  return (
    <details className="finding" open={open}>
      <summary>
        <Sev s={f.severity} />
        <span className="t">{f.title}</span>
        <span className="cy-dim cy-small mono">{f.host}</span>
      </summary>
      <div style={{ marginTop: 8 }}>
        <div className="cy-row cy-small cy-dim">
          <span>
            Confidence: <b style={{ color: 'var(--cy-text)' }}>{f.confidence}</b>
          </span>
          {f.category && <span>· {f.category}</span>}
          <span>· status {f.status}</span>
        </div>
        {f.description && <p>{f.description}</p>}
        {f.impact && (
          <p>
            <b>Impact.</b> {f.impact}
          </p>
        )}
        <b className="cy-small">Evidence</b>
        <pre>{f.evidence}</pre>
        {f.reproduce && (
          <p>
            <b>Reproduce (in scope):</b> <code>{f.reproduce}</code>
          </p>
        )}
        {f.remediation && (
          <p>
            <b>Remediation.</b> {f.remediation}
          </p>
        )}
        {f.attack?.length > 0 && (
          <div>
            {f.attack.map((a) => (
              <a
                key={a.id}
                className="tag"
                href={`https://attack.mitre.org/techniques/${a.id.replace('.', '/')}/`}
                target="_blank"
                rel="noreferrer"
                title={a.tactic}
              >
                {a.id} {a.name}
              </a>
            ))}
          </div>
        )}
        {onStatus && (
          <div className="cy-row" style={{ marginTop: 6 }}>
            {['open', 'accepted', 'fixed', 'false_positive'].map((s) => (
              <button
                key={s}
                className={`cy-btn sm ${f.status === s ? 'primary' : 'ghost'}`}
                onClick={() => onStatus(f, s)}
              >
                {s.replace('_', ' ')}
              </button>
            ))}
          </div>
        )}
      </div>
    </details>
  )
}

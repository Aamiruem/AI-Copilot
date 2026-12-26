// Agent Network: a live topology of the multi-agent system — the orchestrator, the specialist agents, the models
// they run on, MCP tool servers and the knowledge base — joined by the messages that really flowed between them.
// Health comes from /api/fleet/topology (recorded failures, offline servers, missing embeddings); nothing is invented.
import {
  AlertTriangle,
  Bot,
  Brain,
  CheckCircle2,
  Database,
  ExternalLink,
  Network,
  Plug,
  RefreshCw,
  Search,
  X,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../../lib/api'
import './agentnet.css'

const HUB = 'ma-orchestrator'
const W = 1000
const H = 640
const RANK = { critical: 0, warning: 1, healthy: 2 }
const ICON = { agent: Bot, model: Brain, mcp: Plug, rag: Database }
const OPEN = {
  agent: ['agent-control', 'Open in Multi-Agent Control'],
  model: ['model-router', 'Open the model router'],
  mcp: ['mcp', 'Open MCP servers'],
  rag: ['knowledge', 'Open the knowledge base'],
}
const TYPE_LABEL = { agent: 'Agent', model: 'Model', mcp: 'MCP server', rag: 'Knowledge base' }

export function HealthIcon({ health, size = 16 }) {
  if (health === 'critical') return <XCircle size={size} className="an-c critical" aria-label="critical" />
  if (health === 'warning') return <AlertTriangle size={size} className="an-c warning" aria-label="warning" />
  return <CheckCircle2 size={size} className="an-c healthy" aria-label="healthy" />
}

/** Which agents the map draws: the hub plus any agent that did something, is busy, or has a problem. */
export function visibleIds(data, showAll, pinned) {
  const talking = new Set((data?.links || []).filter((l) => l.kind === 'message').flatMap((l) => [l.source, l.target]))
  return new Set(
    (data?.nodes || [])
      .filter((n) => n.type !== 'agent')
      .map((n) => n.id)
      .concat(
        (data?.nodes || [])
          .filter(
            (n) =>
              n.type === 'agent' &&
              (showAll ||
                n.id === HUB ||
                n.id === pinned ||
                talking.has(n.id) ||
                n.activity > 0 ||
                n.health !== 'healthy' ||
                n.status === 'working'),
          )
          .map((n) => n.id),
      ),
  )
}

/** Positions: hub in the centre, agents on an ellipse, models across the top, tools and knowledge along the bottom. */
export function layout(nodes) {
  const pos = {}
  const agents = nodes.filter((n) => n.type === 'agent' && n.id !== HUB)
  const top = nodes.filter((n) => n.type === 'model')
  const bottom = nodes.filter((n) => n.type === 'mcp' || n.type === 'rag')
  pos[HUB] = { x: W / 2, y: H / 2 }
  const spread = (list, y, x0 = 170, x1 = W - 170) =>
    list.forEach((n, i) => {
      pos[n.id] = { x: list.length === 1 ? W / 2 : x0 + ((x1 - x0) * i) / (list.length - 1), y }
    })
  spread(top, 70)
  spread(bottom, H - 62)
  const rx = agents.length > 12 ? 400 : 300
  const ry = agents.length > 12 ? 175 : 150
  agents.forEach((n, i) => {
    const a = -Math.PI / 2 + Math.PI / Math.max(agents.length, 1) + (2 * Math.PI * i) / Math.max(agents.length, 1)
    pos[n.id] = { x: W / 2 + rx * Math.cos(a), y: H / 2 + ry * Math.sin(a) }
  })
  return pos
}

export function AgentNetwork({ go }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [days, setDays] = useState(7)
  const [q, setQ] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [sel, setSel] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setBusy(true)
    try {
      setData(await api(`/api/fleet/topology?days=${days}`))
      setError('')
    } catch (e) {
      setError(e.message || 'Could not load the agent network.')
    } finally {
      setBusy(false)
    }
  }, [days])
  useEffect(() => {
    void load()
    const t = setInterval(() => !document.hidden && load(), 15000)
    return () => clearInterval(t)
  }, [load])

  const visible = useMemo(() => visibleIds(data, showAll, sel), [data, showAll, sel])
  const shownNodes = useMemo(() => (data?.nodes || []).filter((n) => visible.has(n.id)), [data, visible])
  const pos = useMemo(() => layout(shownNodes), [shownNodes])
  const links = (data?.links || []).filter((l) => pos[l.source] && pos[l.target])
  const list = (data?.nodes || [])
    .filter((n) => !q || `${n.label} ${n.type} ${n.status || ''}`.toLowerCase().includes(q.toLowerCase()))
    .sort(
      (a, b) => RANK[a.health] - RANK[b.health] || a.type.localeCompare(b.type) || (a.number || 0) - (b.number || 0),
    )
  const selected = data?.nodes.find((n) => n.id === sel)
  const maxMsg = Math.max(1, ...links.filter((l) => l.kind === 'message').map((l) => l.count))
  const hidden =
    (data?.nodes || []).filter((n) => n.type === 'agent').length - shownNodes.filter((n) => n.type === 'agent').length
  const f = data?.flow

  return (
    <div className="an">
      <header className="an-top">
        <span className="an-logo">
          <Network size={22} />
        </span>
        <div>
          <h1>Agent Network</h1>
          <small>Live topology of agents, models, tool servers and knowledge</small>
        </div>
        <label className="an-search">
          <Search size={16} />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search agents, models or servers…"
            aria-label="Search the network"
          />
        </label>
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Traffic window">
          <option value={1}>Last 24 h</option>
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
        </select>
        <button className="an-btn" onClick={load} disabled={busy} aria-label="Refresh">
          <RefreshCw size={15} className={busy ? 'spin' : ''} />
        </button>
      </header>
      {error && <div className="an-err">{error}</div>}

      <div className="an-grid">
        <aside className="an-side">
          <section className="an-card">
            <h2>Discovered ({data?.nodes.length ?? '…'})</h2>
            <div className="an-list" role="list">
              {list.map((n) => (
                <button
                  key={n.id}
                  role="listitem"
                  className={`an-row ${sel === n.id ? 'on' : ''}`}
                  onClick={() => setSel(n.id)}
                >
                  <HealthIcon health={n.health} />
                  <span className="an-name">{n.label}</span>
                  <span className={`an-state ${n.health}`}>
                    {n.health === 'healthy'
                      ? n.type === 'agent'
                        ? n.status
                        : 'Healthy'
                      : `${n.health === 'critical' ? 'Critical' : 'Warning'} (${n.issues.length})`}
                  </span>
                </button>
              ))}
              {data && list.length === 0 && <div className="an-empty">Nothing matches “{q}”.</div>}
            </div>
          </section>
          <section className="an-card">
            <h2>Status</h2>
            {f ? (
              <>
                <Meter label="Agent messages (24 h)" value={f.messages_24h} max={Math.max(50, f.messages_24h)} />
                <Meter
                  label="Model calls & agent steps (24 h)"
                  value={f.model_calls_24h}
                  max={Math.max(50, f.model_calls_24h)}
                  note={f.model_errors_24h ? `${f.model_errors_24h} failed` : ''}
                />
                <Meter
                  label="Avg agent step"
                  value={f.avg_step_ms ?? 0}
                  max={Math.max(5000, f.avg_step_ms || 0)}
                  unit="ms"
                  empty={f.avg_step_ms == null ? 'no steps yet' : ''}
                />
                <div className="an-sum">
                  <span>
                    <HealthIcon health="healthy" size={14} /> {data.summary.healthy}
                  </span>
                  <span>
                    <HealthIcon health="warning" size={14} /> {data.summary.warning}
                  </span>
                  <span>
                    <HealthIcon health="critical" size={14} /> {data.summary.critical}
                  </span>
                </div>
                <small className="an-dim">
                  Model: {data.system.llm.available ? data.system.llm.model : 'none (demo mode)'}
                  {data.system.halted && ' · emergency stop is ON'}
                </small>
              </>
            ) : (
              <div className="an-empty">Loading…</div>
            )}
          </section>
        </aside>

        <section className="an-card an-mapcard">
          <div className="an-maphead">
            <h2>Agent topology map</h2>
            <label className="an-toggle">
              <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show all agents
            </label>
            {!showAll && hidden > 0 && <small className="an-dim">{hidden} idle agents hidden</small>}
          </div>
          <div className="an-mapwrap">
            <svg viewBox={`0 0 ${W} ${H}`} className="an-map" role="img" aria-label="Agent topology map">
              <defs>
                <pattern id="an-grid" width="40" height="40" patternUnits="userSpaceOnUse">
                  <path d="M40 0H0V40" fill="none" stroke="rgba(120,160,255,.07)" />
                </pattern>
                {['msg', 'use'].map((k) => (
                  <marker
                    key={k}
                    id={`an-arrow-${k}`}
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="7"
                    markerHeight="7"
                    orient="auto-start-reverse"
                  >
                    <path d="M0 0L10 5L0 10z" fill={k === 'msg' ? '#4fa3ff' : 'rgba(220,230,255,.5)'} />
                  </marker>
                ))}
              </defs>
              <rect width={W} height={H} fill="url(#an-grid)" />
              {links.map((l, i) => {
                const a = pos[l.source]
                const b = pos[l.target]
                const r = radius(l.target, data.nodes) + 6
                const d = Math.hypot(b.x - a.x, b.y - a.y) || 1
                const ex = b.x - ((b.x - a.x) / d) * r
                const ey = b.y - ((b.y - a.y) / d) * r
                const msg = l.kind === 'message'
                const hot = sel && (l.source === sel || l.target === sel)
                return (
                  <line
                    key={i}
                    x1={a.x}
                    y1={a.y}
                    x2={ex}
                    y2={ey}
                    className={`an-link ${l.kind} ${hot ? 'hot' : ''}`}
                    strokeWidth={msg ? 1.5 + (3 * l.count) / maxMsg : 1}
                    markerEnd={`url(#an-arrow-${msg ? 'msg' : 'use'})`}
                  >
                    <title>
                      {msg ? `${l.count} message${l.count === 1 ? '' : 's'}` : l.kind}: {label(l.source, data.nodes)} →{' '}
                      {label(l.target, data.nodes)}
                    </title>
                  </line>
                )
              })}
              {shownNodes.map((n) => {
                const p = pos[n.id]
                if (!p) return null
                const r = radius(n.id, data.nodes)
                const Icon = n.id === HUB ? Network : ICON[n.type] || Bot
                return (
                  <g
                    key={n.id}
                    transform={`translate(${p.x},${p.y})`}
                    className={`an-node ${n.health} ${sel === n.id ? 'sel' : ''} ${n.status === 'working' ? 'busy' : ''}`}
                    role="button"
                    tabIndex={0}
                    aria-label={`${n.label}: ${n.health}`}
                    onClick={() => setSel(n.id)}
                    onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setSel(n.id)}
                  >
                    <circle r={r + 7} className="an-halo" />
                    <circle r={r} className="an-disc" />
                    <Icon x={-r * 0.42} y={-r * 0.62} width={r * 0.84} height={r * 0.84} className="an-ico" />
                    <text y={r * 0.62} className="an-in">
                      {short(n.label, r > 34 ? 14 : 0)}
                    </text>
                    {r <= 34 && (
                      <text y={r + 20} className="an-out">
                        {short(n.label, 20)}
                      </text>
                    )}
                  </g>
                )
              })}
            </svg>
            {selected && (
              <div className="an-detail" role="dialog" aria-label={`${selected.label} details`}>
                <header>
                  <HealthIcon health={selected.health} size={18} />
                  <b>{selected.label}</b>
                  <button className="an-x" onClick={() => setSel(null)} aria-label="Close details">
                    <X size={15} />
                  </button>
                </header>
                <small className="an-dim">{TYPE_LABEL[selected.type]}</small>
                <dl>
                  {selected.type === 'agent' && (
                    <>
                      <dt>Status</dt>
                      <dd>{selected.status}</dd>
                      <dt>Model</dt>
                      <dd>{selected.model || '—'}</dd>
                      <dt>Activity</dt>
                      <dd>
                        {selected.activity} step(s)
                        {selected.last_activity ? ` · last ${new Date(selected.last_activity).toLocaleString()}` : ''}
                      </dd>
                      {selected.current_task && (
                        <>
                          <dt>Now</dt>
                          <dd>{selected.current_task}</dd>
                        </>
                      )}
                    </>
                  )}
                  {selected.type === 'model' && (
                    <>
                      <dt>Calls (24 h)</dt>
                      <dd>{selected.calls}</dd>
                      <dt>Avg latency</dt>
                      <dd>{selected.avg_ms ? `${selected.avg_ms} ms` : '—'}</dd>
                      <dt>Role</dt>
                      <dd>{selected.default ? 'Server default' : selected.source || '—'}</dd>
                    </>
                  )}
                  {selected.type === 'mcp' && (
                    <>
                      <dt>Transport</dt>
                      <dd>{selected.transport}</dd>
                      <dt>Latency</dt>
                      <dd>{selected.latency_ms ? `${selected.latency_ms} ms` : '—'}</dd>
                    </>
                  )}
                  {selected.type === 'rag' && (
                    <>
                      <dt>Documents</dt>
                      <dd>{selected.docs}</dd>
                      <dt>Chunks</dt>
                      <dd>
                        {selected.chunks} ({selected.embedded} embedded)
                      </dd>
                      <dt>Embeddings</dt>
                      <dd>{selected.embedding_model || 'off'}</dd>
                    </>
                  )}
                  <dt>Links</dt>
                  <dd>
                    {(data.links || [])
                      .filter((l) => l.kind === 'message' && (l.source === selected.id || l.target === selected.id))
                      .reduce((s, l) => s + l.count, 0)}{' '}
                    message(s) in the window
                  </dd>
                </dl>
                {selected.issues.length > 0 && (
                  <ul className="an-issues">
                    {selected.issues.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                )}
                {OPEN[selected.type] && (
                  <button className="an-btn wide" onClick={() => go(OPEN[selected.type][0])}>
                    <ExternalLink size={14} /> {OPEN[selected.type][1]}
                  </button>
                )}
              </div>
            )}
            {data && !links.some((l) => l.kind === 'message') && (
              <div className="an-hint">
                No agent-to-agent traffic in this window yet.{' '}
                <button className="an-linkbtn" onClick={() => go('agent-control')}>
                  Give the agents a task
                </button>{' '}
                and the map lights up with real messages.
              </div>
            )}
          </div>
          <div className="an-legend">
            <span>
              <i className="l msg" /> messages
            </span>
            <span>
              <i className="l use" /> uses / connects
            </span>
            <span>
              <i className="d healthy" /> healthy
            </span>
            <span>
              <i className="d warning" /> warning
            </span>
            <span>
              <i className="d critical" /> critical
            </span>
          </div>
        </section>
      </div>
    </div>
  )
}

function Meter({ label, value, max, unit = '', note = '', empty = '' }) {
  return (
    <div className="an-meter">
      <div className="an-meter-top">
        <span>{label}</span>
        <b>
          {empty || `${value.toLocaleString()}${unit ? ` ${unit}` : ''}`}
          {note && <em> · {note}</em>}
        </b>
      </div>
      <div className="an-bar">
        <i style={{ width: `${Math.min(100, (value / max) * 100)}%` }} />
      </div>
    </div>
  )
}

function radius(id, nodes) {
  if (id === HUB) return 48
  const n = nodes.find((x) => x.id === id)
  if (!n) return 30
  if (n.type === 'model') return 40
  if (n.type === 'agent') return n.activity > 0 || n.status === 'working' ? 32 : 26
  return 30
}
const label = (id, nodes) => nodes.find((n) => n.id === id)?.label || id
const short = (s, n) => (!n ? '' : s.length > n ? `${s.slice(0, n - 1)}…` : s)

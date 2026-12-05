// Network Map: force-directed / tree / radial layouts of everything Cyber Command knows (targets, hosts,
// discovered assets, open services, enrolled devices) with a Device List / Threats side panel.
import {
  ArrowDownUp,
  Boxes,
  ChevronsRight,
  Cloud,
  Cpu,
  Filter,
  Globe,
  Laptop,
  LocateFixed,
  Network,
  RefreshCw,
  Router,
  Search,
  Server,
  ShieldCheck,
  Smartphone,
  Target,
  Waypoints,
  Workflow,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CyberFrame, FindingCard, SEV_COLOR, Sev, ago, useCyberData, macVendor, OuiStatus } from './shared'

const ICON = {
  platform: ShieldCheck,
  target: Target,
  host: Server,
  range: Network,
  asset: Cpu,
  service: Globe,
  computer: Laptop,
  server: Server,
  vm: Boxes,
  network: Router,
  iot: Waypoints,
  mobile: Smartphone,
  container: Boxes,
  cloud: Cloud,
}

function depthMap(nodes, links) {
  const children = {}
  links.forEach((l) => (children[l.source] ||= []).push(l.target))
  const depth = { platform: 0 }
  const order = ['platform']
  for (let i = 0; i < order.length; i++) {
    for (const c of children[order[i]] || []) {
      if (depth[c] === undefined) {
        depth[c] = depth[order[i]] + 1
        order.push(c)
      }
    }
  }
  nodes.forEach((n) => depth[n.id] === undefined && (depth[n.id] = 1))
  return { depth, children }
}

function layout(nodes, links, mode, W, H) {
  const { depth, children } = depthMap(nodes, links)
  const pos = {}
  const levels = {}
  nodes.forEach((n) => (levels[depth[n.id]] ||= []).push(n.id))
  if (mode === 'tree') {
    const maxD = Math.max(...Object.keys(levels).map(Number))
    Object.entries(levels).forEach(([d, ids]) => {
      ids.forEach((id, i) => {
        pos[id] = { x: ((i + 1) * W) / (ids.length + 1), y: 60 + (Number(d) * (H - 120)) / Math.max(1, maxD) }
      })
    })
    return pos
  }
  // radial seed (also the start for the force layout): children spread around their parent's angle
  const angle = { platform: 0 }
  const span = { platform: Math.PI * 2 }
  const queue = ['platform']
  pos.platform = { x: W / 2, y: H / 2 }
  while (queue.length) {
    const id = queue.shift()
    const kids = (children[id] || []).filter((k) => pos[k] === undefined)
    kids.forEach((k, i) => {
      const s = span[id] / Math.max(1, kids.length)
      angle[k] = angle[id] - span[id] / 2 + s * (i + 0.5)
      span[k] = Math.min(s, Math.PI * 0.9)
      const r = 150 * depth[k]
      pos[k] = { x: W / 2 + r * Math.cos(angle[k]), y: H / 2 + r * Math.sin(angle[k]) }
      queue.push(k)
    })
  }
  nodes.forEach((n) => (pos[n.id] ||= { x: W / 2 + Math.random() * 40, y: H / 2 + Math.random() * 40 }))
  if (mode === 'radial') return pos
  // force-directed refinement: repulsion + springs + gentle centering
  const ids = nodes.map((n) => n.id)
  const iters = ids.length > 150 ? 120 : 260
  for (let it = 0; it < iters; it++) {
    const cool = 1 - it / iters
    const disp = Object.fromEntries(ids.map((id) => [id, { x: 0, y: 0 }]))
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = pos[ids[i]]
        const b = pos[ids[j]]
        let dx = a.x - b.x
        let dy = a.y - b.y
        const d2 = Math.max(dx * dx + dy * dy, 25)
        const f = 9000 / d2
        const d = Math.sqrt(d2)
        dx /= d
        dy /= d
        disp[ids[i]].x += dx * f
        disp[ids[i]].y += dy * f
        disp[ids[j]].x -= dx * f
        disp[ids[j]].y -= dy * f
      }
    }
    links.forEach((l) => {
      const a = pos[l.source]
      const b = pos[l.target]
      if (!a || !b) return
      const dx = b.x - a.x
      const dy = b.y - a.y
      const d = Math.max(Math.sqrt(dx * dx + dy * dy), 1)
      const f = (d - 130) * 0.05
      disp[l.source].x += (dx / d) * f
      disp[l.source].y += (dy / d) * f
      disp[l.target].x -= (dx / d) * f
      disp[l.target].y -= (dy / d) * f
    })
    ids.forEach((id) => {
      if (id === 'platform') return
      const p = pos[id]
      const dd = disp[id]
      dd.x += (W / 2 - p.x) * 0.004
      dd.y += (H / 2 - p.y) * 0.004
      const len = Math.sqrt(dd.x * dd.x + dd.y * dd.y) || 1
      const step = Math.min(len, 18 * cool + 1)
      p.x += (dd.x / len) * step
      p.y += (dd.y / len) * step
    })
  }
  return pos
}

export function CyberNetworkMap({ go }) {
  const { data, reload } = useCyberData('/api/cyber/network-map', { interval: 30000 })
  const [mode, setMode] = useState('force')
  const [view, setView] = useState({ x: 0, y: 0, k: 1 })
  const [drag, setDrag] = useState(null)
  const [overrides, setOverrides] = useState({})
  const [sel, setSel] = useState(null)
  const [panelOpen, setPanelOpen] = useState(true)
  const svgRef = useRef(null)
  const W = 1000
  const H = 700
  const nodes = data?.nodes || []
  const links = data?.links || []
  const base = useMemo(() => layout(nodes, links, mode, W, H), [data, mode]) // eslint-disable-line react-hooks/exhaustive-deps
  const pos = (id) => overrides[id] || base[id]
  useEffect(() => setOverrides({}), [mode])
  const fit = () => {
    const pts = Object.values(base)
    if (!pts.length) return
    const xs = pts.map((p) => p.x)
    const ys = pts.map((p) => p.y)
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    const k = Math.min(1.6, W / (x1 - x0 + 160), H / (y1 - y0 + 160))
    setView({ k, x: W / 2 - ((x0 + x1) / 2) * k, y: H / 2 - ((y0 + y1) / 2) * k })
  }
  useEffect(fit, [base]) // eslint-disable-line react-hooks/exhaustive-deps

  const toLocal = (e) => {
    const r = svgRef.current.getBoundingClientRect()
    const sx = ((e.clientX - r.left) / r.width) * W
    const sy = ((e.clientY - r.top) / r.height) * H
    return { x: (sx - view.x) / view.k, y: (sy - view.y) / view.k, sx, sy }
  }
  const onWheel = (e) => {
    e.preventDefault()
    const { sx, sy } = toLocal(e)
    const k = Math.min(3, Math.max(0.3, view.k * (e.deltaY < 0 ? 1.12 : 0.89)))
    setView((v) => ({ k, x: sx - ((sx - v.x) / v.k) * k, y: sy - ((sy - v.y) / v.k) * k }))
  }
  useEffect(() => {
    const el = svgRef.current
    if (!el) return
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  })
  const onDown = (e, nodeId) => {
    e.stopPropagation()
    const p = toLocal(e)
    setDrag(nodeId ? { node: nodeId, moved: false } : { pan: true, sx: p.sx, sy: p.sy, vx: view.x, vy: view.y })
  }
  const onMove = (e) => {
    if (!drag) return
    const p = toLocal(e)
    if (drag.node) {
      setOverrides((o) => ({ ...o, [drag.node]: { x: p.x, y: p.y } }))
      if (!drag.moved) setDrag({ ...drag, moved: true })
    } else setView((v) => ({ ...v, x: drag.vx + (p.sx - drag.sx), y: drag.vy + (p.sy - drag.sy) }))
  }
  const onUp = () => {
    if (drag?.node && !drag.moved) setSel(drag.node)
    setDrag(null)
  }
  const focus = (id) => {
    setSel(id)
    const p = pos(id)
    if (p) setView((v) => ({ ...v, x: W / 2 - p.x * v.k, y: H / 2 - p.y * v.k }))
  }
  const selected = nodes.find((n) => n.id === sel)
  return (
    <CyberFrame view="cyber-network" go={go} title="Network map — force directed">
      <div className="netmap" style={!panelOpen ? { gridTemplateColumns: '1fr' } : undefined}>
        <div className="netmap-canvas">
          {!data ? (
            <div className="cy-empty">Loading map…</div>
          ) : nodes.length <= 1 ? (
            <div className="cy-empty" style={{ paddingTop: 200 }}>
              Nothing mapped yet. Add a target under Scope, run Network Discovery or a Port audit, or enroll a device.
            </div>
          ) : (
            <svg
              ref={svgRef}
              viewBox={`0 0 ${W} ${H}`}
              className={`netmap ${drag ? 'dragging' : ''}`}
              onPointerDown={(e) => onDown(e)}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerLeave={onUp}
              role="img"
              aria-label="Interactive network map"
            >
              <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
                {links.map((l, i) => {
                  const a = pos(l.source)
                  const b = pos(l.target)
                  if (!a || !b) return null
                  const hot = sel && (l.source === sel || l.target === sel)
                  return (
                    <line
                      key={i}
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      stroke={hot ? '#38bdf8' : 'rgba(150,170,210,.35)'}
                      strokeWidth={hot ? 2 : 1.2}
                    />
                  )
                })}
                {nodes.map((n) => {
                  const p = pos(n.id)
                  if (!p) return null
                  const Icon = ICON[n.type] || Server
                  const threat = n.severity && ['critical', 'high', 'medium'].includes(n.severity)
                  const r = n.type === 'platform' ? 24 : n.type === 'service' ? 13 : 18
                  const c = threat ? SEV_COLOR[n.severity] : n.type === 'platform' ? '#4f8cff' : '#cbd5e1'
                  return (
                    <g key={n.id} onPointerDown={(e) => onDown(e, n.id)} style={{ cursor: 'pointer' }}>
                      <title>{`${n.label} · ${n.type}${n.ip ? ` · ${n.ip}` : ''}${n.threats ? ` · ${n.threats} threat(s)` : ''}`}</title>
                      {threat && (
                        <>
                          <circle cx={p.x} cy={p.y} r={r + 13} fill={c} opacity=".12" className="cy-pulse" />
                          <circle cx={p.x} cy={p.y} r={r + 6} fill="none" stroke={c} strokeOpacity=".45" />
                        </>
                      )}
                      {n.online && <circle cx={p.x + r * 0.75} cy={p.y - r * 0.75} r="4" fill="#22e58b" />}
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={r}
                        fill={sel === n.id ? '#13233f' : '#1b2233'}
                        stroke={sel === n.id ? '#38bdf8' : threat ? c : 'rgba(200,210,230,.35)'}
                        strokeWidth={sel === n.id ? 2.2 : 1.2}
                      />
                      <Icon
                        x={p.x - r * 0.5}
                        y={p.y - r * 0.5}
                        width={r}
                        height={r}
                        color={threat ? c : '#e2e8f0'}
                        strokeWidth={1.8}
                      />
                      <text x={p.x} y={p.y + r + 13} textAnchor="middle">
                        {n.label.length > 20 ? `${n.label.slice(0, 19)}…` : n.label}
                      </text>
                    </g>
                  )
                })}
              </g>
            </svg>
          )}
          <div className="netmap-tools">
            <button
              className={`icon-sq ${mode === 'force' ? 'on' : ''}`}
              title="Force directed"
              onClick={() => setMode('force')}
            >
              <Waypoints size={16} />
            </button>
            <button
              className={`icon-sq ${mode === 'tree' ? 'on' : ''}`}
              title="Hierarchy"
              onClick={() => setMode('tree')}
            >
              <Workflow size={16} />
            </button>
            <button
              className={`icon-sq ${mode === 'radial' ? 'on' : ''}`}
              title="Radial"
              onClick={() => setMode('radial')}
            >
              <LocateFixed size={16} />
            </button>
            {!panelOpen && (
              <button className="icon-sq" title="Show device list" onClick={() => setPanelOpen(true)}>
                <ChevronsRight size={16} style={{ transform: 'rotate(180deg)' }} />
              </button>
            )}
          </div>
          <div className="netmap-zoom">
            <button className="icon-sq" title="Reload" onClick={reload}>
              <RefreshCw size={15} />
            </button>
            <button
              className="icon-sq"
              title="Zoom in"
              onClick={() => setView((v) => ({ ...v, k: Math.min(3, v.k * 1.2) }))}
            >
              <ZoomIn size={15} />
            </button>
            <button
              className="icon-sq"
              title="Zoom out"
              onClick={() => setView((v) => ({ ...v, k: Math.max(0.3, v.k / 1.2) }))}
            >
              <ZoomOut size={15} />
            </button>
            <button className="icon-sq" title="Reset view" onClick={fit}>
              <LocateFixed size={15} />
            </button>
          </div>
          {selected && (
            <div
              className="cy-panel"
              style={{ position: 'absolute', left: 60, bottom: 12, maxWidth: 360, padding: '10px 12px' }}
            >
              <div className="cy-row">
                <b style={{ flex: 1 }}>{selected.label}</b>
                {selected.severity && <Sev s={selected.severity} />}
              </div>
              <div className="cy-small cy-dim mono" style={{ margin: '4px 0 8px' }}>
                {selected.type}
                {selected.ip && ` · ${selected.ip}`}
                {selected.mac && ` · ${selected.mac}`}
                {macVendor(selected) && ` · ${macVendor(selected)}`}
                {selected.detail && ` · ${selected.detail}`}
              </div>
              <div className="cy-row">
                {selected.id.startsWith('d:') && (
                  <button className="cy-btn sm" onClick={() => go('cyber-devices', selected.id.slice(2))}>
                    Open device
                  </button>
                )}
                {(selected.type === 'host' || selected.type === 'asset') && (
                  <button className="cy-btn sm" onClick={() => go('cyber-hack')}>
                    Assess in HACK
                  </button>
                )}
                {selected.threats > 0 && (
                  <button className="cy-btn sm" onClick={() => go('cyber-vulns')}>
                    {selected.threats} threat(s)
                  </button>
                )}
                {selected.type === 'target' && (
                  <button className="cy-btn sm" onClick={() => go('cyber-targets')}>
                    Scope
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
        {panelOpen && <DevicePanel data={data} sel={sel} onSelect={focus} onClose={() => setPanelOpen(false)} />}
      </div>
    </CyberFrame>
  )
}

function DevicePanel({ data, sel, onSelect, onClose }) {
  const [tab, setTab] = useState('devices')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState('last_seen')
  const [type, setType] = useState('')
  const inv = useMemo(() => {
    let rows = (data?.inventory || []).filter(
      (r) =>
        (!type || r.type === type) &&
        (!q || `${r.name} ${r.ip} ${r.mac} ${r.vendor || ''}`.toLowerCase().includes(q.toLowerCase())),
    )
    rows = [...rows].sort((a, b) =>
      sort === 'name'
        ? a.name.localeCompare(b.name)
        : sort === 'threats'
          ? b.threats - a.threats
          : (b.last_seen || '').localeCompare(a.last_seen || ''),
    )
    return rows
  }, [data, q, sort, type])
  const types = [...new Set((data?.inventory || []).map((r) => r.type))]
  return (
    <aside className="device-panel" aria-label="Device list">
      <div className="head">
        <div className="cy-row">
          <button className="icon-sq" onClick={onClose} title="Hide panel">
            <ChevronsRight size={16} />
          </button>
          <h2>Device list</h2>
        </div>
        <div className="device-tabs">
          <button className={tab === 'devices' ? 'on' : ''} onClick={() => setTab('devices')}>
            Devices ({data?.inventory?.length ?? 0})
          </button>
          <button className={tab === 'threats' ? 'on' : ''} onClick={() => setTab('threats')}>
            Threats ({data?.threats?.length ?? 0})
          </button>
        </div>
        {tab === 'devices' && (
          <div className="cy-row" style={{ marginTop: 10 }}>
            <div className="cy-row" style={{ flex: 1, minWidth: 140, gap: 4 }}>
              <Search size={14} className="cy-dim" />
              <input
                className="cy-input"
                placeholder="Search name, IP, MAC, vendor"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
            <label className="cy-row cy-small" style={{ gap: 4 }} title="Sort">
              <ArrowDownUp size={14} />
              <select value={sort} onChange={(e) => setSort(e.target.value)} style={{ width: 'auto' }}>
                <option value="last_seen">Last seen</option>
                <option value="name">Name</option>
                <option value="threats">Threats</option>
              </select>
            </label>
            <label className="cy-row cy-small" style={{ gap: 4 }} title="Filter by type">
              <Filter size={14} />
              <select value={type} onChange={(e) => setType(e.target.value)} style={{ width: 'auto' }}>
                <option value="">All types</option>
                {types.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
          </div>
        )}
      </div>
      <div style={{ padding: '0 14px 8px' }}>
        <OuiStatus />
      </div>
      <div className="device-list">
        {tab === 'devices' ? (
          inv.length === 0 ? (
            <div className="cy-empty">No devices match.</div>
          ) : (
            inv.map((r) => (
              <div key={r.id} className={`device-card ${sel === r.id ? 'on' : ''}`} onClick={() => onSelect(r.id)}>
                <div className="cy-row cy-small cy-dim" style={{ justifyContent: 'space-between' }}>
                  <span>Last seen: {r.last_seen ? new Date(r.last_seen).toLocaleString() : '—'}</span>
                  {r.online !== undefined && (
                    <span className={`led-dot ${r.online ? '' : 'off'}`} title={r.online ? 'online' : 'offline'} />
                  )}
                </div>
                <div className="nm">{r.name}</div>
                <div className="meta">
                  <u>MAC address</u>
                  <u>IP address</u>
                  <span className="mono">{r.mac || '—'}</span>
                  <span className="mono">{r.ip || '—'}</span>
                </div>
                {macVendor(r) && <div className="cy-small cy-dim">{macVendor(r)}</div>}
                <div className="cy-row cy-small" style={{ marginTop: 6, gap: 6 }}>
                  <span className="tag">{r.type}</span>
                  <span className="cy-dim">{r.source}</span>
                  {r.threats > 0 && (
                    <span className="cy-row" style={{ gap: 4 }}>
                      <Sev s={r.severity || 'low'} /> {r.threats}
                    </span>
                  )}
                </div>
              </div>
            ))
          )
        ) : (data?.threats || []).length === 0 ? (
          <div className="cy-empty">No open threats.</div>
        ) : (
          data.threats.map((f) => (
            <div key={f.id} onClick={() => onSelect(`h:${f.host}`)}>
              <FindingCard f={f} />
              <small className="cy-dim">{ago(f.created_at)}</small>
            </div>
          ))
        )}
      </div>
    </aside>
  )
}

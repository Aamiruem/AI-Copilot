// Memory Center: everything the assistant knows about you, drawn as one brain. The three memory layers are real:
// long-term memories you approved (/api/memories), knowledge documents for RAG (/api/knowledge) and the
// projects you build (/api/autopilot/projects). Inspect, add, export and delete; nothing here is decorative data.
import { Brain, Download, FileText, FolderKanban, Lightbulb, ListChecks, Plus, Search, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import { toast } from '../lib/toast'
import './memgraph.css'

const W = 1000
const H = 680
const CX = W / 2
const CY = H / 2
export const CLUSTERS = [
  { id: 'preference', label: 'Preferences', color: '#3fe0f0', icon: Lightbulb },
  { id: 'instruction', label: 'Instructions', color: '#b07cff', icon: ListChecks },
  { id: 'fact', label: 'Facts', color: '#f5c542', icon: Brain },
  { id: 'document', label: 'Documents', color: '#5cf08a', icon: FileText },
  { id: 'project', label: 'Projects', color: '#ff7ab8', icon: FolderKanban },
]

/** Nodes and links for the brain: one hub per layer that has items, items around their hub, filtered by `query`. */
export function buildGraph({ memories = [], docs = [], projects = [] }, query = '') {
  const q = query.trim().toLowerCase()
  const items = [
    ...memories.map((m) => ({ id: `m:${m.id}`, raw: m, cluster: m.kind, title: m.content, text: m.content })),
    ...docs.map((d) => ({
      id: `d:${d.id}`,
      raw: d,
      cluster: 'document',
      title: d.title || d.filename,
      text: `${d.title} ${d.filename || ''} ${d.preview || ''}`,
    })),
    ...projects.map((p) => ({
      id: `p:${p.id}`,
      raw: p,
      cluster: 'project',
      title: p.name,
      text: `${p.name} ${p.requirement || ''} ${p.stack || ''}`,
    })),
  ].filter((it) => !q || it.text.toLowerCase().includes(q))
  const used = CLUSTERS.filter((c) => items.some((it) => it.cluster === c.id))
  const hubs = used.map((c, i) => {
    const a = (i / Math.max(1, used.length)) * Math.PI * 2 - Math.PI / 2
    return { ...c, x: CX + Math.cos(a) * 210, y: CY + Math.sin(a) * 200, angle: a }
  })
  const leaves = []
  for (const h of hubs) {
    const mine = items.filter((it) => it.cluster === h.id).slice(0, 14)
    mine.forEach((it, k) => {
      const spread = Math.min(Math.PI * 0.9, 0.32 * mine.length)
      const a = h.angle + (mine.length > 1 ? (k / (mine.length - 1) - 0.5) * spread : 0)
      const r = 125 + (k % 2) * 40
      const x = h.x + Math.cos(a) * r
      leaves.push({ ...it, color: h.color, x, y: h.y + Math.sin(a) * r * 0.85, left: x < h.x - 1 })
    })
  }
  return { hubs, leaves, total: items.length }
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const curve = (x1, y1, x2, y2) => `M${x1},${y1} Q${(x1 + x2) / 2 + (y2 - y1) * 0.15},${(y1 + y2) / 2} ${x2},${y2}`

export function MemoryGraph({ go }) {
  const [memories, setMemories] = useState([])
  const [docs, setDocs] = useState([])
  const [projects, setProjects] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [query, setQuery] = useState('')
  const [sel, setSel] = useState(null)
  const [draft, setDraft] = useState('')
  const [kind, setKind] = useState('preference')

  const load = useCallback(async () => {
    const [m, d, p] = await Promise.all([
      api('/api/memories').catch(() => []),
      api('/api/knowledge').catch(() => []),
      api('/api/autopilot/projects').catch(() => []),
    ])
    setMemories(Array.isArray(m) ? m : [])
    setDocs(Array.isArray(d) ? d : [])
    setProjects(Array.isArray(p) ? p : p?.projects || [])
    setLoaded(true)
  }, [])
  useEffect(() => {
    load()
  }, [load])

  const g = useMemo(() => buildGraph({ memories, docs, projects }, query), [memories, docs, projects, query])

  async function add() {
    if (!draft.trim()) return
    try {
      await api('/api/memories', { method: 'POST', json: { content: draft.trim(), kind } })
      setDraft('')
      toast.ok('Remembered')
      load()
    } catch (e) {
      toast.err(e)
    }
  }
  async function forget(item) {
    if (!window.confirm('Delete this memory? The assistant will no longer use it.')) return
    try {
      await api(`/api/memories/${item.raw.id}`, { method: 'DELETE' })
      setSel(null)
      toast.ok('Memory deleted')
      load()
    } catch (e) {
      toast.err(e)
    }
  }
  function exportAll() {
    const blob = new Blob([JSON.stringify({ exported_at: new Date().toISOString(), memories }, null, 2)], {
      type: 'application/json',
    })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'memories.json'
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <div className="mg">
      <header className="mg-head">
        <div className="mg-stats">
          <span>
            <b>{memories.length}</b> memories
          </span>
          <span>
            <b>{docs.length}</b> documents
          </span>
          <span>
            <b>{projects.length}</b> projects
          </span>
        </div>
        <label className="mg-search">
          <Search size={14} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search everything I know"
            aria-label="Search memory"
          />
        </label>
        <button className="mg-btn" onClick={exportAll} disabled={!memories.length}>
          <Download size={14} /> Export memories
        </button>
      </header>

      <div className="mg-body">
        <div className="mg-stage">
          <svg viewBox={`0 0 ${W} ${H}`} className="mg-svg" role="img" aria-label="Memory graph">
            <defs>
              <radialGradient id="mg-core" cx="50%" cy="45%" r="55%">
                <stop offset="0" stopColor="#e9d8ff" />
                <stop offset="0.35" stopColor="#8b6bff" />
                <stop offset="1" stopColor="#1b1450" stopOpacity="0" />
              </radialGradient>
            </defs>
            {g.hubs.map((h) => (
              <path key={`l${h.id}`} d={curve(CX, CY, h.x, h.y)} className="mg-link main" style={{ stroke: h.color }} />
            ))}
            {g.leaves.map((l) => {
              const h = g.hubs.find((x) => x.id === l.cluster)
              return (
                <path key={`k${l.id}`} d={curve(h.x, h.y, l.x, l.y)} className="mg-link" style={{ stroke: l.color }} />
              )
            })}
            <circle cx={CX} cy={CY} r="120" fill="url(#mg-core)" className="mg-glow" />
            <circle cx={CX} cy={CY} r="78" className="mg-ring" />
            <circle cx={CX} cy={CY} r="96" className="mg-ring slow" />
            {g.hubs.map((h) => (
              <g key={h.id} transform={`translate(${h.x},${h.y})`} className="mg-hub">
                <rect x="-62" y="-20" width="124" height="40" rx="8" style={{ stroke: h.color }} />
                <text y="5" textAnchor="middle" style={{ fill: h.color }}>
                  {h.label.toUpperCase()}
                </text>
              </g>
            ))}
            {g.leaves.map((l) => (
              <g
                key={l.id}
                transform={`translate(${l.x},${l.y})`}
                className={`mg-leaf ${sel?.id === l.id ? 'on' : ''}`}
                tabIndex={0}
                role="button"
                aria-label={l.title}
                onClick={() => setSel(l)}
                onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setSel(l)}
              >
                <circle r="7" style={{ fill: l.color }} />
                <text x={l.left ? -11 : 11} y="4" textAnchor={l.left ? 'end' : 'start'}>
                  {clip(l.title, 18)}
                </text>
              </g>
            ))}
          </svg>
          <div className="mg-core-label">
            <Brain size={42} />
            <span>{g.total} things known</span>
          </div>
          {loaded && !g.total && (
            <p className="mg-empty">
              {query
                ? 'Nothing matches that search.'
                : 'Nothing stored yet. Add a memory on the right, upload documents to the knowledge base, or build a project.'}
            </p>
          )}
        </div>

        <aside className="mg-side">
          {sel ? (
            <section className="mg-card" style={{ '--c': sel.color }}>
              <header>
                <b>{CLUSTERS.find((c) => c.id === sel.cluster)?.label.replace(/s$/, '')}</b>
                <button className="mg-x" onClick={() => setSel(null)} aria-label="Close">
                  <X size={15} />
                </button>
              </header>
              <p className="mg-text">{sel.cluster === 'document' ? sel.raw.preview || sel.title : sel.text}</p>
              {sel.cluster === 'document' && (
                <p className="mg-dim">
                  {sel.raw.chunks} chunks ·{' '}
                  {sel.raw.embedded ? `vector search (${sel.raw.embed_model})` : 'keyword search'}
                </p>
              )}
              <p className="mg-dim">Added {new Date(sel.raw.created_at).toLocaleString()}</p>
              <div className="mg-actions">
                {sel.id.startsWith('m:') && (
                  <button className="mg-btn danger" onClick={() => forget(sel)}>
                    <Trash2 size={14} /> Delete
                  </button>
                )}
                {sel.id.startsWith('d:') && (
                  <button className="mg-btn" onClick={() => go?.('knowledge')}>
                    Open knowledge base
                  </button>
                )}
                {sel.id.startsWith('p:') && (
                  <button className="mg-btn" onClick={() => go?.('project', sel.raw.id)}>
                    Open project
                  </button>
                )}
              </div>
            </section>
          ) : (
            <p className="mg-dim">Pick any glowing node to inspect it.</p>
          )}
          <section className="mg-card add">
            <b>Remember something</b>
            <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Memory type">
              <option value="preference">Preference</option>
              <option value="instruction">Instruction</option>
              <option value="fact">Fact</option>
            </select>
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={2000}
              rows={3}
              placeholder="e.g. I prefer answers in Hinglish"
              aria-label="New memory"
            />
            <button className="mg-btn primary" onClick={add} disabled={!draft.trim()}>
              <Plus size={14} /> Save memory
            </button>
            <p className="mg-dim">Only what you save here (or approve in chat) is kept. Up to 50 memories.</p>
          </section>
          <div className="mg-legend">
            {CLUSTERS.map((c) => (
              <span key={c.id}>
                <i style={{ background: c.color }} /> {c.label}
              </span>
            ))}
          </div>
        </aside>
      </div>
    </div>
  )
}

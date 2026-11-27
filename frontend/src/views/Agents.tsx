import { ArrowRight, Lock } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { agentColor, agentIcon, RISK_COLOR } from '../lib/agents'
import type { Agent, ToolInfo } from '../lib/types'

export function Agents({ agents, pickAgent }: { agents: Agent[]; pickAgent: (id: string) => void }) {
  const [tools, setTools] = useState<ToolInfo[]>([])
  useEffect(() => { api<ToolInfo[]>('/api/tools').then(setTools).catch(() => {}) }, [])
  const byName = Object.fromEntries(tools.map((t) => [t.name, t]))

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Specialists</div>
          <h1>Agent registry</h1>
          <p className="sub">Each agent gets only the tools its job needs. Tools marked with a lock always wait for your approval.</p>
        </div>
      </header>

      <div className="agent-grid">
        {agents.map((a) => {
          const Icon = agentIcon(a.id)
          const color = agentColor(a.id)
          return (
            <article key={a.id} className="panel agent-card" style={{ ['--accent' as string]: color }}>
              <div className="agent-card-head">
                <span className="agent-ico"><Icon size={20} /></span>
                <div>
                  <h3>{a.name}</h3>
                  <span className={`chip ${a.status === 'restricted' ? 'amber' : 'green'}`}>{a.status}</span>
                </div>
              </div>
              <p className="muted">{a.description}</p>
              <div className="tool-chips">
                {a.tools.length === 0 && <span className="muted small">Guidance only — no tools enabled.</span>}
                {a.tools.map((t) => {
                  const info = byName[t]
                  return (
                    <span key={t} className="tool-chip" title={info?.description}
                          style={{ borderColor: (info && RISK_COLOR[info.risk]) || undefined }}>
                      {info?.requires_approval && <Lock size={11} />} {t}
                    </span>
                  )
                })}
              </div>
              <button className="btn ghost sm" onClick={() => pickAgent(a.id)}>Start a task <ArrowRight size={14} /></button>
            </article>
          )
        })}
      </div>

      <div className="panel">
        <div className="panel-head"><h3>Tool permission layer</h3><span className="muted small">{tools.length} tools</span></div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Tool</th><th>Category</th><th>Risk</th><th>Approval</th><th>Description</th></tr></thead>
            <tbody>
              {tools.map((t) => (
                <tr key={t.name}>
                  <td><code>{t.name}</code></td>
                  <td>{t.category}</td>
                  <td><span className="risk" style={{ color: RISK_COLOR[t.risk] }}>● {t.risk}</span></td>
                  <td>{t.requires_approval ? <span className="chip amber"><Lock size={11} /> required</span> : <span className="muted">auto</span>}</td>
                  <td className="muted">{t.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

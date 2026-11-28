import { ArrowRight, Loader2, Lock, Save } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { PageHero } from '../components/Media'
import { api } from '../lib/api'
import { agentColor, agentIcon, RISK_COLOR, timeAgo } from '../lib/agents'
import { IMAGES } from '../lib/images'
import { live } from '../lib/live'

/** Agent Center: live state, model, stats and tool permissions for every agent; admins can configure. */
export function Agents({ pickAgent, isAdmin, canEditModel = isAdmin }) {
  const [agents, setAgents] = useState([])
  const [tools, setTools] = useState([])
  const [drafts, setDrafts] = useState({})
  const [error, setError] = useState('')

  const load = useCallback(() => {
    api('/api/agent-center')
      .then((a) => {
        setAgents(a)
        setError('')
      })
      .catch((e) => setError(e.message))
  }, [])

  useEffect(() => {
    load()
    api('/api/tools')
      .then(setTools)
      .catch(() => {})
    const t = setInterval(load, 8000)
    const off = live.on('job', load)
    return () => {
      clearInterval(t)
      off()
    }
  }, [load])

  async function configure(agent, patch) {
    try {
      await api(`/api/admin/agents/${agent.id}`, { method: 'PATCH', json: patch })
      setDrafts((d) => ({ ...d, [agent.id]: undefined }))
      load()
    } catch (e) {
      setError(e.message)
    }
  }

  const byName = Object.fromEntries(tools.map((t) => [t.name, t]))
  const working = agents.filter((a) => a.state === 'working').length

  return (
    <div className="page">
      <PageHero
        image={IMAGES.orchestration}
        eyebrow="Agent Center"
        title={`${agents.length || 21} specialist agents`}
        sub={`${working} working now · each agent gets only the tools its job needs; tools with a lock always wait for your approval.`}
      />
      {error && <div className="alert">{error}</div>}

      <div className="agent-grid">
        {agents.map((a) => {
          const Icon = agentIcon(a.id)
          const color = agentColor(a.id)
          const draft = drafts[a.id]
          return (
            <article key={a.id} className={`panel agent-card ${a.state}`} style={{ ['--accent']: color }}>
              <div className="agent-card-head">
                <span className="agent-ico">
                  <Icon size={20} />
                </span>
                <div>
                  <h3>{a.name}</h3>
                  <span className={`chip ${a.state === 'working' ? 'cyan' : a.state === 'disabled' ? 'red' : 'green'}`}>
                    {a.state === 'working' && <Loader2 size={10} className="spin" />} {a.state}
                  </span>
                  {a.status === 'restricted' && <span className="chip amber">guidance only</span>}
                </div>
              </div>
              <p className="muted">{a.description}</p>
              {a.current_task && (
                <p className="current-task">
                  <b>Now:</b> {a.current_task}
                </p>
              )}
              <dl className="agent-stats">
                <div>
                  <dt>Runs</dt>
                  <dd>{a.runs}</dd>
                </div>
                <div>
                  <dt>Success</dt>
                  <dd>{a.success_rate != null ? `${a.success_rate}%` : '—'}</dd>
                </div>
                <div>
                  <dt>Failed</dt>
                  <dd>{a.failed}</dd>
                </div>
                <div>
                  <dt>Tokens</dt>
                  <dd>{a.tokens.toLocaleString()}</dd>
                </div>
              </dl>
              <small className="muted">
                Model: <code>{a.model}</code> · last run {a.last_run ? timeAgo(a.last_run) : 'never'}
              </small>
              <div className="tool-chips">
                {a.tools.length === 0 && <span className="muted small">No tools — works from the model alone.</span>}
                {a.tools.map((t) => {
                  const info = byName[t]
                  return (
                    <span
                      key={t}
                      className="tool-chip"
                      title={info?.description}
                      style={{ borderColor: (info && RISK_COLOR[info.risk]) || undefined }}
                    >
                      {info?.requires_approval && <Lock size={11} />} {t}
                    </span>
                  )
                })}
              </div>
              {isAdmin && (
                <div className="agent-admin">
                  <label
                    className="switch"
                    title={a.id === 'general' ? 'The AI Assistant is the routing fallback' : ''}
                  >
                    <input
                      type="checkbox"
                      checked={a.enabled}
                      disabled={a.id === 'general'}
                      onChange={(e) => void configure(a, { enabled: e.target.checked })}
                    />
                    <span>{a.enabled ? 'Enabled' : 'Disabled'}</span>
                  </label>
                  {canEditModel && (
                    <form
                      className="search-row"
                      onSubmit={(e) => {
                        e.preventDefault()
                        void configure(a, { model: draft ?? a.model_override })
                      }}
                    >
                      <input
                        value={draft ?? a.model_override}
                        placeholder="default model"
                        onChange={(e) => setDrafts((d) => ({ ...d, [a.id]: e.target.value }))}
                        aria-label={`Model override for ${a.name}`}
                      />
                      <button className="btn ghost sm" disabled={draft === undefined} aria-label="Save model">
                        <Save size={13} />
                      </button>
                    </form>
                  )}
                </div>
              )}
              <button className="btn ghost sm" disabled={!a.enabled} onClick={() => pickAgent(a.id)}>
                Start a task <ArrowRight size={14} />
              </button>
            </article>
          )
        })}
      </div>

      <div className="panel">
        <div className="panel-head">
          <h3>Tool permission matrix</h3>
          <span className="muted small">{tools.length} tools</span>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Tool</th>
                <th>Risk</th>
                <th>Approval</th>
                <th>Agents allowed</th>
                <th>Description</th>
              </tr>
            </thead>
            <tbody>
              {tools.map((t) => (
                <tr key={t.name}>
                  <td>
                    <code>{t.name}</code>
                  </td>
                  <td>
                    <span className="risk" style={{ color: RISK_COLOR[t.risk] }}>
                      ● {t.risk}
                    </span>
                  </td>
                  <td>
                    {t.requires_approval ? (
                      <span className="chip amber">
                        <Lock size={11} /> required
                      </span>
                    ) : (
                      <span className="muted">auto</span>
                    )}
                  </td>
                  <td className="small">
                    {agents
                      .filter((a) => a.tools.includes(t.name))
                      .map((a) => a.id)
                      .join(', ') || '—'}
                  </td>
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

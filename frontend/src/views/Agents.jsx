import { ArrowRight, Loader2, Lock, Save } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { AreaChart } from '../components/AreaChart'
import { PageHero } from '../components/Media'
import { api } from '../lib/api'
import { agentColor, agentIcon, RISK_COLOR, timeAgo } from '../lib/agents'
import { IMAGES } from '../lib/images'
import { live } from '../lib/live'
import { ink } from '../lib/ink'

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
    const t = setInterval(() => !document.hidden && load(), 8000)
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
        id="agents"
        image={IMAGES.agentMetrics}
        eyebrow="Multi-agent control center"
        title={`${agents.length || 27} specialist agents`}
        sub={`${working} working now · each agent gets only the tools its job needs; tools with a lock always wait for your approval.`}
      />
      {error && <div className="alert">{error}</div>}
      <AgentMetrics />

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
                    <span className="risk" style={{ color: ink(RISK_COLOR[t.risk]) }}>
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

const RANGES = [7, 14, 30]

/** Task throughput, agent efficiency, error rate and collaborative output from your real runs. */
function AgentMetrics() {
  const [days, setDays] = useState(14)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    api(`/api/agent-metrics?days=${days}`)
      .then((d) => {
        setData(d)
        setError('')
      })
      .catch((e) => setError(e.message))
  }, [days])
  useEffect(() => {
    load()
    return live.on('job', load)
  }, [load])

  const pts = (key) =>
    (data?.days || []).map((d) => ({
      label: new Date(`${d.day}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }),
      value: d[key],
    }))
  const pct = (v) => `${v}%`
  const t = data?.totals
  const edges = [...(data?.network.edges || [])].sort((a, b) => b.count - a.count).slice(0, 8)
  return (
    <section className="panel stack" aria-labelledby="metrics-h">
      <div className="panel-head">
        <h3 id="metrics-h">AI task automation metrics</h3>
        <div className="seg" role="radiogroup" aria-label="Time range">
          {RANGES.map((r) => (
            <button
              key={r}
              role="radio"
              aria-checked={days === r}
              className={days === r ? 'on' : ''}
              onClick={() => setDays(r)}
            >
              {r} days
            </button>
          ))}
        </div>
      </div>
      {error && <div className="alert">{error}</div>}
      {!data ? (
        <div className="skeleton" style={{ height: 170 }} />
      ) : (
        <>
          <p className="muted small" style={{ margin: 0 }}>
            {t.throughput} finished task(s) in {days} days
            {t.efficiency != null && ` · ${t.efficiency}% succeeded`}
            {t.collaborative > 0 && ` · ${t.collaborative} solved by several agents together`}. Computed from your own
            runs.
          </p>
          <div className="chart-grid-4">
            <AreaChart
              title="Task throughput"
              points={pts('throughput')}
              emptyText="No finished tasks in this period"
            />
            <AreaChart
              title="Agent efficiency"
              points={pts('efficiency')}
              max={100}
              format={pct}
              emptyText="No finished tasks"
            />
            <AreaChart
              title="Error rate"
              points={pts('error_rate')}
              max={100}
              format={pct}
              emptyText="No finished tasks"
            />
            <AreaChart
              title="Collaborative output"
              points={pts('collaborative')}
              emptyText="No multi-agent tasks yet"
            />
          </div>
          <div>
            <h4 className="trace-h">Agent hand-offs</h4>
            {edges.length === 0 ? (
              <p className="muted small">
                When a task needs several specialists, the hand-offs between them appear here (for example Research →
                Business → Content).
              </p>
            ) : (
              <ul className="handoffs">
                {edges.map((e) => {
                  const A = agentIcon(e.source)
                  const B = agentIcon(e.target)
                  return (
                    <li key={`${e.source}-${e.target}`}>
                      <span style={{ color: agentColor(e.source) }}>
                        <A size={14} /> {e.source}
                      </span>
                      <ArrowRight size={13} aria-label="hands off to" />
                      <span style={{ color: agentColor(e.target) }}>
                        <B size={14} /> {e.target}
                      </span>
                      <em className="muted">{e.count}×</em>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  )
}

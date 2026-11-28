import { Download, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { agentColor, timeAgo } from '../lib/agents'
import { toast } from '../lib/toast'
import { Usage } from './Usage'

const JOB_STATES = ['completed', 'failed', 'running', 'queued', 'paused', 'cancelled']
const JOB_COLOR = {
  completed: 'var(--green)',
  failed: 'var(--red)',
  running: 'var(--cyan)',
  queued: 'var(--amber)',
  paused: 'var(--violet)',
  cancelled: 'var(--dim)',
}

function downloadCsv(name, rows) {
  if (!rows.length) {
    toast.err('Nothing to export yet')
    return
  }
  const cols = Object.keys(rows[0])
  const cell = (v) => {
    const s = v == null ? '' : String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${name}-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  toast.ok(`Exported ${rows.length} rows`)
}

export function Analytics() {
  const [tab, setTab] = useState('ops')
  return (
    <div className="page">
      <div className="tabbar" role="tablist">
        {[
          ['ops', 'Operations'],
          ['usage', 'Usage & costs'],
          ['quality', 'Answer quality'],
        ].map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'on' : ''}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'ops' ? <Operations /> : tab === 'usage' ? <Usage /> : <Quality />}
    </div>
  )
}

function Operations() {
  const [jobs, setJobs] = useState(null)
  const [agents, setAgents] = useState(null)
  const [mcp, setMcp] = useState(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [j, a, logs] = await Promise.all([
        api('/api/jobs-stats'),
        api('/api/agent-center'),
        api('/api/mcp/logs?limit=500').catch(() => []),
      ])
      setJobs(j)
      setAgents(a)
      setMcp(logs)
    } catch (e) {
      toast.err(e)
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const byStatus = jobs?.by_status || {}
  const totalJobs = Object.values(byStatus).reduce((a, b) => a + b, 0)
  const finished = (byStatus.completed || 0) + (byStatus.failed || 0)
  const ranked = (agents || []).filter((a) => a.runs > 0).sort((a, b) => b.runs - a.runs)
  const maxRuns = Math.max(1, ...ranked.map((a) => a.runs))
  const mcpByStatus = (mcp || []).reduce((acc, l) => ({ ...acc, [l.status]: (acc[l.status] || 0) + 1 }), {})
  const mcpByServer = Object.values(
    (mcp || []).reduce((acc, l) => {
      const s = (acc[l.server_name] ||= { server: l.server_name, calls: 0, ok: 0, ms: 0 })
      s.calls += 1
      s.ok += l.status === 'ok' ? 1 : 0
      s.ms += l.duration_ms
      return acc
    }, {}),
  )

  return (
    <>
      <header className="page-head">
        <div>
          <div className="eyebrow">Performance</div>
          <h1>Analytics</h1>
          <p className="sub">
            Real figures from your runs, background tasks and MCP calls. Nothing here is estimated or simulated.
          </p>
        </div>
        <button className="btn ghost" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={15} className={loading ? 'spin' : ''} /> Refresh
        </button>
      </header>

      <section className="kpis three">
        <Stat label="Background tasks" value={jobs ? totalJobs : null} foot={`${jobs?.running_now ?? 0} running now`} />
        <Stat
          label="Task success rate"
          value={jobs ? (finished ? `${Math.round((100 * (byStatus.completed || 0)) / finished)}%` : '—') : null}
          foot={`${byStatus.failed || 0} failed of ${finished} finished`}
        />
        <Stat
          label="MCP calls"
          value={mcp ? mcp.length : null}
          foot={
            mcp?.length ? `${mcpByStatus.ok || 0} ok · ${mcp.length - (mcpByStatus.ok || 0)} not ok` : 'no calls yet'
          }
        />
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-head">
            <h3>Task outcomes</h3>
          </div>
          {!jobs ? (
            <div className="skeleton" style={{ height: 140 }} />
          ) : totalJobs === 0 ? (
            <p className="muted small">No background tasks yet. Create some on the AI Agents page.</p>
          ) : (
            <div className="stack">
              {JOB_STATES.filter((s) => byStatus[s]).map((s) => (
                <div key={s} className="stack" style={{ gap: 4 }}>
                  <div className="row between small">
                    <span>{s}</span>
                    <b>{byStatus[s]}</b>
                  </div>
                  <div className="bar">
                    <i style={{ width: `${(100 * byStatus[s]) / totalJobs}%`, background: JOB_COLOR[s] }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="panel">
          <div className="panel-head">
            <h3>MCP servers</h3>
            <button className="btn ghost sm" onClick={() => downloadCsv('mcp-calls', mcp || [])}>
              <Download size={14} /> CSV
            </button>
          </div>
          {!mcp ? (
            <div className="skeleton" style={{ height: 140 }} />
          ) : mcpByServer.length === 0 ? (
            <p className="muted small">No MCP calls logged yet.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Server</th>
                  <th>Calls</th>
                  <th>Success</th>
                  <th>Avg time</th>
                </tr>
              </thead>
              <tbody>
                {mcpByServer.map((s) => (
                  <tr key={s.server}>
                    <td>{s.server}</td>
                    <td>{s.calls}</td>
                    <td>{Math.round((100 * s.ok) / s.calls)}%</td>
                    <td>{Math.round(s.ms / s.calls)} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h3>Agent performance</h3>
          <button
            className="btn ghost sm"
            onClick={() =>
              downloadCsv(
                'agent-performance',
                (agents || []).map((a) => ({
                  agent: a.name,
                  runs: a.runs,
                  completed: a.completed,
                  failed: a.failed,
                  success_rate: a.success_rate ?? '',
                  tokens: a.tokens,
                  last_run: a.last_run ?? '',
                })),
              )
            }
          >
            <Download size={14} /> CSV
          </button>
        </div>
        {!agents ? (
          <div className="skeleton" style={{ height: 180 }} />
        ) : ranked.length === 0 ? (
          <p className="muted small">No agent runs yet. Start a conversation in AI Chat.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Agent</th>
                  <th style={{ width: '35%' }}>Runs</th>
                  <th>Success</th>
                  <th>Tokens</th>
                  <th>Last run</th>
                </tr>
              </thead>
              <tbody>
                {ranked.map((a) => (
                  <tr key={a.id}>
                    <td>{a.name}</td>
                    <td>
                      <div className="row" style={{ flexWrap: 'nowrap' }}>
                        <div className="bar" style={{ flex: 1 }}>
                          <i style={{ width: `${(100 * a.runs) / maxRuns}%`, background: agentColor(a.id) }} />
                        </div>
                        <small>{a.runs}</small>
                      </div>
                    </td>
                    <td>{a.success_rate == null ? '—' : `${a.success_rate}%`}</td>
                    <td>{a.tokens.toLocaleString()}</td>
                    <td className="nowrap">{a.last_run ? timeAgo(a.last_run) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  )
}

function Stat({ label, value, foot }) {
  return (
    <div className="kpi">
      <div className="kpi-top">
        <span className="muted small">{label}</span>
      </div>
      <div className="kpi-val">
        {value ?? <span className="skeleton" style={{ display: 'block', height: 26, width: 70 }} />}
      </div>
      <div className="kpi-foot">{foot}</div>
    </div>
  )
}

/** Satisfaction from thumbs up/down on answers. Users see their own; admins the aggregate (never the notes). */
function Quality() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    api('/api/feedback/summary')
      .then(setData)
      .catch((e) => setError(e.message))
  }, [])
  if (error) return <div className="alert">{error}</div>
  if (!data) return <div className="skeleton" style={{ height: 160 }} />
  const max = Math.max(1, ...data.agents.map((a) => a.helpful + a.not_helpful))
  return (
    <div className="panel">
      <div className="panel-head">
        <h3>Answer quality</h3>
        <span className="muted small">ratings from {data.scope}</span>
      </div>
      {data.total === 0 ? (
        <p className="muted">
          No ratings yet. Use the thumbs up / down under any answer in AI Chat. Notes you add are given to the agents in
          your future runs, so answers adapt to you.
        </p>
      ) : (
        <>
          <p style={{ margin: '0 0 12px' }}>
            <b>{Math.round(data.satisfaction * 100)}%</b> of {data.total} rated answers were helpful.
          </p>
          <ul className="registry">
            {data.agents.map((a) => {
              const total = a.helpful + a.not_helpful
              return (
                <li key={a.agent}>
                  <div className="reg-body">
                    <div className="reg-row">
                      <b>{a.agent}</b>
                      <span>
                        {a.helpful} helpful · {a.not_helpful} not helpful
                      </span>
                    </div>
                    <div className="bar" title={`${Math.round((a.helpful / total) * 100)}% helpful`}>
                      <i style={{ width: `${(total / max) * 100}%`, background: agentColor(a.agent) }} />
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </div>
  )
}

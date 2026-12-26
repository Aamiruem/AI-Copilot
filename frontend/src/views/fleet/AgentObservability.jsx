// Multi-Agent Observability Hub: one glowing crystal per agent that really worked, with its measured latency,
// p95, throughput, tokens, model and failures. Every number comes from /api/fleet/observability, which reads the
// orchestrator's own step log; an agent that did nothing is not shown as "active".
import { Activity, AlertTriangle, Clock, Gauge, Network, RefreshCw, Zap } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import './observability.css'

const GEMS = ['#f5b13d', '#3fe0f0', '#e45cf0', '#5cf08a', '#6d8bff', '#ff6b5c', '#f0e05c', '#5cc8ff']
const WINDOWS = [
  [1, 'Last hour'],
  [24, '24 hours'],
  [168, '7 days'],
]

/** Overall state from the measured success rate; no traffic is said plainly, never shown as 100 %. */
export function healthLabel(summary) {
  if (!summary || summary.success_rate == null) return { text: 'NO TRAFFIC YET', tone: 'idle' }
  if (summary.success_rate >= 95) return { text: 'OPERATIONAL', tone: 'ok' }
  if (summary.success_rate >= 80) return { text: 'DEGRADED', tone: 'warn' }
  return { text: 'FAILING', tone: 'bad' }
}

export const fmtMs = (ms) => (!ms ? '—' : ms >= 1000 ? `${(ms / 1000).toFixed(ms >= 10000 ? 0 : 1)} s` : `${ms} ms`)

/** A tiny line chart; an all-zero series draws a flat line (no fake wiggle). */
export function Spark({ values = [], color, label }) {
  const w = 220
  const h = 46
  const max = Math.max(1, ...values)
  const step = values.length > 1 ? w / (values.length - 1) : w
  const pts = values.map((v, i) => `${(i * step).toFixed(1)},${(h - 4 - (v / max) * (h - 10)).toFixed(1)}`).join(' ')
  return (
    <svg className="ob-spark" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label} preserveAspectRatio="none">
      {values.length > 1 && (
        <>
          <polygon points={`0,${h} ${pts} ${w},${h}`} fill={color} opacity="0.12" />
          <polyline points={pts} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </>
      )}
    </svg>
  )
}

function Crystal({ color, state }) {
  return (
    <div className={`ob-crystal ${state}`} style={{ '--gem': color }} aria-hidden="true">
      <i className="ob-facet a" />
      <i className="ob-facet b" />
      <i className="ob-facet c" />
    </div>
  )
}

const STATE = {
  active: ['ACTIVE', 'Working on a step right now'],
  ok: ['IDLE', 'Finished its steps'],
  degraded: ['DEGRADED', 'Some steps never reported back'],
  failing: ['FAILING', 'Most steps failed'],
}

export function AgentObservability({ go }) {
  const [hours, setHours] = useState(24)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [picked, setPicked] = useState('')

  const load = useCallback(
    () =>
      api(`/api/fleet/observability?hours=${hours}`)
        .then((d) => {
          setData(d)
          setError('')
        })
        .catch((e) => setError(e.message)),
    [hours],
  )
  useEffect(() => {
    load()
    const t = setInterval(() => !document.hidden && load(), 5000)
    return () => clearInterval(t)
  }, [load])

  const s = data?.summary
  const health = healthLabel(s)
  const agents = data?.agents || []
  const sel = agents.find((a) => a.id === picked)

  return (
    <div className="ob">
      <header className="ob-head">
        <div className="ob-title">
          <Network size={20} />
          <h2>Multi-Agent Observability Hub</h2>
        </div>
        <div className="ob-tools">
          {WINDOWS.map(([h, label]) => (
            <button key={h} className={hours === h ? 'on' : ''} onClick={() => setHours(h)}>
              {label}
            </button>
          ))}
          <button onClick={load} aria-label="Refresh">
            <RefreshCw size={14} />
          </button>
        </div>
      </header>
      {error && <p className="ob-error">{error}</p>}

      <section className={`ob-health ${health.tone}`} aria-label="System health">
        <div className="ob-ring">
          <b>{s?.success_rate == null ? '—' : `${s.success_rate}%`}</b>
          <small>step success</small>
        </div>
        <div>
          <h3>System health: {health.text}</h3>
          <p>
            {s?.steps || 0} steps finished · {s?.failed || 0} failed · {s?.running || 0} running ·{' '}
            {s?.agents_active || 0} agents worked
          </p>
        </div>
        <dl>
          <div>
            <dt>
              <Clock size={13} /> Avg latency
            </dt>
            <dd>{fmtMs(s?.avg_ms)}</dd>
          </div>
          <div>
            <dt>
              <Gauge size={13} /> p95
            </dt>
            <dd>{fmtMs(s?.p95_ms)}</dd>
          </div>
          <div>
            <dt>
              <Zap size={13} /> Tokens
            </dt>
            <dd>{(s?.tokens || 0).toLocaleString()}</dd>
          </div>
        </dl>
      </section>

      {data && !agents.length && (
        <div className="ob-empty">
          <Activity size={28} />
          <p>
            No agent has run a step in this window. Ask the orchestrator something in AI Chat (or start a task in
            Multi-Agent Control) and its agents appear here with their real timings.
          </p>
          <button onClick={() => go?.('workspace')}>Open AI Chat</button>
        </div>
      )}

      <div className="ob-grid">
        {agents.map((a, i) => {
          const color = GEMS[i % GEMS.length]
          const [label, why] = STATE[a.health] || STATE.ok
          return (
            <button
              key={a.id}
              className={`ob-card ${picked === a.id ? 'on' : ''}`}
              style={{ '--gem': color }}
              onClick={() => setPicked(picked === a.id ? '' : a.id)}
              aria-pressed={picked === a.id}
            >
              <Crystal color={color} state={a.health} />
              <div className="ob-card-head">
                <span className="ob-num">AGENT {String(a.number ?? i + 1).padStart(2, '0')}</span>
                <b>{a.name}</b>
                <span className={`ob-state ${a.health}`} title={why}>
                  {a.health !== 'ok' && a.health !== 'active' && <AlertTriangle size={11} />} {label}
                </span>
              </div>
              <div className="ob-metrics">
                <span>
                  <small>Latency</small>
                  {fmtMs(a.avg_ms)}
                </span>
                <span>
                  <small>p95</small>
                  {fmtMs(a.p95_ms)}
                </span>
                <span>
                  <small>Steps</small>
                  {a.steps}
                </span>
                <span>
                  <small>Error rate</small>
                  {a.error_rate}%
                </span>
              </div>
              <Spark values={a.throughput} color={color} label={`${a.name} steps over time`} />
              <div className="ob-foot">
                <span>{a.model || 'model not recorded'}</span>
                <span>{a.tokens.toLocaleString()} tokens</span>
              </div>
            </button>
          )
        })}
      </div>

      {sel && (
        <section className="ob-detail" style={{ '--gem': GEMS[agents.indexOf(sel) % GEMS.length] }}>
          <h3>{sel.name}: latency over time</h3>
          <Spark values={sel.latency} color="var(--gem)" label={`${sel.name} average latency over time`} />
          <p>
            {sel.delegated} delegated · {sel.steps} finished · {sel.failed} never reported back · {sel.running} running
            now. Last activity {sel.last_activity ? new Date(sel.last_activity).toLocaleString() : '—'}.
          </p>
          <div className="ob-actions">
            <button onClick={() => go?.('agent-control')}>Open in Multi-Agent Control</button>
            <button onClick={() => go?.('agent-network')}>Show on the network map</button>
          </div>
        </section>
      )}
    </div>
  )
}

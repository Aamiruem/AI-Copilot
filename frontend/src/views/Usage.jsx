import { Coins, Cpu, Zap } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { agentColor } from '../lib/agents'

/** Token usage and estimated cost, per day and per agent (from metered runs; nothing estimated client-side). */
export function Usage() {
  const [data, setData] = useState(null)
  const [days, setDays] = useState(14)
  const [error, setError] = useState('')

  useEffect(() => {
    api(`/api/usage?days=${days}`)
      .then(setData)
      .catch((e) => setError(e.message))
  }, [days])

  const max = Math.max(1, ...(data?.days || []).map((d) => d.prompt_tokens + d.completion_tokens))
  const agentMax = Math.max(1, ...(data?.by_agent || []).map((a) => a.tokens))
  const t = data?.totals

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Metering</div>
          <h1>Usage & costs</h1>
          <p className="sub">Token counts come from the model provider's responses. Demo-mode runs use no tokens.</p>
        </div>
        <div className="seg">
          {[7, 14, 30].map((d) => (
            <button key={d} className={days === d ? 'on' : ''} onClick={() => setDays(d)}>
              {d} days
            </button>
          ))}
        </div>
      </header>
      {error && <div className="alert">{error}</div>}

      <section className="kpis three">
        <div className="kpi">
          <div className="kpi-top">
            <span className="kpi-ico cyan">
              <Zap size={16} />
            </span>
            Runs
          </div>
          <div className="kpi-val">{t?.runs ?? '—'}</div>
          <div className="kpi-foot">{t ? `${t.jobs} queued job(s)` : ''}</div>
        </div>
        <div className="kpi">
          <div className="kpi-top">
            <span className="kpi-ico violet">
              <Cpu size={16} />
            </span>
            Tokens
          </div>
          <div className="kpi-val">{t ? (t.prompt_tokens + t.completion_tokens).toLocaleString() : '—'}</div>
          <div className="kpi-foot">
            {t ? `${t.prompt_tokens.toLocaleString()} in · ${t.completion_tokens.toLocaleString()} out` : ''}
          </div>
        </div>
        <div className="kpi">
          <div className="kpi-top">
            <span className="kpi-ico amber">
              <Coins size={16} />
            </span>
            Estimated cost
          </div>
          <div className="kpi-val">{data ? (data.cost_tracking ? t.est_cost : 'not set') : '—'}</div>
          <div className="kpi-foot">
            {data && !data.cost_tracking
              ? 'Set LLM_COST_INPUT_PER_1K / OUTPUT_PER_1K in backend/.env'
              : 'from your configured per-1K-token prices'}
          </div>
        </div>
      </section>

      <div className="grid-2">
        <div className="panel">
          <div className="panel-head">
            <h3>Tokens per day</h3>
          </div>
          <div className="bars" role="img" aria-label="Tokens per day bar chart">
            {(data?.days || []).map((d) => {
              const total = d.prompt_tokens + d.completion_tokens
              return (
                <div
                  key={d.day}
                  className="bar-col"
                  title={`${d.day}: ${total.toLocaleString()} tokens, ${d.runs} runs`}
                >
                  <i style={{ height: `${(total / max) * 100}%` }} />
                  <small>{d.day.slice(5)}</small>
                </div>
              )
            })}
          </div>
        </div>
        <div className="panel">
          <div className="panel-head">
            <h3>Tokens by agent</h3>
          </div>
          {data?.by_agent.length === 0 && <p className="muted small">No metered agent work in this period.</p>}
          <ul className="registry">
            {(data?.by_agent || []).map((a) => (
              <li key={a.agent}>
                <div className="reg-body">
                  <div className="reg-row">
                    <b>{a.agent}</b>
                    <span>{a.tokens.toLocaleString()}</span>
                  </div>
                  <div className="bar">
                    <i style={{ width: `${(a.tokens / agentMax) * 100}%`, background: agentColor(a.agent) }} />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}

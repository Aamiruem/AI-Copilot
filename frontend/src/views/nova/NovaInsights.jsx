import { Coins, Database, FileText, Loader2, MessageSquare, RefreshCw, ThumbsUp, Zap } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { AreaChart } from '../../components/AreaChart'
import { api } from '../../lib/api'
import { agentLabel } from './shared'

const n = (v) => Number(v || 0).toLocaleString()
const shortDay = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

/** Usage of the signed-in account: real runs, tokens, ratings and documents. Nothing here is estimated. */
export function NovaInsights({ conversations }) {
  const [days, setDays] = useState(14)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    setError('')
    try {
      const [usage, feedback, knowledge] = await Promise.all([
        api(`/api/usage?days=${days}`),
        api('/api/feedback/summary'),
        api('/api/knowledge/status'),
      ])
      setData({ usage, feedback, knowledge })
    } catch (e) {
      setError(e.message)
    }
  }, [days])
  useEffect(() => {
    void load()
  }, [load])

  if (!data)
    return (
      <div className="nv-page nv-loading" role="status">
        {error ? (
          <>
            <p>Could not load the analytics: {error}</p>
            <button type="button" className="nv-btn" onClick={() => void load()}>
              <RefreshCw size={14} aria-hidden="true" /> Try again
            </button>
          </>
        ) : (
          <>
            <Loader2 size={18} className="spin" aria-hidden="true" /> Loading analytics…
          </>
        )}
      </div>
    )

  const { usage, feedback, knowledge } = data
  const t = usage.totals
  const stats = [
    [MessageSquare, 'Nova conversations', n(conversations), '#818cf8'],
    [Zap, 'Answers', n(t.runs), '#38bdf8'],
    [Coins, 'Tokens', n(t.prompt_tokens + t.completion_tokens), '#fbbf24'],
    [FileText, 'Documents', n(knowledge.documents), '#34d399'],
    [Database, 'Indexed passages', n(knowledge.passages), '#22d3ee'],
    [
      ThumbsUp,
      'Helpful answers',
      feedback.total ? `${Math.round(feedback.satisfaction * 100)}%` : '—',
      '#fb7185',
      feedback.total ? `${n(feedback.total)} rated` : 'No ratings yet',
    ],
  ]
  const top = usage.by_agent.slice(0, 8)
  const max = Math.max(1, ...top.map((a) => a.tokens))
  return (
    <div className="nv-page">
      <header className="nv-page-head">
        <div>
          <h2>Analytics</h2>
          <p>Answers and tokens cover your whole Autopilot account, including AI Chat.</p>
        </div>
        <div className="nv-seg" role="group" aria-label="Period">
          {[7, 14, 30].map((d) => (
            <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>
              {d} days
            </button>
          ))}
        </div>
      </header>
      <div className="nv-stats">
        {stats.map(([Icon, label, value, hue, note]) => (
          <div key={label} style={{ '--h': hue }}>
            <span aria-hidden="true">
              <Icon size={17} />
            </span>
            <b>{value}</b>
            <small>{label}</small>
            {note && <em>{note}</em>}
          </div>
        ))}
      </div>
      <div className="nv-charts">
        <AreaChart
          title="Answers per day"
          points={usage.days.map((d) => ({ label: shortDay(d.day), value: d.runs }))}
          format={n}
        />
        <AreaChart
          title="Tokens per day"
          points={usage.days.map((d) => ({ label: shortDay(d.day), value: d.prompt_tokens + d.completion_tokens }))}
          format={n}
        />
      </div>
      <section className="nv-card">
        <h3>Tokens by specialist</h3>
        {top.length === 0 && <p className="nv-muted">No specialist has worked in this period yet.</p>}
        {top.map((a) => (
          <div key={a.agent} className="nv-bar">
            <span>{agentLabel(a.agent)}</span>
            <i aria-hidden="true">
              <u style={{ width: `${(a.tokens / max) * 100}%` }} />
            </i>
            <b>{n(a.tokens)}</b>
          </div>
        ))}
      </section>
    </div>
  )
}

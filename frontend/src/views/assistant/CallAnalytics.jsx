import { BarChart3, Table2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { PageHeader } from '../../components/PageHeader'
import { CATEGORY_LABEL, LANG_NAME, OUTCOME_LABEL } from './common'
import './assistant.css'

const RANGES = [
  [7, '7 days'],
  [30, '30 days'],
  [90, '90 days'],
]
// daily chart series, fixed order (validated palette slots 1-3); everything else is the neutral "Other answered"
const SERIES = [
  ['ai_resolved', 'Resolved by AI', 'var(--ca-s1)'],
  ['transferred', 'Sent to people', 'var(--ca-s2)'],
  ['missed', 'Missed', 'var(--ca-s3)'],
  ['other', 'Other', 'var(--ca-s0)'],
]

/** Numbers computed from your real call records: nothing here is sample data. */
export function CallAnalytics() {
  const [days, setDays] = useState(30)
  const [a, setA] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    setA(null)
    api(`/api/call-assistant/analytics?days=${days}`)
      .then(setA)
      .catch((e) => setError(e.message))
  }, [days])

  const k = a?.kpis || {}
  const pct = (v) => (v == null ? '—' : `${v}%`)
  const tiles = [
    ['Total calls', k.total_calls],
    ['Answered', k.answered],
    ['Resolved by AI', k.ai_resolved],
    ['Sent to people', k.transferred],
    ['Missed', k.missed],
    ['Resolution rate', pct(k.resolution_rate)],
    ['First-call resolution', pct(k.first_call_resolution)],
    ['Avg handling time', k.avg_handling_seconds == null ? '—' : `${Math.round(k.avg_handling_seconds / 6) / 10} min`],
    ['Avg AI reply time', k.avg_response_ms == null ? '—' : `${(k.avg_response_ms / 1000).toFixed(1)} s`],
    ['Customer rating', k.csat == null ? '—' : `${k.csat} / 5`],
    ['Open complaints', k.unresolved_complaints],
    ['Incoming / outgoing', a ? `${k.inbound} / ${k.outbound}` : '—'],
  ]
  return (
    <div className="page ca">
      <PageHeader id="assistant-analytics" cards={false}>
        <div className="seg" role="group" aria-label="Time range">
          {RANGES.map(([d, label]) => (
            <button key={d} className={days === d ? 'on' : ''} aria-pressed={days === d} onClick={() => setDays(d)}>
              {label}
            </button>
          ))}
        </div>
      </PageHeader>
      {error && <div className="alert">{error}</div>}
      {!a ? (
        <div className="skeleton" style={{ height: 300 }} />
      ) : (
        <>
          <div className="ca-statgrid">
            {tiles.map(([label, value]) => (
              <div key={label} className="ca-stat">
                <small>{label}</small>
                <b>{value ?? 0}</b>
              </div>
            ))}
          </div>
          {k.test_calls > 0 && <p className="muted small">Includes {k.test_calls} browser test call(s).</p>}
          <DailyChart daily={a.daily} />
          <div className="ca-breakdowns">
            <Breakdown title="Languages" data={a.languages} labels={LANG_NAME} />
            <Breakdown
              title="Categories"
              data={a.categories}
              labels={{ ...CATEGORY_LABEL, unclassified: 'Not classified' }}
            />
            <Breakdown title="Outcomes" data={a.outcomes} labels={OUTCOME_LABEL} />
            <Breakdown title="Caller mood" data={a.sentiment} labels={{ unknown: 'Not detected' }} />
          </div>
        </>
      )}
    </div>
  )
}

function DailyChart({ daily }) {
  const [table, setTable] = useState(false)
  const [hover, setHover] = useState(null)
  const rows = daily.map((d) => ({
    ...d,
    other: Math.max(0, d.total - d.ai_resolved - d.transferred - d.missed),
  }))
  const max = Math.max(1, ...rows.map((d) => d.total))
  const total = rows.reduce((s, d) => s + d.total, 0)
  const W = 720
  const H = 200
  const pad = { l: 28, r: 8, t: 8, b: 22 }
  const bw = (W - pad.l - pad.r) / rows.length
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / max)
  const ticks = [0, Math.ceil(max / 2), max].filter((v, i, arr) => arr.indexOf(v) === i)
  return (
    <section className="panel stack ca-chart">
      <div className="panel-head">
        <h3>Calls per day</h3>
        <button className="btn ghost sm" onClick={() => setTable(!table)} aria-pressed={table}>
          {table ? <BarChart3 size={14} /> : <Table2 size={14} />} {table ? 'Chart' : 'Table'}
        </button>
      </div>
      <ul className="ca-legend">
        {SERIES.map(([key, label, color]) => (
          <li key={key}>
            <i style={{ background: color }} /> {label}
          </li>
        ))}
      </ul>
      {total === 0 ? (
        <p className="muted small">No calls in this period yet.</p>
      ) : table ? (
        <div className="ca-tablewrap">
          <table className="ca-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Total</th>
                {SERIES.map(([key, label]) => (
                  <th key={key}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows
                .filter((d) => d.total)
                .map((d) => (
                  <tr key={d.date}>
                    <td>{d.date}</td>
                    <td>{d.total}</td>
                    {SERIES.map(([key]) => (
                      <td key={key}>{d[key]}</td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="ca-plot">
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Calls per day, ${total} in total`}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="ca-grid" />
                <text x={pad.l - 6} y={y(t) + 3} textAnchor="end" className="ca-axis">
                  {t}
                </text>
              </g>
            ))}
            {rows.map((d, i) => {
              let acc = 0
              const x = pad.l + i * bw + Math.max(1, bw * 0.18)
              const w = Math.max(2, bw * 0.64)
              const segs = SERIES.filter(([key]) => d[key] > 0)
              return (
                <g key={d.date} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                  <rect x={pad.l + i * bw} y={pad.t} width={bw} height={H - pad.t - pad.b} fill="transparent" />
                  {segs.map(([key, , color], j) => {
                    const top = y(acc + d[key])
                    const h = y(acc) - top
                    acc += d[key]
                    const last = j === segs.length - 1
                    return (
                      <rect
                        key={key}
                        x={x}
                        y={top}
                        width={w}
                        height={Math.max(0, h - (j > 0 ? 2 : 0))}
                        rx={last ? Math.min(4, w / 2) : 0}
                        fill={color}
                      />
                    )
                  })}
                  {(i === 0 || i === rows.length - 1 || (rows.length <= 14 && i % 2 === 0)) && (
                    <text x={pad.l + i * bw + bw / 2} y={H - 6} textAnchor="middle" className="ca-axis">
                      {d.date.slice(5)}
                    </text>
                  )}
                </g>
              )
            })}
          </svg>
          {hover != null && (
            <div className="ca-tip" style={{ left: `${((pad.l + hover * bw + bw / 2) / W) * 100}%` }} role="status">
              <b>{rows[hover].date}</b>
              <span>{rows[hover].total} calls</span>
              {SERIES.map(([key, label, color]) =>
                rows[hover][key] ? (
                  <span key={key}>
                    <i style={{ background: color }} /> {label}: {rows[hover][key]}
                  </span>
                ) : null,
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}

function Breakdown({ title, data, labels }) {
  const entries = Object.entries(data || {})
  const max = Math.max(1, ...entries.map(([, v]) => v))
  return (
    <section className="panel stack">
      <h3>{title}</h3>
      {entries.length === 0 ? (
        <p className="muted small">No data yet.</p>
      ) : (
        <ul className="ca-bars">
          {entries.map(([key, v]) => (
            <li key={key}>
              <span title={labels[key] || key}>{labels[key] || sentence(key)}</span>
              <span className="ca-bar">
                <i style={{ width: `${(v / max) * 100}%` }} />
              </span>
              <b>{v}</b>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function sentence(key) {
  const words = key.replace(/_/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

// Shared VisionX pieces: stat tiles, charts (hover tooltips + table view), status badges, object table, ask box.
import { AlertTriangle, CheckCircle2, HelpCircle, MessageSquare, Send, Table2, XCircle } from 'lucide-react'
import { useState } from 'react'
import { ask, colorFor, nice, pct } from '../../lib/visionx'

export function Stat({ icon: Icon, label, value, sub, tone }) {
  return (
    <div className={`vx-stat ${tone || ''}`}>
      <span className="vx-stat-ic">
        <Icon size={18} />
      </span>
      <div>
        <b>{value}</b>
        <span>{label}</span>
        {sub && <small>{sub}</small>}
      </div>
    </div>
  )
}

const STATUS = {
  VERIFIED: { icon: CheckCircle2, text: 'Verified', cls: 'ok' },
  NOT_VERIFIED: { icon: XCircle, text: 'Not verified', cls: 'bad' },
  NEEDS_REVIEW: { icon: AlertTriangle, text: 'Needs review', cls: 'warn' },
}
export function StatusBadge({ status, big }) {
  const s = STATUS[status] || { icon: HelpCircle, text: status, cls: '' }
  return (
    <span className={`vx-status ${s.cls}${big ? ' big' : ''}`}>
      <s.icon size={big ? 20 : 14} /> {s.text}
    </span>
  )
}

/** Horizontal bars: one per category, direct value labels, colour = the label's colour on the boxes. */
export function CategoryBars({ data, empty = 'No objects yet.' }) {
  const [table, setTable] = useState(false)
  const rows = Object.entries(data || {}).sort((a, b) => b[1] - a[1])
  const max = Math.max(1, ...rows.map(([, n]) => n))
  if (!rows.length) return <p className="vx-empty">{empty}</p>
  return (
    <div className="vx-chart">
      <button className="vx-link" onClick={() => setTable(!table)}>
        <Table2 size={13} /> {table ? 'Show chart' : 'Show table'}
      </button>
      {table ? (
        <table className="vx-table">
          <thead>
            <tr>
              <th>Object</th>
              <th>Count</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([l, n]) => (
              <tr key={l}>
                <td>{nice(l)}</td>
                <td>{n}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <ul className="vx-bars" aria-label="Objects by category">
          {rows.map(([l, n]) => (
            <li key={l} title={`${nice(l)}: ${n}`}>
              <span className="vx-bar-name">{nice(l)}</span>
              <span className="vx-bar-track">
                <span className="vx-bar-fill" style={{ width: `${(n / max) * 100}%`, background: colorFor(l) }} />
              </span>
              <b>{n}</b>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Objects per day: one series, vertical bars, hover shows the day's numbers. */
/** Every day of the period (UTC, as the server groups them), with zeros for days without results. */
export function fillDays(days, period, today = new Date()) {
  const byDate = Object.fromEntries((days || []).map((d) => [d.date, d]))
  const out = []
  for (let i = period - 1; i >= 0; i--) {
    const date = new Date(today.getTime() - i * 86400000).toISOString().slice(0, 10)
    out.push(byDate[date] || { date, results: 0, objects: 0, checks: 0 })
  }
  return out
}

export function DayChart({ days: given, period = 7 }) {
  const [hover, setHover] = useState(null)
  const [table, setTable] = useState(false)
  if (!given?.length) return <p className="vx-empty">No activity in this period.</p>
  const days = fillDays(given, period)
  const max = Math.max(1, ...days.map((d) => d.objects))
  const W = 600
  const H = 160
  const gap = 2
  const step = W / days.length
  const bw = Math.min(40, Math.max(3, step - gap))
  return (
    <div className="vx-chart">
      <button className="vx-link" onClick={() => setTable(!table)}>
        <Table2 size={13} /> {table ? 'Show chart' : 'Show table'}
      </button>
      {table ? (
        <table className="vx-table">
          <thead>
            <tr>
              <th>Day</th>
              <th>Results</th>
              <th>Objects</th>
              <th>Checks</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.date}>
                <td>{d.date}</td>
                <td>{d.results}</td>
                <td>{d.objects}</td>
                <td>{d.checks}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="vx-days">
          <svg viewBox={`0 0 ${W} ${H + 18}`} role="img" aria-label="Objects detected per day">
            <line x1="0" x2={W} y1={H} y2={H} className="vx-axis" />
            {days.map((d, i) => {
              const h = Math.max(2, (d.objects / max) * (H - 10))
              const x = i * step + (step - bw) / 2
              return (
                <g key={d.date} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                  <rect x={i * step} y={0} width={step} height={H} fill="transparent" />
                  <rect
                    x={x}
                    y={H - h}
                    width={bw}
                    height={h}
                    rx={Math.min(4, bw / 2)}
                    className={`vx-day-bar${hover === i ? ' on' : ''}`}
                  />
                  {(days.length <= 10 || i % Math.ceil(days.length / 6) === 0 || i === days.length - 1) && (
                    <text x={x + bw / 2} y={H + 14} textAnchor="middle" className="vx-tick">
                      {d.date.slice(5)}
                    </text>
                  )}
                </g>
              )
            })}
          </svg>
          {hover != null && (
            <div
              className="vx-tip"
              style={{ left: `${Math.min(90, Math.max(10, ((hover + 0.5) / days.length) * 100))}%` }}
            >
              <b>{days[hover].date}</b>
              <span>{days[hover].objects} objects</span>
              <span>{days[hover].results} results</span>
              <span>{days[hover].checks} checks</span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** Every detection with its position: X, Y, width, height in pixels of the source. */
export function ObjectsTable({ objects, W, H }) {
  if (!objects.length) return <p className="vx-empty">No objects above the confidence limit.</p>
  return (
    <div className="vx-scroll">
      <table className="vx-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Object</th>
            <th>Confidence</th>
            <th>X</th>
            <th>Y</th>
            <th>W</th>
            <th>H</th>
          </tr>
        </thead>
        <tbody>
          {objects.map((o, i) => (
            <tr key={i}>
              <td>{o.id != null ? `#${o.id}` : i + 1}</td>
              <td>
                <i className="vx-dot" style={{ background: colorFor(o.label) }} /> {nice(o.label)}
              </td>
              <td>
                <span className={`vx-conf ${o.score >= 0.75 ? 'hi' : o.score >= 0.5 ? 'mid' : 'lo'}`}>
                  {pct(o.score)}
                </span>
              </td>
              <td>{Math.round(o.box.x * W)}</td>
              <td>{Math.round(o.box.y * H)}</td>
              <td>{Math.round(o.box.w * W)}</td>
              <td>{Math.round(o.box.h * H)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const QUESTIONS = [
  'What objects are visible?',
  'How many objects?',
  'Which has the highest confidence?',
  'Is anything moving?',
]

export function AskBox({ objects, expected }) {
  const [q, setQ] = useState('')
  const [a, setA] = useState(null)
  const go = (text) => {
    const question = (text ?? q).trim()
    if (!question) return
    setA({ q: question, a: ask(question, objects, expected) })
    setQ('')
  }
  return (
    <div className="vx-ask">
      <div className="vx-chips">
        {QUESTIONS.map((x) => (
          <button key={x} onClick={() => go(x)}>
            {x}
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          go()
        }}
      >
        <MessageSquare size={15} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about what is detected…" />
        <button type="submit" aria-label="Ask">
          <Send size={14} />
        </button>
      </form>
      {a && (
        <p className="vx-answer">
          <b>{a.q}</b> {a.a}
        </p>
      )}
    </div>
  )
}

export function Panel({ title, icon: Icon, actions, children, className = '' }) {
  return (
    <section className={`vx-panel ${className}`}>
      <header>
        <h3>
          {Icon && <Icon size={16} />} {title}
        </h3>
        {actions}
      </header>
      {children}
    </section>
  )
}

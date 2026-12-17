import { useId, useMemo, useState } from 'react'

const W = 320
const H = 120
const PAD = { top: 10, right: 8, bottom: 20, left: 30 }

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

/**
 * Single-series area chart (one hue, so no legend: the title names the series).
 * 2px line, recessive grid, crosshair + tooltip on hover/focus, gaps for days without data,
 * and a table view for screen readers and anyone who prefers numbers.
 */
export function AreaChart({ title, points, format = (v) => String(v), max: fixedMax, emptyText = 'No data yet' }) {
  const id = useId().replace(/:/g, '')
  const [hover, setHover] = useState(null)
  const values = points.map((p) => p.value).filter((v) => v != null)
  const max = fixedMax ?? Math.max(1, ...values)
  const iw = W - PAD.left - PAD.right
  const ih = H - PAD.top - PAD.bottom
  const x = (i) => PAD.left + (points.length > 1 ? (i / (points.length - 1)) * iw : iw / 2)
  const y = (v) => PAD.top + ih - (v / max) * ih

  // split into runs of consecutive non-null values (a missing day is a gap, not a zero)
  const runs = useMemo(() => {
    const out = []
    let cur = []
    points.forEach((p, i) => {
      if (p.value == null) {
        if (cur.length) out.push(cur)
        cur = []
      } else cur.push(i)
    })
    if (cur.length) out.push(cur)
    return out
  }, [points])

  const line = (run) =>
    run.map((i, k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)},${y(points[i].value).toFixed(1)}`).join('')
  const area = (run) =>
    `${line(run)}L${x(run[run.length - 1]).toFixed(1)},${PAD.top + ih}L${x(run[0]).toFixed(1)},${PAD.top + ih}Z`
  const ticks = [0, max / 2, max]
  // a long plain number ("1,829.5") does not fit beside the axis: write it as 1.8K
  const axis = (v) => {
    const text = format(v)
    return text.length > 5 && /^[\d,.]+$/.test(text) ? compact.format(v) : text
  }
  const last = [...points].reverse().find((p) => p.value != null)

  function onMove(e) {
    const rect = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - rect.left) / rect.width) * W
    const i = Math.round(((px - PAD.left) / iw) * (points.length - 1))
    setHover(Math.max(0, Math.min(points.length - 1, i)))
  }

  return (
    <figure className="chart-card">
      <figcaption className="chart-head">
        <span>{title}</span>
        <b>{last ? format(last.value) : '—'}</b>
      </figcaption>
      {values.length === 0 ? (
        <div className="chart-empty">{emptyText}</div>
      ) : (
        <div className="chart-wrap">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label={`${title}: latest ${last ? format(last.value) : 'no data'}`}
            onMouseMove={onMove}
            onMouseLeave={() => setHover(null)}
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') setHover((h) => Math.min(points.length - 1, (h ?? -1) + 1))
              if (e.key === 'ArrowLeft') setHover((h) => Math.max(0, (h ?? points.length) - 1))
            }}
            onBlur={() => setHover(null)}
          >
            <defs>
              <linearGradient id={`${id}-fill`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="var(--accent)" stopOpacity="0.32" />
                <stop offset="1" stopColor="var(--accent)" stopOpacity="0.02" />
              </linearGradient>
            </defs>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} className="chart-grid" />
                <text x={PAD.left - 6} y={y(t) + 3} className="chart-axis" textAnchor="end">
                  {axis(Math.round(t * 10) / 10)}
                </text>
              </g>
            ))}
            {runs.map((run) => (
              <g key={run[0]}>
                <path d={area(run)} fill={`url(#${id}-fill)`} />
                <path d={line(run)} className="chart-line" />
              </g>
            ))}
            {[0, Math.floor((points.length - 1) / 2), points.length - 1].map((i) => (
              <text
                key={i}
                x={x(i)}
                y={H - 5}
                className="chart-axis"
                textAnchor={i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'}
              >
                {points[i]?.label}
              </text>
            ))}
            {hover != null && (
              <g>
                <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + ih} className="chart-crosshair" />
                {points[hover].value != null && (
                  <circle cx={x(hover)} cy={y(points[hover].value)} r={4} className="chart-dot" />
                )}
              </g>
            )}
          </svg>
          {hover != null && (
            <div className="chart-tip" style={{ left: `${(x(hover) / W) * 100}%` }} role="status" aria-live="polite">
              <small>{points[hover].label}</small>
              <b>{points[hover].value == null ? 'no data' : format(points[hover].value)}</b>
            </div>
          )}
        </div>
      )}
      <details className="chart-table">
        <summary>Table</summary>
        <table>
          <tbody>
            {points.map((p) => (
              <tr key={p.label}>
                <th scope="row">{p.label}</th>
                <td>{p.value == null ? '—' : format(p.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  )
}

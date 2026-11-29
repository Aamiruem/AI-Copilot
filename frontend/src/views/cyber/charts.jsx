// Small dependency-free SVG charts for Cyber Command.

/** Donut with labelled segments and a centre value. */
export function Donut({ segments, size = 180, thickness = 18, center, sub }) {
  const total = segments.reduce((a, s) => a + s.value, 0)
  const r = (size - thickness) / 2
  const c = 2 * Math.PI * r
  let offset = 0
  return (
    <div className="donut-wrap" style={{ position: 'relative' }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${center} ${sub || ''}`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(120,150,210,.12)" strokeWidth={thickness} />
        {total > 0 &&
          segments
            .filter((s) => s.value > 0)
            .map((s) => {
              const len = (s.value / total) * c
              const el = (
                <circle
                  key={s.label}
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={thickness}
                  strokeDasharray={`${Math.max(0, len - 2)} ${c}`}
                  strokeDashoffset={-offset}
                  transform={`rotate(-90 ${size / 2} ${size / 2})`}
                >
                  <title>{`${s.label}: ${s.value}`}</title>
                </circle>
              )
              offset += len
              return el
            })}
      </svg>
      <div className="center">
        <b>{center}</b>
        {sub && <small className="cy-dim">{sub}</small>}
      </div>
    </div>
  )
}

/** Smoothed area chart with y grid; points = [{label, value}]. */
export function AreaTrend({ points, color = '#4f8cff', height = 200, series2 }) {
  const W = 640
  const H = height
  const pad = { l: 30, r: 8, t: 10, b: 24 }
  const vals = points.map((p) => p.value).concat(series2 ? series2.map((p) => p.value) : [])
  const max = Math.max(4, ...vals)
  const nice = Math.ceil(max / 4) * 4
  const x = (i) => pad.l + (i * (W - pad.l - pad.r)) / Math.max(1, points.length - 1)
  const y = (v) => pad.t + (1 - v / nice) * (H - pad.t - pad.b)
  const path = (pts) => {
    if (!pts.length) return ''
    let d = `M${x(0)},${y(pts[0].value)}`
    for (let i = 1; i < pts.length; i++) {
      const cx = (x(i - 1) + x(i)) / 2
      d += ` C${cx},${y(pts[i - 1].value)} ${cx},${y(pts[i].value)} ${x(i)},${y(pts[i].value)}`
    }
    return d
  }
  const line = path(points)
  const labelEvery = Math.ceil(points.length / 8)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" role="img" aria-label="Trend">
      <defs>
        <linearGradient id="cy-area" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity=".55" />
          <stop offset="100%" stopColor={color} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      {[0, 1, 2, 3, 4].map((k) => (
        <g key={k}>
          <line
            x1={pad.l}
            x2={W - pad.r}
            y1={y((nice * k) / 4)}
            y2={y((nice * k) / 4)}
            stroke="rgba(120,150,210,.14)"
            strokeDasharray="3 4"
          />
          <text x={pad.l - 6} y={y((nice * k) / 4) + 4} textAnchor="end" fontSize="10" fill="#7f8fae">
            {(nice * k) / 4}
          </text>
        </g>
      ))}
      <path d={`${line} L${x(points.length - 1)},${y(0)} L${x(0)},${y(0)} Z`} fill="url(#cy-area)" />
      <path d={line} fill="none" stroke={color} strokeWidth="2" />
      {series2 && <path d={path(series2)} fill="none" stroke="#f43f5e" strokeWidth="1.6" strokeDasharray="4 4" />}
      {points.map((p, i) =>
        i % labelEvery === 0 || i === points.length - 1 ? (
          <text key={p.label} x={x(i)} y={H - 6} textAnchor="middle" fontSize="10" fill="#7f8fae">
            {p.label}
          </text>
        ) : null,
      )}
    </svg>
  )
}

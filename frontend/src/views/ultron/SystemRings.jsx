// Live CPU / memory / disk rings of the server (/api/control/health), shared by the ULTRON views.
import './automation-hub.css'

/** CPU, memory and disk of the server as three rings, measured by /api/control/health. */
export function SystemRings({ health }) {
  const r = health?.resources
  if (!health) return <div className="ua-skel ua-rings-skel" />
  if (!r?.available) return <p className="ua-empty">{r?.reason || 'Server metrics are not available here.'}</p>
  const up = health.uptime_seconds || 0
  return (
    <>
      <div className="ua-rings">
        <Ring label="CPU" value={r.cpu_percent} />
        <Ring label="RAM" value={r.memory_percent} />
        <Ring label="Disk" value={r.disk_percent} />
      </div>
      <p className="ua-uptime">
        Up {Math.floor(up / 3600)} h {Math.floor((up % 3600) / 60)} min
        {health.database?.ok ? ` · database ${health.database.latency_ms} ms` : ' · database error'}
      </p>
    </>
  )
}

export function ringWord(v) {
  return v >= 90 ? 'High' : v >= 75 ? 'Busy' : 'Good'
}

function Ring({ label, value }) {
  const v = Math.max(0, Math.min(100, Number(value) || 0))
  const C = 2 * Math.PI * 34
  const tone = v >= 90 ? 'bad' : v >= 75 ? 'warn' : 'ok'
  return (
    <div
      className={`ua-ring-g ${tone}`}
      role="meter"
      aria-label={label}
      aria-valuenow={v}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <svg viewBox="0 0 80 80">
        <circle cx="40" cy="40" r="34" className="track" />
        <circle cx="40" cy="40" r="34" className="val" strokeDasharray={`${(v / 100) * C} ${C}`} />
      </svg>
      <span>
        <small>{label}</small>
        <b>{Math.round(v)}%</b>
        <em>{ringWord(v)}</em>
      </span>
    </div>
  )
}

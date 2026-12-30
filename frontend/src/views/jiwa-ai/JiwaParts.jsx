// Parts shared by the JIWA page and the Jiwa (PC control) page.
import { Activity, Cpu, HardDrive, MemoryStick } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { bridgeGet } from '../../lib/pcSource'

const uptime = (s) => {
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  return d ? `${d} d ${h} h` : `${h} h ${Math.floor((s % 3600) / 60)} m`
}

export function Chip({ tone, children }) {
  return <span className={`jx-chip t-${tone}`}>{children}</span>
}

/** The animated core: idle glow, listening ripple, thinking spin, speaking pulse. */
export function Core({ state }) {
  return (
    <div className={`jx-core is-${state}`} aria-label={`JIWA is ${state}`} role="img">
      <span className="jx-ring r1" />
      <span className="jx-ring r2" />
      <span className="jx-ring r3" />
      <span className="jx-heart" />
    </div>
  )
}

export function Panel({ icon: Icon, title, action, children, className = '' }) {
  return (
    <section className={`jx-panel ${className}`}>
      <div className="jx-panel-head">
        <h2>
          <Icon size={16} aria-hidden="true" /> {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  )
}

function Meter({ icon: Icon, label, value, detail }) {
  const v = Math.max(0, Math.min(100, Number(value) || 0))
  return (
    <div className="jx-meter">
      <div>
        <span>
          <Icon size={14} aria-hidden="true" /> {label}
        </span>
        <b>{value == null ? '—' : `${Math.round(v)}%`}</b>
      </div>
      <i className={v > 85 ? 'hot' : v > 65 ? 'warm' : ''} style={{ '--v': `${v}%` }} />
      {detail && <small>{detail}</small>}
    </div>
  )
}

const HERE = 'This PC'
/** The bridge's reading of this PC, in the shape /api/jiwa/pulse has. */
const fromBridge = (l) => ({
  where: HERE,
  cpu: l.cpu.percent,
  cores: l.cpu.per_core.length,
  memory: l.mem,
  disk: l.system_disk,
  processes: l.processes,
  uptime_s: l.uptime_h * 3600,
})
/** `here`: the page is open on the PC it controls, so its own readings are shown, not the cloud server's. */
export function PulsePanel({ here }) {
  const [p, setP] = useState(null)
  useEffect(() => {
    let alive = true
    let busy = false
    const load = async () => {
      if (document.hidden || busy) return
      busy = true
      try {
        let x = await api('/api/jiwa/pulse')
        if (here && x.where !== HERE)
          x = await bridgeGet('/bridge/pc/live', 6000)
            .then(fromBridge)
            .catch(() => x)
        if (alive) setP(x)
      } catch {
        /* keep the last reading */
      } finally {
        busy = false
      }
    }
    void load()
    const id = setInterval(load, 6000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [here])
  return (
    <Panel
      icon={Activity}
      title={p ? (p.where === HERE ? 'This PC right now' : 'Autopilot’s server') : 'System monitor'}
    >
      <Meter icon={Cpu} label="Processor" value={p?.cpu} detail={p && `${p.cores} threads`} />
      <Meter
        icon={MemoryStick}
        label="Memory"
        value={p?.memory.percent}
        detail={p && `${p.memory.used_gb} of ${p.memory.total_gb} GB`}
      />
      <Meter
        icon={HardDrive}
        label="Storage"
        value={p?.disk?.percent}
        detail={p?.disk && `${p.disk.free_gb} GB free`}
      />
      {p && (
        <p className="jx-muted">
          {p.processes} processes · up {uptime(p.uptime_s)}
        </p>
      )}
    </Panel>
  )
}

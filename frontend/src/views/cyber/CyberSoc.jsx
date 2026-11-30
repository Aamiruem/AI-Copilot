// Security Operations Center: live host telemetry (psutil), sign-in activity, alerts and the security timeline.
import { Activity, Cpu, EthernetPort, HardDrive, KeyRound, Network, Pause, Play, Radio, Siren } from 'lucide-react'
import { useState } from 'react'
import { Panel, CyberFrame, Ring, Sev, ago, bytes, useCyberData } from './shared'

export function CyberSoc({ go }) {
  const [paused, setPaused] = useState(false)
  const { data: m, error } = useCyberData(paused ? null : '/api/cyber/monitor', { interval: 3000, events: false })
  const { data: events } = useCyberData('/api/cyber/events?limit=80')
  const { data: ifs } = useCyberData(m?.can_see_host ? '/api/cyber/monitor/interfaces' : null, { events: false })
  const actions = (
    <button className="cy-btn sm" onClick={() => setPaused((p) => !p)}>
      {paused ? <Play size={13} /> : <Pause size={13} />} {paused ? 'Resume live' : 'Pause live'}
    </button>
  )
  return (
    <CyberFrame view="cyber-soc" go={go} title="Security Operations Center — live monitoring" actions={actions}>
      {error && <div className="cy-note warn">{error}</div>}
      {!m ? (
        <div className="cy-empty">Connecting to the monitor…</div>
      ) : (
        <>
          <div className="cy-grid four">
            <Panel title="Server health" icon={Cpu}>
              <div className="cy-row" style={{ justifyContent: 'space-around' }}>
                <div style={{ textAlign: 'center' }}>
                  <Ring value={m.health.cpu} color="#4f8cff" label="CPU" />
                  <small className="cy-dim">CPU</small>
                </div>
                <div style={{ textAlign: 'center' }}>
                  <Ring value={m.health.memory} color="#a78bfa" label="Memory" />
                  <small className="cy-dim">Memory</small>
                </div>
                <div style={{ textAlign: 'center' }}>
                  <Ring value={m.health.disk} color="#22e58b" label="Disk" />
                  <small className="cy-dim">Disk</small>
                </div>
              </div>
              <small className="cy-dim">
                {m.hostname} · {m.health.processes} processes · up since {new Date(m.health.boot_time).toLocaleString()}
              </small>
            </Panel>
            <Panel title="Network traffic" icon={Activity}>
              <div className="cy-stats">
                <div className="cy-stat">
                  <span className="cy-big" style={{ color: 'var(--cy-cyan)' }}>
                    {bytes(m.traffic.rx_bps)}/s
                  </span>
                  <small>inbound</small>
                </div>
                <div className="cy-stat">
                  <span className="cy-big" style={{ color: 'var(--cy-violet)' }}>
                    {bytes(m.traffic.tx_bps)}/s
                  </span>
                  <small>outbound</small>
                </div>
              </div>
              <TrafficChart history={m.history} />
            </Panel>
            <Panel title="Authentication (24 h)" icon={KeyRound}>
              <div className="cy-stats">
                <div className="cy-stat">
                  <span className="cy-big" style={{ color: 'var(--cy-green)' }}>
                    {m.auth.success_24h}
                  </span>
                  <small>successful</small>
                </div>
                <div className="cy-stat">
                  <span className="cy-big" style={{ color: m.auth.failed_24h ? 'var(--cy-red)' : undefined }}>
                    {m.auth.failed_24h}
                  </span>
                  <small>failed</small>
                </div>
              </div>
              <div className="cy-scroll" style={{ maxHeight: 120 }}>
                {m.auth.recent.slice(0, 8).map((a, i) => (
                  <div className="cy-small" key={i}>
                    <span className={a.event.endsWith('failed') ? 'sev critical' : 'sev info'}>
                      {a.event.split('.')[1]}
                    </span>{' '}
                    {a.actor} <span className="cy-dim">{ago(a.at)}</span>
                  </div>
                ))}
              </div>
            </Panel>
            <Panel title="Active alerts" icon={Siren} className={m.alerts.length ? 'glow' : ''}>
              {m.alerts.length === 0 ? (
                <div className="cy-empty">No live alerts.</div>
              ) : (
                <div className="cy-scroll" style={{ maxHeight: 190 }}>
                  {m.alerts.map((a, i) => (
                    <div className="cy-item" key={i}>
                      <Sev s={a.severity} />
                      <div className="grow">
                        <div className="t">{a.type}</div>
                        <div className="s">{a.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>
          {!m.can_see_host && (
            <div className="cy-note" style={{ marginTop: 12 }}>
              Server processes and connections are visible to administrators only on this deployment.
            </div>
          )}
          {m.can_see_host && (
            <div className="cy-grid two" style={{ marginTop: 14 }}>
              <Panel title={`Listening services (${m.listening.length})`} icon={EthernetPort}>
                <div className="cy-scroll cy-xscroll">
                  <table className="cy-table">
                    <thead>
                      <tr>
                        <th>Port</th>
                        <th>Address</th>
                        <th>Process</th>
                        <th>Exposure</th>
                      </tr>
                    </thead>
                    <tbody>
                      {m.listening.map((l, i) => (
                        <tr key={i}>
                          <td className="mono">{l.port}</td>
                          <td className="mono">{l.ip}</td>
                          <td>{l.process}</td>
                          <td>
                            {l.exposed ? (
                              <span className="sev medium">all interfaces</span>
                            ) : (
                              <span className="sev info">local</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!m.connections_visible && (
                    <div className="cy-empty">The OS did not allow reading sockets (run as admin).</div>
                  )}
                </div>
              </Panel>
              <Panel title={`Established connections (${m.established.length})`} icon={Network}>
                <div className="cy-scroll cy-xscroll">
                  <table className="cy-table">
                    <thead>
                      <tr>
                        <th>Remote</th>
                        <th>Local</th>
                        <th>Process</th>
                      </tr>
                    </thead>
                    <tbody>
                      {m.established.slice(0, 120).map((c, i) => (
                        <tr key={i}>
                          <td className="mono">{c.remote}</td>
                          <td className="mono">{c.local}</td>
                          <td>{c.process}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
              <Panel title="Top processes" icon={HardDrive}>
                <div className="cy-scroll">
                  <table className="cy-table">
                    <thead>
                      <tr>
                        <th>PID</th>
                        <th>Name</th>
                        <th>CPU %</th>
                        <th>Mem %</th>
                      </tr>
                    </thead>
                    <tbody>
                      {m.top_processes.map((p) => (
                        <tr key={p.pid}>
                          <td className="mono">{p.pid}</td>
                          <td>{p.name}</td>
                          <td className="mono">{p.cpu}</td>
                          <td className="mono">{p.mem}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
              <Panel title="Interfaces & neighbours (ARP cache)" icon={Radio}>
                <div className="cy-scroll">
                  {(ifs?.interfaces || []).map((n) => (
                    <div className="cy-item" key={n.name}>
                      <span className={`led-dot ${n.up ? '' : 'off'}`} />
                      <div className="grow">
                        <div className="t">{n.name}</div>
                        <div className="s mono">
                          {[...n.ipv4, ...n.ipv6.slice(0, 1)].join('  ')} {n.mac && `· ${n.mac}`}
                        </div>
                      </div>
                    </div>
                  ))}
                  {ifs && Object.keys(ifs.arp).length > 0 && (
                    <table className="cy-table" style={{ marginTop: 8 }}>
                      <thead>
                        <tr>
                          <th>IP</th>
                          <th>MAC</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(ifs.arp).map(([ip, mac]) => (
                          <tr key={ip}>
                            <td className="mono">{ip}</td>
                            <td className="mono">{mac}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </Panel>
            </div>
          )}
          <Panel
            title="Security event timeline"
            icon={Activity}
            className="glow-cyan"
            right={<span className="cy-small cy-dim">live via WebSocket</span>}
          >
            <div className="cy-scroll" style={{ maxHeight: 320 }}>
              {(events || []).length === 0 ? (
                <div className="cy-empty">No events yet.</div>
              ) : (
                events.map((e) => (
                  <div className="cy-item" key={e.id}>
                    <Sev s={e.level} />
                    <div className="grow">
                      <div className="t mono" style={{ fontSize: 12 }}>
                        {e.event}
                      </div>
                      <div className="s">{e.detail}</div>
                    </div>
                    <small className="cy-dim">{new Date(e.at).toLocaleString()}</small>
                  </div>
                ))
              )}
            </div>
          </Panel>
        </>
      )}
    </CyberFrame>
  )
}

function TrafficChart({ history }) {
  if (!history?.length || history.length < 2) return <div className="cy-empty cy-small">Collecting samples…</div>
  const W = 300
  const H = 70
  const max = Math.max(1024, ...history.map((h) => Math.max(h.rx, h.tx)))
  const line = (k) =>
    history
      .map(
        (h, i) =>
          `${i ? 'L' : 'M'}${((i * W) / (history.length - 1)).toFixed(1)},${(H - 4 - (h[k] / max) * (H - 8)).toFixed(1)}`,
      )
      .join(' ')
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" aria-label="Traffic history">
      <path d={line('rx')} fill="none" stroke="#4f8cff" strokeWidth="2" />
      <path d={line('tx')} fill="none" stroke="#a78bfa" strokeWidth="2" />
    </svg>
  )
}

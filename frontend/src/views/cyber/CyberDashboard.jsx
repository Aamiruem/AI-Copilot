// Cyber Command Center: live topology, incidents, posture, user activity, alerts, threat categories and health.
// Every number comes from /api/cyber/overview (recorded assessments, findings, the host monitor and the auth log).
import {
  Activity,
  AlertTriangle,
  Bug,
  Gauge,
  Network,
  Radar,
  ShieldAlert,
  Siren,
  UserCheck,
  Wifi,
  Zap,
} from 'lucide-react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import {
  AskBar,
  CyberFrame,
  Panel,
  Ring,
  SEV_COLOR,
  SEVS,
  SeverityBars,
  Sev,
  St,
  Topology,
  TrendLine,
  ago,
  bytes,
  useCyberData,
} from './shared'

export function CyberDashboard({ go }) {
  const { data: d, error } = useCyberData('/api/cyber/overview', { interval: 10000 })
  const emergency = async () => {
    try {
      const r = await api('/api/cyber/emergency-stop', { method: 'POST', json: {} })
      toast.ok(`Emergency stop: ${r.halted} assessment(s) halted.`)
    } catch (e) {
      toast.err(e)
    }
  }
  const actions = (
    <>
      <button className="cy-btn red sm" onClick={emergency} title="Stop all of your running assessments now">
        <Siren size={14} /> Emergency stop
      </button>
      <button className="hack-btn small" onClick={() => go('cyber-hack')}>
        <Zap size={15} /> HACK
      </button>
    </>
  )
  return (
    <CyberFrame view="cyber" go={go} title="Enterprise Security Command Center" actions={actions}>
      {error && <div className="cy-note warn">Could not load data: {error}</div>}
      <div className="cy-panel glow-cyan" style={{ marginBottom: 14 }}>
        <div className="cy-row" style={{ alignItems: 'stretch' }}>
          <button className="hack-btn" onClick={() => go('cyber-hack')} aria-label="Open the HACK execution center">
            <Zap size={22} /> HACK
          </button>
          <div style={{ flex: 1, minWidth: 260 }}>
            <AskBar go={go} />
          </div>
        </div>
      </div>
      {!d ? (
        <div className="cy-empty">Loading live security data…</div>
      ) : (
        <>
          <div className="cy-grid main">
            <Panel
              title="Live network topology"
              icon={Network}
              className="glow-cyan"
              right={
                <span className="cy-row cy-small cy-dim">
                  <span className="led-dot cy-pulse" /> Real-time · {d.topology.nodes.length - 1} node(s)
                </span>
              }
            >
              <Topology
                topology={d.topology}
                onNode={(n) => n.type !== 'platform' && go(n.type === 'target' ? 'cyber-targets' : 'cyber-reports')}
              />
              <div className="cy-row cy-small cy-dim" style={{ justifyContent: 'center', gap: 14 }}>
                {['critical', 'high', 'medium', 'low'].map((s) => (
                  <span key={s} className="cy-row" style={{ gap: 5 }}>
                    <i
                      style={{
                        width: 9,
                        height: 9,
                        borderRadius: 9,
                        background: SEV_COLOR[s],
                        display: 'inline-block',
                      }}
                    />
                    {s}
                  </span>
                ))}
                <span>· colour = worst open finding on the host</span>
              </div>
            </Panel>
            <div className="cy-col">
              <Panel
                title="Critical incidents"
                icon={ShieldAlert}
                className="glow"
                action="All"
                onAction={() => go('cyber-reports')}
              >
                {d.incidents.length === 0 ? (
                  <div className="cy-empty">No open critical or high findings.</div>
                ) : (
                  <div className="cy-list">
                    {d.incidents.map((f) => (
                      <div className="cy-item click" key={f.id} onClick={() => go('cyber-reports', f.assessment_id)}>
                        <span className={`cy-ico ${f.severity === 'critical' ? 'red' : 'orange'}`}>
                          <AlertTriangle size={15} />
                        </span>
                        <div className="grow">
                          <div className="t">{f.title}</div>
                          <div className="s">
                            {f.host} · {ago(f.created_at)}
                          </div>
                        </div>
                        <Sev s={f.severity} />
                      </div>
                    ))}
                  </div>
                )}
              </Panel>
              <Panel title="Security posture" icon={Gauge} className="glow">
                <div className="cy-row" style={{ alignItems: 'baseline' }}>
                  <span className="cy-dim">Overall:</span>
                  <span className="cy-big" style={{ color: posColor(d.posture) }}>
                    {d.posture == null ? '—' : `${d.posture}%`}
                  </span>
                  <span className="cy-dim cy-small">{d.posture == null ? 'run an assessment' : 'secure'}</span>
                </div>
                <TrendLine
                  points={d.posture_trend.map((p) => ({
                    label: new Date(p.day).toLocaleDateString([], { weekday: 'short' }),
                    value: p.score,
                  }))}
                />
              </Panel>
              <Panel title="User activity monitoring" icon={UserCheck} className="glow">
                <div className="cy-stats">
                  <div className="cy-stat">
                    <span className="cy-big" style={{ color: 'var(--cy-green)' }}>
                      {d.auth.success_24h}
                    </span>
                    <small>sign-ins (24 h)</small>
                  </div>
                  <div className="cy-stat">
                    <span className="cy-big" style={{ color: d.auth.failed_24h ? 'var(--cy-red)' : 'var(--cy-text)' }}>
                      {d.auth.failed_24h}
                    </span>
                    <small>failed sign-ins</small>
                  </div>
                  <div className="cy-stat">
                    <span className="cy-big">{d.running.length}</span>
                    <small>active scans</small>
                  </div>
                </div>
                <div className="cy-bar" style={{ marginTop: 10 }}>
                  <i
                    style={{
                      width: `${(100 * d.auth.success_24h) / Math.max(1, d.auth.success_24h + d.auth.failed_24h)}%`,
                    }}
                  />
                </div>
                <small className="cy-dim">Successful share of authentication attempts</small>
              </Panel>
            </div>
          </div>

          <div className="cy-grid four" style={{ marginTop: 14 }}>
            <Panel title="Alert overview" icon={Siren} action="Reports" onAction={() => go('cyber-reports')}>
              <div className="cy-stats">
                {['critical', 'high', 'medium'].map((s) => (
                  <div className="cy-stat" key={s}>
                    <span className="cy-big" style={{ color: SEV_COLOR[s] }}>
                      {d.counts[s]}
                    </span>
                    <small style={{ textTransform: 'capitalize' }}>{s}</small>
                  </div>
                ))}
              </div>
              <SeverityBars days={d.alerts_by_day} />
              <div className="cy-row cy-small cy-dim" style={{ justifyContent: 'space-between' }}>
                <span>Findings per day</span>
                <span>Open total {d.open_total}</span>
              </div>
            </Panel>
            <Panel title="Threat intelligence" icon={Radar} action="Intel" onAction={() => go('cyber-academy')}>
              {d.threat_categories.length === 0 ? (
                <div className="cy-empty">No threats recorded yet.</div>
              ) : (
                <div className="cy-list">
                  {d.threat_categories.map(([cat, n]) => (
                    <div key={cat} style={{ padding: '6px 0' }}>
                      <div className="cy-row" style={{ justifyContent: 'space-between' }}>
                        <span className="cy-small">
                          <Bug size={12} /> {cat || 'Other'}
                        </span>
                        <b className="mono cy-small">{n}</b>
                      </div>
                      <div className="cy-bar">
                        <i style={{ width: `${(100 * n) / d.threat_categories[0][1]}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
            <Panel title="Asset health" icon={Activity} action="SOC" onAction={() => go('cyber-soc')}>
              <HealthRow
                label="Targets authorized"
                sub={`${d.targets.approved}/${d.targets.total}`}
                value={d.targets.total ? (100 * d.targets.approved) / d.targets.total : null}
                color="#22d3ee"
              />
              <HealthRow
                label="Hosts low-risk"
                sub={`${d.assets.assessed_ok}/${d.assets.assessed} assessed`}
                value={d.assets.assessed ? (100 * d.assets.assessed_ok) / d.assets.assessed : null}
                color="#a78bfa"
              />
              <HealthRow
                label="Server resources free"
                sub={`CPU ${d.host.health.cpu}% · RAM ${d.host.health.memory}%`}
                value={100 - Math.max(d.host.health.cpu, d.host.health.memory)}
                color="#34d399"
              />
            </Panel>
            <Panel title="Live event timeline" icon={Wifi}>
              <div className="cy-scroll" style={{ maxHeight: 250 }}>
                {d.events.length === 0 ? (
                  <div className="cy-empty">No security events yet.</div>
                ) : (
                  d.events.map((e, i) => (
                    <div className="cy-item" key={i}>
                      <span
                        className={`led-dot ${e.level === 'critical' || e.level === 'high' ? 'bad' : e.level === 'medium' ? 'warn' : ''}`}
                      />
                      <div className="grow">
                        <div className="t mono" style={{ fontSize: 12 }}>
                          {e.event}
                        </div>
                        <div className="s">{e.detail}</div>
                      </div>
                      <small className="cy-dim">{ago(e.at)}</small>
                    </div>
                  ))
                )}
              </div>
            </Panel>
          </div>

          <div className="cy-grid three" style={{ marginTop: 14 }}>
            <Panel title="Active & recent scans" icon={Radar} action="HACK" onAction={() => go('cyber-hack')}>
              {d.recent.length === 0 ? (
                <div className="cy-empty">No assessments yet — press HACK to start one.</div>
              ) : (
                <div className="cy-list">
                  {d.recent.map((a) => (
                    <div className="cy-item click" key={a.id} onClick={() => go('cyber-hack', a.id)}>
                      <div className="grow">
                        <div className="t">{a.title}</div>
                        <div className="cy-bar" style={{ marginTop: 4 }}>
                          <i style={{ width: `${a.progress}%` }} />
                        </div>
                      </div>
                      <St s={a.status} />
                    </div>
                  ))}
                </div>
              )}
            </Panel>
            <Panel title="Host monitor alerts" icon={AlertTriangle} action="SOC" onAction={() => go('cyber-soc')}>
              <div className="cy-row cy-small cy-dim" style={{ marginBottom: 6 }}>
                <span>↓ {bytes(d.host.traffic.rx_bps)}/s</span>
                <span>↑ {bytes(d.host.traffic.tx_bps)}/s</span>
                <span>{d.host.listening} listening</span>
                <span>{d.host.established} connections</span>
              </div>
              {d.host.alerts.length === 0 ? (
                <div className="cy-empty">No host alerts right now.</div>
              ) : (
                d.host.alerts.map((a, i) => (
                  <div className="cy-item" key={i}>
                    <Sev s={a.severity} />
                    <div className="grow">
                      <div className="t">{a.type}</div>
                      <div className="s">{a.detail}</div>
                    </div>
                  </div>
                ))
              )}
            </Panel>
            <Panel title="Platform status" icon={Gauge} action="Tools" onAction={() => go('cyber-tools')}>
              <div className="cy-stats">
                <div className="cy-stat">
                  <span className="cy-big">
                    {d.tools.installed}/{d.tools.total}
                  </span>
                  <small>security tools installed</small>
                </div>
                <div className="cy-stat">
                  <span className="cy-big">{d.targets.pending}</span>
                  <small>targets awaiting verification</small>
                </div>
                <div className="cy-stat">
                  <span className="cy-big">{d.assets.discovered}</span>
                  <small>discovered assets</small>
                </div>
                <div className="cy-stat">
                  <span className="cy-big">{d.week_findings}</span>
                  <small>findings this week</small>
                </div>
              </div>
              <div className="cy-row" style={{ marginTop: 12 }}>
                {SEVS.map((s) => (
                  <span key={s} className="cy-row cy-small" style={{ gap: 4 }}>
                    <Sev s={s} /> {d.counts[s]}
                  </span>
                ))}
              </div>
            </Panel>
          </div>
        </>
      )}
    </CyberFrame>
  )
}

function HealthRow({ label, sub, value, color }) {
  return (
    <div className="cy-row" style={{ justifyContent: 'space-between', padding: '4px 0' }}>
      <div>
        <div style={{ fontWeight: 600 }}>{label}</div>
        <small className="cy-dim">{sub}</small>
      </div>
      <Ring value={value} color={color} label={label} />
    </div>
  )
}

const posColor = (p) => (p == null ? 'var(--cy-dim)' : p >= 80 ? '#34d399' : p >= 60 ? '#facc15' : '#f43f5e')

// Cyber Command overview: asset summary, discovery trends, threat detection & response, risk, systems & assets,
// the incident-response pipeline, domain/IP distribution, topology and the live timeline.
// Every number comes from /api/cyber/overview (recorded assessments, findings, devices, incidents, the host monitor).
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  Brain,
  Database,
  Globe,
  HardDrive,
  Laptop,
  LineChart,
  Network,
  Plus,
  RefreshCcw,
  Router,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Siren,
  TrendingUp,
  Users,
  Wifi,
  Zap,
} from 'lucide-react'
import { AreaTrend, Donut } from './charts'
import { AskBar, CyberFrame, Panel, SEV_COLOR, Sev, Topology, ago, useCyberData } from './shared'

const PIPE = [
  ['detect', 'Detect', Search],
  ['analyse', 'Analyse', Brain],
  ['contain', 'Contain', ShieldCheck],
  ['respond', 'Respond', Zap],
  ['recover', 'Recover', RefreshCcw],
]

export function CyberDashboard({ go }) {
  const { data: d, error } = useCyberData('/api/cyber/overview', { interval: 15000 })
  const actions = (
    <>
      <button className="cy-btn sm ghost" onClick={() => go('cyber-targets')}>
        <Plus size={14} /> Add scope asset
      </button>
      <button className="cy-btn sm ghost" onClick={() => go('cyber-devices')}>
        <Laptop size={14} /> Register device
      </button>
      <button className="hack-btn small" onClick={() => go('cyber-hack')}>
        <Zap size={15} /> HACK
      </button>
    </>
  )
  return (
    <CyberFrame view="cyber" go={go} title="Security overview — scope, assets and response" actions={actions}>
      {error && <div className="cy-note warn">Could not load data: {error}</div>}
      {!d ? <div className="cy-empty">Loading live security data…</div> : <Overview d={d} go={go} />}
    </CyberFrame>
  )
}

function Overview({ d, go }) {
  const a = d.asset_summary
  const segs = [
    { label: 'Internal', value: a.internal, color: '#4f8cff' },
    { label: 'External', value: a.external, color: '#93b4ff' },
    { label: 'Services', value: a.services, color: '#2f5fd0' },
  ]
  const trend = d.discovery_trend.map((p) => ({
    label: new Date(p.day).toLocaleDateString([], { month: 'short', day: 'numeric' }),
    value: p.assets,
  }))
  const trend2 = d.discovery_trend.map((p) => ({ label: p.day, value: p.findings }))
  const active = d.active_incidents
  const activeCount = Object.entries(d.incident_pipeline)
    .filter(([s]) => s !== 'closed')
    .reduce((x, [, n]) => x + n, 0)
  const riskColor = d.risk.score >= 60 ? '#f43f5e' : d.risk.score >= 25 ? '#fb923c' : '#22e58b'
  const recs = d.incidents.slice(0, 3)
  return (
    <>
      <div className="cy-panel glow-cyan" style={{ marginBottom: 14 }}>
        <AskBar go={go} />
      </div>

      <div className="cy-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
        <Panel
          title="Asset summary"
          icon={Database}
          right={
            <span className="pill-badge">
              {a.available}/{a.devices} devices online
            </span>
          }
        >
          <p className="cy-dim cy-small" style={{ margin: '-4px 0 0' }}>
            Overview of all assets in scope
          </p>
          <Donut segments={segs} center={a.total} sub="Total assets" />
          {[
            ['Internal', a.internal, 'cyber-network'],
            ['External (internet)', a.external, 'cyber-targets'],
            ['Vulnerable (high/critical)', a.vulnerable, 'cyber-vulns'],
            ['Services discovered', a.services, 'cyber-network'],
            ['Enrolled devices', a.devices, 'cyber-devices'],
          ].map(([label, n, view]) => (
            <button
              key={label}
              className="asset-row"
              style={{ width: '100%', cursor: 'pointer', color: 'inherit' }}
              onClick={() => go(view)}
            >
              <i style={label.startsWith('Vulnerable') ? { background: '#f43f5e' } : undefined} /> {label} <b>{n}</b>
            </button>
          ))}
          <div className="cy-row cy-small" style={{ marginTop: 12, justifyContent: 'space-between' }}>
            <span>
              <TrendingUp size={13} /> Findings this week
            </span>
            <span className="pill-badge">+{d.week_findings} in period</span>
          </div>
        </Panel>
        <div className="cy-col" style={{ gridColumn: 'span 2', minWidth: 0 }}>
          <Panel title="Asset discovery trends" icon={LineChart} right={<small className="cy-dim">last 30 days</small>}>
            <p className="cy-dim cy-small" style={{ margin: '-4px 0 6px' }}>
              Distinct assets observed per day{' '}
              <span style={{ color: 'var(--cy-red)' }}>· dashed: security findings</span>
            </p>
            <AreaTrend points={trend} series2={trend2} height={230} />
          </Panel>
          <div className="cy-grid two">
            <Distribution title="Domain distribution" icon={Globe} unit="domains" rows={d.top_domains} go={go} />
            <Distribution title="IP distribution" icon={Router} unit="IP addresses" rows={d.top_ips} go={go} />
          </div>
        </div>
      </div>

      <div className="cy-grid three" style={{ marginTop: 14 }}>
        <Panel
          title="Threat detection & response"
          icon={ShieldAlert}
          action="Incidents"
          onAction={() => go('cyber-incidents')}
        >
          <div className="cy-row" style={{ alignItems: 'center', gap: 16, flexWrap: 'nowrap' }}>
            <BigRing value={activeCount} label="Active incidents" color={activeCount ? '#f43f5e' : '#22e58b'} />
            <div style={{ flex: 1, minWidth: 0 }}>
              {active.length === 0 ? (
                <div className="cy-empty" style={{ padding: 6 }}>
                  No open incidents. Open one from any finding.
                </div>
              ) : (
                active.slice(0, 3).map((i) => (
                  <div className="cy-item click" key={i.id} onClick={() => go('cyber-incidents', i.id)}>
                    <span className={`cy-ico ${i.severity === 'critical' ? 'red' : 'orange'}`}>
                      <AlertTriangle size={14} />
                    </span>
                    <div className="grow">
                      <div className="t">{i.title}</div>
                      <span className={`stage-chip ${i.stage}`}>{i.stage}</span>
                    </div>
                    <small className="cy-dim">{ago(i.created_at)}</small>
                  </div>
                ))
              )}
            </div>
          </div>
        </Panel>
        <Panel title="Risk & vulnerability" icon={Siren} action="Vulnerabilities" onAction={() => go('cyber-vulns')}>
          <div className="cy-row" style={{ alignItems: 'center', gap: 18, flexWrap: 'nowrap' }}>
            <BigRing value={d.risk.score} label="Overall risk score" color={riskColor} max={100} />
            <div style={{ flex: 1 }}>
              {['critical', 'high', 'medium', 'low'].map((s) => (
                <div key={s} className="cy-row" style={{ justifyContent: 'space-between', padding: '5px 0' }}>
                  <span className="cy-row" style={{ gap: 8, textTransform: 'capitalize' }}>
                    <i
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: 9,
                        background: SEV_COLOR[s],
                        display: 'inline-block',
                      }}
                    />
                    {s}
                  </span>
                  <b className="mono">{d.risk[s]}</b>
                </div>
              ))}
            </div>
          </div>
        </Panel>
        <Panel title="Systems & assets" icon={Boxes} action="Devices" onAction={() => go('cyber-devices')}>
          {[
            [Laptop, 'Endpoints (enrolled)', `${d.systems.online}/${d.systems.devices} online`],
            [Server, 'Hosts in scope', d.systems.hosts],
            [Wifi, 'Network services', d.systems.services],
            [Network, 'Authorized targets', d.systems.targets],
            [Users, 'Platform accounts', d.systems.accounts],
          ].map(([Icon, label, v]) => (
            <div
              key={label}
              className="cy-row"
              style={{ justifyContent: 'space-between', padding: '7px 0', borderBottom: '1px solid var(--cy-line)' }}
            >
              <span className="cy-row" style={{ gap: 10 }}>
                <Icon size={18} style={{ color: 'var(--cy-sky)' }} /> {label}
              </span>
              <b className="mono">{v}</b>
            </div>
          ))}
        </Panel>
      </div>

      <div className="cy-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', marginTop: 14 }}>
        <Panel title="Incident response pipeline" icon={ShieldCheck} className="glow-cyan">
          <div className="cy-pipeline" style={{ padding: '10px 4px' }}>
            {PIPE.map(([id, label, Icon], i) => (
              <div key={id} className="cy-row" style={{ gap: 6 }}>
                <button
                  className={`pipe-step ${d.incident_pipeline[id] ? 'on' : ''}`}
                  onClick={() => go('cyber-incidents')}
                >
                  <span className="ic">
                    <Icon size={20} />
                    {d.incident_pipeline[id] > 0 && <em>{d.incident_pipeline[id]}</em>}
                  </span>
                  {label}
                </button>
                {i < PIPE.length - 1 && <ArrowRight size={18} className="pipe-arrow" />}
              </div>
            ))}
          </div>
          <small className="cy-dim">
            Open incidents per stage (NIST SP 800-61). {d.incident_pipeline.closed} closed in total.
          </small>
        </Panel>
        <Panel title="Recommended next actions" icon={Brain}>
          {recs.length === 0 ? (
            <div className="cy-empty">No open critical/high findings — keep assessing your scope.</div>
          ) : (
            recs.map((f) => (
              <div
                className="cy-item click"
                key={f.id}
                onClick={() => go('cyber-reports', f.assessment_id)}
                style={{ alignItems: 'flex-start' }}
              >
                <Sev s={f.severity} />
                <div className="grow">
                  <div className="t">{f.title}</div>
                  <div className="s">{f.remediation || 'Review the evidence and remediate.'}</div>
                </div>
              </div>
            ))
          )}
        </Panel>
      </div>

      <div className="cy-grid wide" style={{ marginTop: 14 }}>
        <Panel title="Topology preview" icon={Network} action="Network map" onAction={() => go('cyber-network')}>
          <Topology topology={d.topology} onNode={() => go('cyber-network')} />
        </Panel>
        <Panel title="Live event timeline" icon={HardDrive}>
          <div className="cy-scroll" style={{ maxHeight: 420 }}>
            {d.events.length === 0 ? (
              <div className="cy-empty">No security events yet.</div>
            ) : (
              d.events.map((e, i) => (
                <div className="cy-item" key={i}>
                  <span
                    className={`led-dot ${['critical', 'high'].includes(e.level) ? 'bad' : e.level === 'medium' ? 'warn' : ''}`}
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
    </>
  )
}

function BigRing({ value, label, color, max }) {
  const pct = max ? (100 * value) / max : value ? 100 : 0
  return (
    <div style={{ position: 'relative', width: 120, height: 120, flex: 'none' }}>
      <svg width="120" height="120" viewBox="0 0 120 120" aria-hidden="true">
        <circle cx="60" cy="60" r="50" fill="none" stroke="rgba(120,150,210,.14)" strokeWidth="9" />
        <circle
          cx="60"
          cy="60"
          r="50"
          fill="none"
          stroke={color}
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={`${(pct / 100) * 314} 314`}
          transform="rotate(-90 60 60)"
          style={{ filter: `drop-shadow(0 0 6px ${color})` }}
        />
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>
        <div>
          <b style={{ fontSize: 30, display: 'block', lineHeight: 1 }}>{value}</b>
          <small
            className="cy-dim"
            style={{ fontSize: 10, display: 'block', maxWidth: 76, lineHeight: 1.2, margin: '3px auto 0' }}
          >
            {label}
          </small>
        </div>
      </div>
    </div>
  )
}

function Distribution({ title, icon: Icon, unit, rows, go }) {
  const max = Math.max(1, ...rows.map((r) => r.count))
  return (
    <Panel
      title={title}
      icon={Icon}
      right={
        <span className="pill-badge">
          {rows.length} {unit}
        </span>
      }
    >
      <small className="cy-dim">Top {unit} by open findings</small>
      {rows.length === 0 ? (
        <div className="cy-empty">No findings on {unit} yet.</div>
      ) : (
        rows.map((r) => (
          <div className="dist-row" key={r.host} onClick={() => go('cyber-vulns')} style={{ cursor: 'pointer' }}>
            <div className="cy-row">
              <span className="mono">{r.host}</span>
              <b>{r.count}</b>
            </div>
            <div className="cy-bar">
              <i style={{ width: `${(100 * r.count) / max}%` }} />
            </div>
          </div>
        ))
      )}
    </Panel>
  )
}

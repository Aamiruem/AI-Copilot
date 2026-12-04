// Critical Alerts wall: one red-alert view of everything that needs a defender's attention right now.
// Every number comes from the live monitor (/api/cyber/monitor), open findings (/api/cyber/overview) and incidents
// (/api/cyber/incidents). Nothing is simulated: an empty wall means nothing was detected.
import {
  AlertTriangle,
  Bug,
  Cpu,
  KeyRound,
  Network,
  Pause,
  Play,
  ShieldAlert,
  Siren,
  X,
  ExternalLink,
  FolderPlus,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { CyberFrame, ago, useCyberData } from './shared'
import './alerts.css'

const SEVERITIES = ['critical', 'high', 'medium', 'low']
const RANK = { critical: 0, high: 1, medium: 2, low: 3, info: 4 }

// The four alert families on the right of the wall. Each is a real detector in app/cyber/monitor.py.
export const FAMILIES = [
  {
    id: 'system',
    label: 'System failure',
    icon: Cpu,
    tone: 'red',
    match: (a) => a.type === 'Resource',
    playbook: 'generic',
  },
  {
    id: 'malware',
    label: 'Malware alert',
    icon: Bug,
    tone: 'red',
    match: (a) => /temp|download|malware/i.test(`${a.type} ${a.category || ''}`),
    playbook: 'malware',
  },
  {
    id: 'network',
    label: 'Network threat',
    icon: Network,
    tone: 'amber',
    match: (a) => /listener|connection|port|exposure|network/i.test(`${a.type} ${a.category || ''}`),
    playbook: 'exposure',
  },
  {
    id: 'breach',
    label: 'Breach attempt',
    icon: KeyRound,
    tone: 'teal',
    match: (a) => /sign-in|brute|auth|credential/i.test(`${a.type} ${a.category || ''}`),
    playbook: 'brute_force',
  },
]

/** Live monitor alerts and open critical/high findings as one list, worst first. */
export function mergeAlerts(monitor, overview) {
  const live = (monitor?.alerts || []).map((a, i) => ({
    key: `live-${i}-${a.type}`,
    source: 'live',
    severity: a.severity || 'medium',
    type: a.type,
    detail: a.detail,
    at: monitor.at || null,
  }))
  const found = (overview?.incidents || []).map((f) => ({
    key: `f-${f.id}`,
    source: 'finding',
    id: f.id,
    severity: f.severity,
    type: f.title,
    detail: `${f.host}${f.description ? ` — ${f.description}` : ''}`,
    category: f.category || f.check,
    at: f.created_at,
  }))
  return [...live, ...found].sort((a, b) => (RANK[a.severity] ?? 5) - (RANK[b.severity] ?? 5))
}

export function CyberAlerts({ go }) {
  const [paused, setPaused] = useState(false)
  const [family, setFamily] = useState('')
  const [open, setOpen] = useState(null)
  const { data: monitor, error } = useCyberData(paused ? null : '/api/cyber/monitor', { interval: 5000, events: false })
  const { data: overview } = useCyberData('/api/cyber/overview', { interval: 20000 })
  const { data: incidents, reload } = useCyberData('/api/cyber/incidents')

  const alerts = useMemo(() => mergeAlerts(monitor, overview), [monitor, overview])
  const shown = family ? alerts.filter(FAMILIES.find((f) => f.id === family).match) : alerts
  const active = (incidents?.items || []).filter((i) => i.stage !== 'closed')
  const severe = alerts.filter((a) => a.severity === 'critical' || a.severity === 'high').length
  const level = severe ? 'critical' : alerts.length ? 'elevated' : 'clear'

  const actions = (
    <button className="cy-btn sm" onClick={() => setPaused((p) => !p)}>
      {paused ? <Play size={13} /> : <Pause size={13} />} {paused ? 'Resume live' : 'Pause live'}
    </button>
  )
  return (
    <CyberFrame view="cyber-alerts" go={go} title="Critical alerts — live threat wall" actions={actions}>
      <div className={`aw aw-${level}`}>
        <div className="aw-banner" role="status">
          <span className="aw-hatch" aria-hidden />
          <AlertTriangle size={26} />
          <b>{level === 'clear' ? 'ALL CLEAR' : 'CRITICAL ALERTS'}</b>
          <span className="aw-banner-sub">
            {!monitor && !error
              ? 'Connecting to the live monitor…'
              : level === 'clear'
                ? 'No live alerts and no open critical or high findings.'
                : `${alerts.length} alert${alerts.length === 1 ? '' : 's'} · ${severe} severe`}
          </span>
          <span className="aw-live">
            <i className={paused ? 'off' : ''} /> {paused ? 'paused' : 'live'}
          </span>
        </div>
        {error && <div className="cy-note warn">{error}</div>}

        <div className="aw-grid">
          {/* left: counters and the incident queue */}
          <section className="aw-col">
            <h3 className="aw-h">Incidents</h3>
            <button className="aw-count" onClick={() => go('cyber-incidents')} title="Open the incident board">
              <AlertTriangle size={40} />
              <span>
                <b>{active.length}</b>
                <small>active incidents</small>
              </span>
            </button>
            <button className="aw-count" onClick={() => setFamily('')} title="Show every alert">
              <ShieldAlert size={40} />
              <span>
                <b>{severe}</b>
                <small>severe alerts</small>
              </span>
            </button>
            <div className="aw-panel aw-scroll">
              {active.length === 0 ? (
                <div className="aw-empty">No open incidents.</div>
              ) : (
                <table className="aw-table">
                  <tbody>
                    {active.slice(0, 12).map((i) => (
                      <tr key={i.id} onClick={() => go('cyber-incidents')} className="aw-click">
                        <td>
                          <span className={`aw-sev ${i.severity}`}>{i.severity}</span>
                        </td>
                        <td className="aw-title">{i.title}</td>
                        <td className="aw-dim">{i.stage}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>

          {/* centre: the week's detections and the alert list */}
          <section className="aw-col">
            <h3 className="aw-h blue">Threats detected · 7 days</h3>
            <Heat days={overview?.alerts_by_day || []} />
            <h3 className="aw-h">
              Alerts list
              {family && (
                <button className="aw-chip" onClick={() => setFamily('')}>
                  {FAMILIES.find((f) => f.id === family).label} <X size={12} />
                </button>
              )}
            </h3>
            <div className="aw-panel aw-scroll tall" aria-label="Alerts">
              {shown.length === 0 ? (
                <div className="aw-empty">{family ? 'Nothing in this category.' : 'No alerts right now.'}</div>
              ) : (
                shown.map((a) => (
                  <button key={a.key} className="aw-alert" onClick={() => setOpen(a)}>
                    <AlertTriangle size={18} className={`aw-ico ${a.severity}`} />
                    <span className="grow">
                      <b>{a.type}</b>
                      <small>{a.detail}</small>
                    </span>
                    <span className={`aw-sev ${a.severity}`}>{a.severity}</span>
                  </button>
                ))
              )}
            </div>
          </section>

          {/* right: alert families and the active threats */}
          <section className="aw-col">
            <div className="aw-families">
              {FAMILIES.map((f) => {
                const n = alerts.filter(f.match).length
                return (
                  <button
                    key={f.id}
                    className={`aw-family ${f.tone} ${n ? 'hot' : ''} ${family === f.id ? 'on' : ''}`}
                    aria-pressed={family === f.id}
                    onClick={() => setFamily(family === f.id ? '' : f.id)}
                  >
                    <f.icon size={22} />
                    <span className="grow">{f.label}</span>
                    <b>{n}</b>
                  </button>
                )
              })}
            </div>
            <h3 className="aw-h">Active threats</h3>
            <div className="aw-panel aw-scroll">
              {(overview?.incidents || []).length === 0 ? (
                <div className="aw-empty">No open critical or high findings.</div>
              ) : (
                overview.incidents.map((f) => (
                  <button key={f.id} className="aw-alert" onClick={() => go('cyber-vulns')}>
                    <AlertTriangle size={16} className={`aw-ico ${f.severity}`} />
                    <span className="grow">
                      <b>{f.title}</b>
                      <small>
                        {f.host} · {ago(f.created_at)}
                      </small>
                    </span>
                  </button>
                ))
              )}
            </div>
            <div className="aw-links">
              <button className="cy-btn sm" onClick={() => go('cyber-soc')}>
                <Siren size={13} /> SOC monitor
              </button>
              <button className="cy-btn sm" onClick={() => go('cyber-network')}>
                <Network size={13} /> Network map
              </button>
            </div>
          </section>
        </div>
      </div>
      {open && (
        <AlertDrawer
          alert={open}
          onClose={() => setOpen(null)}
          go={go}
          onOpened={() => {
            setOpen(null)
            reload()
          }}
        />
      )}
    </CyberFrame>
  )
}

function Heat({ days }) {
  const max = Math.max(1, ...days.flatMap((d) => SEVERITIES.map((s) => d[s] || 0)))
  if (!days.length) return <div className="aw-panel aw-empty">Collecting the week…</div>
  return (
    <div className="aw-panel aw-heat" role="table" aria-label="Detections per day by severity">
      {SEVERITIES.map((s) => (
        <div className="aw-heat-row" role="row" key={s}>
          <span className="aw-heat-label" role="rowheader">
            {s}
          </span>
          {days.map((d) => {
            const n = d[s] || 0
            return (
              <span
                key={d.day}
                role="cell"
                className={`aw-cell ${s}`}
                style={{ '--a': n ? 0.25 + (0.75 * n) / max : 0.06 }}
                title={`${d.day}: ${n} ${s}`}
              >
                {n || ''}
              </span>
            )
          })}
        </div>
      ))}
      <div className="aw-heat-row foot">
        <span />
        {days.map((d) => (
          <span key={d.day} className="aw-dim">
            {new Date(`${d.day}T00:00:00`).toLocaleDateString([], { weekday: 'short' })}
          </span>
        ))}
      </div>
    </div>
  )
}

function AlertDrawer({ alert, onClose, onOpened, go }) {
  const [busy, setBusy] = useState(false)
  const fam = FAMILIES.find((f) => f.match(alert))
  const openIncident = async () => {
    setBusy(true)
    try {
      await api('/api/cyber/incidents', {
        method: 'POST',
        json: {
          title: `${alert.type}`.slice(0, 200),
          severity: SEVERITIES.includes(alert.severity) ? alert.severity : 'medium',
          playbook: fam?.playbook || 'generic',
          summary: alert.detail || '',
          finding_ids: alert.source === 'finding' ? [alert.id] : [],
        },
      })
      toast.ok('Incident opened — follow its playbook on the incident board')
      onOpened()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="aw-drawer-bg" onClick={onClose}>
      <aside
        className="aw-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Alert details"
        onClick={(e) => e.stopPropagation()}
      >
        <header>
          <span className={`aw-sev ${alert.severity}`}>{alert.severity}</span>
          <b>{alert.type}</b>
          <button className="aw-x" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </header>
        <p>{alert.detail}</p>
        <dl>
          <dt>Source</dt>
          <dd>{alert.source === 'live' ? 'Live host monitor' : 'Security assessment finding'}</dd>
          <dt>Category</dt>
          <dd>{fam?.label || 'Other'}</dd>
          {alert.at && (
            <>
              <dt>Seen</dt>
              <dd>{new Date(alert.at).toLocaleString()}</dd>
            </>
          )}
        </dl>
        <div className="aw-drawer-actions">
          <button className="cy-btn primary" disabled={busy} onClick={openIncident}>
            <FolderPlus size={14} /> Open incident
          </button>
          <button className="cy-btn" onClick={() => go(alert.source === 'live' ? 'cyber-soc' : 'cyber-vulns')}>
            <ExternalLink size={14} /> {alert.source === 'live' ? 'Inspect in SOC' : 'View finding'}
          </button>
        </div>
      </aside>
    </div>
  )
}

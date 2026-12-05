// Device Management Center: consent-based enrollment through the visible Autopilot agent, inventory,
// health telemetry, security posture checks and installed-software inventory.
import {
  Copy,
  Download,
  KeyRound,
  Laptop,
  Loader2,
  MonitorSmartphone,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  ShieldX,
  Trash2,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api, download, getApiBase } from '../../lib/api'
import { toast } from '../../lib/toast'
import { CyberFrame, Panel, Ring, Sev, St, ago, bytes, useCyberData, macVendor } from './shared'

const CATS = ['computer', 'server', 'vm', 'network', 'iot', 'mobile', 'container', 'cloud']

export function CyberDevices({ go, initialDevice }) {
  const { data: list, reload } = useCyberData('/api/cyber/devices', { interval: 20000 })
  const [sel, setSel] = useState(initialDevice || null)
  const [enroll, setEnroll] = useState(null) // {token, command, name}
  const [busy, setBusy] = useState('')
  useEffect(() => {
    if (!sel && list?.length) setSel(list[0].id)
  }, [list, sel])
  const enrollServer = async () => {
    setBusy('self')
    try {
      const d = await api('/api/cyber/devices/self', { method: 'POST' })
      toast.ok(`Enrolled ${d.hostname}`)
      setSel(d.id)
      void reload()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  return (
    <CyberFrame
      view="cyber-devices"
      go={go}
      title="Device management center"
      sub="Owner consent + a visible agent — no hidden access, no remote control"
      actions={
        <button className="cy-btn sm" onClick={enrollServer} disabled={busy === 'self'}>
          {busy === 'self' ? <Loader2 size={13} className="spin" /> : <Server size={13} />} Enroll this server
        </button>
      }
    >
      <div className="cy-grid master">
        <div className="cy-col">
          <Register
            onCreated={(r) => {
              setEnroll(r)
              setSel(r.id)
              void reload()
            }}
          />
          <Panel title={`Devices (${list?.length ?? 0})`} icon={MonitorSmartphone}>
            {!list ? (
              <div className="cy-empty">Loading…</div>
            ) : list.length === 0 ? (
              <div className="cy-empty">No devices yet. Register one above, or enroll this server.</div>
            ) : (
              <div className="cy-list">
                {list.map((d) => (
                  <div
                    key={d.id}
                    className="cy-item click"
                    onClick={() => setSel(d.id)}
                    style={sel === d.id ? { background: 'rgba(79,140,255,.1)' } : undefined}
                  >
                    <span className={`led-dot ${d.online ? '' : d.status === 'pending' ? 'warn' : 'off'}`} />
                    <div className="grow">
                      <div className="t">{d.name}</div>
                      <div className="s mono">
                        {d.os || d.category} · {d.ip || 'no report yet'}
                      </div>
                    </div>
                    <St s={d.status === 'enrolled' ? (d.online ? 'running' : 'stopped') : d.status} />
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
        <div className="cy-col">
          {enroll && <EnrollInstructions e={enroll} onClose={() => setEnroll(null)} />}
          {sel ? (
            <DeviceDetail
              key={sel}
              id={sel}
              onToken={(r) => setEnroll(r)}
              onDeleted={() => {
                setSel(null)
                void reload()
              }}
              onChanged={reload}
            />
          ) : (
            <Panel title="Device">
              <div className="cy-empty">Select a device.</div>
            </Panel>
          )}
        </div>
      </div>
    </CyberFrame>
  )
}

function Register({ onCreated }) {
  const [f, setF] = useState({ name: '', owner: '', category: 'computer', interval: 60, consent: false })
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) =>
    setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))
  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      const r = await api('/api/cyber/devices', { method: 'POST', json: { ...f, interval: Number(f.interval) } })
      toast.ok('Device registered — run the agent on it to enroll')
      setF({ name: '', owner: '', category: 'computer', interval: 60, consent: false })
      onCreated(r)
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Panel title="Register a device" icon={Plus} className="glow">
      <form className="cy-form" onSubmit={submit}>
        <label className="cy-field">
          Device name
          <input className="cy-input" required value={f.name} onChange={set('name')} placeholder="Asha's laptop" />
        </label>
        <label className="cy-field">
          Owner
          <input className="cy-input" required value={f.owner} onChange={set('owner')} placeholder="Asha Verma" />
        </label>
        <div className="cy-row">
          <label className="cy-field" style={{ flex: 1 }}>
            Category
            <select value={f.category} onChange={set('category')}>
              {CATS.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <label className="cy-field" style={{ flex: 1 }}>
            Report every (s)
            <input
              className="cy-input"
              type="number"
              min={15}
              max={3600}
              value={f.interval}
              onChange={set('interval')}
            />
          </label>
        </div>
        <label className="cy-check">
          <input type="checkbox" checked={f.consent} onChange={set('consent')} />
          <span>
            The owner agrees that this device reports its OS, hardware usage, network addresses, installed software,
            firewall state and listening ports. The agent runs visibly and accepts no commands.
          </span>
        </label>
        <button className="cy-btn primary" disabled={busy || !f.consent}>
          {busy ? <Loader2 size={14} className="spin" /> : <Plus size={14} />} Register & get token
        </button>
      </form>
    </Panel>
  )
}

function EnrollInstructions({ e, onClose }) {
  const base = getApiBase()
  const cmd = e.command.replace('{API}', base)
  const copy = (t) => navigator.clipboard?.writeText(t).then(() => toast.ok('Copied'))
  return (
    <Panel
      title={`Enroll “${e.name}”`}
      icon={KeyRound}
      className="glow-cyan"
      right={
        <button className="cy-btn sm ghost" onClick={onClose}>
          Done
        </button>
      }
    >
      <div className="cy-note warn" style={{ marginBottom: 10 }}>
        This token is shown <b>once</b>. Anyone with it can report as this device — share it only with the owner.
      </div>
      <ol className="cy-small" style={{ lineHeight: 1.9, paddingLeft: 18, margin: 0 }}>
        <li>
          On the device, install Python 3.8+ (optional: <code>pip install psutil</code> for CPU and port data).
        </li>
        <li>
          Download the agent:{' '}
          <button
            className="cy-btn sm"
            onClick={() => download('/api/cyber/agent/script', 'aamir_agent.py').catch(toast.err)}
          >
            <Download size={13} /> aamir_agent.py
          </button>{' '}
          (read it first — it is short and only sends inventory).
        </li>
        <li>Run it in a terminal on that device:</li>
      </ol>
      <div className="cy-row" style={{ marginTop: 6 }}>
        <pre className="cy-console" style={{ height: 'auto', flex: 1, margin: 0 }}>
          {cmd}
        </pre>
        <button className="cy-btn sm ghost" onClick={() => copy(cmd)} title="Copy command">
          <Copy size={13} />
        </button>
      </div>
      <p className="cy-small cy-dim">
        The device appears as <b>enrolled</b> after its first report. Stop the agent any time with Ctrl+C; revoke the
        device here to invalidate the token. The server must be reachable from the device ({base}).
      </p>
    </Panel>
  )
}

function DeviceDetail({ id, onToken, onDeleted, onChanged }) {
  const { data: d, reload, setData } = useCyberData(`/api/cyber/devices/${id}`, { interval: 15000 })
  const [q, setQ] = useState('')
  const [armed, setArmed] = useState('')
  const act = async (op) => {
    if ((op === 'revoke' || op === 'delete') && armed !== op) return setArmed(op)
    setArmed('')
    try {
      if (op === 'delete') {
        await api(`/api/cyber/devices/${id}`, { method: 'DELETE' })
        toast.ok('Device deleted')
        return onDeleted()
      }
      const r = await api(`/api/cyber/devices/${id}/${op}`, { method: 'POST' })
      setData(r)
      if (op === 'token') onToken({ ...r, name: r.name })
      toast.ok(op === 'refresh' ? 'Telemetry refreshed' : op === 'revoke' ? 'Device revoked' : 'New token issued')
      onChanged()
    } catch (e) {
      toast.err(e)
    }
  }
  const soft = useMemo(
    () => (d?.telemetry?.software || []).filter((s) => !q || s.name.toLowerCase().includes(q.toLowerCase())),
    [d, q],
  )
  if (!d) return <div className="cy-empty">Loading device…</div>
  const t = d.telemetry || {}
  const hist = d.history || []
  return (
    <>
      <Panel
        title={d.name}
        icon={d.category === 'server' ? Server : Laptop}
        className="glow-cyan"
        right={
          <span className="cy-row">
            <St s={d.status === 'enrolled' ? (d.online ? 'running' : 'stopped') : d.status} />
            {d.source === 'server' ? (
              <button className="cy-btn sm" onClick={() => act('refresh')}>
                <RefreshCw size={13} /> Refresh
              </button>
            ) : (
              <button
                className="cy-btn sm ghost"
                onClick={() => act('token')}
                title="Issue a new token (old one stops working)"
              >
                <KeyRound size={13} /> New token
              </button>
            )}
            {d.status !== 'revoked' && (
              <button className="cy-btn sm amber" onClick={() => act('revoke')}>
                <ShieldX size={13} /> {armed === 'revoke' ? 'Confirm revoke' : 'Revoke'}
              </button>
            )}
            <button className="cy-btn sm red" onClick={() => act('delete')}>
              <Trash2 size={13} /> {armed === 'delete' ? 'Confirm' : ''}
            </button>
          </span>
        }
      >
        <dl className="kv">
          <dt>Hostname</dt>
          <dd className="mono">{d.hostname || '—'}</dd>
          <dt>Operating system</dt>
          <dd>{t.os?.platform || d.os || '—'}</dd>
          <dt>IP / MAC</dt>
          <dd className="mono">
            {d.ip || '—'} · {d.mac || '—'}
          </dd>
          <dt>Manufacturer</dt>
          <dd className="cy-small">{macVendor(d) || (d.mac ? 'not in the vendor registry' : '—')}</dd>
          <dt>Owner & consent</dt>
          <dd className="cy-small">
            {d.owner} — {d.consent}
          </dd>
          <dt>Agent</dt>
          <dd>
            {d.source === 'server' ? 'built-in (API server)' : `v${d.agent_version || '?'}`} · every {d.interval}s ·
            last seen {d.last_seen ? ago(d.last_seen) : 'never'}
          </dd>
          <dt>Uptime</dt>
          <dd>{t.uptime_seconds ? `${Math.floor(t.uptime_seconds / 3600)} h` : '—'}</dd>
        </dl>
        {d.status === 'pending' && (
          <div className="cy-note warn" style={{ marginTop: 10 }}>
            Waiting for the first report from the agent.
          </div>
        )}
      </Panel>
      {d.status !== 'pending' && (
        <>
          <div className="cy-grid two">
            <Panel title="Health" icon={RefreshCw}>
              <div className="gauge-row">
                {[
                  ['CPU', t.cpu?.percent, '#4f8cff', `${t.cpu?.cores ?? '?'} cores`],
                  ['Memory', t.memory?.percent, '#a78bfa', bytes(t.memory?.total)],
                  ['Disk', t.disk?.percent, '#22e58b', bytes(t.disk?.total)],
                ].map(([l, v, c, sub]) => (
                  <div key={l} style={{ textAlign: 'center' }}>
                    <Ring value={v} color={c} label={l} />
                    <div className="cy-small">{l}</div>
                    <small className="cy-dim">{sub}</small>
                  </div>
                ))}
              </div>
              <HistoryChart hist={hist} />
            </Panel>
            <Panel title="Security configuration" icon={ShieldCheck}>
              {(d.posture || []).map((p) => (
                <div className="check-row" key={p.check}>
                  <span className={`st ${p.status === 'pass' ? 'approved' : p.status === 'fail' ? 'failed' : ''}`}>
                    {p.status}
                  </span>
                  <div style={{ flex: 1 }}>
                    <b>{p.check}</b> {p.status === 'fail' && <Sev s={p.severity} />}
                    <div className="cy-dim cy-small mono">{p.evidence}</div>
                    {p.fix && <div className="cy-small">{p.fix}</div>}
                  </div>
                </div>
              ))}
            </Panel>
          </div>
          <div className="cy-grid two">
            <Panel title={`Installed software (${t.software?.length ?? 0})`} icon={Laptop}>
              <input
                className="cy-input"
                placeholder="Search software…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              <div className="cy-scroll" style={{ marginTop: 8 }}>
                <table className="cy-table">
                  <tbody>
                    {soft.slice(0, 300).map((s, i) => (
                      <tr key={i}>
                        <td>{s.name}</td>
                        <td className="mono cy-dim">{s.version}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {soft.length === 0 && <div className="cy-empty">No software reported.</div>}
              </div>
              <small className="cy-dim">Look up versions against the NVD in Vulnerabilities.</small>
            </Panel>
            <Panel title={`Listening ports (${t.listening?.length ?? 0})`} icon={ShieldCheck}>
              <div className="cy-scroll">
                <table className="cy-table">
                  <thead>
                    <tr>
                      <th>Port</th>
                      <th>Address</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(t.listening || []).map((l, i) => (
                      <tr key={i}>
                        <td className="mono">{l.port}</td>
                        <td className="mono">{l.ip}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!t.listening?.length && <div className="cy-empty">Port data needs psutil on the device.</div>}
              </div>
              <button className="cy-btn sm ghost" style={{ marginTop: 8 }} onClick={reload}>
                <RefreshCw size={13} /> Reload
              </button>
            </Panel>
          </div>
        </>
      )}
    </>
  )
}

function HistoryChart({ hist }) {
  if (hist.length < 2) return <div className="cy-empty cy-small">History appears after a few reports.</div>
  const W = 300
  const H = 70
  const line = (k) =>
    hist
      .map(
        (h, i) =>
          `${i ? 'L' : 'M'}${((i * W) / (hist.length - 1)).toFixed(1)},${(H - 4 - ((h[k] ?? 0) / 100) * (H - 8)).toFixed(1)}`,
      )
      .join(' ')
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      height={H}
      preserveAspectRatio="none"
      aria-label="CPU and memory history"
    >
      <path d={line('cpu')} fill="none" stroke="#4f8cff" strokeWidth="2" />
      <path d={line('mem')} fill="none" stroke="#a78bfa" strokeWidth="2" />
    </svg>
  )
}

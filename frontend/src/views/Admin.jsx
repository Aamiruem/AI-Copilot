import { Activity, Cpu, Database, HeartPulse, Loader2, RefreshCw, Server, Shield, Users } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { timeAgo } from '../lib/agents'
import { toast } from '../lib/toast'

function uptime(s) {
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`
}

export function Admin({ me }) {
  const [sys, setSys] = useState(null)
  const [users, setUsers] = useState([])
  const [audit, setAudit] = useState([])
  const [error, setError] = useState('')
  const [health, setHealth] = useState(null)
  const [checking, setChecking] = useState(false)
  const [roles, setRoles] = useState({ roles: [], assignable: [] })

  useEffect(() => {
    api('/api/admin/roles')
      .then(setRoles)
      .catch((e) => setError(e.message))
  }, [])

  async function checkModels() {
    setChecking(true)
    try {
      setHealth(await api('/api/admin/llm-health', { method: 'POST' }))
    } catch (e) {
      setError(e.message)
    } finally {
      setChecking(false)
    }
  }

  const load = useCallback(() => {
    Promise.all([api('/api/admin/system'), api('/api/admin/users'), api('/api/admin/audit?limit=80')])
      .then(([s, u, a]) => {
        setSys(s)
        setUsers(u)
        setAudit(a)
        setError('')
      })
      .catch((e) => setError(e.message))
  }, [])

  useEffect(() => {
    load()
    const t = setInterval(load, 10000)
    return () => clearInterval(t)
  }, [load])

  const [confirmReset, setConfirmReset] = useState(null)

  async function updateUser(u, patch) {
    try {
      const updated = await api(`/api/admin/users/${u.id}`, { method: 'PATCH', json: patch })
      setUsers((list) => list.map((x) => (x.id === u.id ? updated : x)))
      setConfirmReset(null)
      const what = patch.reset_mfa
        ? 'two-step verification reset'
        : patch.role
          ? updated.role_label
          : updated.is_active
            ? 'enabled'
            : 'disabled'
      toast.ok(`${updated.email}: ${what}`)
    } catch (e) {
      toast.err(e)
    }
  }

  const jobs = sys?.worker.jobs || {}
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">
            <Shield size={13} /> Administration
          </div>
          <h1>System & users</h1>
          <p className="sub">Live health of this deployment. Refreshes every 10 seconds.</p>
        </div>
        <button className="btn ghost" onClick={load}>
          <RefreshCw size={15} /> Refresh
        </button>
      </header>
      {error && <div className="alert">{error}</div>}

      <section className="kpis">
        <div className="kpi">
          <div className="kpi-top">
            <span className={`kpi-ico ${sys?.database.ok ? 'green' : 'amber'}`}>
              <Database size={16} />
            </span>
            Database
          </div>
          <div className="kpi-val">{sys ? (sys.database.ok ? 'OK' : 'DOWN') : '—'}</div>
          <div className="kpi-foot">
            {sys ? `${sys.database.engine} · ${sys.database.latency_ms} ms` : ''}
            {sys?.database.error && ` · ${sys.database.error}`}
          </div>
        </div>
        <div className="kpi">
          <div className="kpi-top">
            <span className="kpi-ico cyan">
              <Activity size={16} />
            </span>
            Job workers
          </div>
          <div className="kpi-val">{sys ? `${sys.worker.running}/${sys.worker.concurrency}` : '—'}</div>
          <div className="kpi-foot">
            running now · {jobs.queued || 0} queued · {jobs.failed || 0} failed
          </div>
        </div>
        <div className="kpi">
          <div className="kpi-top">
            <span className={`kpi-ico ${sys?.model.available ? 'violet' : 'amber'}`}>
              <Cpu size={16} />
            </span>
            Model
          </div>
          <div className="kpi-val small-val">{sys ? (sys.model.available ? sys.model.model : 'demo mode') : '—'}</div>
          <div className="kpi-foot">{sys?.model.provider}</div>
        </div>
        <div className="kpi">
          <div className="kpi-top">
            <span className="kpi-ico blue">
              <Users size={16} />
            </span>
            Users
          </div>
          <div className="kpi-val">{sys?.users ?? '—'}</div>
          <div className="kpi-foot">{sys ? `${sys.live_connections} live connection(s)` : ''}</div>
        </div>
        <div className="kpi">
          <div className="kpi-top">
            <span className="kpi-ico green">
              <Server size={16} />
            </span>
            Uptime
          </div>
          <div className="kpi-val">{sys ? uptime(sys.uptime_seconds) : '—'}</div>
          <div className="kpi-foot">
            {sys ? `Python ${sys.runtime.python} · ${sys.runtime.cpu_count} CPUs · ${sys.environment}` : ''}
          </div>
        </div>
      </section>

      <div className="panel">
        <div className="panel-head">
          <h3>
            <HeartPulse size={15} /> Model health
          </h3>
          <button className="btn ghost sm" onClick={() => void checkModels()} disabled={checking}>
            {checking ? <Loader2 size={13} className="spin" /> : <HeartPulse size={13} />} Run live check
          </button>
        </div>
        {!health ? (
          <p className="muted small">
            Sends one tiny request to the chat model and the embedding model (uses a few tokens).
          </p>
        ) : (
          <div className="health-grid">
            {Object.entries(health).map(([name, h]) => (
              <div key={name} className={`health ${h.ok ? 'ok' : 'bad'}`}>
                <b>{name === 'chat' ? 'Chat model' : 'Embeddings'}</b>
                <span>
                  {h.ok
                    ? `OK · ${h.model} · ${h.latency_ms} ms${h.dimensions ? ` · ${h.dimensions} dims` : ''}`
                    : h.detail}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="panel">
        <div className="panel-head">
          <h3>Users</h3>
          <span className="muted small">{users.length}</span>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>User</th>
                <th>Role</th>
                <th>Status</th>
                <th>Last sign-in</th>
                <th>Joined</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const self = u.id === me.id
                return (
                  <tr key={u.id}>
                    <td>
                      <b>{u.name || '—'}</b>
                      <div className="muted small">{u.email}</div>
                    </td>
                    <td>
                      <select
                        value={u.role}
                        disabled={self || !roles.assignable.includes(u.role)}
                        title={
                          self
                            ? 'You cannot change your own role'
                            : !roles.assignable.includes(u.role)
                              ? 'Only a Super Admin can change administrators'
                              : undefined
                        }
                        onChange={(e) => void updateUser(u, { role: e.target.value })}
                        aria-label={`Role for ${u.email}`}
                      >
                        {roles.roles
                          .filter((r) => r.id === u.role || roles.assignable.includes(r.id))
                          .map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.label}
                            </option>
                          ))}
                      </select>
                      {!u.email_verified && <div className="amber-t small">email not verified</div>}
                    </td>
                    <td>
                      <label className="switch" title={self ? 'You cannot disable your own account' : undefined}>
                        <input
                          type="checkbox"
                          checked={u.is_active}
                          disabled={self || !roles.assignable.includes(u.role)}
                          onChange={(e) => void updateUser(u, { is_active: e.target.checked })}
                        />
                        <span>{u.is_active ? 'Active' : 'Disabled'}</span>
                      </label>
                      {u.mfa_enabled && (
                        <div className="row" style={{ gap: 6, marginTop: 4 }}>
                          <span className="chip tiny green">2FA on</span>
                          {!self &&
                            roles.assignable.includes(u.role) &&
                            (confirmReset === u.id ? (
                              <>
                                <button
                                  className="link-btn red-t"
                                  onClick={() => void updateUser(u, { reset_mfa: true })}
                                >
                                  Confirm reset
                                </button>
                                <button className="link-btn" onClick={() => setConfirmReset(null)}>
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <button
                                className="link-btn"
                                title="For a user who lost their phone and recovery codes. Signs them out everywhere."
                                onClick={() => setConfirmReset(u.id)}
                              >
                                Reset 2FA
                              </button>
                            ))}
                        </div>
                      )}
                    </td>
                    <td className="muted">{u.last_login_at ? timeAgo(u.last_login_at) : 'never'}</td>
                    <td className="muted">{new Date(u.created_at).toLocaleDateString()}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <h3>One-time code delivery (7 days)</h3>
          <span className="muted small">from provider responses and signed webhooks</span>
        </div>
        {!sys ? (
          <div className="skeleton" style={{ height: 60 }} />
        ) : Object.keys(sys.otp_delivery_7d || {}).length === 0 ? (
          <p className="muted small">No codes sent in the last 7 days.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Channel</th>
                  <th>Outcomes</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(sys.otp_delivery_7d).map(([channel, statuses]) => (
                  <tr key={channel}>
                    <td>{channel}</td>
                    <td>
                      {Object.entries(statuses).map(([st, n]) => (
                        <span
                          key={st}
                          className={`state ${st === 'failed' ? 'bad' : st === 'suppressed' ? '' : 'on'}`}
                          style={{ marginLeft: 0, marginRight: 6 }}
                          title={st === 'suppressed' ? 'Requested for an unknown account: nothing was sent' : undefined}
                        >
                          {st} {n}
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="panel">
        <div className="panel-head">
          <h3>Recent audit events (all users)</h3>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Event</th>
                <th>Actor</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {audit.map((e) => (
                <tr key={e.id}>
                  <td className="nowrap muted">{new Date(e.created_at).toLocaleString()}</td>
                  <td>
                    <span className="chip blue">{e.event}</span>
                  </td>
                  <td>{e.actor}</td>
                  <td className="mono small">{e.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

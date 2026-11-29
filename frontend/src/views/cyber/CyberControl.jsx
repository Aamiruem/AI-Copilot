// Cyber Control Center: AI agents and the orchestrator, running jobs, security policy (admin), and emergency
// shutdown. Every control calls a real backend function.
import { Bot, Cpu, Gauge, Loader2, Save, ShieldAlert, Siren, Workflow } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { AskBar, CyberFrame, Panel, St, ago, useCyberData } from './shared'

export function CyberControl({ go }) {
  const { data: cat } = useCyberData('/api/cyber/catalog')
  const { data: runs, reload } = useCyberData('/api/cyber/assessments?limit=50')
  const { data: admin, reload: reloadAdmin } = useCyberData(cat?.can_approve ? '/api/cyber/admin' : null)
  const [pol, setPol] = useState(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (admin?.policy) setPol(admin.policy)
  }, [admin])
  const active = (runs || []).filter((r) => ['queued', 'running', 'paused'].includes(r.status))
  const stop = async (everyone) => {
    try {
      const r = await api('/api/cyber/emergency-stop', { method: 'POST', json: { everyone } })
      toast.ok(`${r.halted} assessment(s) halted`)
      void reload()
      void reloadAdmin()
    } catch (e) {
      toast.err(e)
    }
  }
  const control = async (id, op) => {
    try {
      await api(`/api/cyber/assessments/${id}/${op}`, { method: 'POST' })
      void reload()
    } catch (e) {
      toast.err(e)
    }
  }
  const save = async () => {
    setSaving(true)
    try {
      setPol(await api('/api/cyber/admin/policy', { method: 'PUT', json: pol }))
      toast.ok('Security policy saved')
    } catch (e) {
      toast.err(e)
    } finally {
      setSaving(false)
    }
  }
  return (
    <CyberFrame
      view="cyber-control"
      go={go}
      title="Control Center — agents, jobs, policy, emergency shutdown"
      actions={
        <>
          <button className="cy-btn red sm" onClick={() => stop(false)}>
            <Siren size={13} /> Stop my scans
          </button>
          {cat?.can_approve && (
            <button className="cy-btn danger-solid sm" onClick={() => stop(true)}>
              <ShieldAlert size={13} /> Emergency shutdown (all users)
            </button>
          )}
        </>
      }
    >
      <Panel title="AI orchestrator" icon={Workflow} className="glow-cyan">
        <p className="cy-small cy-dim" style={{ marginTop: 0 }}>
          Give a natural-language command; the orchestrator picks the agent, checks the authorized scope and runs the
          right assessment — or explains, using the configured language model.
        </p>
        <AskBar go={go} />
      </Panel>
      <div className="cy-grid wide" style={{ marginTop: 14 }}>
        <Panel title="Security agents" icon={Bot} className="glow">
          <div className="hack-options">
            {(cat?.agents || []).map((a) => (
              <div className="hack-opt" key={a.id} style={{ cursor: 'default', flexDirection: 'column' }}>
                <div className="cy-row" style={{ width: '100%' }}>
                  <span className={`led-dot ${a.state === 'working' ? 'cy-pulse' : a.tasks ? '' : 'off'}`} />
                  <b style={{ flex: 1 }}>{a.name}</b>
                  <St s={a.state === 'working' ? 'running' : 'ready'} />
                </div>
                <small>Skills: {a.skills.join(', ')}</small>
                <small>Boundary: {a.boundary}</small>
                <small className="mono">
                  {a.tasks} task(s){a.last ? ` · last ${ago(a.last)}` : ''}
                </small>
              </div>
            ))}
          </div>
        </Panel>
        <div className="cy-col">
          <Panel title={`Running jobs (${active.length})`} icon={Cpu}>
            {active.length === 0 ? (
              <div className="cy-empty">Nothing running.</div>
            ) : (
              active.map((a) => (
                <div className="cy-item" key={a.id}>
                  <div className="grow">
                    <div className="t">{a.title}</div>
                    <div className="cy-bar" style={{ marginTop: 4 }}>
                      <i style={{ width: `${a.progress}%` }} />
                    </div>
                  </div>
                  <St s={a.status} />
                  {a.status === 'paused' ? (
                    <button className="cy-btn sm green" onClick={() => control(a.id, 'resume')}>
                      Resume
                    </button>
                  ) : (
                    <button className="cy-btn sm amber" onClick={() => control(a.id, 'pause')}>
                      Pause
                    </button>
                  )}
                  <button className="cy-btn sm red" onClick={() => control(a.id, 'cancel')}>
                    Cancel
                  </button>
                </div>
              ))
            )}
            <button className="cy-btn sm ghost" style={{ marginTop: 8 }} onClick={() => go('cyber-hack')}>
              Open HACK console
            </button>
          </Panel>
          {cat?.can_approve && pol && (
            <Panel title="Security policy (admin)" icon={Gauge} className="glow">
              <div className="cy-form">
                {[
                  ['allow_public_targets', 'Allow internet targets (with ownership proof)'],
                  ['require_admin_for_public', 'Also require admin approval for internet targets'],
                  ['allow_deep', 'Allow deep intensity (injection detection probes)'],
                ].map(([k, l]) => (
                  <label className="cy-check" key={k}>
                    <input
                      type="checkbox"
                      checked={!!pol[k]}
                      onChange={(e) => setPol({ ...pol, [k]: e.target.checked })}
                    />{' '}
                    {l}
                  </label>
                ))}
                <label className="cy-field">
                  Maximum time limit per assessment (s)
                  <input
                    className="cy-input"
                    type="number"
                    min={60}
                    max={3600}
                    value={pol.max_time_limit}
                    onChange={(e) => setPol({ ...pol, max_time_limit: Number(e.target.value) })}
                  />
                </label>
                <label className="cy-field">
                  Authorization validity (days)
                  <input
                    className="cy-input"
                    type="number"
                    min={1}
                    max={365}
                    value={pol.target_validity_days}
                    onChange={(e) => setPol({ ...pol, target_validity_days: Number(e.target.value) })}
                  />
                </label>
                <button className="cy-btn primary" onClick={save} disabled={saving}>
                  {saving ? <Loader2 size={14} className="spin" /> : <Save size={14} />} Save policy
                </button>
                <small className="cy-dim">
                  Workers: {admin.workers} active / {admin.max_concurrent} max · loopback targets{' '}
                  {admin.allow_local ? 'allowed' : 'disabled'} · all users’ running jobs: {admin.running.length}
                </small>
              </div>
            </Panel>
          )}
        </div>
      </div>
    </CyberFrame>
  )
}

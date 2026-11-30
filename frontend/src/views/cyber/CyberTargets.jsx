// Targets & Scope: what you are allowed to test, how ownership was proven, approvals and revocation.
import { CheckCircle2, Copy, Loader2, Plus, ShieldCheck, ShieldX, Target, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { CyberFrame, Panel, St, ago, useCyberData } from './shared'

const KIND_HELP = {
  loopback: 'This machine (127.0.0.1 / localhost) — authorized automatically for local labs.',
  private: 'A private network (10.x, 172.16-31.x, 192.168.x) — needs your written authorization and an admin approval.',
  public: 'An internet host — prove ownership by serving a token file, then it is approved.',
}

export function CyberTargets({ go }) {
  const { data, reload } = useCyberData('/api/cyber/targets')
  const [form, setForm] = useState({ name: '', owner: '', hosts: '', attestation: '', max_intensity: 'normal' })
  const [busy, setBusy] = useState('')
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))

  const create = async (e) => {
    e.preventDefault()
    setBusy('create')
    try {
      const t = await api('/api/cyber/targets', {
        method: 'POST',
        json: { ...form, hosts: form.hosts.split(/[\s,]+/).filter(Boolean) },
      })
      toast.ok(`Target “${t.name}” created: ${t.status.replaceAll('_', ' ')}`)
      setForm({ name: '', owner: '', hosts: '', attestation: '', max_intensity: 'normal' })
      void reload()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy('')
    }
  }
  const act = async (id, path, method = 'POST', body) => {
    setBusy(id + path)
    try {
      await api(`/api/cyber/targets/${id}${path}`, { method, json: body })
      toast.ok('Done')
      void reload()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy('')
    }
  }
  return (
    <CyberFrame view="cyber-targets" go={go} title="Targets & authorization scope">
      <div className="cy-grid wide">
        <div className="cy-col">
          <Panel title="Authorized targets" icon={Target} className="glow-cyan">
            {!data ? (
              <div className="cy-empty">Loading…</div>
            ) : data.targets.length === 0 ? (
              <div className="cy-empty">
                No targets yet. Add one on the right — start with this machine (127.0.0.1).
              </div>
            ) : (
              data.targets.map((t) => (
                <div className="finding" key={t.id}>
                  <div className="cy-row">
                    <b style={{ flex: 1 }}>{t.name}</b>
                    <St s={t.active ? 'approved' : t.status} />
                    <span className="tag">{t.kind}</span>
                  </div>
                  <div className="cy-small cy-dim" style={{ margin: '4px 0' }}>
                    Owner {t.owner} · hosts <span className="mono">{t.hosts.join(', ')}</span> · max intensity{' '}
                    {t.max_intensity} · created {ago(t.created_at)}
                    {t.expires_at && ` · valid until ${new Date(t.expires_at).toLocaleDateString()}`}
                    {t.verified_by && ` · verified by ${t.verified_by}`}
                    {t.approved_by && ` · approved by ${t.approved_by}`}
                  </div>
                  {t.status === 'pending_verification' && (
                    <div className="cy-note" style={{ margin: '8px 0' }}>
                      Prove you control <b>{t.hosts.join(', ')}</b>: publish a file at
                      <div className="cy-row mono" style={{ margin: '6px 0' }}>
                        <code>{t.verify_url}</code>
                      </div>
                      containing exactly:
                      <div className="cy-row" style={{ margin: '6px 0' }}>
                        <code className="mono">{t.verify_token}</code>
                        <button
                          className="cy-btn sm ghost"
                          onClick={() => navigator.clipboard?.writeText(t.verify_token).then(() => toast.ok('Copied'))}
                        >
                          <Copy size={12} />
                        </button>
                      </div>
                      <button
                        className="cy-btn sm primary"
                        disabled={busy === t.id + '/verify'}
                        onClick={() => act(t.id, '/verify')}
                      >
                        {busy === t.id + '/verify' ? (
                          <Loader2 size={13} className="spin" />
                        ) : (
                          <CheckCircle2 size={13} />
                        )}{' '}
                        Verify now
                      </button>
                    </div>
                  )}
                  {t.status === 'pending_approval' && (
                    <div className="cy-note warn">
                      Waiting for an administrator to approve this private-network scope.
                    </div>
                  )}
                  <div className="cy-row" style={{ marginTop: 6 }}>
                    {t.active && (
                      <button className="cy-btn sm" onClick={() => go('cyber-hack')}>
                        Test in HACK
                      </button>
                    )}
                    {t.status !== 'revoked' && (
                      <button className="cy-btn sm amber" onClick={() => act(t.id, '/revoke')}>
                        <ShieldX size={13} /> Revoke
                      </button>
                    )}
                    <button className="cy-btn sm red" onClick={() => act(t.id, '', 'DELETE')}>
                      <Trash2 size={13} /> Delete
                    </button>
                  </div>
                </div>
              ))
            )}
          </Panel>
          {data?.pending_approval && (
            <Panel title="Approval queue (admin)" icon={ShieldCheck} className="glow">
              {data.pending_approval.length === 0 ? (
                <div className="cy-empty">Nothing waiting for approval.</div>
              ) : (
                data.pending_approval.map((t) => (
                  <div className="finding" key={t.id}>
                    <b>{t.name}</b> <span className="cy-dim cy-small">requested by {t.requested_by}</span>
                    <div className="cy-small mono">{t.hosts.join(', ')}</div>
                    <p className="cy-small">
                      “{t.attestation || 'no statement'}” — owner {t.owner}
                    </p>
                    <div className="cy-row">
                      <button
                        className="cy-btn sm green"
                        onClick={() => act(t.id, '/decision', 'POST', { approve: true })}
                      >
                        Approve
                      </button>
                      <button
                        className="cy-btn sm red"
                        onClick={() => act(t.id, '/decision', 'POST', { approve: false })}
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                ))
              )}
            </Panel>
          )}
        </div>
        <Panel title="Add a target" icon={Plus} className="glow">
          <form className="cy-form" onSubmit={create}>
            <label className="cy-field">
              Name
              <input
                className="cy-input"
                required
                value={form.name}
                onChange={set('name')}
                placeholder="My web server"
              />
            </label>
            <label className="cy-field">
              Owner (person or organisation)
              <input
                className="cy-input"
                required
                value={form.owner}
                onChange={set('owner')}
                placeholder="Acme Pvt Ltd"
              />
            </label>
            <label className="cy-field">
              Hosts — hostnames, IPs or a range up to /24 (comma or space separated)
              <input
                className="cy-input mono"
                required
                value={form.hosts}
                onChange={set('hosts')}
                placeholder="127.0.0.1   or   shop.example.com   or   192.168.1.0/24"
              />
            </label>
            <label className="cy-field">
              Authorization statement (required for private networks)
              <textarea
                value={form.attestation}
                onChange={set('attestation')}
                placeholder="Who owns it, who allowed the test, when, and any limits."
                style={{ minHeight: 70, fontFamily: 'inherit' }}
              />
            </label>
            <label className="cy-field">
              Maximum intensity allowed
              <select value={form.max_intensity} onChange={set('max_intensity')}>
                <option value="light">light — few ports, slow pacing</option>
                <option value="normal">normal — common ports, standard checks</option>
                <option value="deep">deep — more ports + injection detection probes</option>
              </select>
            </label>
            <button className="cy-btn primary" disabled={busy === 'create'}>
              {busy === 'create' ? <Loader2 size={15} className="spin" /> : <Plus size={15} />} Add target
            </button>
          </form>
          <div className="cy-list" style={{ marginTop: 12 }}>
            {Object.entries(KIND_HELP).map(([k, v]) => (
              <div className="cy-item" key={k}>
                <span className="tag">{k}</span>
                <span className="cy-small cy-dim">{v}</span>
              </div>
            ))}
          </div>
          <div className="cy-note" style={{ marginTop: 10 }}>
            Every check re-resolves host names and refuses to run if an address has moved outside the approved scope.
            Redirects to other hosts are never followed.
          </div>
        </Panel>
      </div>
    </CyberFrame>
  )
}

// WhatsApp campaigns: one approved template to a segment of customers who opted in and have not opted out.
// Preview shows exactly who is included and who is excluded (and why); starting asks for confirmation; the server
// sends at most N a minute and re-checks consent for every recipient. Without WhatsApp, messages stay in the sandbox.
import { Eye, Megaphone, Plus, Send, Square } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Chip, Empty, when } from './shared'

const STATUS_TONE = { draft: '', sending: 'amber', done: 'green', stopped: 'red' }

function NewCampaign({ onDone }) {
  const [f, setF] = useState({ name: '', template: '', language: 'en', params: '', per_minute: 20 })
  const [seg, setSeg] = useState({ lifecycle: '', tag: '', location: '', owner: '' })
  const [busy, setBusy] = useState(false)
  const save = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      const params = f.params
        .split('|')
        .map((p) => p.trim())
        .filter(Boolean)
      await api('/api/crm/campaigns', {
        method: 'POST',
        json: { ...f, params, per_minute: Number(f.per_minute), segment: seg },
      })
      toast.ok('Campaign saved as a draft.')
      onDone()
    } catch (err) {
      toast.err(err.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="crm-card crm-form" onSubmit={(e) => void save(e)} aria-label="New campaign">
      <label>
        Name
        <input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      </label>
      <label>
        Approved template name
        <input
          required
          pattern="[a-z0-9_]+"
          placeholder="e.g. festive_offer"
          value={f.template}
          onChange={(e) => setF({ ...f, template: e.target.value })}
        />
      </label>
      <label>
        Template language
        <input value={f.language} onChange={(e) => setF({ ...f, language: e.target.value })} />
      </label>
      <label>
        Parameters (| separated; {'{name}'} = first name)
        <input value={f.params} onChange={(e) => setF({ ...f, params: e.target.value })} />
      </label>
      <label>
        Messages per minute
        <input
          type="number"
          min="1"
          max="60"
          value={f.per_minute}
          onChange={(e) => setF({ ...f, per_minute: e.target.value })}
        />
      </label>
      <fieldset className="crm-wide">
        <legend>Audience (opted-in customers only)</legend>
        <div className="crm-row">
          <select
            aria-label="Lifecycle"
            value={seg.lifecycle}
            onChange={(e) => setSeg({ ...seg, lifecycle: e.target.value })}
          >
            <option value="">Any stage</option>
            {['lead', 'prospect', 'customer', 'inactive'].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <input
            aria-label="Tag"
            placeholder="Tag"
            value={seg.tag}
            onChange={(e) => setSeg({ ...seg, tag: e.target.value })}
          />
          <input
            aria-label="Location"
            placeholder="Location"
            value={seg.location}
            onChange={(e) => setSeg({ ...seg, location: e.target.value })}
          />
          <input
            aria-label="Owner"
            placeholder="Owner"
            value={seg.owner}
            onChange={(e) => setSeg({ ...seg, owner: e.target.value })}
          />
        </div>
      </fieldset>
      <div className="crm-row">
        <button className="btn sm primary" disabled={busy}>
          Save draft
        </button>
      </div>
    </form>
  )
}

function Campaign({ c, reload }) {
  const [preview, setPreview] = useState(null)
  const [confirm, setConfirm] = useState(null)
  const [busy, setBusy] = useState(false)
  const look = async () => {
    try {
      setPreview(await api(`/api/crm/campaigns/${c.id}/preview`))
    } catch (e) {
      toast.err(e.message)
    }
  }
  const start = async (yes) => {
    setBusy(true)
    try {
      const r = await api(`/api/crm/campaigns/${c.id}/start`, { method: 'POST', json: { confirm: yes } })
      if (r.confirm_required) setConfirm(r)
      else {
        toast.ok('Campaign started.')
        setConfirm(null)
        reload()
      }
    } catch (e) {
      toast.err(e.message)
    } finally {
      setBusy(false)
    }
  }
  const stop = async () => {
    try {
      await api(`/api/crm/campaigns/${c.id}/stop`, { method: 'POST' })
      toast.ok('Campaign stopped. Pending recipients were skipped.')
      reload()
    } catch (e) {
      toast.err(e.message)
    }
  }
  const seg = Object.entries(c.segment)
  return (
    <li className="crm-card">
      <div className="crm-row crm-between">
        <div>
          <strong>{c.name}</strong> <span className="crm-sub">template {c.template}</span>
          <div className="crm-sub">
            {seg.length ? seg.map(([k, v]) => `${k}: ${v}`).join(' · ') : 'All opted-in customers'} · {c.per_minute}/min
            {c.started_at && ` · started ${when(c.started_at)}`}
          </div>
        </div>
        <div className="crm-row">
          <Chip tone={STATUS_TONE[c.status]}>{c.status}</Chip>
          {c.mode === 'sandbox' && <Chip>sandbox</Chip>}
        </div>
      </div>
      {Object.keys(c.recipients).length > 0 && (
        <div className="crm-chips" aria-label="Recipients">
          {Object.entries(c.recipients).map(([k, v]) => (
            <Chip key={k} tone={k === 'failed' ? 'red' : k === 'sent' ? 'green' : ''}>
              {k}: {v}
            </Chip>
          ))}
          {Object.entries(c.delivery).map(([k, v]) => (
            <Chip key={`d-${k}`} tone="blue">
              {k}: {v}
            </Chip>
          ))}
        </div>
      )}
      <div className="crm-row">
        {c.status === 'draft' && (
          <>
            <button className="btn sm ghost" onClick={() => void look()}>
              <Eye size={13} aria-hidden="true" /> Preview audience
            </button>
            <button className="btn sm primary" disabled={busy} onClick={() => void start(false)}>
              <Send size={13} aria-hidden="true" /> Start…
            </button>
          </>
        )}
        {c.status === 'sending' && (
          <button className="btn sm danger" onClick={() => void stop()}>
            <Square size={13} aria-hidden="true" /> Stop
          </button>
        )}
      </div>
      {(preview || confirm) && (
        <div className="crm-confirm" role="group" aria-label="Audience">
          {(() => {
            const p = confirm || preview
            return (
              <>
                <span>
                  {p.count} recipient(s)
                  {Object.entries(p.excluded).length > 0 &&
                    ` · excluded: ${Object.entries(p.excluded)
                      .map(([k, v]) => `${v} ${k}`)
                      .join(', ')}`}
                  {p.count > 0 && ` · about ${p.minutes} min`}
                </span>
                <span className="crm-sub">{p.note}</span>
                {p.sample?.length > 0 && <span className="crm-sub">e.g. {p.sample.map((s) => s.name).join(', ')}</span>}
              </>
            )
          })()}
          {confirm && (
            <>
              <button className="btn sm primary" disabled={busy} onClick={() => void start(true)}>
                Confirm and send
              </button>
              <button className="btn sm ghost" onClick={() => setConfirm(null)}>
                Cancel
              </button>
            </>
          )}
        </div>
      )}
    </li>
  )
}

export function Campaigns() {
  const [rows, setRows] = useState(null)
  const [adding, setAdding] = useState(false)
  const load = useCallback(
    () =>
      api('/api/crm/campaigns')
        .then(setRows)
        .catch((e) => toast.err(e.message)),
    [],
  )
  useEffect(() => {
    void load()
    const t = setInterval(() => !document.hidden && void load(), 20000)
    return () => clearInterval(t)
  }, [load])
  return (
    <div className="crm-stack">
      <div className="crm-row crm-between">
        <p className="crm-note">
          <Megaphone size={13} aria-hidden="true" /> Templates must be approved in your WhatsApp Business account first.
          Customers without a recorded opt-in, or who opted out, are never included.
        </p>
        <button className="btn sm primary" onClick={() => setAdding(true)} disabled={adding}>
          <Plus size={14} aria-hidden="true" /> New campaign
        </button>
      </div>
      {adding && (
        <NewCampaign
          onDone={() => {
            setAdding(false)
            void load()
          }}
        />
      )}
      {rows === null && <p className="crm-empty">Loading…</p>}
      {rows?.length === 0 && !adding && <Empty>No campaigns yet.</Empty>}
      <ul className="crm-stack">
        {rows?.map((c) => (
          <Campaign key={c.id} c={c} reload={() => void load()} />
        ))}
      </ul>
    </div>
  )
}

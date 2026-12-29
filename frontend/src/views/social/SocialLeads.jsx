import { AlertTriangle, Copy, Handshake, Loader2, MessageSquareReply, Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Modal, PlatformMark, fmtDate, useSocialRef } from './shared'

const STAGES = ['new', 'contacted', 'qualified', 'won', 'lost', 'archived']
const TONE = { new: 'violet', contacted: 'cyan', qualified: 'blue', won: 'green', lost: '', archived: '' }

/** Enquiries from social media. Replies are drafted for you to review and send yourself — never sent automatically. */
export function SocialLeads() {
  const ref = useSocialRef()
  const [leads, setLeads] = useState(null)
  const [filter, setFilter] = useState('')
  const [editing, setEditing] = useState(null)
  const [posts, setPosts] = useState([])
  const load = useCallback(
    () =>
      api(`/api/social/leads${filter ? `?status=${filter}` : ''}`)
        .then(setLeads)
        .catch((e) => toast.err(e)),
    [filter],
  )
  useEffect(() => {
    load()
  }, [load])
  useEffect(() => {
    api('/api/social/posts?status=success,verification_required&limit=200')
      .then((r) => setPosts(r.items))
      .catch(() => {})
  }, [])
  const counts = (leads || []).reduce((acc, l) => ({ ...acc, [l.status]: (acc[l.status] || 0) + 1 }), {})
  return (
    <div className="page social-page">
      <PageHeader id="social-leads" cards={false} />
      <div className="row wrap toolbar" style={{ gap: 8 }}>
        <div className="seg" role="group" aria-label="Stage">
          <button className={!filter ? 'on' : ''} aria-pressed={!filter} onClick={() => setFilter('')}>
            All
          </button>
          {STAGES.map((s) => (
            <button
              key={s}
              className={filter === s ? 'on' : ''}
              aria-pressed={filter === s}
              onClick={() => setFilter(s)}
            >
              {s[0].toUpperCase() + s.slice(1)} {!filter && counts[s] ? `(${counts[s]})` : ''}
            </button>
          ))}
        </div>
        <button className="btn primary" onClick={() => setEditing({ status: 'new', platform: 'linkedin' })}>
          <Plus size={15} /> Add lead
        </button>
      </div>
      {!leads ? (
        <div className="skeleton" style={{ height: 120 }} />
      ) : leads.length === 0 ? (
        <div className="vid-empty">
          <Handshake size={28} />
          <b>{filter ? `No ${filter} leads` : 'No leads yet'}</b>
          <p className="muted small">
            When someone asks about your services in a comment or message, save it here. You can follow it from first
            contact to won, and let the AI draft a reply for you to check and send.
          </p>
        </div>
      ) : (
        <ul className="lead-list">
          {leads.map((l) => (
            <li key={l.id}>
              <button className="lead-row" onClick={() => setEditing(l)}>
                {l.platform && <PlatformMark id={l.platform} size={26} />}
                <span>
                  <b>
                    {l.name || l.contact}
                    {l.company && <span className="muted"> · {l.company}</span>}
                  </b>
                  <small className="muted">{l.message.slice(0, 140)}</small>
                </span>
                {l.sensitive && (
                  <span className="chip tiny amber" title="Pricing, complaint, legal or urgent: a person should reply">
                    <AlertTriangle size={12} /> needs you
                  </span>
                )}
                <span className={`chip tiny ${TONE[l.status]}`}>{l.status}</span>
                <small className="muted">{fmtDate(l.created_at, false)}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <LeadForm
          lead={editing}
          platforms={ref?.platforms || []}
          posts={posts}
          onClose={() => setEditing(null)}
          onSaved={(l) => {
            load()
            setEditing(l)
          }}
          onDeleted={() => {
            setEditing(null)
            load()
          }}
        />
      )}
    </div>
  )
}

function LeadForm({ lead, platforms, posts, onClose, onSaved, onDeleted }) {
  const [form, setForm] = useState({ ...lead })
  const [busy, setBusy] = useState('')
  useEffect(() => setForm({ ...lead }), [lead])
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  const save = async () => {
    setBusy('save')
    try {
      const body = {
        name: form.name || '',
        contact: form.contact || '',
        company: form.company || '',
        platform: form.platform || '',
        message: form.message || '',
        status: form.status,
        notes: form.notes || '',
        reply_draft: form.reply_draft || '',
        source_post_id: form.source_post_id || null,
      }
      const l = lead.id
        ? await api(`/api/social/leads/${lead.id}`, { method: 'PUT', json: body })
        : await api('/api/social/leads', { method: 'POST', json: body })
      toast.ok('Lead saved')
      onSaved(l)
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const draft = async () => {
    setBusy('draft')
    try {
      const l = await api(`/api/social/leads/${lead.id}/draft-reply`, { method: 'POST' })
      setForm(l)
      onSaved(l)
      toast.ok('Reply drafted — review it before sending')
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const remove = async () => {
    try {
      await api(`/api/social/leads/${lead.id}`, { method: 'DELETE' })
      onDeleted()
    } catch (e) {
      toast.err(e)
    }
  }
  return (
    <Modal
      title={lead.id ? form.name || form.contact || 'Lead' : 'New lead'}
      onClose={onClose}
      footer={
        <div className="row wrap" style={{ gap: 8, width: '100%' }}>
          <button className="btn primary" disabled={!!busy || !(form.name || form.contact)} onClick={save}>
            {busy === 'save' && <Loader2 size={15} className="spin" />} Save
          </button>
          {lead.id && (
            <button className="btn" disabled={!!busy || !form.message} onClick={draft}>
              {busy === 'draft' ? <Loader2 size={15} className="spin" /> : <MessageSquareReply size={15} />} Draft a
              reply
            </button>
          )}
          <span style={{ flex: 1 }} />
          {lead.id && (
            <button className="btn ghost danger" onClick={remove}>
              <Trash2 size={15} /> Delete
            </button>
          )}
        </div>
      }
    >
      <div className="form-grid">
        <label className="field">
          Name
          <input value={form.name || ''} onChange={set('name')} />
        </label>
        <label className="field">
          Contact (handle or email)
          <input value={form.contact || ''} onChange={set('contact')} />
        </label>
        <label className="field">
          Company
          <input value={form.company || ''} onChange={set('company')} />
        </label>
        <label className="field">
          Platform
          <select value={form.platform || ''} onChange={set('platform')}>
            <option value="">—</option>
            {platforms.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value="website">Website</option>
            <option value="email">Email</option>
          </select>
        </label>
        <label className="field">
          Stage
          <select value={form.status} onChange={set('status')}>
            {STAGES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="field">
          From post
          <select value={form.source_post_id || ''} onChange={set('source_post_id')}>
            <option value="">— not linked —</option>
            {posts.map((p) => (
              <option key={p.id} value={p.id}>
                {p.platform_name}: {p.title}
              </option>
            ))}
          </select>
        </label>
        <label className="field full">
          Their message
          <textarea rows={4} value={form.message || ''} onChange={set('message')} />
        </label>
        {form.sensitive && (
          <p className="full check warn">
            <AlertTriangle size={14} /> Mentions pricing, a complaint, legal or urgent matters: reply personally. Drafts
            never promise prices, dates or commitments.
          </p>
        )}
        <label className="field full">
          Reply draft (you send it yourself)
          <textarea rows={5} value={form.reply_draft || ''} onChange={set('reply_draft')} />
        </label>
        {form.reply_draft && (
          <button
            type="button"
            className="btn ghost sm full"
            style={{ justifySelf: 'start' }}
            onClick={() =>
              navigator.clipboard
                .writeText(form.reply_draft)
                .then(() => toast.ok('Copied'))
                .catch(() => toast.err('Copy failed'))
            }
          >
            <Copy size={14} /> Copy reply
          </button>
        )}
        <label className="field full">
          Notes
          <textarea rows={2} value={form.notes || ''} onChange={set('notes')} />
        </label>
      </div>
    </Modal>
  )
}

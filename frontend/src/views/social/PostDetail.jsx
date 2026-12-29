import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api, getApiBase } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Metrics, Modal, PlatformName, StatusChip, fmtDate, toLocalInput, useSocialRef } from './shared'

export function mediaUrl(src) {
  return `${getApiBase()}${src}`
}

/** How a post will look: caption, hashtags, link and the attached graphic. */
export function PostPreview({ post, text }) {
  const slides = post.media?.slides || []
  return (
    <div className={`post-preview pf-${post.platform}`}>
      <div className="post-preview-head">
        <PlatformName id={post.platform} name={post.account?.handle || post.platform_name} size={22} />
      </div>
      <p className="post-preview-text">{text || post.final_text || post.caption}</p>
      {post.media?.video && (
        <video
          className="vid-player"
          src={mediaUrl(post.media.video)}
          poster={slides[0] ? mediaUrl(slides[0]) : undefined}
          aria-label={post.title || 'Video'}
          controls
          playsInline
          preload="none"
        />
      )}
      {!post.media?.video && slides.length > 0 && (
        <div className={`post-preview-media${slides.length > 1 ? ' multi' : ''}`}>
          {slides.slice(0, 4).map((src, i) => (
            <img key={src} src={mediaUrl(src)} alt={i === 0 ? post.alt_text || post.media?.alt_text : ''} />
          ))}
          {slides.length > 4 && <span className="more">+{slides.length - 4}</span>}
        </div>
      )}
    </div>
  )
}

/** Full post view with every lifecycle action allowed for its current status. */
export function PostDetail({ postId, onClose, onChanged }) {
  const ref = useSocialRef()
  const [post, setPost] = useState(null)
  const [busy, setBusy] = useState('')
  const [edit, setEdit] = useState(null)
  const [when, setWhen] = useState('')
  const [url, setUrl] = useState('')
  const [reason, setReason] = useState('')
  const [accounts, setAccounts] = useState([])
  const load = useCallback(
    () =>
      api(`/api/social/posts/${postId}`)
        .then(setPost)
        .catch((e) => toast.err(e)),
    [postId],
  )
  useEffect(() => {
    load()
    api('/api/social/accounts')
      .then(setAccounts)
      .catch(() => {})
  }, [load])

  const run = async (action, body, done) => {
    setBusy(action)
    try {
      const p = await api(`/api/social/posts/${postId}/${action}`, { method: 'POST', json: body || {} })
      setPost((old) => ({ ...old, ...p }))
      onChanged?.()
      toast.ok(done || 'Done')
      await load()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const save = async () => {
    setBusy('save')
    try {
      await api(`/api/social/posts/${postId}`, {
        method: 'PUT',
        json: { ...edit, hashtags: edit.hashtags.split(/[\s,]+/).filter(Boolean) },
      })
      setEdit(null)
      onChanged?.()
      toast.ok('Saved — checks ran again')
      await load()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const remove = async () => {
    setBusy('delete')
    try {
      await api(`/api/social/posts/${postId}`, { method: 'DELETE' })
      onChanged?.()
      onClose()
      toast.ok('Deleted')
    } catch (e) {
      toast.err(e)
      setBusy('')
    }
  }

  if (!post)
    return (
      <Modal title="Post" onClose={onClose} wide>
        <div className="skeleton" style={{ height: 240 }} />
      </Modal>
    )
  const s = post.status
  const editable = ['draft', 'pending_approval', 'approved', 'scheduled', 'failed', 'rejected'].includes(s)
  const v = post.verification || {}
  const checks = post.checks || {}
  const platformAccounts = accounts.filter((a) => a.platform === post.platform && a.status !== 'disconnected')
  const spin = (name) => (busy === name ? <Loader2 size={15} className="spin" /> : null)

  return (
    <Modal
      title={post.title || 'Post'}
      onClose={onClose}
      wide
      footer={
        <div className="row wrap" style={{ gap: 8, width: '100%' }}>
          {['draft', 'rejected', 'failed'].includes(s) && !post.platform_post_id && (
            <button className="btn" disabled={!!busy} onClick={() => run('submit', {}, 'Submitted')}>
              {spin('submit') || <ShieldCheck size={15} />} Submit for approval
            </button>
          )}
          {s === 'pending_approval' && (
            <>
              <button className="btn primary" disabled={!!busy} onClick={() => run('approve', {}, 'Approved')}>
                {spin('approve') || <CheckCircle2 size={15} />} Approve
              </button>
              <button className="btn ghost" disabled={!!busy} onClick={() => run('reject', { reason }, 'Rejected')}>
                {spin('reject') || <XCircle size={15} />} Reject
              </button>
            </>
          )}
          {['approved', 'failed'].includes(s) && post.can_publish && (
            <button className="btn primary" disabled={!!busy} onClick={() => run('publish', {}, 'Publish attempted')}>
              {spin('publish') || <Send size={15} />} Publish now
            </button>
          )}
          {s === 'scheduled' && (
            <>
              <button className="btn primary" disabled={!!busy} onClick={() => run('publish', {}, 'Publish attempted')}>
                {spin('publish') || <Send size={15} />} Publish now
              </button>
              <button className="btn ghost" disabled={!!busy} onClick={() => run('unschedule', {}, 'Unscheduled')}>
                Unschedule
              </button>
            </>
          )}
          {['pending', 'success', 'verification_required'].includes(s) && post.platform_post_id && (
            <button className="btn" disabled={!!busy} onClick={() => run('verify', {}, 'Verification ran')}>
              {spin('verify') || <RefreshCw size={15} />} Verify again
            </button>
          )}
          {s === 'success' && (
            <button className="btn ghost" disabled={!!busy} onClick={() => run('metrics', {}, 'Metrics refreshed')}>
              {spin('metrics') || <RefreshCw size={15} />} Refresh metrics
            </button>
          )}
          {post.post_url && (
            <a className="btn ghost" href={post.post_url} target="_blank" rel="noreferrer">
              <ExternalLink size={15} /> Open on {post.platform_name}
            </a>
          )}
          <span style={{ flex: 1 }} />
          {!['publishing', 'success', 'pending', 'verification_required'].includes(s) && (
            <button className="btn ghost danger" disabled={!!busy} onClick={remove}>
              {spin('delete') || <Trash2 size={15} />} Delete
            </button>
          )}
        </div>
      }
    >
      <div className="post-detail">
        <div className="stack">
          <div className="row wrap" style={{ gap: 8 }}>
            <StatusChip status={s} />
            <span className="chip tiny">{post.category}</span>
            <span className="chip tiny">{post.origin}</span>
            <span className="muted small">Content ID {post.group_id}</span>
          </div>
          {post.error && (
            <div className="alert">
              <AlertTriangle size={15} /> {post.error}
              {post.next_retry_at && <> · automatic retry {fmtDate(post.next_retry_at)}</>}
            </div>
          )}
          {edit ? (
            <div className="form-grid">
              <label className="field full">
                Title
                <input value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} />
              </label>
              <label className="field full">
                Caption
                <textarea
                  rows={8}
                  value={edit.caption}
                  onChange={(e) => setEdit({ ...edit, caption: e.target.value })}
                />
              </label>
              <label className="field">
                Hashtags
                <input value={edit.hashtags} onChange={(e) => setEdit({ ...edit, hashtags: e.target.value })} />
              </label>
              <label className="field">
                Link
                <input value={edit.link} onChange={(e) => setEdit({ ...edit, link: e.target.value })} />
              </label>
              <label className="field">
                Account
                <select
                  value={edit.account_id || ''}
                  onChange={(e) => setEdit({ ...edit, account_id: e.target.value || null })}
                >
                  <option value="">— choose —</option>
                  {platformAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.handle || a.label} ({a.status})
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Category
                <select value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })}>
                  {(ref?.categories || []).map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="field full">
                Alt text (image description)
                <textarea
                  rows={2}
                  value={edit.alt_text}
                  onChange={(e) => setEdit({ ...edit, alt_text: e.target.value })}
                />
              </label>
              <div className="row full" style={{ gap: 8 }}>
                <button className="btn primary" disabled={busy === 'save'} onClick={save}>
                  {spin('save')} Save changes
                </button>
                <button className="btn ghost" onClick={() => setEdit(null)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <>
              <PostPreview post={post} />
              {editable && (
                <button
                  className="btn ghost sm"
                  style={{ alignSelf: 'flex-start' }}
                  onClick={() =>
                    setEdit({
                      title: post.title,
                      caption: post.caption,
                      hashtags: post.hashtags.join(' '),
                      link: post.link,
                      account_id: post.account_id,
                      category: post.category,
                      alt_text: post.alt_text,
                    })
                  }
                >
                  Edit post
                </button>
              )}
            </>
          )}
        </div>

        <aside className="stack">
          <section className="panel tight">
            <h3>Checks</h3>
            <p className="small muted">
              {checks.length ?? 0} / {checks.limit ?? '—'} characters · {checks.hashtag_count ?? 0} hashtags
            </p>
            {(checks.errors || []).map((e) => (
              <p key={e} className="check err">
                <XCircle size={14} /> {e}
              </p>
            ))}
            {(checks.warnings || []).map((w) => (
              <p key={w} className="check warn">
                <AlertTriangle size={14} /> {w}
              </p>
            ))}
            {checks.ok && !(checks.warnings || []).length && (
              <p className="check ok">
                <CheckCircle2 size={14} /> Meets {post.platform_name}'s rules
              </p>
            )}
            {post.risk_flags.length > 0 && (
              <>
                <h4>Needs a person's approval</h4>
                {post.risk_flags.map((f) => (
                  <p key={f.code + f.match} className="check warn">
                    <ShieldCheck size={14} /> {f.message} <i>“{f.match}”</i>
                  </p>
                ))}
              </>
            )}
            {s === 'pending_approval' && (
              <label className="field">
                Reason (if rejecting)
                <input value={reason} onChange={(e) => setReason(e.target.value)} />
              </label>
            )}
          </section>

          {['approved', 'scheduled'].includes(s) && post.can_publish && (
            <section className="panel tight">
              <h3>
                <CalendarClock size={15} /> Schedule
              </h3>
              {post.scheduled_at && <p className="small">Scheduled for {fmtDate(post.scheduled_at)}</p>}
              <div className="row wrap" style={{ gap: 6 }}>
                <input
                  type="datetime-local"
                  aria-label="Publish at"
                  value={when}
                  min={toLocalInput(new Date())}
                  onChange={(e) => setWhen(e.target.value)}
                />
                <button
                  className="btn sm"
                  disabled={!when || !!busy}
                  onClick={() => run('schedule', { at: new Date(when).toISOString() }, 'Scheduled')}
                >
                  Set time
                </button>
                <button className="btn sm ghost" disabled={!!busy} onClick={() => run('schedule', {}, 'Scheduled')}>
                  Next free slot
                </button>
              </div>
            </section>
          )}

          {post.platform === 'youtube' &&
            !post.can_publish &&
            ['approved', 'scheduled', 'verification_required'].includes(s) && (
              <section className="panel tight">
                <h3>Uploaded it yourself?</h3>
                <p className="small muted">
                  This post has no video attached. Make one in the Video studio and post it from there, or upload it to
                  YouTube yourself and paste its URL here. It is checked publicly.
                </p>
                <input placeholder="https://youtu.be/…" value={url} onChange={(e) => setUrl(e.target.value)} />
                <button className="btn sm" disabled={!url || !!busy} onClick={() => run('mark-published', { url })}>
                  {spin('mark-published')} Mark as published
                </button>
              </section>
            )}

          {(post.platform_post_id || s === 'verification_required') && (
            <section className={`panel tight verify-${v.status || 'none'}`}>
              <h3>Verification</h3>
              <p>
                <StatusChip status={s} />
              </p>
              {post.platform_post_id && (
                <p className="small">
                  Platform post ID: <code>{post.platform_post_id}</code>
                </p>
              )}
              {v.method && (
                <p className="small">
                  <b>Method:</b> {v.method}
                </p>
              )}
              {v.detail && <p className="small">{v.detail}</p>}
              {v.limitation && <p className="small muted">{v.limitation}</p>}
              {v.checked_at && <p className="small muted">Checked {fmtDate(v.checked_at)}</p>}
              {s === 'verification_required' && (
                <>
                  <p className="small">
                    Open the account on {post.platform_name}. If you can see the post, paste its URL and confirm.
                  </p>
                  <input placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} />
                  <div className="row wrap" style={{ gap: 6 }}>
                    <button
                      className="btn sm primary"
                      disabled={!!busy || (!url && !post.post_url)}
                      onClick={() => run('confirm', { url }, 'Confirmed')}
                    >
                      I can see it — confirm
                    </button>
                    {!post.platform_post_id && post.can_publish && (
                      <button
                        className="btn sm ghost"
                        disabled={!!busy}
                        onClick={() => run('publish', { force: true }, 'Publish attempted')}
                        title="Only if you checked that the post is NOT on the platform"
                      >
                        It's not there — publish again
                      </button>
                    )}
                  </div>
                </>
              )}
            </section>
          )}

          {s === 'success' && (
            <section className="panel tight">
              <h3>Metrics</h3>
              <Metrics metrics={post.metrics} at={post.metrics_at} />
            </section>
          )}

          <section className="panel tight">
            <h3>Details</h3>
            <dl className="kv">
              <dt>Account</dt>
              <dd>{post.account ? `${post.account.handle} (${post.account.status})` : 'not chosen'}</dd>
              <dt>Created</dt>
              <dd>{fmtDate(post.created_at)}</dd>
              <dt>Scheduled</dt>
              <dd>{fmtDate(post.scheduled_at)}</dd>
              <dt>Published</dt>
              <dd>{fmtDate(post.published_at)}</dd>
              <dt>Approved by</dt>
              <dd>{post.approved_by || '—'}</dd>
              <dt>Attempts</dt>
              <dd>{post.attempts}</dd>
            </dl>
            {post.sources.length > 0 && (
              <>
                <h4>Sources</h4>
                <ul className="plain small">
                  {post.sources.map((src) => (
                    <li key={src.url}>
                      <a href={src.url} target="_blank" rel="noreferrer">
                        {src.title || src.url}
                      </a>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          {post.activity?.length > 0 && (
            <section className="panel tight">
              <h3>History</h3>
              <ul className="timeline">
                {post.activity.map((a) => (
                  <li key={a.id} className={a.level}>
                    <b>{a.event}</b> {a.detail}
                    <small>{fmtDate(a.created_at)}</small>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </Modal>
  )
}

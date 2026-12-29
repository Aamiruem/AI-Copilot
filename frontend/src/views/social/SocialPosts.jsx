import { CheckCircle2, Download, ExternalLink, Film, Loader2, Search } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { api, download } from '../../lib/api'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import { PostDetail, mediaUrl } from './PostDetail'
import { PlatformMark, StatusChip, fmtDate, useSocialRef } from './shared'

const TABS = [
  ['', 'All'],
  ['pending_approval', 'Needs approval'],
  ['approved', 'Approved'],
  ['scheduled', 'Scheduled'],
  ['success', 'Published'],
  ['pending,publishing', 'Pending'],
  ['verification_required', 'Verify'],
  ['failed', 'Failed'],
  ['draft', 'Drafts'],
  ['rejected', 'Rejected'],
]

/** Searchable publishing history with approvals, failures and verification in one place. */
export function SocialPosts({ initialStatus, initialPost }) {
  const ref = useSocialRef()
  const [status, setStatus] = useState(initialStatus || '')
  const [platform, setPlatform] = useState('')
  const [q, setQ] = useState('')
  const [data, setData] = useState(null)
  const [open, setOpen] = useState(initialPost || null)
  const [selected, setSelected] = useState([])
  const [bulk, setBulk] = useState('')
  useEffect(() => setStatus(initialStatus || ''), [initialStatus])

  const load = useCallback(() => {
    const params = new URLSearchParams()
    if (status) params.set('status', status)
    if (platform) params.set('platform', platform)
    if (q.trim()) params.set('q', q.trim())
    api(`/api/social/posts?${params}`)
      .then(setData)
      .catch((e) => toast.err(e))
  }, [status, platform, q])
  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0)
    return () => clearTimeout(t)
  }, [load, q])
  useEffect(() => live.on('social', load), [load])

  const runBulk = async (action) => {
    setBulk(action)
    let ok = 0
    const errors = []
    for (const id of selected) {
      try {
        await api(`/api/social/posts/${id}/${action}`, { method: 'POST', json: {} })
        ok += 1
      } catch (e) {
        errors.push(e.message)
      }
    }
    setBulk('')
    setSelected([])
    load()
    if (ok) toast.ok(`${action === 'approve' ? 'Approved' : 'Published/attempted'} ${ok} post(s)`)
    if (errors.length) toast.err(`${errors.length} failed: ${errors[0]}`)
  }

  const items = data?.items || []
  const toggle = (id) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
  return (
    <div className="page">
      <PageHeader id="social-posts" cards={false} />
      <div className="tabbar" role="tablist">
        {TABS.map(([id, label]) => (
          <button
            key={id || 'all'}
            role="tab"
            aria-selected={status === id}
            className={status === id ? 'on' : ''}
            onClick={() => {
              setStatus(id)
              setSelected([])
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="row wrap toolbar" style={{ gap: 8 }}>
        <label className="search-input">
          <Search size={15} />
          <input
            aria-label="Search posts"
            placeholder="Search title, caption, post ID or content ID"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <select aria-label="Platform" value={platform} onChange={(e) => setPlatform(e.target.value)}>
          <option value="">All platforms</option>
          {(ref?.platforms || []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <button className="btn ghost" onClick={() => download('/api/social/report.csv?days=365', 'social-posts.csv')}>
          <Download size={15} /> Export CSV
        </button>
        {selected.length > 0 && (
          <>
            <span className="muted small">{selected.length} selected</span>
            <button className="btn sm" disabled={!!bulk} onClick={() => runBulk('approve')}>
              {bulk === 'approve' ? <Loader2 size={14} className="spin" /> : <CheckCircle2 size={14} />} Approve
            </button>
            <button className="btn sm" disabled={!!bulk} onClick={() => runBulk('publish')}>
              {bulk === 'publish' && <Loader2 size={14} className="spin" />} Publish now
            </button>
          </>
        )}
      </div>
      {!data ? (
        <div className="skeleton" style={{ height: 200 }} />
      ) : items.length === 0 ? (
        <div className="empty-state">
          <p>No posts here yet.</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table posts-table">
            <thead>
              <tr>
                <th aria-label="Select" />
                <th>Post</th>
                <th>Platform</th>
                <th>Status</th>
                <th>When</th>
                <th>Engagement</th>
                <th aria-label="Open" />
              </tr>
            </thead>
            <tbody>
              {items.map((p) => {
                const eng = ['likes', 'comments', 'shares', 'reposts', 'saves', 'quotes'].reduce(
                  (n, k) => n + (p.metrics[k] || 0),
                  0,
                )
                return (
                  <tr key={p.id}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select ${p.title}`}
                        checked={selected.includes(p.id)}
                        onChange={() => toggle(p.id)}
                      />
                    </td>
                    <td>
                      <button className="post-cell" onClick={() => setOpen(p.id)}>
                        {p.media?.slides?.[0] && <img src={mediaUrl(p.media.slides[0])} alt="" />}
                        <span>
                          <b>
                            {p.media?.video && <Film size={13} aria-label="Video" />} {p.title || '(untitled)'}
                          </b>
                          <small className="muted">{p.caption.slice(0, 110)}</small>
                          {p.risk_flags.length > 0 && (
                            <small className="warn-text">{p.risk_flags.length} item(s) need your review</small>
                          )}
                          {p.error && <small className="err-text">{p.error.slice(0, 120)}</small>}
                        </span>
                      </button>
                    </td>
                    <td>
                      <span className="row" style={{ gap: 6 }}>
                        <PlatformMark id={p.platform} size={20} />
                        <small>{p.account?.handle || p.platform_name}</small>
                      </span>
                    </td>
                    <td>
                      <StatusChip status={p.status} />
                    </td>
                    <td>
                      <small>
                        {p.published_at
                          ? `Published ${fmtDate(p.published_at)}`
                          : p.scheduled_at
                            ? `Scheduled ${fmtDate(p.scheduled_at)}`
                            : `Created ${fmtDate(p.created_at)}`}
                      </small>
                    </td>
                    <td>{Object.keys(p.metrics).length ? eng.toLocaleString() : <span className="muted">—</span>}</td>
                    <td>
                      {p.post_url && (
                        <a
                          className="icon-btn"
                          href={p.post_url}
                          target="_blank"
                          rel="noreferrer"
                          aria-label="Open on platform"
                        >
                          <ExternalLink size={15} />
                        </a>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {data.total > items.length && (
            <p className="muted small">
              Showing {items.length} of {data.total}. Narrow the search to find older posts.
            </p>
          )}
        </div>
      )}
      {open && <PostDetail postId={open} onClose={() => setOpen(null)} onChanged={load} />}
    </div>
  )
}

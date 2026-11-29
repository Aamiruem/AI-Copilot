import { ExternalLink, Inbox, Loader2, Mail, Newspaper, Plus, Save, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Markdown } from '../components/Markdown'
import { PageHeader } from '../components/PageHeader'
import { api } from '../lib/api'
import { timeAgo } from '../lib/agents'
import { toast } from '../lib/toast'

const blank = () => ({ title: '', slug: '', summary: '', body: '', tags: '', status: 'draft' })

/** Admin: blog posts for the public website and the contact-form inbox. */
export function SiteContent() {
  const [tab, setTab] = useState('posts')
  return (
    <div className="page">
      <PageHeader id="admin-content" />
      <div className="tabbar" role="tablist">
        <button
          role="tab"
          aria-selected={tab === 'posts'}
          className={tab === 'posts' ? 'on' : ''}
          onClick={() => setTab('posts')}
        >
          <Newspaper size={14} /> Blog posts
        </button>
        <button
          role="tab"
          aria-selected={tab === 'inbox'}
          className={tab === 'inbox' ? 'on' : ''}
          onClick={() => setTab('inbox')}
        >
          <Inbox size={14} /> Contact inbox
        </button>
      </div>
      {tab === 'posts' ? <Posts /> : <ContactInbox />}
    </div>
  )
}

function Posts() {
  const [posts, setPosts] = useState(null)
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState('')
  const load = useCallback(() => {
    api('/api/admin/posts')
      .then(setPosts)
      .catch((e) => setError(e.message))
  }, [])
  useEffect(load, [load])

  async function edit(id) {
    try {
      const p = await api(`/api/admin/posts/${id}`)
      setDraft({ ...p, tags: p.tags.join(', ') })
    } catch (e) {
      toast.err(e)
    }
  }

  async function save(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    const body = {
      ...draft,
      tags: draft.tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    }
    try {
      const saved = draft.id
        ? await api(`/api/admin/posts/${draft.id}`, { method: 'PUT', json: body })
        : await api('/api/admin/posts', { method: 'POST', json: body })
      toast.ok(saved.status === 'published' ? 'Published' : 'Draft saved')
      setDraft({ ...saved, tags: saved.tags.join(', ') })
      load()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function remove(id) {
    try {
      await api(`/api/admin/posts/${id}`, { method: 'DELETE' })
      toast.ok('Post deleted')
      setConfirm('')
      if (draft?.id === id) setDraft(null)
      load()
    } catch (e) {
      toast.err(e)
    }
  }

  return (
    <div className="grid-2 case-grid">
      <section className="panel stack">
        <div className="panel-head">
          <h3>Posts</h3>
          <button className="btn primary sm" onClick={() => setDraft(blank())}>
            <Plus size={14} /> New post
          </button>
        </div>
        {error && !draft && <div className="alert">{error}</div>}
        {posts === null ? (
          <div className="skeleton" style={{ height: 100 }} />
        ) : (
          <ul className="case-list">
            {posts.map((p) => (
              <li key={p.id}>
                <button className={draft?.id === p.id ? 'on' : ''} onClick={() => void edit(p.id)}>
                  <Newspaper size={16} />
                  <span>
                    <b>{p.title}</b>
                    <small className="muted">
                      /blog/{p.slug} · updated {timeAgo(p.updated_at)}
                    </small>
                  </span>
                  <span className={`chip tiny ${p.status === 'published' ? 'green' : ''}`}>{p.status}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="panel stack">
        {!draft ? (
          <p className="muted">Select a post to edit, or create a new one. Drafts are never visible to the public.</p>
        ) : (
          <form className="stack" onSubmit={save}>
            <div className="panel-head">
              <h3>{draft.id ? 'Edit post' : 'New post'}</h3>
              <div className="row" style={{ gap: 6 }}>
                {draft.id && draft.status === 'published' && (
                  <a className="btn ghost sm" href={`/blog/${draft.slug}`} target="_blank" rel="noreferrer">
                    <ExternalLink size={14} /> View
                  </a>
                )}
                {draft.id &&
                  (confirm === draft.id ? (
                    <>
                      <button type="button" className="btn danger sm" onClick={() => void remove(draft.id)}>
                        Delete
                      </button>
                      <button type="button" className="btn ghost sm" onClick={() => setConfirm('')}>
                        Keep
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="Delete post"
                      onClick={() => setConfirm(draft.id)}
                    >
                      <Trash2 size={16} />
                    </button>
                  ))}
                <button type="button" className="icon-btn" aria-label="Close editor" onClick={() => setDraft(null)}>
                  <X size={16} />
                </button>
              </div>
            </div>
            <label className="field">
              Title
              <input
                required
                minLength={3}
                maxLength={200}
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
            </label>
            <div className="form-grid">
              <label className="field">
                Address (slug)
                <input
                  value={draft.slug}
                  placeholder="made from the title"
                  onChange={(e) => setDraft({ ...draft, slug: e.target.value })}
                />
              </label>
              <label className="field">
                Tags (comma separated)
                <input value={draft.tags} onChange={(e) => setDraft({ ...draft, tags: e.target.value })} />
              </label>
            </div>
            <label className="field">
              Summary (used as the search-engine description)
              <input
                maxLength={400}
                value={draft.summary}
                onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
              />
            </label>
            <label className="field">
              Article (Markdown)
              <textarea rows={12} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
            </label>
            {draft.body && (
              <details>
                <summary className="small">Preview</summary>
                <div className="site-article">
                  <Markdown text={draft.body} />
                </div>
              </details>
            )}
            <div className="seg" role="radiogroup" aria-label="Status">
              {['draft', 'published'].map((s) => (
                <button
                  type="button"
                  key={s}
                  role="radio"
                  aria-checked={draft.status === s}
                  className={draft.status === s ? 'on' : ''}
                  onClick={() => setDraft({ ...draft, status: s })}
                >
                  {s === 'draft' ? 'Draft' : 'Published'}
                </button>
              ))}
            </div>
            {error && <div className="alert">{error}</div>}
            <button className="btn primary" disabled={busy}>
              {busy ? <Loader2 size={16} className="spin" /> : <Save size={16} />} Save
            </button>
          </form>
        )}
      </section>
    </div>
  )
}

const STATUSES = ['new', 'read', 'replied', 'archived']

function ContactInbox() {
  const [filter, setFilter] = useState('new')
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    api(`/api/admin/contact?status=${filter}&page=${page}`)
      .then(setData)
      .catch((e) => setError(e.message))
  }, [filter, page])
  useEffect(load, [load])

  async function setStatus(m, status) {
    try {
      await api(`/api/admin/contact/${m.id}`, { method: 'PATCH', json: { status } })
      load()
    } catch (e) {
      toast.err(e)
    }
  }

  return (
    <section className="panel stack">
      <div className="seg" role="radiogroup" aria-label="Filter">
        {[...STATUSES, ''].map((s) => (
          <button
            key={s || 'all'}
            role="radio"
            aria-checked={filter === s}
            className={filter === s ? 'on' : ''}
            onClick={() => {
              setFilter(s)
              setPage(1)
            }}
          >
            {s || 'all'} {s && data?.counts?.[s] ? `(${data.counts[s]})` : ''}
          </button>
        ))}
      </div>
      {error && <div className="alert">{error}</div>}
      {!data ? (
        <div className="skeleton" style={{ height: 100 }} />
      ) : data.items.length === 0 ? (
        <p className="muted">No messages here.</p>
      ) : (
        data.items.map((m) => (
          <article key={m.id} className="inbox-item">
            <div className="row between">
              <b>
                {m.name} {m.company && <span className="muted">· {m.company}</span>}
              </b>
              <span className="row" style={{ gap: 6 }}>
                <span className="chip tiny">{m.topic}</span>
                <small className="muted">{timeAgo(m.created_at)}</small>
              </span>
            </div>
            <p className="pre">{m.message}</p>
            <div className="row" style={{ gap: 6 }}>
              <a
                className="btn ghost sm"
                href={`mailto:${m.email}?subject=${encodeURIComponent('Re: your message')}`}
                onClick={() => m.status === 'new' && void setStatus(m, 'read')}
              >
                <Mail size={14} /> Reply to {m.email}
              </a>
              {STATUSES.filter((s) => s !== m.status).map((s) => (
                <button key={s} className="btn ghost sm" onClick={() => void setStatus(m, s)}>
                  Mark {s}
                </button>
              ))}
            </div>
          </article>
        ))
      )}
      {data && data.pages > 1 && (
        <div className="row">
          <button className="btn ghost sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </button>
          <span className="muted small">
            Page {data.page} of {data.pages}
          </span>
          <button className="btn ghost sm" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>
            Next
          </button>
        </div>
      )}
    </section>
  )
}

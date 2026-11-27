import { BookOpen, Search, Trash2, Upload } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { timeAgo } from '../lib/agents'
export function Knowledge() {
  const [docs, setDocs] = useState([])
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    api('/api/knowledge')
      .then(setDocs)
      .catch((e) => setError(e.message))
  }, [])
  useEffect(load, [load])
  async function add(e) {
    e.preventDefault()
    try {
      await api('/api/knowledge', { method: 'POST', json: { title, content } })
      setTitle('')
      setContent('')
      load()
    } catch (err) {
      setError(err.message)
    }
  }
  async function upload(file) {
    if (file.size > 2_000_000) {
      setError('File too large (max 2 MB of text).')
      return
    }
    const text = await file.text()
    try {
      await api('/api/knowledge', {
        method: 'POST',
        json: { title: file.name, content: text, source: `upload:${file.name}` },
      })
      load()
    } catch (err) {
      setError(err.message)
    }
  }
  async function search(e) {
    e.preventDefault()
    if (!query.trim()) return
    try {
      setHits(await api(`/api/knowledge/search?q=${encodeURIComponent(query)}`))
    } catch (err) {
      setError(err.message)
    }
  }
  async function remove(id) {
    await api(`/api/knowledge/${id}`, { method: 'DELETE' }).catch((e) => setError(e.message))
    load()
  }
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Memory · RAG</div>
          <h1>Knowledge base</h1>
          <p className="sub">
            Notes, policies and documents your agents can search with <code>knowledge_search</code>.
          </p>
        </div>
      </header>
      {error && <div className="alert">{error}</div>}

      <div className="grid-2">
        <form className="panel stack" onSubmit={add}>
          <div className="panel-head">
            <h3>Add knowledge</h3>
            <label className="btn ghost sm upload">
              <Upload size={14} /> Upload .txt / .md
              <input
                type="file"
                accept=".txt,.md,.csv,.json,.log"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) void upload(f)
                  e.target.value = ''
                }}
              />
            </label>
          </div>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title (e.g. Refund policy)"
            aria-label="Title"
          />
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={8}
            placeholder="Paste text…"
            aria-label="Content"
          />
          <button className="btn primary" disabled={!title.trim() || !content.trim()}>
            Save to memory
          </button>
        </form>

        <div className="panel stack">
          <div className="panel-head">
            <h3>Test retrieval</h3>
          </div>
          <form className="search-row" onSubmit={search}>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Ask the knowledge base…"
              aria-label="Search"
            />
            <button className="btn ghost">
              <Search size={15} />
            </button>
          </form>
          {hits && hits.length === 0 && <p className="muted small">No matching passages.</p>}
          {hits?.map((h, i) => (
            <div key={i} className="hit">
              <b>{h.title}</b> <span className="muted small">score {h.score}</span>
              <p>{h.text}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <h3>Documents</h3>
          <span className="muted small">{docs.length}</span>
        </div>
        {docs.length === 0 && (
          <div className="empty">
            <BookOpen size={26} />
            <span>No documents yet.</span>
          </div>
        )}
        <ul className="doc-list">
          {docs.map((d) => (
            <li key={d.id}>
              <div>
                <b>{d.title}</b>
                <small className="muted">
                  {' '}
                  · {d.source} · {d.chars.toLocaleString()} chars · {timeAgo(d.created_at)}
                </small>
                <p className="muted small">{d.preview}</p>
              </div>
              <button className="icon-btn" aria-label="Delete document" onClick={() => void remove(d.id)}>
                <Trash2 size={15} />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

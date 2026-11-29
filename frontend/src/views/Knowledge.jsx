import { BookOpen, FileUp, Loader2, RefreshCw, Search, Sparkles, Trash2, Type } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { KnowledgeAsk } from '../components/KnowledgeAsk'
import { PageHero } from '../components/Media'
import { api } from '../lib/api'
import { IMAGES } from '../lib/images'
import { timeAgo } from '../lib/agents'

function size(bytes) {
  if (!bytes) return ''
  return bytes > 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
}

/** RAG workspace: upload documents, see indexing state, test hybrid retrieval. */
export function Knowledge() {
  const [docs, setDocs] = useState([])
  const [status, setStatus] = useState(null)
  const [uploads, setUploads] = useState([]) // {name, state: 'uploading'|'done'|'error', message}
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [query, setQuery] = useState('')
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const fileRef = useRef(null)

  const load = useCallback(() => {
    Promise.all([api('/api/knowledge'), api('/api/knowledge/status')])
      .then(([d, s]) => {
        setDocs(d)
        setStatus(s)
      })
      .catch((e) => setError(e.message))
  }, [])
  useEffect(load, [load])

  async function uploadFiles(files) {
    for (const file of files) {
      setUploads((u) => [{ name: file.name, state: 'uploading' }, ...u].slice(0, 8))
      const form = new FormData()
      form.append('file', file)
      try {
        const doc = await api('/api/knowledge/upload', { method: 'POST', form })
        setUploads((u) =>
          u.map((x) =>
            x.name === file.name && x.state === 'uploading'
              ? { ...x, state: 'done', message: `${doc.chunks} passages${doc.embedded ? ' · embedded' : ''}` }
              : x,
          ),
        )
      } catch (e) {
        setUploads((u) =>
          u.map((x) =>
            x.name === file.name && x.state === 'uploading' ? { ...x, state: 'error', message: e.message } : x,
          ),
        )
      }
    }
    load()
  }

  async function addText(e) {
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

  async function search(e) {
    e.preventDefault()
    if (!query.trim()) return
    setBusy('search')
    try {
      setResult(await api(`/api/knowledge/hybrid-search?q=${encodeURIComponent(query)}&k=6`))
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  async function reindex(id) {
    setBusy(id)
    try {
      await api(`/api/knowledge/${id}/reindex`, { method: 'POST' })
      load()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  async function remove(id) {
    await api(`/api/knowledge/${id}`, { method: 'DELETE' }).catch((e) => setError(e.message))
    load()
  }

  const accept = status?.supported_types.join(',')

  return (
    <div className="page">
      <PageHero
        id="knowledge"
        image={IMAGES.knowledgeRag}
        eyebrow="AI Knowledge RAG"
        title="Knowledge base"
        sub="Upload documents once. Ask them anything, and every agent with knowledge_search answers from them with citations."
      />
      <KnowledgeAsk />
      {status && (
        <div className={`banner static ${status.semantic_search ? 'ok' : ''}`}>
          <Sparkles size={15} />
          {status.semantic_search ? (
            <span>
              Hybrid search is on: keyword (BM25) + semantic vectors from <code>{status.embedding_model}</code>, merged
              with reciprocal-rank fusion. {status.embedded_documents}/{status.documents} documents embedded.
            </span>
          ) : (
            <span>
              Keyword search only. Set <code>EMBEDDING_MODEL</code> (e.g. <code>nomic-embed-text</code> on Ollama) in{' '}
              <code>backend/.env</code> to add semantic search, then re-index.
            </span>
          )}
        </div>
      )}
      {error && <div className="alert">{error}</div>}

      <div className="grid-2">
        <div className="panel stack">
          <div className="panel-head">
            <h3>
              <FileUp size={15} /> Upload documents
            </h3>
            <span className="muted small">max {status?.max_upload_mb ?? 10} MB each</span>
          </div>
          <button
            type="button"
            className={`dropzone ${dragging ? 'over' : ''}`}
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragging(false)
              void uploadFiles([...e.dataTransfer.files])
            }}
          >
            <FileUp size={26} />
            <b>Drop files here or click to browse</b>
            <span className="muted small">
              {status ? status.supported_types.join(' · ') : 'PDF · DOCX · XLSX · CSV · TXT · MD · HTML'}
            </span>
          </button>
          <input
            ref={fileRef}
            type="file"
            multiple
            accept={accept}
            hidden
            onChange={(e) => {
              void uploadFiles([...e.target.files])
              e.target.value = ''
            }}
          />
          {uploads.map((u, i) => (
            <div key={`${u.name}-${i}`} className={`upload-row ${u.state}`}>
              {u.state === 'uploading' ? <Loader2 size={14} className="spin" /> : <span className="dot" />}
              <b>{u.name}</b>
              <span className="muted small">{u.state === 'uploading' ? 'extracting & indexing…' : u.message}</span>
            </div>
          ))}
          <details>
            <summary className="muted small">
              <Type size={12} /> Or paste text
            </summary>
            <form className="stack" onSubmit={addText}>
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" aria-label="Title" />
              <textarea
                value={content}
                onChange={(e) => setContent(e.target.value)}
                rows={5}
                placeholder="Paste text…"
                aria-label="Content"
              />
              <button className="btn primary" disabled={!title.trim() || !content.trim()}>
                Save to knowledge base
              </button>
            </form>
          </details>
        </div>

        <div className="panel stack">
          <div className="panel-head">
            <h3>
              <Search size={15} /> Test retrieval
            </h3>
            {result && <span className={`chip ${result.mode === 'hybrid' ? 'cyan' : 'blue'}`}>{result.mode}</span>}
          </div>
          <form className="search-row" onSubmit={search}>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Ask your documents…"
              aria-label="Search query"
            />
            <button className="btn ghost" aria-label="Run search">
              {busy === 'search' ? <Loader2 size={15} className="spin" /> : <Search size={15} />}
            </button>
          </form>
          {result && result.hits.length === 0 && <p className="muted small">No matching passages.</p>}
          {result?.hits.map((h, i) => (
            <div key={`${h.doc_id}-${h.chunk}`} className="hit">
              <b>
                [{i + 1}] {h.title}
              </b>{' '}
              <span className="muted small">
                passage {h.chunk + 1} · keyword #{h.keyword_rank ?? '—'} · vector #{h.vector_rank ?? '—'}
              </span>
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
            <span>No documents yet — upload a PDF, Word or Excel file to get started.</span>
          </div>
        )}
        <ul className="doc-list">
          {docs.map((d) => (
            <li key={d.id}>
              <div>
                <b>{d.title}</b>
                <small className="muted">
                  {' '}
                  · {d.filename || d.source} · {size(d.size_bytes) || `${d.chars.toLocaleString()} chars`} · {d.chunks}{' '}
                  passages · {d.embedded ? <span className="cyan-t">embedded</span> : 'keyword index'} ·{' '}
                  {timeAgo(d.created_at)}
                </small>
                <p className="muted small">{d.preview}</p>
              </div>
              <div className="row-actions">
                <button
                  className="icon-btn"
                  aria-label="Re-index document"
                  title="Re-index"
                  onClick={() => void reindex(d.id)}
                >
                  {busy === d.id ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
                </button>
                <button className="icon-btn" aria-label="Delete document" onClick={() => void remove(d.id)}>
                  <Trash2 size={15} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

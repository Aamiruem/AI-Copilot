import {
  BookOpen,
  Check,
  ClipboardPaste,
  Clock,
  Copy,
  Database,
  Eye,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FileUp,
  GitMerge,
  Globe,
  HardDrive,
  Hash,
  Layers,
  Library,
  Link2,
  Loader2,
  NotebookPen,
  Pencil,
  Presentation,
  RefreshCw,
  ScanSearch,
  Search,
  Sparkles,
  Trash2,
  Type,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useConfirm } from '../components/chat/ChatModal'
import { KnowledgeAsk } from '../components/KnowledgeAsk'
import { PageHero } from '../components/Media'
import { timeAgo } from '../lib/agents'
import { api } from '../lib/api'
import { IMAGES } from '../lib/images'
import { toast } from '../lib/toast'
import './knowledge.css'

function size(bytes) {
  if (!bytes) return '0 KB'
  return bytes > 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// File kinds: icon + hue for the library, the filters and the viewer.
const KINDS = {
  pdf: { label: 'PDF', icon: FileText, hue: 0 },
  word: { label: 'Word', icon: FileText, hue: 215 },
  sheet: { label: 'Sheets', icon: FileSpreadsheet, hue: 145 },
  slides: { label: 'Slides', icon: Presentation, hue: 25 },
  web: { label: 'Web', icon: Globe, hue: 190 },
  text: { label: 'Text', icon: FileCode2, hue: 230 },
  note: { label: 'Notes', icon: NotebookPen, hue: 268 },
}
function kindOf(d) {
  if ((d.source || '').startsWith('url:')) return 'web'
  const name = (d.filename || '').toLowerCase()
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : ''
  if (ext === 'pdf') return 'pdf'
  if (['doc', 'docx', 'odt', 'rtf'].includes(ext)) return 'word'
  if (['xls', 'xlsx', 'csv', 'tsv'].includes(ext)) return 'sheet'
  if (['ppt', 'pptx'].includes(ext)) return 'slides'
  if (['html', 'htm'].includes(ext)) return 'web'
  if (ext) return 'text'
  return 'note'
}

const SORTS = {
  new: ['Newest first', (a, b) => (b.created_at || '').localeCompare(a.created_at || '')],
  old: ['Oldest first', (a, b) => (a.created_at || '').localeCompare(b.created_at || '')],
  name: ['Title A–Z', (a, b) => a.title.localeCompare(b.title)],
  size: ['Largest first', (a, b) => (b.size_bytes || b.chars) - (a.size_bytes || a.chars)],
  passages: ['Most passages', (a, b) => b.chunks - a.chunks],
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
/** Wraps every query word (3+ letters) in <mark>, so you can see why a passage matched. */
export function Highlight({ text, query }) {
  const words = (query || '')
    .toLowerCase()
    .split(/\W+/)
    .filter((w) => w.length >= 3)
  if (!words.length) return text
  const re = new RegExp(`(${words.map(escapeRe).join('|')})`, 'gi')
  return text.split(re).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))
}

function KindIcon({ kind, size: s = 40 }) {
  const k = KINDS[kind] || KINDS.text
  const Icon = k.icon
  return (
    <span className="kb-kind-ic" style={{ '--h': k.hue, width: s, height: s }} aria-hidden="true">
      <Icon size={Math.round(s * 0.48)} />
    </span>
  )
}

/** RAG workspace: library stats, search engine state, ask, add knowledge, test retrieval, and the document library. */
export function Knowledge() {
  const [docs, setDocs] = useState(null)
  const [status, setStatus] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [viewing, setViewing] = useState(null)
  const [dialog, confirm] = useConfirm()

  const load = useCallback(
    () =>
      Promise.all([api('/api/knowledge'), api('/api/knowledge/status')])
        .then(([d, s]) => {
          setDocs(d)
          setStatus(s)
          setError('')
        })
        .catch((e) => setError(e.message)),
    [],
  )
  useEffect(() => {
    load()
  }, [load])

  async function reindexAll() {
    const ok = await confirm({
      title: `Re-index all ${docs.length} documents?`,
      body: status?.semantic_search
        ? 'Every document is split into passages again and embedded with the current model. Large libraries take a while.'
        : 'Every document is split into passages again for keyword search.',
      confirmLabel: 'Re-index all',
    })
    if (!ok) return
    setBusy('all')
    try {
      const r = await api('/api/knowledge/reindex-all', { method: 'POST', timeout: 600000 })
      toast.ok(
        `Re-indexed ${r.documents} documents · ${r.passages} passages${r.embedded ? ` · ${r.embedded} embedded` : ''}`,
      )
      await load()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }

  const list = docs || []
  const suggestions = useMemo(() => {
    if (!list.length) return []
    const s = [`Summarise “${list[0].title}” in five bullet points`]
    if (list.length > 1) s.push('What do my documents say that conflicts or overlaps?')
    s.push('List every date, deadline and amount mentioned, with sources')
    return s
  }, [list])

  const coverage = status?.documents ? Math.round((status.embedded_documents / status.documents) * 100) : 0
  const last = list[0]

  return (
    <div className="page kb">
      {dialog}
      <PageHero
        id="knowledge"
        image={IMAGES.knowledgeRag}
        eyebrow="AI Knowledge RAG"
        title="Knowledge base"
        sub="Upload documents once. Ask them anything, and every agent with knowledge_search answers from them with citations."
      />

      {error && <div className="alert">{error}</div>}

      <section className="kb-stats" aria-label="Library summary">
        <Stat icon={Library} hue={160} label="Documents" value={status?.documents ?? '–'} />
        <Stat icon={Layers} hue={215} label="Passages indexed" value={(status?.passages ?? 0).toLocaleString()} />
        <Stat icon={HardDrive} hue={268} label="Library size" value={status ? size(status.total_bytes) : '–'} />
        <div className="kb-stat">
          <span className="kb-stat-ic" style={{ '--h': 190 }} aria-hidden="true">
            <Sparkles size={18} />
          </span>
          <div>
            <b>{status?.semantic_search ? `${coverage}%` : 'Off'}</b>
            <span>Semantic coverage</span>
            {status?.semantic_search && (
              <span
                className="kb-meter"
                role="progressbar"
                aria-valuenow={coverage}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <span style={{ width: `${coverage}%` }} />
              </span>
            )}
          </div>
        </div>
        <Stat
          icon={Clock}
          hue={35}
          label={last ? `Last added · ${last.title}` : 'Last added'}
          value={last ? timeAgo(last.created_at) : 'Nothing yet'}
        />
      </section>

      {status && (
        <section className={`kb-engine ${status.semantic_search ? 'on' : 'off'}`}>
          <div className="kb-engine-text">
            <span className="kb-eyebrow">Search engine</span>
            <h2>{status.semantic_search ? 'Hybrid search is on' : 'Keyword search only'}</h2>
            <p>
              {status.semantic_search ? (
                <>
                  Each question runs keyword (BM25) and semantic search with <code>{status.embedding_model}</code>,
                  merges them with reciprocal-rank fusion, then answers with numbered citations.{' '}
                  {status.embedded_documents}/{status.documents} documents embedded.
                </>
              ) : (
                <>
                  Matching is by exact words. Set <code>EMBEDDING_MODEL</code> on the server (for example{' '}
                  <code>gemini-embedding-001</code> or <code>nomic-embed-text</code> on Ollama), then press Re-index all
                  to also match by meaning.
                </>
              )}
            </p>
          </div>
          <ol className="kb-flow" aria-label="How a question is answered">
            <li>
              <Hash size={16} /> Keyword
              <small>BM25</small>
            </li>
            <li className={status.semantic_search ? '' : 'dim'}>
              <Sparkles size={16} /> Semantic
              <small>{status.semantic_search ? 'vectors' : 'off'}</small>
            </li>
            <li>
              <GitMerge size={16} /> Fusion
              <small>RRF</small>
            </li>
            <li>
              <BookOpen size={16} /> Answer
              <small>cited</small>
            </li>
          </ol>
          <button className="btn" onClick={reindexAll} disabled={!list.length || busy === 'all'}>
            {busy === 'all' ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />} Re-index all
          </button>
        </section>
      )}

      <KnowledgeAsk suggestions={suggestions} />

      <div className="grid-2 kb-tools">
        <AddKnowledge status={status} onAdded={load} />
        <RetrievalTest disabled={!list.length} />
      </div>

      <DocumentLibrary
        docs={docs}
        onChanged={load}
        onView={setViewing}
        confirm={confirm}
        busy={busy}
        setBusy={setBusy}
      />

      {viewing && <DocumentViewer id={viewing} onClose={() => setViewing(null)} />}
    </div>
  )
}

function Stat({ icon: Icon, hue, label, value }) {
  return (
    <div className="kb-stat">
      <span className="kb-stat-ic" style={{ '--h': hue }} aria-hidden="true">
        <Icon size={18} />
      </span>
      <div>
        <b>{value}</b>
        <span title={label}>{label}</span>
      </div>
    </div>
  )
}

const ADD_TABS = [
  ['files', 'Upload files', FileUp],
  ['url', 'Web page', Link2],
  ['text', 'Paste text', ClipboardPaste],
]

/** Three ways in: files (drag & drop, many at once), a public web page, or pasted text. */
function AddKnowledge({ status, onAdded }) {
  const [tab, setTab] = useState('files')
  const [uploads, setUploads] = useState([])
  const [dragging, setDragging] = useState(false)
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [busy, setBusy] = useState(false)
  const fileRef = useRef(null)
  const types = status?.supported_types || ['.pdf', '.docx', '.xlsx', '.csv', '.txt', '.md', '.html']

  async function uploadFiles(files) {
    for (const file of files) {
      const key = `${file.name}-${Date.now()}-${Math.random()}`
      setUploads((u) => [{ key, name: file.name, size: file.size, state: 'uploading' }, ...u].slice(0, 8))
      const form = new FormData()
      form.append('file', file)
      try {
        const doc = await api('/api/knowledge/upload', { method: 'POST', form })
        setUploads((u) =>
          u.map((x) =>
            x.key === key
              ? { ...x, state: 'done', message: `${plural(doc.chunks, 'passage')}${doc.embedded ? ' · embedded' : ''}` }
              : x,
          ),
        )
      } catch (e) {
        setUploads((u) => u.map((x) => (x.key === key ? { ...x, state: 'error', message: e.message } : x)))
      }
    }
    onAdded()
  }

  async function importUrl(e) {
    e.preventDefault()
    setBusy(true)
    try {
      const doc = await api('/api/knowledge/import-url', { method: 'POST', json: { url: url.trim(), title } })
      toast.ok(`Saved “${doc.title}” · ${plural(doc.chunks, 'passage')}`)
      setUrl('')
      setTitle('')
      onAdded()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy(false)
    }
  }

  async function addText(e) {
    e.preventDefault()
    setBusy(true)
    try {
      await api('/api/knowledge', { method: 'POST', json: { title, content } })
      toast.ok(`Saved “${title}”`)
      setTitle('')
      setContent('')
      onAdded()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel stack kb-add">
      <div className="panel-head">
        <h3>
          <FileUp size={15} /> Add knowledge
        </h3>
        <span className="muted small">max {status?.max_upload_mb ?? 10} MB per file</span>
      </div>
      <div className="kb-tabs" role="tablist" aria-label="Add knowledge">
        {ADD_TABS.map(([id, label, Icon]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => {
              setTab(id)
              setTitle('')
            }}
          >
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>

      {tab === 'files' && (
        <>
          <button
            type="button"
            className={`kb-drop ${dragging ? 'over' : ''}`}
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
            <span className="kb-drop-ic" aria-hidden="true">
              <FileUp size={26} />
            </span>
            <b>Drop files here or click to browse</b>
            <span className="muted small">Several at once. Text is extracted, split into passages and indexed.</span>
            <span className="kb-types">
              {types.map((t) => (
                <span key={t}>{t.replace('.', '').toUpperCase()}</span>
              ))}
            </span>
          </button>
          <input
            ref={fileRef}
            type="file"
            multiple
            accept={types.join(',')}
            hidden
            aria-label="Choose files"
            onChange={(e) => {
              void uploadFiles([...e.target.files])
              e.target.value = ''
            }}
          />
          {uploads.length > 0 && (
            <ul className="kb-queue">
              {uploads.map((u) => (
                <li key={u.key} className={u.state}>
                  <KindIcon kind={kindOf({ filename: u.name })} size={30} />
                  <span>
                    <b>{u.name}</b>
                    <small>
                      {size(u.size)} · {u.state === 'uploading' ? 'extracting and indexing…' : u.message}
                    </small>
                  </span>
                  {u.state === 'uploading' ? (
                    <Loader2 size={16} className="spin" aria-label="Uploading" />
                  ) : u.state === 'done' ? (
                    <Check size={16} aria-label="Done" />
                  ) : (
                    <X size={16} aria-label="Failed" />
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {tab === 'url' && (
        <form className="stack" onSubmit={importUrl}>
          <label className="kb-field">
            Page address
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com/policies/returns"
              required
            />
          </label>
          <label className="kb-field">
            Title (optional)
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Uses the page title" />
          </label>
          <p className="muted small">
            Saves the page’s readable text. Public pages only: private and internal network addresses are refused.
          </p>
          <button className="btn primary" disabled={busy || url.trim().length < 8}>
            {busy ? <Loader2 size={15} className="spin" /> : <Globe size={15} />} Import page
          </button>
        </form>
      )}

      {tab === 'text' && (
        <form className="stack" onSubmit={addText}>
          <label className="kb-field">
            Title
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Returns policy 2026" />
          </label>
          <label className="kb-field">
            Text
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={6}
              placeholder="Paste notes, a policy, an email thread…"
            />
          </label>
          <div className="kb-row">
            <span className="muted small">{content.length.toLocaleString()} characters</span>
            <button className="btn primary" disabled={busy || !title.trim() || !content.trim()}>
              {busy ? <Loader2 size={15} className="spin" /> : <Type size={15} />} Save to knowledge base
            </button>
          </div>
        </form>
      )}
    </section>
  )
}

/** Shows exactly what the retriever returns for a query: rank in each index, fused score, and the matching words. */
function RetrievalTest({ disabled }) {
  const [query, setQuery] = useState('')
  const [k, setK] = useState(6)
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [asked, setAsked] = useState('')

  async function search(e) {
    e.preventDefault()
    if (!query.trim()) return
    setBusy(true)
    try {
      setResult(await api(`/api/knowledge/hybrid-search?q=${encodeURIComponent(query)}&k=${k}`))
      setAsked(query)
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy(false)
    }
  }
  const top = Math.max(...(result?.hits || []).map((h) => h.score || 0), 0) || 1
  return (
    <section className="panel stack kb-test">
      <div className="panel-head">
        <h3>
          <ScanSearch size={15} /> Test retrieval
        </h3>
        {result && <span className={`chip ${result.mode === 'hybrid' ? 'cyan' : 'blue'}`}>{result.mode}</span>}
      </div>
      <p className="muted small kb-test-lead">
        See which passages an agent would read for a question, before you rely on an answer.
      </p>
      <form className="kb-search" onSubmit={search}>
        <Search size={15} aria-hidden="true" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={disabled ? 'Add a document first…' : 'Type words or a question…'}
          aria-label="Search query"
          disabled={disabled}
        />
        <select value={k} onChange={(e) => setK(Number(e.target.value))} aria-label="Number of passages">
          {[3, 6, 10].map((n) => (
            <option key={n} value={n}>
              Top {n}
            </option>
          ))}
        </select>
        <button className="btn primary sm" aria-label="Run search" disabled={disabled || busy}>
          {busy ? <Loader2 size={14} className="spin" /> : <Search size={14} />}
        </button>
      </form>
      {result && result.hits.length === 0 && <p className="muted small">No matching passages.</p>}
      <ol className="kb-hits">
        {result?.hits.map((h, i) => (
          <li key={`${h.doc_id}-${h.chunk}`}>
            <div className="kb-hit-head">
              <span className="kb-rank">{i + 1}</span>
              <b>{h.title}</b>
              <span className="muted small">passage {h.chunk + 1}</span>
            </div>
            <div className="kb-hit-meta">
              <span className="kb-score" title={`Fused score ${h.score?.toFixed?.(4) ?? h.score}`}>
                <span style={{ width: `${Math.round(((h.score || 0) / top) * 100)}%` }} />
              </span>
              <span className="kb-badge">keyword #{h.keyword_rank ?? '—'}</span>
              <span className="kb-badge">vector #{h.vector_rank ?? '—'}</span>
            </div>
            <p>
              <Highlight text={h.text} query={asked} />
            </p>
          </li>
        ))}
      </ol>
    </section>
  )
}

/** Every document with its type, size, passages and index state; filter, sort, view, rename, re-index, delete. */
function DocumentLibrary({ docs, onChanged, onView, confirm, busy, setBusy }) {
  const [q, setQ] = useState('')
  const [kind, setKind] = useState('all')
  const [sort, setSort] = useState('new')
  const [renaming, setRenaming] = useState(null)
  const [newTitle, setNewTitle] = useState('')

  const withKind = useMemo(() => (docs || []).map((d) => ({ ...d, kind: kindOf(d) })), [docs])
  const counts = useMemo(() => {
    const c = {}
    for (const d of withKind) c[d.kind] = (c[d.kind] || 0) + 1
    return c
  }, [withKind])
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return withKind
      .filter((d) => kind === 'all' || d.kind === kind)
      .filter(
        (d) =>
          !needle ||
          d.title.toLowerCase().includes(needle) ||
          (d.filename || '').toLowerCase().includes(needle) ||
          (d.preview || '').toLowerCase().includes(needle),
      )
      .sort(SORTS[sort][1])
  }, [withKind, kind, q, sort])

  async function reindex(d) {
    setBusy(d.id)
    try {
      const r = await api(`/api/knowledge/${d.id}/reindex`, { method: 'POST' })
      toast.ok(`Re-indexed “${d.title}” · ${plural(r.chunks, 'passage')}`)
      onChanged()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy('')
    }
  }
  async function remove(d) {
    const ok = await confirm({
      title: `Delete “${d.title}”?`,
      body: 'Its passages are removed from search. Agents can no longer cite it.',
      confirmLabel: 'Delete document',
      danger: true,
    })
    if (!ok) return
    try {
      await api(`/api/knowledge/${d.id}`, { method: 'DELETE' })
      toast.ok('Document deleted')
      onChanged()
    } catch (err) {
      toast.err(err)
    }
  }
  async function rename(e, d) {
    e.preventDefault()
    if (!newTitle.trim() || newTitle.trim() === d.title) {
      setRenaming(null)
      return
    }
    try {
      await api(`/api/knowledge/${d.id}`, { method: 'PATCH', json: { title: newTitle.trim() } })
      setRenaming(null)
      onChanged()
    } catch (err) {
      toast.err(err)
    }
  }

  return (
    <section className="panel kb-lib">
      <div className="panel-head">
        <h3>
          <Database size={15} /> Document library
        </h3>
        <span className="muted small">
          {shown.length === withKind.length ? withKind.length : `${shown.length} of ${withKind.length}`} documents
        </span>
      </div>
      {withKind.length > 0 && (
        <div className="kb-toolbar">
          <div className="kb-filters" role="tablist" aria-label="Filter by type">
            <button role="tab" aria-selected={kind === 'all'} onClick={() => setKind('all')}>
              All <span>{withKind.length}</span>
            </button>
            {Object.entries(KINDS)
              .filter(([id]) => counts[id])
              .map(([id, k]) => (
                <button key={id} role="tab" aria-selected={kind === id} onClick={() => setKind(id)}>
                  <i style={{ '--h': k.hue }} aria-hidden="true" /> {k.label} <span>{counts[id]}</span>
                </button>
              ))}
          </div>
          <div className="kb-row">
            <label className="kb-search small">
              <Search size={14} aria-hidden="true" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Filter documents"
                aria-label="Filter documents"
              />
            </label>
            <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort documents">
              {Object.entries(SORTS).map(([id, [label]]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {!docs ? (
        <p className="muted small">Loading documents…</p>
      ) : withKind.length === 0 ? (
        <div className="kb-empty">
          <span className="kb-empty-ic" aria-hidden="true">
            <BookOpen size={30} />
          </span>
          <b>Your library is empty</b>
          <p>Upload a PDF, Word, Excel or text file, import a web page, or paste text above. Then ask it anything.</p>
        </div>
      ) : shown.length === 0 ? (
        <p className="muted small">No documents match this filter.</p>
      ) : (
        <ul className="kb-docs">
          {shown.map((d) => (
            <li key={d.id}>
              <KindIcon kind={d.kind} />
              <div className="kb-doc-main">
                {renaming === d.id ? (
                  <form className="kb-rename" onSubmit={(e) => rename(e, d)}>
                    <input
                      autoFocus
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      onKeyDown={(e) => e.key === 'Escape' && setRenaming(null)}
                      aria-label="New title"
                      maxLength={300}
                    />
                    <button className="btn sm primary">Save</button>
                    <button type="button" className="btn sm ghost" onClick={() => setRenaming(null)}>
                      Cancel
                    </button>
                  </form>
                ) : (
                  <button className="kb-doc-title" onClick={() => onView(d.id)}>
                    {d.title}
                  </button>
                )}
                <div className="kb-doc-meta">
                  <span className="kb-badge" style={{ '--h': KINDS[d.kind].hue }}>
                    {KINDS[d.kind].label}
                  </span>
                  <span>{d.kind === 'web' ? d.filename : d.filename || 'Pasted text'}</span>
                  <span>{d.size_bytes ? size(d.size_bytes) : `${d.chars.toLocaleString()} chars`}</span>
                  <span>{plural(d.chunks, 'passage')}</span>
                  <span className={d.embedded ? 'kb-ok' : ''}>
                    {d.embedded ? 'Semantic + keyword' : 'Keyword index'}
                  </span>
                  <span>{timeAgo(d.created_at)}</span>
                </div>
                <p className="kb-doc-preview">{d.preview}</p>
              </div>
              <div className="kb-doc-actions">
                <button className="icon-btn" aria-label={`View ${d.title}`} title="View" onClick={() => onView(d.id)}>
                  <Eye size={15} />
                </button>
                <button
                  className="icon-btn"
                  aria-label={`Rename ${d.title}`}
                  title="Rename"
                  onClick={() => {
                    setRenaming(d.id)
                    setNewTitle(d.title)
                  }}
                >
                  <Pencil size={15} />
                </button>
                <button
                  className="icon-btn"
                  aria-label="Re-index document"
                  title="Re-index"
                  onClick={() => void reindex(d)}
                >
                  {busy === d.id ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
                </button>
                <button
                  className="icon-btn danger"
                  aria-label="Delete document"
                  title="Delete"
                  onClick={() => void remove(d)}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** A document's indexed passages (what agents actually read) and its full text, with find-in-document. */
function DocumentViewer({ id, onClose }) {
  const [doc, setDoc] = useState(null)
  const [tab, setTab] = useState('passages')
  const [find, setFind] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    api(`/api/knowledge/${id}/detail`)
      .then(setDoc)
      .catch((e) => setError(e.message))
  }, [id])
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const needle = find.trim().toLowerCase()
  const passages = (doc?.passages || []).filter((p) => !needle || p.text.toLowerCase().includes(needle))
  const kind = doc ? kindOf(doc) : 'text'
  const url = doc?.source?.startsWith('url:') ? doc.source.slice(4) : ''

  async function copyText() {
    try {
      await navigator.clipboard.writeText(doc.content)
      toast.ok('Text copied')
    } catch {
      toast.err('Copy failed: your browser blocked the clipboard.')
    }
  }

  return (
    <div className="kb-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="kb-viewer" role="dialog" aria-modal="true" aria-label={doc ? doc.title : 'Document'}>
        <header className="kb-viewer-head">
          <KindIcon kind={kind} size={44} />
          <div>
            <h2>{doc?.title || 'Loading…'}</h2>
            {doc && (
              <p className="muted small">
                {url ? (
                  <a href={url} target="_blank" rel="noreferrer noopener">
                    {url}
                  </a>
                ) : (
                  doc.filename || 'Pasted text'
                )}{' '}
                · {doc.chars.toLocaleString()} characters · {plural(doc.chunks, 'passage')} ·{' '}
                {doc.embedded ? `embedded with ${doc.embed_model}` : 'keyword index'} · added{' '}
                {new Date(doc.created_at).toLocaleDateString()}
              </p>
            )}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </header>
        {error && <div className="alert">{error}</div>}
        {doc && (
          <>
            <div className="kb-viewer-bar">
              <div className="kb-tabs" role="tablist" aria-label="View">
                <button role="tab" aria-selected={tab === 'passages'} onClick={() => setTab('passages')}>
                  <Layers size={14} /> Passages ({doc.passages.length})
                </button>
                <button role="tab" aria-selected={tab === 'text'} onClick={() => setTab('text')}>
                  <FileText size={14} /> Full text
                </button>
              </div>
              <label className="kb-search small">
                <Search size={14} aria-hidden="true" />
                <input
                  value={find}
                  onChange={(e) => setFind(e.target.value)}
                  placeholder="Find in document"
                  aria-label="Find in document"
                />
              </label>
              <button className="btn sm" onClick={copyText}>
                <Copy size={13} /> Copy text
              </button>
            </div>
            <div className="kb-viewer-body">
              {tab === 'passages' ? (
                passages.length ? (
                  <ol className="kb-passages">
                    {passages.map((p) => (
                      <li key={p.idx}>
                        <span className="kb-rank">{p.idx + 1}</span>
                        <p>
                          <Highlight text={p.text} query={find} />
                        </p>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="muted small">No passage contains “{find}”.</p>
                )
              ) : (
                <pre className="kb-fulltext">
                  <Highlight text={doc.content} query={find} />
                  {doc.truncated && '\n\n… (showing the first 200,000 characters)'}
                </pre>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

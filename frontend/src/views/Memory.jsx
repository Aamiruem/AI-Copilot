import {
  AlertTriangle,
  Brain,
  Check,
  Copy,
  Download,
  Eye,
  Heart,
  Lightbulb,
  ListChecks,
  Loader2,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  UserRound,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PageHeader } from '../components/PageHeader'
import { timeAgo } from '../lib/agents'
import { api } from '../lib/api'
import { toast } from '../lib/toast'
import './memory.css'

const LIMIT = 50
export const KINDS = {
  preference: {
    label: 'Preference',
    plural: 'Preferences',
    icon: Heart,
    hue: 300,
    hint: 'How you like answers: language, tone, format, units.',
  },
  instruction: {
    label: 'Standing instruction',
    plural: 'Standing instructions',
    icon: ListChecks,
    hue: 220,
    hint: 'Rules agents must always (or never) follow.',
  },
  fact: {
    label: 'Fact about me',
    plural: 'Facts about me',
    icon: UserRound,
    hue: 160,
    hint: 'Context: your role, company, tools, location.',
  },
}

const STARTERS = [
  {
    group: 'Language & tone',
    items: [
      ['Use British English spelling and metric units', 'preference'],
      ['Keep a friendly, professional tone', 'preference'],
      ['Reply in Hindi when I write in Hindi', 'instruction'],
    ],
  },
  {
    group: 'Answer format',
    items: [
      ['Start with a one-line summary, then the details', 'instruction'],
      ['Prefer bullet points and short paragraphs', 'preference'],
      ['Always cite sources for facts and numbers', 'instruction'],
    ],
  },
  {
    group: 'Work context',
    items: [
      ['I am a software developer working with React and FastAPI', 'fact'],
      ['My working hours are 9am to 6pm, Monday to Friday', 'fact'],
      ['Never send emails or messages without asking me first', 'instruction'],
    ],
  },
]

// ---------------------------------------------------------------- smart checks (local, instant, no AI call)
const norm = (s) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
const words = (s) =>
  new Set(
    norm(s)
      .split(' ')
      .filter((w) => w.length > 2),
  )

/** Suggests a type from how the sentence is written. */
export function guessKind(text) {
  const t = text.trim().toLowerCase()
  if (!t) return null
  if (
    /^(always|never|don'?t|do not|please|when|whenever|before|after|avoid|make sure|only|ask me|remind me|if )/.test(
      t,
    ) ||
    /\b(always|never|must|do not|don't)\b/.test(t)
  )
    return 'instruction'
  if (/^(i am|i'm|i work|i live|i have|i use|i run|i own|my |we |our |i manage|i study)/.test(t)) return 'fact'
  return 'preference'
}

const CONFLICTS = [
  [/british english|uk english/, /american english|us english/, 'British vs American English'],
  [/\bmetric\b|kilomet|celsius/, /\bimperial\b|\bmiles\b|fahrenheit/, 'metric vs imperial units'],
  [/\b(short|concise|brief)\b/, /\b(detailed|long|in-depth|thorough|lengthy)\b/, 'short vs detailed answers'],
  [/\bformal\b/, /\b(casual|informal)\b/, 'formal vs casual tone'],
  [/\bbullet/, /\b(prose|full paragraphs)\b/, 'bullets vs prose'],
  [/24-hour|24h/, /12-hour|am\/pm/, '24-hour vs 12-hour time'],
  [/\bdark mode\b/, /\blight mode\b/, 'dark vs light mode'],
]
const SENSITIVE = [
  [/[\w.+-]+@[\w-]+\.[\w.]+/, 'an email address'],
  [/(?:\+?\d[\s-]?){10,14}\d/, 'a phone or account number'],
  [/\b(?:\d[ -]?){13,16}\b/, 'a card number'],
  [/\b(password|passcode|pin|api[_ -]?key|secret|token|otp)\b\s*(is|:|=)/i, 'a password or secret key'],
  [/\b(sk|pk|ghp|xox[bp])[-_][A-Za-z0-9]{10,}/, 'an API key'],
]

/** Duplicates, contradictions and private data for one text against the saved memories. */
export function checkMemory(text, items, selfId = null) {
  const issues = []
  const t = text.trim()
  if (t.length < 3) return issues
  const mine = words(t)
  const low = t.toLowerCase()
  for (const m of items) {
    if (m.id === selfId) continue
    const other = words(m.content)
    const inter = [...mine].filter((w) => other.has(w)).length
    const union = new Set([...mine, ...other]).size || 1
    const a = norm(t)
    const b = norm(m.content)
    if (a === b || (a.length > 12 && (a.includes(b) || b.includes(a))) || inter / union >= 0.6) {
      issues.push({ level: 'dup', id: m.id, text: `Very similar to “${m.content}”` })
      continue
    }
    const ol = m.content.toLowerCase()
    for (const [x, y, label] of CONFLICTS) {
      if ((x.test(low) && y.test(ol)) || (y.test(low) && x.test(ol))) {
        issues.push({ level: 'conflict', id: m.id, text: `May conflict with “${m.content}” (${label})` })
        break
      }
    }
  }
  for (const [re, what] of SENSITIVE) {
    if (re.test(t)) {
      issues.push({
        level: 'private',
        text: `Looks like ${what}. Agents read memories in every task: keep secrets out.`,
      })
      break
    }
  }
  return issues
}

const ISSUE_ICON = { dup: Copy, conflict: AlertTriangle, private: ShieldAlert }

/** Long-term memory: user-approved preferences, instructions and facts that every agent receives. */
export function Memory() {
  const [items, setItems] = useState(null)
  const [context, setContext] = useState(null)
  const [content, setContent] = useState('')
  const [kindPick, setKindPick] = useState(null) // null = follow the suggestion
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState('all')
  const [editing, setEditing] = useState(null)
  const [draft, setDraft] = useState({ content: '', kind: 'preference' })
  const [undo, setUndo] = useState(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const inputRef = useRef(null)
  const importRef = useRef(null)

  const load = useCallback(
    () =>
      Promise.all([api('/api/memories'), api('/api/memories/context').catch(() => null)])
        .then(([rows, ctx]) => {
          setItems(rows)
          setContext(ctx)
          setError('')
        })
        .catch((e) => setError(e.message)),
    [],
  )
  useEffect(() => {
    load()
  }, [load])

  const list = useMemo(() => items || [], [items])
  const guessed = guessKind(content)
  const kind = kindPick || guessed || 'preference'
  const issues = useMemo(() => checkMemory(content, list), [content, list])
  const flagged = useMemo(() => {
    const out = {}
    for (const m of list) {
      const found = checkMemory(m.content, list, m.id)
      if (found.length) out[m.id] = found
    }
    return out
  }, [list])
  const counts = useMemo(() => {
    const c = { preference: 0, instruction: 0, fact: 0 }
    for (const m of list) c[m.kind] = (c[m.kind] || 0) + 1
    return c
  }, [list])
  const full = list.length >= LIMIT
  const saved = useMemo(() => new Set(list.map((m) => norm(m.content))), [list])

  async function add(text = content, k = kind) {
    if (!text.trim() || full) return
    setBusy('add')
    try {
      await api('/api/memories', { method: 'POST', json: { content: text.trim(), kind: k } })
      if (text === content) {
        setContent('')
        setKindPick(null)
      }
      toast.ok('Remembered. Every agent follows it from the next task.')
      await load()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy('')
    }
  }

  async function remove(m) {
    try {
      await api(`/api/memories/${m.id}`, { method: 'DELETE' })
      setUndo(m)
      await load()
    } catch (err) {
      toast.err(err)
    }
  }

  async function restore() {
    const m = undo
    setUndo(null)
    if (m) await add(m.content, m.kind)
  }

  async function saveEdit(m) {
    if (!draft.content.trim()) return
    setBusy(m.id)
    try {
      await api(`/api/memories/${m.id}`, { method: 'PATCH', json: { content: draft.content.trim(), kind: draft.kind } })
      setEditing(null)
      await load()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy('')
    }
  }

  function exportJson() {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            exported_at: new Date().toISOString(),
            memories: list.map((m) => ({ kind: m.kind, content: m.content })),
          },
          null,
          2,
        ),
      ],
      { type: 'application/json' },
    )
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'memories.json'
    a.click()
    URL.revokeObjectURL(a.href)
  }

  async function importJson(file) {
    if (!file) return
    setBusy('import')
    let added = 0
    let skipped = 0
    try {
      const data = JSON.parse(await file.text())
      const rows = Array.isArray(data) ? data : data.memories || []
      const seen = new Set(saved)
      let room = LIMIT - list.length
      for (const r of rows) {
        const text = String(r?.content || '').trim()
        const k = KINDS[r?.kind] ? r.kind : guessKind(text) || 'preference'
        if (!text || text.length > 2000 || seen.has(norm(text)) || room <= 0) {
          skipped += 1
          continue
        }
        await api('/api/memories', { method: 'POST', json: { content: text, kind: k } })
        seen.add(norm(text))
        added += 1
        room -= 1
      }
      toast.ok(`Imported ${added} memor${added === 1 ? 'y' : 'ies'}${skipped ? `, skipped ${skipped}` : ''}`)
    } catch (err) {
      toast.err(err instanceof SyntaxError ? 'That file is not valid JSON.' : err)
    } finally {
      setBusy('')
      if (importRef.current) importRef.current.value = ''
      await load()
    }
  }

  async function copyContext() {
    try {
      await navigator.clipboard.writeText(context?.text || '')
      toast.ok('Agent context copied')
    } catch {
      toast.err('Copy failed: your browser blocked the clipboard.')
    }
  }

  const needle = q.trim().toLowerCase()
  const shown = list.filter(
    (m) => (filter === 'all' || m.kind === filter) && (!needle || m.content.toLowerCase().includes(needle)),
  )
  const pct = Math.round((list.length / LIMIT) * 100)
  const attention = Object.keys(flagged).length

  return (
    <div className="page mem">
      <PageHeader id="memory" />
      {error && <div className="alert">{error}</div>}

      <section className="mem-stats" aria-label="Memory summary">
        <div className="mem-stat mem-cap">
          <span
            className={`mem-ring${full ? ' full' : ''}`}
            style={{ '--p': pct }}
            role="progressbar"
            aria-valuenow={list.length}
            aria-valuemin={0}
            aria-valuemax={LIMIT}
            aria-label="Memory used"
          >
            <b>{list.length}</b>
          </span>
          <div>
            <b>
              {list.length} / {LIMIT}
            </b>
            <span>{full ? 'Memory is full' : `${LIMIT - list.length} slots free`}</span>
          </div>
        </div>
        {Object.entries(KINDS).map(([id, k]) => (
          <button
            key={id}
            className={`mem-stat${filter === id ? ' on' : ''}`}
            style={{ '--h': k.hue }}
            onClick={() => setFilter(filter === id ? 'all' : id)}
            aria-pressed={filter === id}
          >
            <span className="mem-stat-ic" aria-hidden="true">
              <k.icon size={18} />
            </span>
            <div>
              <b>{counts[id]}</b>
              <span>{k.plural}</span>
            </div>
          </button>
        ))}
        <div className={`mem-stat${attention ? ' warn' : ''}`}>
          <span className="mem-stat-ic" style={{ '--h': attention ? 38 : 160 }} aria-hidden="true">
            {attention ? <AlertTriangle size={18} /> : <Check size={18} />}
          </span>
          <div>
            <b>{attention ? attention : 'Healthy'}</b>
            <span>{attention ? 'need a look' : 'No conflicts or duplicates'}</span>
          </div>
        </div>
      </section>

      <div className="mem-layout">
        <div className="mem-main">
          <section className="panel mem-compose">
            <div className="panel-head">
              <h3>
                <Sparkles size={15} /> Teach your AI something
              </h3>
              <span className="muted small">Ctrl + Enter to save</span>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void add()
              }}
            >
              <textarea
                ref={inputRef}
                className="mem-input"
                value={content}
                onChange={(e) => setContent(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault()
                    void add()
                  }
                }}
                placeholder="e.g. Use British English and metric units · Always ask before booking anything · I run a candle shop in Pune"
                maxLength={2000}
                rows={3}
                aria-label="Memory"
                disabled={full}
              />
              <div className="mem-kinds" role="radiogroup" aria-label="Type">
                {Object.entries(KINDS).map(([id, k]) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={kind === id}
                    className={`mem-kind${kind === id ? ' on' : ''}`}
                    style={{ '--h': k.hue }}
                    onClick={() => setKindPick(id)}
                  >
                    <span className="mem-kind-ic" aria-hidden="true">
                      <k.icon size={16} />
                    </span>
                    <span>
                      <b>
                        {k.label}
                        {!kindPick && guessed === id && <em>suggested</em>}
                      </b>
                      <small>{k.hint}</small>
                    </span>
                  </button>
                ))}
              </div>
              {issues.length > 0 && (
                <ul className="mem-issues" aria-live="polite">
                  {issues.map((i, n) => {
                    const Icon = ISSUE_ICON[i.level]
                    return (
                      <li key={n} className={`lv-${i.level}`}>
                        <Icon size={14} aria-hidden="true" /> {i.text}
                      </li>
                    )
                  })}
                </ul>
              )}
              <div className="mem-compose-foot">
                <span className="muted small">
                  {full
                    ? 'Memory is full: delete something to add more.'
                    : `${content.length.toLocaleString()} / 2,000 · Private to you · Read by every agent`}
                </span>
                <button className="btn primary" disabled={!content.trim() || full || busy === 'add'}>
                  {busy === 'add' ? <Loader2 size={15} className="spin" /> : <Plus size={15} />} Remember
                </button>
              </div>
            </form>
          </section>

          {undo && (
            <div className="mem-undo" role="status">
              <Trash2 size={15} aria-hidden="true" /> Forgot “{undo.content}”.
              <button className="btn sm" onClick={restore}>
                <Undo2 size={13} /> Undo
              </button>
              <button className="icon-btn" aria-label="Dismiss" onClick={() => setUndo(null)}>
                <X size={14} />
              </button>
            </div>
          )}

          <section className="panel mem-list">
            <div className="mem-toolbar">
              <div className="mem-filters" role="tablist" aria-label="Filter memories">
                <button role="tab" aria-selected={filter === 'all'} onClick={() => setFilter('all')}>
                  All <span>{list.length}</span>
                </button>
                {Object.entries(KINDS).map(([id, k]) => (
                  <button key={id} role="tab" aria-selected={filter === id} onClick={() => setFilter(id)}>
                    <i style={{ '--h': k.hue }} aria-hidden="true" /> {k.plural.split(' ')[0]} <span>{counts[id]}</span>
                  </button>
                ))}
              </div>
              <div className="mem-tools">
                <label className="mem-search">
                  <Search size={14} aria-hidden="true" />
                  <input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Search memories"
                    aria-label="Search memories"
                  />
                </label>
                <button
                  className="icon-btn"
                  title="Export as JSON"
                  aria-label="Export memories"
                  onClick={exportJson}
                  disabled={!list.length}
                >
                  <Download size={15} />
                </button>
                <button
                  className="icon-btn"
                  title="Import from JSON"
                  aria-label="Import memories"
                  onClick={() => importRef.current?.click()}
                  disabled={busy === 'import' || full}
                >
                  {busy === 'import' ? <Loader2 size={15} className="spin" /> : <Upload size={15} />}
                </button>
                <input
                  ref={importRef}
                  type="file"
                  accept=".json,application/json"
                  hidden
                  aria-label="Memories file"
                  onChange={(e) => importJson(e.target.files?.[0])}
                />
              </div>
            </div>

            {!items ? (
              <p className="muted small">Loading memories…</p>
            ) : list.length === 0 ? (
              <div className="mem-empty">
                <span className="mem-empty-ic" aria-hidden="true">
                  <Brain size={30} />
                </span>
                <b>Nothing remembered yet</b>
                <p>Write one above, or pick a starter on the right. Agents follow your memories in every task.</p>
              </div>
            ) : shown.length === 0 ? (
              <p className="muted small">No memories match.</p>
            ) : (
              Object.entries(KINDS)
                .filter(([id]) => shown.some((m) => m.kind === id))
                .map(([id, k]) => (
                  <div key={id} className="mem-group" style={{ '--h': k.hue }}>
                    <h4>
                      <k.icon size={14} aria-hidden="true" /> {k.plural}
                      <span>{shown.filter((m) => m.kind === id).length}</span>
                    </h4>
                    <ul>
                      {shown
                        .filter((m) => m.kind === id)
                        .map((m) => (
                          <li key={m.id} className={flagged[m.id] ? 'flag' : ''}>
                            {editing === m.id ? (
                              <form
                                className="mem-edit"
                                onSubmit={(e) => {
                                  e.preventDefault()
                                  void saveEdit(m)
                                }}
                              >
                                <textarea
                                  autoFocus
                                  rows={2}
                                  value={draft.content}
                                  maxLength={2000}
                                  aria-label="Edit memory"
                                  onChange={(e) => setDraft((d) => ({ ...d, content: e.target.value }))}
                                  onKeyDown={(e) => e.key === 'Escape' && setEditing(null)}
                                />
                                <div className="mem-row">
                                  <select
                                    value={draft.kind}
                                    aria-label="Edit type"
                                    onChange={(e) => setDraft((d) => ({ ...d, kind: e.target.value }))}
                                  >
                                    {Object.entries(KINDS).map(([kid, kk]) => (
                                      <option key={kid} value={kid}>
                                        {kk.label}
                                      </option>
                                    ))}
                                  </select>
                                  <button className="btn sm primary" disabled={busy === m.id || !draft.content.trim()}>
                                    Save
                                  </button>
                                  <button type="button" className="btn sm ghost" onClick={() => setEditing(null)}>
                                    Cancel
                                  </button>
                                </div>
                              </form>
                            ) : (
                              <>
                                <span className="mem-dot" aria-hidden="true" />
                                <div className="mem-item">
                                  <p>{m.content}</p>
                                  <small>
                                    Added {timeAgo(m.created_at)}
                                    {flagged[m.id]?.map((i, n) => (
                                      <span key={n} className={`mem-flag lv-${i.level}`} title={i.text}>
                                        {i.level === 'dup'
                                          ? 'Duplicate'
                                          : i.level === 'conflict'
                                            ? 'Conflict'
                                            : 'Private data'}
                                      </span>
                                    ))}
                                  </small>
                                </div>
                                <div className="mem-actions">
                                  <button
                                    className="icon-btn"
                                    aria-label="Edit this"
                                    title="Edit"
                                    onClick={() => {
                                      setEditing(m.id)
                                      setDraft({ content: m.content, kind: m.kind })
                                    }}
                                  >
                                    <Pencil size={14} />
                                  </button>
                                  <button
                                    className="icon-btn danger"
                                    aria-label="Forget this"
                                    title="Forget"
                                    onClick={() => void remove(m)}
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                </div>
                              </>
                            )}
                          </li>
                        ))}
                    </ul>
                  </div>
                ))
            )}
          </section>
        </div>

        <aside className="mem-side">
          <section className="panel mem-starters">
            <div className="panel-head">
              <h3>
                <Lightbulb size={15} /> Starter ideas
              </h3>
            </div>
            {STARTERS.map((g) => (
              <div key={g.group} className="mem-starter-group">
                <small>{g.group}</small>
                <div>
                  {g.items.map(([text, k]) => {
                    const done = saved.has(norm(text))
                    return (
                      <button
                        key={text}
                        type="button"
                        className={done ? 'done' : ''}
                        style={{ '--h': KINDS[k].hue }}
                        disabled={done || full || busy === 'add'}
                        onClick={() => {
                          setContent(text)
                          setKindPick(k)
                          inputRef.current?.focus()
                        }}
                        title={done ? 'Already remembered' : 'Put it in the box to review, then Remember'}
                      >
                        {done ? <Check size={12} /> : <Plus size={12} />} {text}
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </section>

          <section className="panel mem-context">
            <div className="panel-head">
              <h3>
                <Eye size={15} /> What agents see
              </h3>
              {context?.text && (
                <button className="btn sm ghost" onClick={copyContext}>
                  <Copy size={13} /> Copy
                </button>
              )}
            </div>
            <p className="muted small">
              Added to every task for every agent, oldest first, up to {context?.limit ?? LIMIT} items
              {context?.text ? ` · about ${context.approx_tokens.toLocaleString()} tokens` : ''}.
            </p>
            {context?.text ? (
              <pre className="mem-pre">{context.text}</pre>
            ) : (
              <p className="mem-pre muted">Nothing yet: agents use their defaults.</p>
            )}
          </section>
        </aside>
      </div>
    </div>
  )
}

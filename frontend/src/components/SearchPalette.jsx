import {
  ArrowRight,
  BookOpen,
  Bot,
  Brain,
  History,
  ListChecks,
  ListTodo,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  Plug,
  Search,
  Sparkles,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { matchPages, looksLikeQuestion } from '../lib/pageMatch'
import { api } from '../lib/api'
import { timeAgo } from '../lib/agents'
import { useSpeech } from '../lib/useSpeech'
import { AppMark } from './AppMark'

const RECENT_KEY = 'copilot.recentSearches'
const TYPE_META = {
  conversations: { label: 'Conversations', icon: MessageSquare },
  jobs: { label: 'Background tasks', icon: ListTodo },
  tasks: { label: 'Reminders', icon: ListChecks },
  knowledge: { label: 'Documents', icon: BookOpen },
  memories: { label: 'Memories', icon: Brain },
  agents: { label: 'Agents', icon: Bot },
  mcp: { label: 'MCP servers & tools', icon: Plug },
}
const FILTERS = [
  ['', 'All'],
  ['conversations', 'Chats'],
  ['jobs,tasks', 'Tasks'],
  ['knowledge', 'Documents'],
  ['memories', 'Memories'],
  ['agents', 'Agents'],
  ['mcp', 'MCP'],
]

function readRecent() {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]').slice(0, 6)
  } catch {
    return []
  }
}

function saveRecent(q) {
  try {
    const list = [q, ...readRecent().filter((x) => x !== q)].slice(0, 6)
    localStorage.setItem(RECENT_KEY, JSON.stringify(list))
  } catch {
    /* storage unavailable */
  }
}

/** Universal search: instant results across the workspace, page navigation, recent searches, voice, Ask AI. */
export function SearchPalette({ open, listen = false, onClose, pages, go, openConversation, askAI }) {
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState('')
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef(null)
  const speech = useSpeech((text) => setQ(text))

  useEffect(() => {
    if (!open) return
    setActive(0)
    setTimeout(() => inputRef.current?.focus(), 0)
  }, [open])
  // opened from the mic in the search pill: start listening straight away (needs the user's click, which it had)
  useEffect(() => {
    if (open && listen && speech.sttSupported && !speech.listening) speech.start()
  }, [open, listen]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const query = q.trim()
    if (!open || !query) {
      setData(null)
      setError('')
      return undefined
    }
    setLoading(true)
    const handle = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: query, tz: String(new Date().getTimezoneOffset()), limit: '6' })
        if (filter) params.set('types', filter)
        setData(await api(`/api/search?${params}`))
        setError('')
      } catch (e) {
        setError(e.message)
      } finally {
        setLoading(false)
      }
    }, 180)
    return () => clearTimeout(handle)
  }, [q, filter, open])

  const items = useMemo(() => {
    const query = q.trim()
    const list = []
    if (!query) {
      readRecent().forEach((r) => list.push({ kind: 'recent', key: `r-${r}`, title: r, icon: History }))
      pages.forEach((p) =>
        list.push({ kind: 'page', key: `p-${p.id}`, title: p.label, sub: p.hint, icon: p.icon, id: p.id }),
      )
      return list
    }
    const ask = {
      kind: 'ask',
      key: 'ask',
      title: `Ask AI: “${query}”`,
      sub: 'Answer from your records with source references',
      icon: Sparkles,
    }
    // a question goes to the AI first; a page name or "open …" opens the page first
    const question = looksLikeQuestion(query)
    if (question) list.push(ask)
    matchPages(pages, query, question ? 2 : 4).forEach((p) =>
      list.push({
        kind: 'page',
        key: `p-${p.id}`,
        title: p.label,
        sub: p.hint || 'Go to page',
        icon: p.icon,
        id: p.id,
      }),
    )
    for (const r of data?.results || []) {
      list.push({ kind: 'result', key: `${r.type}-${r.id}-${r.title}`, ...r, icon: TYPE_META[r.type]?.icon || Search })
    }
    if (!question) list.push(ask)
    return list
  }, [q, data, pages])

  useEffect(() => setActive(0), [items.length])

  function choose(item) {
    if (!item) return
    const query = q.trim()
    if (item.kind === 'recent') {
      setQ(item.title)
      return
    }
    if (query) saveRecent(query)
    onClose()
    if (item.kind === 'page') go(item.id)
    else if (item.kind === 'ask') askAI(query)
    else if (item.type === 'conversations') openConversation(item.id)
    else go(item.view)
  }

  function onKey(e) {
    if (e.key === 'Escape') onClose()
    else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => Math.min(items.length - 1, a + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(0, a - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      choose(items[active])
    }
  }

  useEffect(() => {
    document.getElementById(`pal-${active}`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  if (!open) return null

  const filters = data?.filters
  let lastGroup = null
  return createPortal(
    <div className="palette-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search">
        <div className="palette-input">
          {loading ? <Loader2 size={18} className="spin" /> : <Search size={18} />}
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKey}
            placeholder="Search chats, tasks, documents… or ask “failed tasks from yesterday”"
            aria-label="Search everything"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={`pal-${active}`}
          />
          {speech.sttSupported && (
            <button
              className={`icon-btn ${speech.listening ? 'rec' : ''}`}
              aria-label={speech.listening ? 'Stop voice search' : 'Voice search'}
              onClick={() => (speech.listening ? speech.stop() : speech.start())}
            >
              {speech.listening ? <MicOff size={16} /> : <Mic size={16} />}
            </button>
          )}
          <button className="icon-btn" aria-label="Close search" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        {q.trim() && (
          <div className="palette-filters" role="group" aria-label="Filter results">
            {FILTERS.map(([value, label]) => (
              <button key={label} className={filter === value ? 'on' : ''} onClick={() => setFilter(value)}>
                {label}
              </button>
            ))}
          </div>
        )}
        {filters && (filters.status || filters.period) && (
          <div className="palette-note">
            Understood: {filters.status && <b>{filters.status}</b>} {filters.period && <>· {filters.period}</>}
            {data.terms.length > 0 && <> · “{data.terms.join(' ')}”</>}
          </div>
        )}
        {error && <div className="palette-note err-text">{error}</div>}
        <div className="palette-body" id="palette-list" role="listbox">
          {items.map((item, i) => {
            const group =
              item.kind === 'recent'
                ? 'Recent searches'
                : item.kind === 'page'
                  ? q.trim()
                    ? 'Pages'
                    : 'Go to'
                  : item.kind === 'ask'
                    ? 'AI'
                    : TYPE_META[item.type]?.label
            const header = group !== lastGroup ? <div className="palette-group">{group}</div> : null
            lastGroup = group
            const Icon = item.icon
            return (
              <div key={item.key}>
                {header}
                <button
                  id={`pal-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className={`palette-item ${i === active ? 'on' : ''}`}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => choose(item)}
                >
                  {item.kind === 'page' ? <AppMark id={item.id} Icon={Icon} size={24} /> : <Icon size={16} />}
                  <span className="grow">
                    <b>{item.title}</b>
                    {(item.snippet || item.sub) && <small>{item.snippet || item.sub}</small>}
                  </span>
                  <span className="tag">
                    {item.status ? `${item.status}` : ''}
                    {item.created_at ? ` · ${timeAgo(item.created_at)}` : ''}
                    {item.kind === 'page' && <ArrowRight size={13} />}
                  </span>
                </button>
              </div>
            )
          })}
          {q.trim() && data && data.results.length === 0 && !loading && (
            <div className="palette-note">No matching records. Try different words, or ask the AI below.</div>
          )}
        </div>
        <div className="palette-foot">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> navigate
          </span>
          <span>
            <kbd>Enter</kbd> open
          </span>
          <span>
            <kbd>Esc</kbd> close
          </span>
          {data?.knowledge_mode && <span>documents: {data.knowledge_mode} search</span>}
        </div>
      </div>
    </div>,
    document.body,
  )
}

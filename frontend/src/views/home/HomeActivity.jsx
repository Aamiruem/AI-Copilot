// Recent activity: one feed built from real records — conversations, workspace files, agent runs, generated
// answers, automation runs and the audit log — with search, sorting, type filters and a confirmed history clear.
import { History, Search, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { ACTIVITY_TYPES } from './homeData'
import { Card, Empty, Skeleton, ago, bytes } from './kit'

const SCOPES = [
  ['conversations', 'All conversations and their messages'],
  ['agent_runs', 'Finished agent runs and background tasks'],
  ['notifications', 'All notifications'],
]

export function buildFeed(s) {
  if (!s) return []
  const out = []
  for (const c of s.conversations || [])
    out.push({
      key: `c${c.id}`,
      type: 'chat',
      title: c.title || 'Untitled conversation',
      detail: c.project ? `Project: ${c.project}` : 'Conversation',
      at: c.updated_at,
      open: { conversation: c.id },
    })
  for (const f of s.files || [])
    out.push({
      key: `f${f.path}`,
      type: 'file',
      title: f.path,
      detail: `Workspace file · ${bytes(f.size)}`,
      at: new Date(f.modified * 1000).toISOString(),
      open: { files: true },
    })
  for (const j of s.jobs?.recent || [])
    out.push({
      key: `j${j.id}`,
      type: 'agent',
      title: j.title,
      detail: `${j.agent || 'auto'} · ${j.status}${j.error ? ` · ${j.error.slice(0, 80)}` : ''}`,
      at: j.finished_at || j.started_at || j.created_at,
      open: j.conversation_id ? { conversation: j.conversation_id } : { view: 'jobs' },
    })
  for (const g of s.generated || [])
    out.push({
      key: `g${g.id}`,
      type: 'content',
      title: g.title || 'Answer',
      detail: g.snippet,
      at: g.created_at,
      open: { conversation: g.conversation_id },
    })
  for (const w of s.automations || [])
    if (w.last_run_at)
      out.push({
        key: `w${w.id}`,
        type: 'automation',
        title: w.name,
        detail: `Workflow ran · trigger ${w.trigger}`,
        at: w.last_run_at,
        open: { view: 'jobs' },
      })
  for (const a of s.activity || [])
    out.push({
      key: `a${a.id}`,
      type: 'system',
      title: a.event,
      detail: a.detail,
      at: a.created_at,
      open: { view: 'audit' },
    })
  return out
}

export function HomeActivity({ summary, reload, go, confirm, openConversation, onFiles }) {
  const [q, setQ] = useState('')
  const [sort, setSort] = useState('new')
  const [types, setTypes] = useState(() => new Set(Object.keys(ACTIVITY_TYPES)))
  const [limit, setLimit] = useState(15)
  const feed = useMemo(() => buildFeed(summary), [summary])
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const list = feed.filter(
      (r) => types.has(r.type) && (!needle || `${r.title} ${r.detail}`.toLowerCase().includes(needle)),
    )
    const t = (r) => new Date(r.at).getTime() || 0
    list.sort(
      sort === 'old'
        ? (a, b) => t(a) - t(b)
        : sort === 'type'
          ? (a, b) => a.type.localeCompare(b.type) || t(b) - t(a)
          : (a, b) => t(b) - t(a),
    )
    return list
  }, [feed, q, sort, types])
  const counts = useMemo(() => feed.reduce((m, r) => ({ ...m, [r.type]: (m[r.type] || 0) + 1 }), {}), [feed])

  const toggle = (id) =>
    setTypes((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const open = (o) => {
    if (o.conversation) openConversation(o.conversation)
    else if (o.files) onFiles()
    else go(o.view)
  }
  const clear = async () => {
    let scope = 'conversations'
    const ok = await confirm({
      title: 'Clear history?',
      danger: true,
      confirm: 'Clear permanently',
      body: (
        <>
          <p>Choose what to delete. This cannot be undone.</p>
          <fieldset className="jh-scope">
            <legend className="sr-only">What to clear</legend>
            {SCOPES.map(([id, label], i) => (
              <label key={id}>
                <input type="radio" name="jh-scope" defaultChecked={i === 0} onChange={() => (scope = id)} /> {label}
              </label>
            ))}
          </fieldset>
          <p className="jh-muted">
            The security audit log and your files are never cleared. The clear itself is recorded.
          </p>
        </>
      ),
    })
    if (!ok) return
    try {
      const r = await api('/api/home/clear', { method: 'POST', json: { scope, confirm: 'clear' } })
      toast.ok(`Cleared ${r.deleted} item${r.deleted === 1 ? '' : 's'}.`)
      void reload()
    } catch (e) {
      toast.err(e)
    }
  }

  return (
    <Card
      id="jh-activity"
      title="Recent activity"
      icon={History}
      sub="Everything you and your agents did recently"
      actions={
        <button className="jh-btn sm danger" onClick={clear}>
          <Trash2 size={14} aria-hidden="true" /> Clear history
        </button>
      }
    >
      <div className="jh-filters">
        <label className="jh-search">
          <Search size={15} aria-hidden="true" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search activity…"
            aria-label="Search activity"
          />
        </label>
        <label className="jh-field inline">
          <span>Sort</span>
          <select value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="new">Newest first</option>
            <option value="old">Oldest first</option>
            <option value="type">By type</option>
          </select>
        </label>
      </div>
      <div className="jh-typefilter" role="group" aria-label="Show activity types">
        {Object.entries(ACTIVITY_TYPES).map(([id, { label, icon: Icon }]) => (
          <button
            key={id}
            className={`jh-chip ${types.has(id) ? 'on' : ''}`}
            aria-pressed={types.has(id)}
            onClick={() => toggle(id)}
          >
            <Icon size={13} aria-hidden="true" /> {label} <small>{counts[id] || 0}</small>
          </button>
        ))}
      </div>
      {!summary ? (
        <Skeleton rows={5} />
      ) : rows.length === 0 ? (
        <Empty icon={History} title={feed.length ? 'Nothing matches' : 'No activity yet'}>
          {feed.length
            ? 'Try another search or turn more types on.'
            : 'Start a conversation or run an agent and it shows up here.'}
        </Empty>
      ) : (
        <>
          <ol className="jh-feed">
            {rows.slice(0, limit).map((r) => {
              const T = ACTIVITY_TYPES[r.type]
              return (
                <li key={r.key} className={`t-${r.type}`}>
                  <span className="jh-feed-icon" aria-hidden="true">
                    <T.icon size={14} />
                  </span>
                  <button className="jh-feed-body" onClick={() => open(r.open)}>
                    <b>{r.title}</b>
                    <span>{r.detail}</span>
                  </button>
                  <small className="jh-muted">
                    {T.label} · <time dateTime={r.at}>{ago(r.at)}</time>
                  </small>
                </li>
              )
            })}
          </ol>
          {rows.length > limit && (
            <button className="jh-link" onClick={() => setLimit((n) => n + 15)}>
              Show more ({rows.length - limit} left)
            </button>
          )}
        </>
      )}
    </Card>
  )
}

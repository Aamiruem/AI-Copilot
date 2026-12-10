// Memory in three layers: short-term (recent conversation), long-term (approved memories you can edit or delete)
// and knowledge (documents in the Knowledge Base). All exportable, all deletable.
import { Brain, Check, Database, Download, History, Pencil, Plus, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { api, download } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Banner, timeAgo } from './hub'
import { Empty, label, Section, useLife } from './shared'

const KINDS = ['preference', 'instruction', 'fact']

export function MemoryPage({ version, refresh, go }) {
  const { data, error, reload } = useLife('/api/life/memory', version)
  const [text, setText] = useState('')
  const [kind, setKind] = useState('preference')
  const [edit, setEdit] = useState(null) // { id, content }
  const done = () => {
    reload()
    refresh()
  }
  const call = async (path, init, ok) => {
    try {
      await api(path, init)
      if (ok) toast.ok(ok)
      done()
      return true
    } catch (e) {
      toast.err(e.message)
      return false
    }
  }
  const add = async (e) => {
    e.preventDefault()
    if (await call('/api/memories', { method: 'POST', json: { content: text.trim(), kind } }, 'Saved to memory.'))
      setText('')
  }
  const saveEdit = async () => {
    if (await call(`/api/memories/${edit.id}`, { method: 'PATCH', json: { content: edit.content } }, 'Memory updated.'))
      setEdit(null)
  }

  if (error) return <p className="lf-note warn">{error}</p>
  const recs = data?.life_records || {}
  return (
    <div className="lfx-page">
      <Banner
        src="/images/life-memory"
        alt="A glowing network of connected knowledge nodes above a holographic platform"
        eyebrow="Memory"
        title="What JARVIS knows — and only what you approved"
      >
        <p>Three layers, each editable, exportable and deletable by you.</p>
        <button className="btn sm" onClick={() => void download('/api/life/memory/export', 'jarvis-memory.json')}>
          <Download size={13} aria-hidden="true" /> Export memory
        </button>
      </Banner>

      <div className="lfx-mem">
        <Section
          title="1 · Short-term"
          icon={History}
          action={
            data?.short_term?.length > 0 && (
              <button
                className="btn sm ghost"
                onClick={() =>
                  window.confirm('Clear the request history?') &&
                  void call('/api/life/agents/runs', { method: 'DELETE' }, 'History cleared.')
                }
              >
                <Trash2 size={13} aria-hidden="true" /> Clear
              </button>
            )
          }
        >
          <p className="lf-sub">The current conversation and ongoing task context.</p>
          {!data?.short_term?.length ? (
            <Empty>No recent conversation.</Empty>
          ) : (
            <ul className="lfx-convo">
              {data.short_term.map((m) => (
                <li key={`${m.source}-${m.id}`}>
                  <b>{m.q}</b>
                  <span>{m.a}</span>
                  <small>
                    {m.who} · {timeAgo(m.at)}
                  </small>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="2 · Long-term" icon={Brain}>
          <p className="lf-sub">Approved goals, preferences and important facts. Say “remember that …” to JARVIS.</p>
          <form className="lfx-add" onSubmit={add}>
            <label className="sr-only" htmlFor="lfx-mem-in">
              New memory
            </label>
            <input
              id="lfx-mem-in"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="I study best in the morning"
              maxLength={2000}
            />
            <label className="sr-only" htmlFor="lfx-mem-kind">
              Kind
            </label>
            <select id="lfx-mem-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {label(k)}
                </option>
              ))}
            </select>
            <button className="btn primary sm" disabled={!text.trim()}>
              <Plus size={13} aria-hidden="true" /> Save
            </button>
          </form>
          {!data?.long_term?.length ? (
            <Empty>No approved memories yet.</Empty>
          ) : (
            <ul className="lfx-memlist">
              {data.long_term.map((m) => (
                <li key={m.id}>
                  <span className="lfx-badge muted">{m.kind}</span>
                  {edit?.id === m.id ? (
                    <>
                      <label className="sr-only" htmlFor={`lfx-me-${m.id}`}>
                        Edit memory
                      </label>
                      <input
                        id={`lfx-me-${m.id}`}
                        value={edit.content}
                        onChange={(e) => setEdit({ ...edit, content: e.target.value })}
                        maxLength={2000}
                      />
                      <button className="btn sm icon" onClick={() => void saveEdit()} aria-label="Save memory">
                        <Check size={13} />
                      </button>
                      <button className="btn sm icon ghost" onClick={() => setEdit(null)} aria-label="Cancel edit">
                        <X size={13} />
                      </button>
                    </>
                  ) : (
                    <>
                      <span className="lfx-memtext">{m.content}</span>
                      <button
                        className="btn sm icon ghost"
                        onClick={() => setEdit({ id: m.id, content: m.content })}
                        aria-label={`Edit memory: ${m.content}`}
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        className="btn sm icon ghost"
                        onClick={() => void call(`/api/memories/${m.id}`, { method: 'DELETE' }, 'Memory deleted.')}
                        aria-label={`Delete memory: ${m.content}`}
                      >
                        <Trash2 size={13} />
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section
          title="3 · Knowledge"
          icon={Database}
          action={
            <button className="btn sm ghost" onClick={() => go('knowledge')}>
              Open Knowledge Base
            </button>
          }
        >
          <p className="lf-sub">Documents, notes and project information JARVIS can search.</p>
          <div className="lfx-kpis small">
            <div>
              <b>{data?.knowledge?.docs ?? 0}</b>
              <span>Documents</span>
            </div>
            <div>
              <b>{data?.knowledge?.chunks ?? 0}</b>
              <span>Searchable chunks</span>
            </div>
          </div>
          {data?.knowledge?.recent?.length > 0 && (
            <ul className="lfx-docs">
              {data.knowledge.recent.map((d) => (
                <li key={d.id}>
                  {d.title} <small>{timeAgo(d.created_at)}</small>
                </li>
              ))}
            </ul>
          )}
          <h4 className="lfx-h4">Your Life records</h4>
          <ul className="lfx-recs">
            {Object.entries(recs)
              .filter(([, n]) => n > 0)
              .map(([k, n]) => (
                <li key={k}>
                  <b>{n}</b> {label(k)}
                </li>
              ))}
            {!Object.values(recs).some(Boolean) && <li>None yet.</li>}
          </ul>
          <button className="btn sm ghost" onClick={() => void download('/api/life/export', 'my-life.json')}>
            <Download size={13} aria-hidden="true" /> Export all My Life data
          </button>
        </Section>
      </div>
    </div>
  )
}

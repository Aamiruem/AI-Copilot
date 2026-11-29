import { Brain, Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { timeAgo } from '../lib/agents'
import { PageHeader } from '../components/PageHeader'

const KINDS = {
  preference: 'Preference',
  instruction: 'Standing instruction',
  fact: 'Fact about me / my work',
}

/** Long-term memory: user-approved preferences and instructions every agent receives. */
export function Memory() {
  const [items, setItems] = useState([])
  const [content, setContent] = useState('')
  const [kind, setKind] = useState('preference')
  const [error, setError] = useState('')

  const load = useCallback(() => {
    api('/api/memories')
      .then(setItems)
      .catch((e) => setError(e.message))
  }, [])
  useEffect(load, [load])

  async function add(e) {
    e.preventDefault()
    try {
      await api('/api/memories', { method: 'POST', json: { content, kind } })
      setContent('')
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  async function remove(id) {
    await api(`/api/memories/${id}`, { method: 'DELETE' }).catch((e) => setError(e.message))
    load()
  }

  return (
    <div className="page narrow">
      <PageHeader id="memory" />
      {error && <div className="alert">{error}</div>}

      <form className="panel task-form" onSubmit={add}>
        <input
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="e.g. Use British English and metric units"
          maxLength={2000}
          aria-label="Memory"
        />
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Type">
          {Object.entries(KINDS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <button className="btn primary" disabled={!content.trim()}>
          <Plus size={15} /> Remember
        </button>
      </form>

      {items.length === 0 ? (
        <div className="empty panel">
          <Brain size={28} />
          <b>Nothing remembered yet</b>
          <span>Add a preference above — agents will follow it in every task.</span>
        </div>
      ) : (
        <div className="panel">
          <ul className="doc-list">
            {items.map((m) => (
              <li key={m.id}>
                <div>
                  <b>{m.content}</b>
                  <small className="muted">
                    {' '}
                    · {KINDS[m.kind]} · {timeAgo(m.created_at)}
                  </small>
                </div>
                <button className="icon-btn" aria-label="Forget this" onClick={() => void remove(m.id)}>
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

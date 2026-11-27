import { RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
const TONE = {
  'tool.executed': 'blue',
  'tool.denied': 'red',
  'approval.requested': 'amber',
  'approval.decided': 'violet',
  'approval.executed': 'green',
  'run.finished': 'cyan',
}
export function Audit() {
  const [rows, setRows] = useState([])
  const [filter, setFilter] = useState('')
  const [error, setError] = useState('')
  const load = useCallback(() => {
    api('/api/auth/me/audit')
      .then(setRows)
      .catch((e) => setError(e.message))
  }, [])
  useEffect(load, [load])
  const shown = rows.filter(
    (r) => !filter || `${r.event} ${r.actor} ${r.detail}`.toLowerCase().includes(filter.toLowerCase()),
  )
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Accountability</div>
          <h1>Activity log</h1>
          <p className="sub">
            Your sign-ins, runs, tool calls, denials and approval decisions, recorded for accountability.
          </p>
        </div>
        <div className="search-row">
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter…" aria-label="Filter" />
          <button className="btn ghost" onClick={load} aria-label="Refresh">
            <RefreshCw size={15} />
          </button>
        </div>
      </header>
      {error && <div className="alert">{error}</div>}
      <div className="panel table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Time</th>
              <th>Event</th>
              <th>Actor</th>
              <th>Detail</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td className="nowrap muted">{new Date(r.created_at).toLocaleString()}</td>
                <td>
                  <span className={`chip ${TONE[r.event] || 'blue'}`}>{r.event}</span>
                </td>
                <td>{r.actor}</td>
                <td className="mono small">{r.detail}</td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={4} className="muted">
                  No events.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

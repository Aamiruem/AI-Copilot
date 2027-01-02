// The right side of the command center: what really runs, which model answers, what ALTRON keeps in mind and what it did
// last. Read from /api/altron/live every few seconds while the page is in view.
import { BellRing, Brain, ChevronDown, Cpu, FolderKanban, History, Network } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'

const STATE = { running: 'working', queued: 'waiting', paused: 'paused' }
const POLICY = {
  cloud_first: 'Cloud first, this PC as reserve',
  redacted: 'Cloud, with secrets taken out',
  local_first: 'This PC first',
  local_only: 'Only this PC',
}
const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** `changed`: a new value reads again at once (after every answer). */
export function useLive(changed) {
  const [live, setLive] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    try {
      const r = await api('/api/altron/live')
      if (r?.memory) setLive(r)
      setError('')
    } catch (e) {
      setError(e.message)
    }
  }, [])
  useEffect(() => void load(), [load, changed])
  useEffect(() => {
    const t = setInterval(() => !document.hidden && void load(), 8000)
    return () => clearInterval(t)
  }, [load])
  return { live, error, load }
}

/** What waits for you and what runs now; the model, memory and history open with Details. */
export function LivePanel({ live, error, open, go, children }) {
  const [more, setMore] = useState(false)
  return (
    <aside className="al-live" aria-label="Live status">
      {children}
      {error && <p className="al-error">The live status cannot be read: {error}</p>}
      {live && (
        <>
          {live.halted && (
            <button className="al-live-alert" onClick={() => open('security')}>
              The emergency stop is on. Nothing runs in the background.
            </button>
          )}
          {live.approvals > 0 && (
            <button className="al-live-alert" onClick={() => go('approvals')}>
              <BellRing size={16} /> {live.approvals} {live.approvals === 1 ? 'request waits' : 'requests wait'} for
              your yes
            </button>
          )}
          {(more || live.tasks.length > 0) && (
            <section>
              <h3>
                <Network size={16} /> Agents at work
              </h3>
              {live.tasks.length ? (
                <ul>
                  {live.tasks.map((t) => (
                    <li key={t.id} className={t.status}>
                      {t.title} <small>{STATE[t.status] || t.status}</small>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No background task.</p>
              )}
              {live.task_count > live.tasks.length && <p>and {live.task_count - live.tasks.length} more</p>}
              <button onClick={() => open('agents')}>Give a task</button>
            </section>
          )}
          {more && (
            <>
              <section>
                <h3>
                  <Cpu size={16} /> AI model
                </h3>
                <p>{live.model.name || live.model.problem || 'The model on this PC'}</p>
                <small>{POLICY[live.model.policy]}</small>
              </section>
              <section>
                <h3>
                  <Brain size={16} /> Memory
                </h3>
                {live.memory.project && (
                  <p>
                    <FolderKanban size={14} /> {live.memory.project}
                  </p>
                )}
                <button onClick={() => open('memory')}>
                  {live.memory.total} {live.memory.total === 1 ? 'note' : 'notes'}
                </button>
              </section>
              <section>
                <h3>
                  <History size={16} /> Last activity
                </h3>
                {live.activity.length ? (
                  <ul>
                    {live.activity.map((a) => (
                      <li key={a.id} className={a.ok ? '' : 'bad'}>
                        {a.title} <small>{a.ok ? clock(a.created_at) : 'failed'}</small>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>Nothing yet.</p>
                )}
                <button onClick={() => open('log')}>Whole history</button>
              </section>
            </>
          )}
          <button className="al-live-more" aria-expanded={more} onClick={() => setMore(!more)}>
            <ChevronDown size={16} aria-hidden="true" /> {more ? 'Hide details' : 'Details'}
          </button>
        </>
      )}
    </aside>
  )
}

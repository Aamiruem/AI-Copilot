import { Check, ShieldCheck, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { PageHero } from '../components/Media'
import { api } from '../lib/api'
import { IMAGES } from '../lib/images'
import { RISK_COLOR, timeAgo } from '../lib/agents'
export function Approvals({ onChange }) {
  const [items, setItems] = useState([])
  const [filter, setFilter] = useState('pending')
  const [busy, setBusy] = useState(null)
  const [confirming, setConfirming] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    api(`/api/approvals${filter === 'pending' ? '?status=pending' : ''}`)
      .then((d) => {
        setItems(d)
        setError('')
      })
      .catch((e) => setError(e.message))
  }, [filter])
  useEffect(() => {
    load()
    const t = setInterval(() => !document.hidden && load(), 5000)
    return () => clearInterval(t)
  }, [load])
  async function decide(id, approved) {
    setBusy(id)
    setConfirming(null)
    try {
      await api(`/api/approvals/${id}/decision`, { method: 'POST', json: { approved } })
      load()
      onChange()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(null)
    }
  }
  return (
    <div className="page">
      <PageHero
        id="approvals"
        image={IMAGES.controlPanel}
        eyebrow="Human in the loop"
        title="Approvals"
        sub="Code execution, deletions and anything that leaves the system wait here. Approving runs the exact action shown."
      >
        <div className="seg">
          <button className={filter === 'pending' ? 'on' : ''} onClick={() => setFilter('pending')}>
            Pending
          </button>
          <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>
            All
          </button>
        </div>
      </PageHero>
      {error && <div className="alert">{error}</div>}

      {items.length === 0 ? (
        <div className="empty panel">
          <ShieldCheck size={30} />
          <b>Nothing waiting</b>
          <span>Gated actions requested by agents will appear here.</span>
        </div>
      ) : (
        <div className="approval-list">
          {items.map((a) => (
            <article key={a.id} className={`panel approval ${a.status}`}>
              <div className="approval-head">
                <div>
                  <h3>
                    <code>{a.tool}</code>
                  </h3>
                  <p className="muted small">
                    requested by <b>{a.agent}</b> · {timeAgo(a.created_at)} ·{' '}
                    <span style={{ color: RISK_COLOR[a.risk] }}>{a.risk} risk</span>
                  </p>
                </div>
                <span className={`chip status-${a.status}`}>{a.status}</span>
              </div>
              <pre className="args">{JSON.stringify(a.arguments, null, 2)}</pre>
              {a.result && <pre className="result">{a.result}</pre>}
              {a.status === 'pending' && (
                <div className="approval-actions">
                  <button className="btn danger" disabled={busy === a.id} onClick={() => void decide(a.id, false)}>
                    <X size={15} /> Reject
                  </button>
                  {confirming === a.id ? (
                    <>
                      <span className="muted small">Run this exact action?</span>
                      <button className="btn ghost" onClick={() => setConfirming(null)}>
                        Cancel
                      </button>
                      <button className="btn success" disabled={busy === a.id} onClick={() => void decide(a.id, true)}>
                        <Check size={15} /> Confirm
                      </button>
                    </>
                  ) : (
                    <button className="btn success" disabled={busy === a.id} onClick={() => setConfirming(a.id)}>
                      <Check size={15} /> Approve
                    </button>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  )
}

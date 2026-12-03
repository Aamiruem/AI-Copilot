import { Lock, MessageSquare } from 'lucide-react'
import { useEffect, useState } from 'react'
import { AiOrb } from '../components/chat/AiOrb'
import { Markdown } from '../components/Markdown'
import { api } from '../lib/api'
import { BRAND } from '../lib/brand'
import { clockTime } from '../lib/chatHistory'
import { Link } from '../lib/router'
import './ai-chat.css'

/** Public, read-only view of a conversation its owner shared (/share/<token>). No sign-in needed. */
export function SharedConversation({ token }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    api(`/api/shared/${encodeURIComponent(token)}`, { auth: false }).then(
      (d) => {
        setData(d)
        document.title = `${d.title} · ${BRAND.name}`
      },
      (e) => setError(e.status === 404 ? 'This link is not valid or was turned off by its owner.' : e.message),
    )
  }, [token])
  return (
    <div className="ac ac-shared">
      <header className="ac-shared-head">
        <Link to="/" className="ac-brand">
          <AiOrb size={32} />
          <span className="ac-brand-text">
            <b>{BRAND.name}</b>
            <small>Shared conversation</small>
          </span>
        </Link>
        <Link to="/app/workspace" className="ac-btn primary sm">
          Open {BRAND.name}
        </Link>
      </header>
      <main className="ac-shared-main">
        {error ? (
          <div className="ac-shared-empty">
            <Lock size={28} aria-hidden="true" />
            <h1>Conversation unavailable</h1>
            <p>{error}</p>
          </div>
        ) : !data ? (
          <div className="ac-loading" role="status" aria-label="Loading">
            {[0, 1, 2].map((i) => (
              <div key={i} className={`ac-skel-msg ${i % 2 ? '' : 'right'}`}>
                <i />
                <i />
                <i />
              </div>
            ))}
          </div>
        ) : (
          <div className="ac-thread">
            <h1 className="ac-shared-title">
              <MessageSquare size={20} aria-hidden="true" /> {data.title}
            </h1>
            <p className="ac-muted ac-small">Read-only copy shared from {data.app}.</p>
            {data.messages.map((m, i) =>
              m.role === 'user' ? (
                <div key={i} className="ac-msg user">
                  <div className="ac-msg-col">
                    <div className="ac-bubble">{m.content.split('\n\n📎 Attached:')[0]}</div>
                    <div className="ac-actions user static">
                      <time dateTime={m.created_at}>{clockTime(m.created_at)}</time>
                    </div>
                  </div>
                </div>
              ) : (
                <div key={i} className="ac-msg assistant">
                  <span className="ac-avatar ai" aria-hidden="true">
                    <AiOrb size={30} />
                  </span>
                  <div className="ac-msg-col">
                    <div className="ac-msg-name">
                      <b>{m.agent || BRAND.name}</b>
                      <time dateTime={m.created_at}>{clockTime(m.created_at)}</time>
                    </div>
                    <div className="ac-answer">
                      <Markdown text={m.content} />
                    </div>
                  </div>
                </div>
              ),
            )}
          </div>
        )}
      </main>
    </div>
  )
}

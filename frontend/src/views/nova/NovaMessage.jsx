import {
  BookOpen,
  Check,
  Copy,
  FileText,
  Loader2,
  Pencil,
  RefreshCw,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { useState } from 'react'
import { Markdown } from '../../components/Markdown'
import { api } from '../../lib/api'
import { clockTime } from '../../lib/chatHistory'
import { toast } from '../../lib/toast'
import { agentLabel, questionOf } from './shared'

/** The passages of the user's own documents that match the question, loaded when asked for. */
function Passages({ question }) {
  const [state, setState] = useState({ open: false })
  async function toggle() {
    if (state.open || state.hits) return setState((s) => ({ ...s, open: !s.open }))
    setState({ open: true, loading: true })
    try {
      const r = await api(`/api/knowledge/hybrid-search?k=4&q=${encodeURIComponent(question.slice(0, 500))}`)
      setState({ open: true, hits: r.hits || [] })
    } catch (e) {
      setState({ open: true, error: e.message })
    }
  }
  return (
    <>
      <button type="button" className="nv-act wide" aria-expanded={state.open} onClick={() => void toggle()}>
        <BookOpen size={14} aria-hidden="true" /> Matching passages
      </button>
      {state.open && (
        <div className="nv-passages">
          {state.loading && (
            <p>
              <Loader2 size={14} className="spin" aria-hidden="true" /> Searching your documents…
            </p>
          )}
          {state.error && <p>Could not search your documents: {state.error}</p>}
          {state.hits?.length === 0 && <p>No passage in your documents matches this question.</p>}
          {state.hits?.map((h, i) => (
            <article key={`${h.doc_id}-${h.chunk}`}>
              <b>
                <i>{i + 1}</i>
                <FileText size={13} aria-hidden="true" /> <span>{h.title}</span>
              </b>
              <p>{h.text}</p>
            </article>
          ))}
        </div>
      )}
    </>
  )
}

export function NovaMessage({ message, question, last, busy, speech, onRegenerate, onEdit }) {
  const [copied, setCopied] = useState(false)
  const [rating, setRating] = useState(message.feedback?.rating || 0)
  const [draft, setDraft] = useState(null) // text while editing

  async function copy() {
    try {
      await navigator.clipboard.writeText(message.content)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.err('The browser did not allow copying.')
    }
  }
  async function rate(value) {
    const before = rating
    const next = rating === value ? 0 : value
    setRating(next)
    try {
      const path = `/api/messages/${message.id}/feedback`
      if (next) await api(path, { method: 'PUT', json: { rating: next } })
      else await api(path, { method: 'DELETE' })
    } catch (e) {
      setRating(before)
      toast.err(e)
    }
  }

  if (message.role === 'user') {
    const [text, attached] = [questionOf(message.content), message.content.split('\n\n📎 Attached: ')[1]]
    return (
      <article className="nv-msg user">
        {draft === null ? (
          <>
            <div className="nv-bubble">
              <p>{text}</p>
              {attached && (
                <small>
                  <FileText size={12} aria-hidden="true" /> {attached}
                </small>
              )}
            </div>
            {last && !busy && (
              <div className="nv-acts">
                <button type="button" className="nv-act" aria-label="Edit message" onClick={() => setDraft(text)}>
                  <Pencil size={14} />
                </button>
              </div>
            )}
          </>
        ) : (
          <form
            className="nv-edit"
            onSubmit={(e) => {
              e.preventDefault()
              if (!draft.trim()) return
              setDraft(null)
              onEdit(draft.trim())
            }}
          >
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              aria-label="Edit your message"
              rows={3}
            />
            <div>
              <button type="button" className="nv-btn" onClick={() => setDraft(null)}>
                Cancel
              </button>
              <button type="submit" className="nv-btn primary" disabled={!draft.trim()}>
                Save and send
              </button>
            </div>
          </form>
        )}
      </article>
    )
  }

  const speaking = speech.speakingId === (message.id || message.created_at)
  return (
    <article className="nv-msg assistant">
      <span className="nv-avatar" aria-hidden="true">
        <Sparkles size={16} />
      </span>
      <div className="nv-answer">
        <header>
          <b>{message.agent ? `Nova · ${agentLabel(message.agent)}` : 'Nova'}</b>
          {message.created_at && <time>{clockTime(message.created_at)}</time>}
          {message.status === 'cancelled' && <em>Stopped</em>}
        </header>
        <Markdown text={message.content} />
        <div className="nv-acts">
          <button type="button" className="nv-act" aria-label="Copy answer" onClick={() => void copy()}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
          {speech.supported && (
            <button
              type="button"
              className={`nv-act${speaking ? ' on' : ''}`}
              aria-label={speaking ? 'Stop reading' : 'Read aloud'}
              onClick={() => speech.toggle(message)}
            >
              {speaking ? <VolumeX size={14} /> : <Volume2 size={14} />}
            </button>
          )}
          {message.id && (
            <>
              <button
                type="button"
                className={`nv-act${rating === 1 ? ' good' : ''}`}
                aria-pressed={rating === 1}
                aria-label="Good answer"
                onClick={() => void rate(1)}
              >
                <ThumbsUp size={14} />
              </button>
              <button
                type="button"
                className={`nv-act${rating === -1 ? ' bad' : ''}`}
                aria-pressed={rating === -1}
                aria-label="Bad answer"
                onClick={() => void rate(-1)}
              >
                <ThumbsDown size={14} />
              </button>
            </>
          )}
          {last && !busy && (
            <button type="button" className="nv-act" aria-label="Regenerate answer" onClick={onRegenerate}>
              <RefreshCw size={14} />
            </button>
          )}
          {question && <Passages question={question} />}
        </div>
      </div>
    </article>
  )
}

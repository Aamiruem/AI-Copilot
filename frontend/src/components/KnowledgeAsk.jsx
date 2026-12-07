import { BrainCircuit, FileText, Globe, Layers, Link2, Loader2, Search, Sparkles, Telescope } from 'lucide-react'
import { useState } from 'react'
import { api } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { Markdown } from './Markdown'

const OPTIONS = [
  { id: 'web', label: 'Web Search', icon: Globe, hint: 'Add live web results as extra sources [W1]…' },
  { id: 'thinking', label: 'Thinking', icon: BrainCircuit, hint: 'Show how the answer was reached' },
  {
    id: 'deep',
    label: 'Deep Search',
    icon: Telescope,
    hint: 'Rewrite the question several ways and read more passages',
  },
]

function host(url) {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

/** Ask your documents: sources, the exact passages used, and an answer with numbered references.
 * `suggestions` (optional) are starter questions shown until the first answer. */
export function KnowledgeAsk({ suggestions = [] }) {
  const { lang } = useI18n()
  const [question, setQuestion] = useState('')
  const [opts, setOpts] = useState({ web: false, thinking: false, deep: false })
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [focus, setFocus] = useState(null)

  async function ask(e) {
    e.preventDefault()
    if (!question.trim() || busy) return
    setBusy(true)
    setError('')
    setFocus(null)
    try {
      setResult(
        await api('/api/knowledge/ask', {
          method: 'POST',
          json: { question: question.trim(), ...opts, language: lang === 'hi' ? 'hi' : null },
        }),
      )
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  function jump(n) {
    setFocus(n)
    document.getElementById(`chunk-${n}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }

  const answer = result?.answer || ''
  return (
    <section className="panel stack ask" aria-labelledby="ask-h">
      <div className="panel-head">
        <h3 id="ask-h">
          <Search size={16} /> Ask your knowledge base
        </h3>
        {result && (
          <span className="muted small">
            {result.mode} search{result.queries.length > 1 ? ` · ${result.queries.length} queries` : ''}
          </span>
        )}
      </div>
      <form className="ask-bar" onSubmit={ask}>
        <div className="ask-input">
          <Search size={17} aria-hidden="true" />
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask anything about your internal documents…"
            aria-label="Question"
            maxLength={2000}
          />
          <button className="btn primary" disabled={busy || !question.trim()}>
            {busy ? <Loader2 size={15} className="spin" /> : <Search size={15} />} Ask
          </button>
        </div>
        <div className="ask-options" role="group" aria-label="Search options">
          {OPTIONS.map(({ id, label, icon: Icon, hint }) => (
            <button
              type="button"
              key={id}
              className={`ask-opt ${opts[id] ? 'on' : ''}`}
              aria-pressed={opts[id]}
              title={hint}
              onClick={() => setOpts((o) => ({ ...o, [id]: !o[id] }))}
            >
              <Icon size={18} />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </form>
      {!result && suggestions.length > 0 && (
        <div className="ask-suggest" aria-label="Suggested questions">
          <Sparkles size={14} aria-hidden="true" />
          {suggestions.map((s) => (
            <button type="button" key={s} onClick={() => setQuestion(s)}>
              {s}
            </button>
          ))}
        </div>
      )}
      {error && <div className="alert">{error}</div>}

      {result && (
        <div className="ask-results">
          <div className="stack">
            <div className="ask-card">
              <h4>
                <FileText size={14} /> Source documents
              </h4>
              {result.sources.length === 0 && result.web.length === 0 && (
                <p className="muted small">No matching documents.</p>
              )}
              <ul className="ask-sources">
                {result.sources.map((s) => (
                  <li key={s.doc_id}>
                    <FileText size={15} />
                    <span>
                      <b>{s.title}</b>
                      <small className="muted">
                        {s.source && s.source !== 'manual' ? `${s.source} · ` : ''}
                        {s.created_at ? new Date(s.created_at).toLocaleDateString() : ''}
                      </small>
                    </span>
                    <em>{s.cited_as.map((n) => `[${n}]`).join(' ')}</em>
                  </li>
                ))}
                {result.web.map((w) => (
                  <li key={w.n}>
                    <Link2 size={15} />
                    <span>
                      <a href={w.url} target="_blank" rel="noreferrer noopener">
                        {w.title || w.url}
                      </a>
                      <small className="muted">{host(w.url)}</small>
                    </span>
                    <em>[{w.n}]</em>
                  </li>
                ))}
              </ul>
              {result.web_error && <p className="amber-t small">Web search: {result.web_error}</p>}
            </div>
            <div className="ask-card">
              <h4>
                <Layers size={14} /> Document chunks
              </h4>
              <ol className="ask-chunks">
                {result.chunks.map((c) => (
                  <li key={c.n} id={`chunk-${c.n}`} className={focus === String(c.n) ? 'focus' : ''}>
                    <b>
                      [{c.n}] {c.title} · passage {c.chunk + 1}
                    </b>
                    <p>{c.text}</p>
                  </li>
                ))}
              </ol>
            </div>
          </div>
          <div className="ask-card answer">
            <h4>
              <BrainCircuit size={14} /> AI-generated answer
            </h4>
            {result.notice && <p className="amber-t small">{result.notice}</p>}
            {result.reasoning?.length > 0 && (
              <details open className="ask-reasoning">
                <summary>How this answer was reached</summary>
                <ol>
                  {result.reasoning.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ol>
              </details>
            )}
            {answer ? <Markdown text={answer} /> : !result.notice && <p className="muted">No answer.</p>}
            {(result.chunks.length > 0 || result.web.length > 0) && answer && (
              <>
                <h4 className="trace-h">References</h4>
                <div className="ask-refs">
                  {result.chunks.map((c) => (
                    <button key={c.n} className="chip" onClick={() => jump(String(c.n))}>
                      [{c.n}] {c.title}
                    </button>
                  ))}
                  {result.web.map((w) => (
                    <a key={w.n} className="chip" href={w.url} target="_blank" rel="noreferrer noopener">
                      [{w.n}] {host(w.url)}
                    </a>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  )
}

import {
  AlertCircle,
  ArrowUp,
  Bot,
  BookOpen,
  CheckCircle2,
  Database,
  Loader2,
  MessageSquarePlus,
  Search,
  Square,
  Sparkles,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Markdown } from '../components/Markdown'
import { api, currentUser, streamChat } from '../lib/api'
import { describeEvent } from '../lib/events'

const HISTORY_LIMIT = 30
const historyKey = () => `copilot.nova.history.${currentUser()?.id || currentUser()?.email || 'user'}`
const preferencesKey = () => `copilot.nova.preferences.${currentUser()?.id || currentUser()?.email || 'user'}`

function readStored(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null')
    return value ?? fallback
  } catch {
    return fallback
  }
}

function titleFor(text) {
  const title = text.trim().replace(/\s+/g, ' ')
  return title.length > 52 ? `${title.slice(0, 49)}…` : title || 'New conversation'
}

function formatTime(value) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function NovaAI({ go, health }) {
  const [history, setHistory] = useState(() => {
    const stored = readStored(historyKey(), [])
    return Array.isArray(stored) ? stored : []
  })
  const [historyQuery, setHistoryQuery] = useState('')
  const [preferences, setPreferences] = useState(() =>
    readStored(preferencesKey(), { useKnowledge: true, agentic: true }),
  )
  const [messages, setMessages] = useState([])
  const [conversationId, setConversationId] = useState(null)
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState('')
  const [activity, setActivity] = useState([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [loadingId, setLoadingId] = useState('')
  const [knowledgeStatus, setKnowledgeStatus] = useState(null)
  const [knowledgeError, setKnowledgeError] = useState('')
  const [storageError, setStorageError] = useState('')
  const messagesRef = useRef(null)
  const inputRef = useRef(null)
  const abortRef = useRef(null)
  const partialRef = useRef('')
  const online = health === 'online'
  const checking = health === 'checking'
  const useKnowledge = preferences.useKnowledge !== false
  const agentic = preferences.agentic !== false
  const filteredHistory = history.filter((item) =>
    String(item.title || '')
      .toLowerCase()
      .includes(historyQuery.trim().toLowerCase()),
  )

  useEffect(() => {
    try {
      localStorage.setItem(historyKey(), JSON.stringify(history))
      setStorageError('')
    } catch (e) {
      setStorageError(`Nova history could not be saved in this browser: ${e.message}`)
    }
  }, [history])

  useEffect(() => {
    try {
      localStorage.setItem(preferencesKey(), JSON.stringify(preferences))
    } catch (e) {
      setStorageError(`Nova preferences could not be saved in this browser: ${e.message}`)
    }
  }, [preferences])

  useEffect(() => {
    let active = true
    api('/api/knowledge/status')
      .then((status) => active && setKnowledgeStatus(status))
      .catch((e) => active && setKnowledgeError(e.message))
    return () => {
      active = false
      abortRef.current?.abort()
    }
  }, [])

  useEffect(() => {
    const node = messagesRef.current
    if (node) node.scrollTop = node.scrollHeight
  }, [messages, streaming, activity, busy])

  useEffect(() => {
    const node = inputRef.current
    if (!node) return
    node.style.height = 'auto'
    node.style.height = `${Math.max(32, Math.min(node.scrollHeight, 180))}px`
  }, [input])

  function updatePreference(name, value) {
    setPreferences((current) => ({ ...current, [name]: value }))
  }

  function newConversation() {
    if (busy) return
    setConversationId(null)
    setMessages([])
    setInput('')
    setStreaming('')
    setActivity([])
    setError('')
    inputRef.current?.focus()
  }

  async function openConversation(id) {
    if (busy || loadingId) return
    setLoadingId(id)
    setError('')
    try {
      const conversation = await api(`/api/conversations/${id}`)
      setConversationId(id)
      setMessages(conversation.messages || [])
      setInput('')
      setActivity([])
    } catch (e) {
      setError(`Could not load this Nova conversation: ${e.message}`)
    } finally {
      setLoadingId('')
    }
  }

  async function send(event) {
    event?.preventDefault()
    const message = input.trim()
    if (!message || busy) return

    const conversation = conversationId
    setInput('')
    setError('')
    setBusy(true)
    setStreaming('')
    partialRef.current = ''
    setActivity([])
    setMessages((current) => [...current, { role: 'user', content: message, created_at: new Date().toISOString() }])

    const controller = new AbortController()
    abortRef.current = controller
    try {
      const final = await streamChat(
        {
          message,
          agent: 'auto',
          conversation_id: conversation,
          mode: agentic ? 'agentic' : 'research',
          use_knowledge: useKnowledge,
        },
        (event) => {
          if (event.type === 'token') {
            const text = event.data.reset ? '' : partialRef.current + event.data.text
            partialRef.current = text
            setStreaming(text)
            return
          }
          setActivity((current) => [...current, describeEvent(event)].slice(-8))
        },
        { signal: controller.signal },
      )
      const result = final?.data
      if (!result?.conversation_id || typeof result.response !== 'string') {
        throw new Error('The server finished the run without returning a conversation and answer.')
      }
      setConversationId(result.conversation_id)
      setMessages((current) => [
        ...current,
        {
          id: result.message_id,
          role: 'assistant',
          agent: result.agent,
          content: result.response,
          status: result.status,
          created_at: new Date().toISOString(),
        },
      ])
      setHistory((current) => {
        const previous = current.find((item) => item.id === result.conversation_id)
        const item = {
          id: result.conversation_id,
          title: previous?.title || titleFor(message),
          updated_at: new Date().toISOString(),
        }
        return [item, ...current.filter((entry) => entry.id !== item.id)].slice(0, HISTORY_LIMIT)
      })
    } catch (e) {
      if (e.status === 499 || e.name === 'AbortError') {
        if (partialRef.current) {
          setMessages((current) => [
            ...current,
            {
              role: 'assistant',
              content: partialRef.current,
              status: 'cancelled',
              created_at: new Date().toISOString(),
            },
          ])
        }
      } else {
        setError(e.message || 'Nova could not complete the request.')
      }
    } finally {
      abortRef.current = null
      setStreaming('')
      setBusy(false)
    }
  }

  const stop = () => abortRef.current?.abort()
  const submitSuggestion = (text, mode) => {
    updatePreference('agentic', mode === 'agentic')
    if (mode === 'research') updatePreference('useKnowledge', true)
    setInput(text)
    inputRef.current?.focus()
  }

  return (
    <div className="nova-ai-shell">
      <header className="nova-ai-toolbar">
        <div className="nova-ai-brand-block">
          <span className="nova-ai-brand">
            <svg viewBox="-50 -50 100 100" width="20" height="20" aria-hidden="true">
              <circle r="42" fill="none" stroke="currentColor" strokeWidth="7" />
              <path
                d="M-23 23V-23L23 23V-23"
                fill="none"
                stroke="currentColor"
                strokeWidth="7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="25" cy="-25" r="7" fill="currentColor" />
            </svg>
            Nova AI
          </span>
          <small>Evidence-grounded answers · multi-agent plans · verified work</small>
        </div>
        <div className="nova-ai-actions">
          <span className={`nova-ai-connection ${online ? 'online' : checking ? 'checking' : 'offline'}`}>
            {online ? (
              <CheckCircle2 size={14} />
            ) : checking ? (
              <Loader2 size={14} className="spin" />
            ) : (
              <AlertCircle size={14} />
            )}
            {online ? 'AI ready' : checking ? 'Connecting' : 'Backend offline'}
          </span>
          <button className="btn" onClick={() => go('knowledge')}>
            <Database size={15} /> <BookOpen size={15} /> Knowledge Base
          </button>
        </div>
      </header>

      <div className="nova-ai-layout">
        <aside className="nova-ai-history" aria-label="Nova conversations">
          <button className="nova-ai-new" onClick={newConversation} disabled={busy}>
            <MessageSquarePlus size={16} /> New Nova conversation
          </button>
          <div className="nova-ai-history-heading">
            <h2>Nova history</h2>
            <span>{history.length}</span>
          </div>
          <label className="nova-ai-history-search">
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              value={historyQuery}
              onChange={(event) => setHistoryQuery(event.target.value)}
              placeholder="Search conversations"
              aria-label="Search Nova conversations"
            />
          </label>
          {filteredHistory.length ? (
            <div className="nova-ai-history-list">
              {filteredHistory.map((item) => (
                <button
                  key={item.id}
                  className={`nova-ai-history-item${conversationId === item.id ? ' active' : ''}`}
                  onClick={() => void openConversation(item.id)}
                  disabled={busy || Boolean(loadingId)}
                  aria-current={conversationId === item.id ? 'page' : undefined}
                >
                  <span>{item.title}</span>
                  <small>{loadingId === item.id ? 'Loading…' : formatTime(item.updated_at)}</small>
                </button>
              ))}
            </div>
          ) : history.length ? (
            <p className="nova-ai-history-empty">No conversations match that search.</p>
          ) : (
            <p className="nova-ai-history-empty">Your Nova conversations will appear here.</p>
          )}
        </aside>

        <main className="nova-ai-chat">
          <div className="nova-ai-controls" aria-label="Nova capabilities">
            <button
              className={`nova-ai-toggle${useKnowledge ? ' on' : ''}`}
              role="switch"
              aria-checked={useKnowledge}
              onClick={() => updatePreference('useKnowledge', !useKnowledge)}
            >
              <Database size={15} />
              <span>
                <b>Knowledge retrieval</b>
                <small>
                  {knowledgeStatus
                    ? `${knowledgeStatus.documents || 0} documents in your base`
                    : knowledgeError
                      ? 'Status unavailable'
                      : 'Checking your knowledge base…'}
                </small>
              </span>
              <i aria-hidden="true" />
            </button>
            <button
              className={`nova-ai-toggle${agentic ? ' on' : ''}`}
              role="switch"
              aria-checked={agentic}
              onClick={() => updatePreference('agentic', !agentic)}
            >
              <Bot size={15} />
              <span>
                <b>Agentic workflow</b>
                <small>{agentic ? 'Plan, use tools, and verify' : 'Research and answer'}</small>
              </span>
              <i aria-hidden="true" />
            </button>
            {knowledgeStatus && knowledgeStatus.documents === 0 && (
              <button className="nova-ai-no-docs" onClick={() => go('knowledge')}>
                <BookOpen size={14} /> Add documents for grounded answers
              </button>
            )}
          </div>

          <div className="nova-ai-messages" ref={messagesRef} aria-live="polite" aria-busy={busy}>
            {!messages.length && !busy ? (
              <section className="nova-ai-welcome">
                <span className="nova-ai-welcome-icon">
                  <Sparkles size={24} />
                </span>
                <p className="nova-ai-kicker">Nova intelligence</p>
                <h1>What should Nova help you figure out?</h1>
                <p>
                  Search your documents for evidence, or give Nova a goal to plan, carry out with available tools, and
                  verify. You stay in control of consequential actions.
                </p>
                <div className="nova-ai-capabilities" aria-label="Nova capabilities">
                  <span>
                    <BookOpen size={14} />
                    {knowledgeStatus
                      ? `${knowledgeStatus.documents || 0} knowledge documents`
                      : knowledgeError
                        ? 'Knowledge status unavailable'
                        : 'Checking knowledge base'}
                  </span>
                  <span>
                    <Bot size={14} /> Specialist agents
                  </span>
                  <span>
                    <CheckCircle2 size={14} /> Results can be verified
                  </span>
                </div>
                <div className="nova-ai-suggestions">
                  <button
                    onClick={() =>
                      submitSuggestion(
                        'Search my knowledge base for the relevant information and answer with citations to the source documents. Question: ',
                        'research',
                      )
                    }
                  >
                    <BookOpen size={16} />
                    <span>
                      <b>Ask my knowledge base</b>
                      <small>Search the knowledge base and cite relevant sources.</small>
                    </span>
                  </button>
                  <button
                    onClick={() =>
                      submitSuggestion(
                        'Treat this as an objective: plan the steps, use available tools and specialist agents, verify results, and report what was completed. Ask before sending, buying, or deleting anything. Goal: ',
                        'agentic',
                      )
                    }
                  >
                    <Bot size={16} />
                    <span>
                      <b>Start an agentic task</b>
                      <small>Use a multi-step agent workflow with verification.</small>
                    </span>
                  </button>
                </div>
              </section>
            ) : (
              <div className="nova-ai-thread">
                {messages.map((message, index) => (
                  <article
                    key={message.id || `${message.role}-${index}`}
                    className={`nova-ai-message ${message.role === 'user' ? 'user' : 'assistant'}`}
                  >
                    <span className="nova-ai-message-label">
                      {message.role === 'user' ? 'You' : message.agent ? `Nova · ${message.agent}` : 'Nova'}
                    </span>
                    <div className="nova-ai-message-body">
                      {message.role === 'assistant' ? <Markdown text={message.content} /> : <p>{message.content}</p>}
                    </div>
                  </article>
                ))}
                {busy && streaming && (
                  <article className="nova-ai-message assistant">
                    <span className="nova-ai-message-label">Nova</span>
                    <div className="nova-ai-message-body">
                      <Markdown text={streaming} streaming />
                    </div>
                  </article>
                )}
                {busy && !streaming && <p className="nova-ai-thinking">Nova is working…</p>}
                {busy && activity.length > 0 && (
                  <div className="nova-ai-activity" aria-label="Live agent activity">
                    {activity.slice(-4).map((item, index) => (
                      <span key={`${item.text}-${index}`}>{item.text}</span>
                    ))}
                  </div>
                )}
                {error && (
                  <div className="nova-ai-error" role="alert">
                    <span>{error}</span>
                    <button aria-label="Dismiss error" onClick={() => setError('')}>
                      <X size={14} />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {(knowledgeError || storageError) && (
            <div className="nova-ai-notice" role="status">
              {[knowledgeError && `Knowledge base status: ${knowledgeError}`, storageError].filter(Boolean).join(' · ')}
            </div>
          )}

          <form className="nova-ai-composer" onSubmit={(event) => void send(event)}>
            <textarea
              ref={inputRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  void send(event)
                }
              }}
              rows={1}
              aria-label="Message Nova"
              placeholder="Ask Nova or describe a goal…"
              disabled={busy}
            />
            <div className="nova-ai-composer-footer">
              <span>
                {useKnowledge ? 'Knowledge retrieval on' : 'Knowledge retrieval off'} ·{' '}
                {agentic ? 'Agentic' : 'Research'}
              </span>
              {busy ? (
                <button type="button" className="nova-ai-send stop" onClick={stop} aria-label="Stop Nova">
                  <Square size={14} fill="currentColor" />
                </button>
              ) : (
                <button
                  type="submit"
                  className="nova-ai-send"
                  disabled={!input.trim()}
                  aria-label="Send message to Nova"
                >
                  <ArrowUp size={18} />
                </button>
              )}
            </div>
          </form>
        </main>
      </div>
    </div>
  )
}

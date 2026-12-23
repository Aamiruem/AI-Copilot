import { ArrowUp, Check, Copy, Menu, Pencil, Plus, RotateCcw, Square, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useConfirm } from '../../components/chat/ChatModal'
import { Markdown } from '../../components/Markdown'
import { api, streamChat } from '../../lib/api'
import { toast } from '../../lib/toast'
import './freefall-ai.css'

// Freefall AI: an intelligence workspace inside Autopilot. Same sign-in, models and conversation store as AI Chat;
// its conversations carry the project tag below so its sidebar only lists its own.
export const FREEFALL_PROJECT = 'Freefall AI'
const SUGGESTIONS = ['Explain a complex topic simply', 'Help me plan an AI project', 'Review and improve my code']
// Answer modes the backend really has (services/chat_context.MODES).
const MODES = [
  ['quick', 'Quick'],
  ['deep', 'Deep think'],
  ['coding', 'Code'],
  ['creative', 'Create'],
  ['research', 'Research'],
]
const MODE_KEY = 'copilot.freefall-ai.mode'

const titleFor = (text) => {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > 60 ? `${t.slice(0, 57)}…` : t
}

export function FreefallAI({ user }) {
  const [chats, setChats] = useState([])
  const [listError, setListError] = useState('')
  const [chatId, setChatId] = useState(null)
  const [messages, setMessages] = useState([])
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const [streaming, setStreaming] = useState('')
  const [error, setError] = useState('')
  const [drawer, setDrawer] = useState(false)
  const [copied, setCopied] = useState(-1)
  const [renaming, setRenaming] = useState(null) // { id, title }
  const [mode, setMode] = useState(() => localStorage.getItem(MODE_KEY) || 'quick')
  const [dialog, confirm] = useConfirm()
  const abortRef = useRef(null)
  const partialRef = useRef('')
  const scrollRef = useRef(null)
  const inputRef = useRef(null)
  const chatRef = useRef(null)

  const loadChats = useCallback(
    () =>
      api(`/api/conversations?project=${encodeURIComponent(FREEFALL_PROJECT)}`).then(
        (rows) => {
          setChats(rows)
          setListError('')
        },
        (e) => setListError(e.message),
      ),
    [],
  )
  useEffect(() => {
    void loadChats()
    return () => abortRef.current?.abort()
  }, [loadChats])
  useEffect(() => {
    try {
      localStorage.setItem(MODE_KEY, mode)
    } catch {
      /* private mode: the choice lasts this visit */
    }
  }, [mode])
  useEffect(() => {
    const el = scrollRef.current
    el?.scrollTo?.({ top: el.scrollHeight, behavior: 'smooth' })
  }, [messages, streaming])

  function newChat() {
    abortRef.current?.abort()
    abortRef.current = null // the stopped answer must not land in the new conversation
    setBusy(false)
    setChatId(null)
    chatRef.current = null
    setMessages([])
    setStreaming('')
    setError('')
    setDrawer(false)
    inputRef.current?.focus()
  }

  async function openChat(id) {
    if (busy || id === chatId) return setDrawer(false)
    try {
      const d = await api(`/api/conversations/${id}`)
      setChatId(id)
      chatRef.current = id
      setMessages(d.messages || [])
      setError('')
      setDrawer(false)
    } catch (e) {
      setError(e.message)
    }
  }

  async function send(text = prompt.trim(), replace) {
    if (!text || busy) return
    setPrompt('')
    setBusy(true)
    setError('')
    setStreaming('')
    partialRef.current = ''
    const started = chatRef.current
    setMessages((now) => {
      const from = replace ? now.map((m) => m.role).lastIndexOf('user') : -1
      const kept = from < 0 ? now : now.slice(0, from)
      return [...kept, { role: 'user', content: text }]
    })
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const final = await streamChat(
        {
          message: text,
          agent: 'auto',
          conversation_id: started,
          mode,
          ...(replace && started ? { [replace]: true } : {}),
        },
        (event) => {
          if (event.type !== 'token') return
          partialRef.current = event.data.reset ? '' : partialRef.current + event.data.text
          setStreaming(partialRef.current)
        },
        { signal: controller.signal },
      )
      const result = final?.data
      if (!result?.conversation_id || typeof result.response !== 'string')
        throw new Error('The server finished without an answer. Try again.')
      if (abortRef.current !== controller) return // a new conversation was opened meanwhile
      setMessages((now) => [...now, { id: result.message_id, role: 'assistant', content: result.response }])
      chatRef.current = result.conversation_id
      setChatId(result.conversation_id)
      if (!started) {
        // tag it so it shows in this workspace's list (and keep a readable title)
        await api(`/api/conversations/${result.conversation_id}`, {
          method: 'PATCH',
          json: { project: FREEFALL_PROJECT, title: titleFor(text) },
        }).catch(() => {})
      }
      void loadChats()
    } catch (e) {
      if (abortRef.current !== controller) return
      if (e.status === 499 || e.name === 'AbortError') {
        if (partialRef.current)
          setMessages((now) => [...now, { role: 'assistant', content: `${partialRef.current}\n\n_Stopped._` }])
      } else setError(e.message)
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
        setBusy(false)
        setStreaming('')
      }
    }
  }

  async function remove(c) {
    const ok = await confirm({
      title: 'Delete this conversation?',
      body: `“${c.title}” will be permanently deleted.`,
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await api(`/api/conversations/${c.id}`, { method: 'DELETE' })
      if (c.id === chatId) newChat()
      setChats((now) => now.filter((x) => x.id !== c.id))
    } catch (e) {
      toast.err(e)
    }
  }

  async function rename(e) {
    e.preventDefault()
    const { id, title } = renaming
    setRenaming(null)
    if (!title.trim()) return
    try {
      await api(`/api/conversations/${id}`, { method: 'PATCH', json: { title: title.trim() } })
      void loadChats()
    } catch (err) {
      toast.err(err)
    }
  }

  async function copy(text, i) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(i)
      setTimeout(() => setCopied(-1), 1500)
    } catch {
      toast.err('Copy is blocked in this browser.')
    }
  }

  const name = user?.name || user?.email?.split('@')[0] || 'You'
  const lastAnswer = messages.map((m) => m.role).lastIndexOf('assistant')
  const lastQuestion = [...messages].reverse().find((m) => m.role === 'user')?.content

  return (
    <div className="fai">
      {dialog}
      <aside className={`fai-side ${drawer ? 'open' : ''}`} aria-label="Freefall AI conversations">
        <div className="fai-brand">
          <span className="fai-mark">F</span>
          <span>
            FREEFALL<span className="fai-accent"> AI</span>
          </span>
          <button className="fai-icon fai-close" onClick={() => setDrawer(false)} aria-label="Close conversations">
            <X size={16} />
          </button>
        </div>
        <button className="fai-new" onClick={newChat}>
          <Plus size={16} /> New conversation
        </button>
        <p className="fai-label">RECENT</p>
        <nav className="fai-list">
          {listError && <p className="fai-err">{listError}</p>}
          {!listError && !chats.length && <p className="fai-empty">Your conversations will appear here.</p>}
          {chats.map((c) =>
            renaming?.id === c.id ? (
              <form key={c.id} onSubmit={rename} className="fai-rename">
                <input
                  autoFocus
                  value={renaming.title}
                  maxLength={200}
                  onChange={(e) => setRenaming({ ...renaming, title: e.target.value })}
                  onBlur={rename}
                  aria-label="Conversation title"
                />
              </form>
            ) : (
              <div key={c.id} className={`fai-chat ${chatId === c.id ? 'on' : ''}`}>
                <button onClick={() => openChat(c.id)} title={c.preview || c.title}>
                  {c.title}
                </button>
                <span className="fai-chat-tools">
                  <button
                    className="fai-icon"
                    onClick={() => setRenaming({ id: c.id, title: c.title })}
                    aria-label={`Rename ${c.title}`}
                  >
                    <Pencil size={13} />
                  </button>
                  <button className="fai-icon" onClick={() => remove(c)} aria-label={`Delete ${c.title}`}>
                    <Trash2 size={13} />
                  </button>
                </span>
              </div>
            ),
          )}
        </nav>
        <div className="fai-user">
          <span className="fai-avatar">{name[0]?.toUpperCase()}</span>
          <span className="fai-meta">
            <b>{name}</b>
            <small>{user?.email}</small>
          </span>
        </div>
      </aside>
      {drawer && <button className="fai-scrim" onClick={() => setDrawer(false)} aria-label="Close conversations" />}

      <main className="fai-main">
        <header className="fai-head">
          <button className="fai-icon fai-menu" onClick={() => setDrawer(true)} aria-label="Open conversations">
            <Menu size={18} />
          </button>
          <span>
            <span className="fai-dot" /> AI WORKSPACE
          </span>
          <span className="fai-muted">Freefall / Studio</span>
        </header>

        <section className="fai-conv" ref={scrollRef}>
          {!messages.length ? (
            <div className="fai-welcome">
              <div className="fai-orb">✳</div>
              <p className="fai-eyebrow">A NEW WAY TO THINK</p>
              <h1>
                What can we
                <br />
                <span className="fai-gradient">create today?</span>
              </h1>
              <p className="fai-muted">Ask a question, explore an idea, or turn a challenge into a plan.</p>
              <div className="fai-suggest">
                {SUGGESTIONS.map((s) => (
                  <button key={s} onClick={() => send(s)}>
                    {s} <span>↗</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="fai-msgs">
              {messages.map((m, i) => (
                <article key={m.id || i} className={`fai-msg ${m.role}`}>
                  <div className="fai-role">{m.role === 'user' ? 'YOU' : 'FREEFALL AI'}</div>
                  {m.role === 'user' ? <p>{m.content}</p> : <Markdown text={m.content} />}
                  {m.role === 'assistant' && (
                    <div className="fai-tools">
                      <button onClick={() => copy(m.content, i)} aria-label="Copy answer">
                        {copied === i ? <Check size={13} /> : <Copy size={13} />}
                        {copied === i ? 'Copied' : 'Copy'}
                      </button>
                      {i === lastAnswer && !busy && lastQuestion && chatId && (
                        <button onClick={() => send(lastQuestion, 'regenerate')} aria-label="Answer again">
                          <RotateCcw size={13} /> Again
                        </button>
                      )}
                    </div>
                  )}
                </article>
              ))}
              {busy && (
                <article className="fai-msg assistant">
                  <div className="fai-role">FREEFALL AI</div>
                  {streaming ? (
                    <Markdown text={streaming} streaming />
                  ) : (
                    <p className="fai-thinking">
                      Thinking<span>…</span>
                    </p>
                  )}
                </article>
              )}
            </div>
          )}
        </section>

        <form
          className="fai-composer"
          onSubmit={(e) => {
            e.preventDefault()
            void send()
          }}
        >
          <div className="fai-modes" role="radiogroup" aria-label="Answer mode">
            {MODES.map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={mode === id}
                className={mode === id ? 'on' : ''}
                onClick={() => setMode(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <textarea
            ref={inputRef}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Message Freefall AI…"
            rows={2}
            maxLength={12000}
            aria-label="Message Freefall AI"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void send()
              }
            }}
          />
          <div className="fai-foot">
            <span>AI can make mistakes. Verify important information.</span>
            {busy ? (
              <button type="button" onClick={() => abortRef.current?.abort()} aria-label="Stop answering">
                <Square size={15} />
              </button>
            ) : (
              <button type="submit" disabled={!prompt.trim()} aria-label="Send message">
                <ArrowUp size={18} />
              </button>
            )}
          </div>
        </form>
        {error && (
          <p className="fai-toast" role="alert">
            {error}
          </p>
        )}
      </main>
    </div>
  )
}

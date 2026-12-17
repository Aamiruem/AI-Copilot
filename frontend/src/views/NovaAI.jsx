// Nova — the document chatbot, inside Autopilot: chat with specialists, the knowledge base, analytics and settings,
// on the same account, database and AI model as the rest of the app (it used to be a separate site on port 3000).
import {
  AlertCircle,
  ArrowUp,
  BarChart3,
  Bot,
  CheckCircle2,
  Database,
  FileText,
  Loader2,
  MessageSquare,
  Mic,
  Paperclip,
  RefreshCw,
  Settings2,
  Sparkles,
  Square,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useConfirm } from '../components/chat/ChatModal'
import { Markdown } from '../components/Markdown'
import { api, streamChat } from '../lib/api'
import { DOC_EXT, uploadDocument } from '../lib/chatTools'
import { describeEvent } from '../lib/events'
import { toast } from '../lib/toast'
import { useSpeech } from '../lib/useSpeech'
import { Knowledge } from './Knowledge'
import { NovaBar } from './nova/NovaBar'
import { NovaHistory } from './nova/NovaHistory'
import { NovaInsights } from './nova/NovaInsights'
import { NovaMessage } from './nova/NovaMessage'
import { NovaSettings } from './nova/NovaSettings'
import { NovaWelcome } from './nova/NovaWelcome'
import {
  DEFAULT_PREFERENCES,
  historyKey,
  orderHistory,
  preferencesKey,
  questionOf,
  readStored,
  specialistById,
  titleFor,
} from './nova/shared'
import './nova/nova.css'

const TABS = [
  ['chat', 'Chat', MessageSquare],
  ['knowledge', 'Knowledge', Database],
  ['analytics', 'Analytics', BarChart3],
  ['settings', 'Settings', Settings2],
]
const MAX_FILES = 5

export function NovaAI({ go, health }) {
  const [tab, setTab] = useState('chat')
  const [history, setHistory] = useState(() => {
    const stored = readStored(historyKey(), [])
    return Array.isArray(stored) ? stored : []
  })
  const [historyOpen, setHistoryOpen] = useState(false) // small screens: the conversation list is a drawer
  const [preferences, setPreferences] = useState(() => ({
    ...DEFAULT_PREFERENCES,
    ...readStored(preferencesKey(), {}),
  }))
  const [messages, setMessages] = useState([])
  const [conversationId, setConversationId] = useState(null)
  const [input, setInput] = useState('')
  const [files, setFiles] = useState([]) // [{ key, name, progress, id, error }]
  const [dragging, setDragging] = useState(false)
  const [streaming, setStreaming] = useState('')
  const [activity, setActivity] = useState([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [loadingId, setLoadingId] = useState('')
  const [knowledgeStatus, setKnowledgeStatus] = useState(null)
  const [knowledgeError, setKnowledgeError] = useState('')
  const [storageError, setStorageError] = useState('')
  const [speakingId, setSpeakingId] = useState('')
  const [dialog, confirm] = useConfirm()
  const messagesRef = useRef(null)
  const nearEnd = useRef(true)
  const inputRef = useRef(null)
  const fileRef = useRef(null)
  const abortRef = useRef(null)
  const partialRef = useRef('')
  const dictated = useRef('') // what was typed before dictation started
  const lastAttached = useRef([]) // documents sent with the last question, so "regenerate" uses them again

  const online = health === 'online'
  const checking = health === 'checking'
  const useKnowledge = preferences.useKnowledge !== false
  const agentic = preferences.agentic !== false
  const specialist = specialistById(preferences.specialist)
  const uploading = files.some((f) => !f.id && !f.error)

  const speech = useSpeech((text, final) => {
    setInput(`${dictated.current}${dictated.current ? ' ' : ''}${text}`)
    if (final) inputRef.current?.focus()
  })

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

  const loadKnowledge = useCallback(
    () =>
      api('/api/knowledge/status')
        .then((status) => {
          setKnowledgeStatus(status)
          setKnowledgeError('')
        })
        .catch((e) => setKnowledgeError(e.message)),
    [],
  )
  // the numbers change when documents are added on the Knowledge tab
  useEffect(() => {
    if (tab === 'chat') void loadKnowledge()
  }, [tab, loadKnowledge])
  useEffect(
    () => () => {
      abortRef.current?.abort()
      if ('speechSynthesis' in window) window.speechSynthesis.cancel()
    },
    [],
  )

  // follow the answer while it is written, unless the reader has scrolled up
  useEffect(() => {
    const node = messagesRef.current
    if (node && nearEnd.current) node.scrollTop = node.scrollHeight
  }, [messages, streaming, activity, busy, tab])

  useEffect(() => {
    const node = inputRef.current
    if (!node) return
    node.style.height = 'auto'
    node.style.height = `${Math.max(32, Math.min(node.scrollHeight, 180))}px`
  }, [input, tab])

  function updatePreference(name, value) {
    setPreferences((now) => ({ ...now, [name]: value }))
  }

  function readAloud(message) {
    const id = message.id || message.created_at
    if (speakingId === id) {
      speech.silence()
      setSpeakingId('')
      return
    }
    setSpeakingId(id)
    speech.speak(message.content, { onEnd: () => setSpeakingId('') })
  }

  function newConversation() {
    if (busy) return
    setConversationId(null)
    setMessages([])
    setInput('')
    setFiles([])
    setStreaming('')
    setActivity([])
    setError('')
    setHistoryOpen(false)
    inputRef.current?.focus()
  }

  async function openConversation(id) {
    if (busy || loadingId) return
    setLoadingId(id)
    setError('')
    try {
      const conversation = await api(`/api/conversations/${id}`)
      nearEnd.current = true
      lastAttached.current = []
      setConversationId(id)
      setMessages(conversation.messages || [])
      setInput('')
      setActivity([])
      setHistoryOpen(false)
    } catch (e) {
      if (e.status === 404) {
        setHistory((list) => list.filter((h) => h.id !== id))
        toast.err('That conversation was deleted, so it was removed from the list.')
      } else setError(`Could not load this Nova conversation: ${e.message}`)
    } finally {
      setLoadingId('')
    }
  }

  async function patchConversation(id, patch) {
    const before = history.find((h) => h.id === id)
    const apply = (values) => setHistory((list) => list.map((h) => (h.id === id ? { ...h, ...values } : h)))
    apply(patch)
    try {
      await api(`/api/conversations/${id}`, { method: 'PATCH', json: patch })
    } catch (e) {
      apply({ title: before.title, pinned: before.pinned })
      toast.err(e)
    }
  }

  async function removeConversations(items) {
    const one = items.length === 1
    const ok = await confirm({
      title: one ? 'Delete this conversation?' : `Delete all ${items.length} Nova conversations?`,
      body: one ? `“${items[0].title}” will be permanently deleted.` : 'They will be permanently deleted.',
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    const gone = new Set()
    let failed = null
    for (const item of items) {
      try {
        await api(`/api/conversations/${item.id}`, { method: 'DELETE' })
        gone.add(item.id)
      } catch (e) {
        if (e.status === 404) gone.add(item.id)
        else failed = e
      }
    }
    setHistory((list) => list.filter((h) => !gone.has(h.id)))
    if (gone.has(conversationId)) {
      setConversationId(null)
      setMessages([])
    }
    if (failed) toast.err(failed)
    else toast.ok(one ? 'Conversation deleted' : 'Nova conversations deleted')
  }

  async function addFiles(list) {
    const all = [...(list || [])]
    const chosen = all.slice(0, MAX_FILES - files.length)
    if (all.length > chosen.length) toast.err(`You can attach up to ${MAX_FILES} documents to one message.`)
    const items = chosen.map((file, i) => ({ file, key: `${Date.now()}-${i}`, name: file.name, progress: 0 }))
    setFiles((now) => [...now, ...items.map(({ key, name, progress }) => ({ key, name, progress }))])
    const patch = (key, values) => setFiles((now) => now.map((f) => (f.key === key ? { ...f, ...values } : f)))
    for (const { file, key } of items) {
      try {
        const doc = await uploadDocument(file, (progress) => patch(key, { progress }))
        patch(key, { id: doc.id, progress: 100 })
      } catch (e) {
        patch(key, { error: e.message })
      }
    }
    if (items.length) void loadKnowledge()
  }

  /** Send a message. `replace`: 'regenerate' answers the last question again, 'edit' replaces that question. */
  async function run(message, replace) {
    if (!message || busy) return
    const attached = replace ? lastAttached.current : files.filter((f) => f.id)
    const note = attached.length ? `\n\n📎 Attached: ${attached.map((f) => f.name).join(', ')}` : ''
    lastAttached.current = attached
    speech.silence()
    setSpeakingId('')
    nearEnd.current = true
    setError('')
    setBusy(true)
    setStreaming('')
    partialRef.current = ''
    setActivity([])
    setMessages((now) => {
      const from = replace ? now.map((m) => m.role).lastIndexOf('user') : -1
      const kept = from < 0 ? now : now.slice(0, from)
      return [...kept, { role: 'user', content: message + note, created_at: new Date().toISOString() }]
    })

    const controller = new AbortController()
    abortRef.current = controller
    try {
      const final = await streamChat(
        {
          message,
          agent: 'auto',
          conversation_id: conversationId,
          mode: specialist.mode || (agentic ? 'agentic' : 'research'),
          use_knowledge: useKnowledge || specialist.id === 'document',
          ...(attached.length ? { attachments: attached.map((f) => f.id) } : {}),
          ...(preferences.model ? { model: preferences.model } : {}),
          ...(preferences.style ? { style: preferences.style } : {}),
          ...(preferences.length ? { length: preferences.length } : {}),
          ...(replace && conversationId ? { [replace]: true } : {}),
        },
        (event) => {
          if (event.type === 'token') {
            const text = event.data.reset ? '' : partialRef.current + event.data.text
            partialRef.current = text
            setStreaming(text)
            return
          }
          setActivity((now) => [...now, describeEvent(event)].slice(-8))
        },
        { signal: controller.signal },
      )
      const result = final?.data
      if (!result?.conversation_id || typeof result.response !== 'string') {
        throw new Error('The server finished the run without returning a conversation and answer.')
      }
      const answer = {
        id: result.message_id,
        role: 'assistant',
        agent: result.agent,
        content: result.response,
        status: result.status,
        created_at: new Date().toISOString(),
      }
      setFiles((now) => now.filter((f) => !attached.some((a) => a.key === f.key)))
      setConversationId(result.conversation_id)
      setMessages((now) => [...now, answer])
      setHistory((now) => {
        const previous = now.find((item) => item.id === result.conversation_id)
        const item = {
          ...previous,
          id: result.conversation_id,
          title: previous?.title || titleFor(message),
          updated_at: new Date().toISOString(),
        }
        return orderHistory([item, ...now.filter((entry) => entry.id !== item.id)])
      })
      if (preferences.readAloud && speech.ttsSupported) readAloud(answer)
    } catch (e) {
      if (e.status === 499 || e.name === 'AbortError') {
        if (partialRef.current) {
          const content = partialRef.current
          setMessages((now) => [
            ...now,
            { role: 'assistant', content, status: 'cancelled', created_at: new Date().toISOString() },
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

  function send(event) {
    event?.preventDefault()
    const message = input.trim()
    if (!message || busy || uploading) return
    if (speech.listening) speech.stop()
    setInput('')
    void run(message)
  }

  function pickStarter(starter) {
    if (starter.mode) {
      updatePreference('agentic', starter.mode === 'agentic')
      if (starter.mode === 'research') updatePreference('useKnowledge', true)
    }
    updatePreference('specialist', starter.specialist || 'auto')
    setInput(starter.prompt)
    inputRef.current?.focus()
  }

  function dictate() {
    if (speech.listening) return speech.stop()
    dictated.current = input.trim()
    speech.start()
  }

  const lastIndex = messages.length - 1
  const lastUserIndex = messages.map((m) => m.role).lastIndexOf('user')
  const lastQuestion = questionOf(messages[lastUserIndex]?.content)

  return (
    <div className="nv">
      {dialog}
      <header className="nv-top">
        <div className="nv-brand">
          <svg viewBox="-50 -50 100 100" width="36" height="36" aria-hidden="true">
            <defs>
              <linearGradient id="nv-g" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#8b5cf6" />
                <stop offset="1" stopColor="#22a6f2" />
              </linearGradient>
            </defs>
            <rect x="-50" y="-50" width="100" height="100" rx="28" fill="url(#nv-g)" />
            <path
              d="M-20 21V-21L20 21V-21"
              fill="none"
              stroke="#fff"
              strokeWidth="9"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <div>
            <b>Nova</b>
            <small>Chat with your documents and specialist agents</small>
          </div>
        </div>
        <div className="nv-tabs" role="tablist" aria-label="Nova sections">
          {TABS.map(([id, label, Icon]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
              <Icon size={16} aria-hidden="true" /> {label}
            </button>
          ))}
        </div>
        <span className={`nv-state ${online ? 'online' : checking ? 'checking' : 'offline'}`}>
          {online ? (
            <CheckCircle2 size={14} aria-hidden="true" />
          ) : checking ? (
            <Loader2 size={14} className="spin" aria-hidden="true" />
          ) : (
            <AlertCircle size={14} aria-hidden="true" />
          )}
          {online ? 'AI ready' : checking ? 'Connecting' : 'Backend offline'}
        </span>
      </header>

      {tab !== 'chat' && (
        <div className="nv-scroll">
          {tab === 'knowledge' && <Knowledge />}
          {tab === 'analytics' && <NovaInsights conversations={history.length} />}
          {tab === 'settings' && (
            <NovaSettings
              preferences={preferences}
              update={updatePreference}
              conversations={history.length}
              onClearHistory={() => void removeConversations(history)}
              go={go}
            />
          )}
        </div>
      )}

      {/* the chat stays mounted behind the other tabs, so an answer keeps being written */}
      <div className="nv-layout" hidden={tab !== 'chat'}>
        <NovaHistory
          history={history}
          activeId={conversationId}
          loadingId={loadingId}
          busy={busy}
          open={historyOpen}
          onClose={() => setHistoryOpen(false)}
          onNew={newConversation}
          onOpen={(id) => void openConversation(id)}
          onPatch={(id, patch) => void patchConversation(id, patch)}
          onRemove={(item) => void removeConversations([item])}
        />

        <section
          className="nv-chat"
          aria-label="Nova chat"
          onDragOver={(e) => {
            if (![...(e.dataTransfer?.types || [])].includes('Files')) return
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setDragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragging(false)
            void addFiles(e.dataTransfer.files)
          }}
        >
          {dragging && <div className="nv-drop">Drop documents here to add them to your knowledge base</div>}
          <NovaBar
            specialist={specialist}
            onSpecialist={(id) => updatePreference('specialist', id)}
            conversationId={conversationId}
            title={history.find((h) => h.id === conversationId)?.title}
            onHistory={() => setHistoryOpen(true)}
          />

          <div
            className="nv-messages"
            ref={messagesRef}
            aria-live="polite"
            aria-busy={busy}
            onScroll={(e) => {
              const el = e.currentTarget
              nearEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120
            }}
          >
            {!messages.length && !busy ? (
              <NovaWelcome onPick={pickStarter} />
            ) : (
              <div className="nv-thread">
                {messages.map((message, index) => (
                  <NovaMessage
                    key={message.id || `${message.role}-${index}-${message.created_at || ''}`}
                    message={message}
                    question={message.role === 'assistant' ? questionOf(messages[index - 1]?.content) : ''}
                    last={message.role === 'user' ? index === lastUserIndex : index === lastIndex}
                    busy={busy}
                    speech={{ supported: speech.ttsSupported, speakingId, toggle: readAloud }}
                    onRegenerate={() => void run(lastQuestion, 'regenerate')}
                    onEdit={(text) => void run(text, 'edit')}
                  />
                ))}
                {busy && (
                  <article className="nv-msg assistant">
                    <span className="nv-avatar" aria-hidden="true">
                      <Sparkles size={16} />
                    </span>
                    <div className="nv-answer">
                      {streaming ? (
                        <Markdown text={streaming} streaming />
                      ) : (
                        <p className="nv-thinking">
                          <Loader2 size={15} className="spin" aria-hidden="true" /> Nova is working…
                        </p>
                      )}
                      {activity.length > 0 && (
                        <ol className="nv-activity" aria-label="Live agent activity">
                          {activity.slice(-4).map((item, index) => (
                            <li key={`${item.text}-${index}`}>{item.text}</li>
                          ))}
                        </ol>
                      )}
                    </div>
                  </article>
                )}
              </div>
            )}
            {error && (
              <div className="nv-error" role="alert">
                <AlertCircle size={16} aria-hidden="true" />
                <span>{error}</span>
                {messages[lastIndex]?.role === 'user' && (
                  <button type="button" className="nv-btn" onClick={() => void run(lastQuestion, 'regenerate')}>
                    <RefreshCw size={14} aria-hidden="true" /> Try again
                  </button>
                )}
                <button type="button" className="nv-act" aria-label="Dismiss error" onClick={() => setError('')}>
                  <X size={14} />
                </button>
              </div>
            )}
          </div>

          {(knowledgeError || storageError) && (
            <div className="nv-notice" role="status">
              {[knowledgeError && `Knowledge base status: ${knowledgeError}`, storageError].filter(Boolean).join(' · ')}
            </div>
          )}

          <form className="nv-composer" onSubmit={send}>
            {files.length > 0 && (
              <ul className="nv-files">
                {files.map((f) => (
                  <li key={f.key} className={f.error ? 'bad' : ''} title={f.error || f.name}>
                    {f.id || f.error ? (
                      <FileText size={14} aria-hidden="true" />
                    ) : (
                      <Loader2 size={14} className="spin" aria-hidden="true" />
                    )}
                    <span>{f.name}</span>
                    <small>{f.error || (f.id ? 'Ready' : f.progress < 100 ? `${f.progress}%` : 'Reading…')}</small>
                    <button
                      type="button"
                      aria-label={`Remove ${f.name}`}
                      onClick={() => setFiles((now) => now.filter((x) => x.key !== f.key))}
                    >
                      <X size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <textarea
              ref={inputRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) send(event)
              }}
              rows={1}
              aria-label="Message Nova"
              placeholder={speech.listening ? 'Listening…' : 'Ask Nova or describe a goal…'}
            />
            <div className="nv-tools">
              <input
                ref={fileRef}
                type="file"
                multiple
                hidden
                accept={DOC_EXT.map((e) => `.${e}`).join(',')}
                onChange={(e) => {
                  void addFiles(e.target.files)
                  e.target.value = ''
                }}
              />
              <button
                type="button"
                className="nv-icon"
                aria-label="Attach documents"
                title="Attach documents (also saved to your knowledge base)"
                onClick={() => fileRef.current?.click()}
              >
                <Paperclip size={17} />
              </button>
              {speech.sttSupported && (
                <button
                  type="button"
                  className={`nv-icon${speech.listening ? ' rec' : ''}`}
                  aria-label={speech.listening ? 'Stop dictation' : 'Dictate'}
                  aria-pressed={speech.listening}
                  onClick={dictate}
                >
                  <Mic size={17} />
                </button>
              )}
              <button
                type="button"
                className="nv-toggle"
                role="switch"
                aria-label="Knowledge retrieval"
                aria-checked={useKnowledge}
                title="Search your knowledge base before answering"
                onClick={() => updatePreference('useKnowledge', !useKnowledge)}
              >
                <Database size={14} aria-hidden="true" /> Documents
                {knowledgeStatus && <em>{knowledgeStatus.documents || 0}</em>}
              </button>
              <button
                type="button"
                className="nv-toggle"
                role="switch"
                aria-label="Agentic workflow"
                aria-checked={agentic}
                disabled={specialist.id !== 'auto'}
                title={
                  specialist.id === 'auto'
                    ? 'On: plan, use tools and verify. Off: research and answer.'
                    : `${specialist.label} is answering. Choose Auto to use the agent workflow.`
                }
                onClick={() => updatePreference('agentic', !agentic)}
              >
                <Bot size={14} aria-hidden="true" /> Agents
              </button>
              <span className="sp" />
              {busy ? (
                <button
                  type="button"
                  className="nv-send stop"
                  onClick={() => abortRef.current?.abort()}
                  aria-label="Stop Nova"
                >
                  <Square size={14} fill="currentColor" />
                </button>
              ) : (
                <button
                  type="submit"
                  className="nv-send"
                  disabled={!input.trim() || uploading}
                  aria-label="Send message to Nova"
                >
                  <ArrowUp size={19} />
                </button>
              )}
            </div>
          </form>
          <p className="nv-foot">Nova can make mistakes. Check important answers against your documents.</p>
        </section>
      </div>
    </div>
  )
}

import { Bot, History, ListTree, Mic, MicOff, Plus, Send, ShieldCheck, Trash2, Volume2, VolumeX } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Markdown } from '../components/Markdown'
import { ResponsiveImage } from '../components/Media'
import { TracePanel } from '../components/TracePanel'
import { api, streamChat } from '../lib/api'
import { agentColor, agentIcon, timeAgo } from '../lib/agents'
import { emptyTrace, reduceTrace } from '../lib/events'
import { IMAGES } from '../lib/images'
import { useSpeech } from '../lib/useSpeech'
const STARTERS = [
  [
    'Build a Python API',
    'Create a FastAPI app with a /health endpoint and a test, save it to the workspace, and run the test.',
  ],
  [
    'Research a topic',
    'Research the current state of small open-source LLMs and write a short comparison with sources.',
  ],
  ['Analyze data', 'Create a sample sales.csv with 20 rows, profile it, and summarize the key statistics.'],
  ['Security review', 'Scan the workspace for leaked secrets and insecure code patterns and explain the fixes.'],
  ['Plan my week', 'Create three high-priority tasks for preparing a product launch next Friday.'],
  ['Teach me DSA', 'Teach me binary search with a runnable Python example and a short exercise.'],
]
export function Workspace({
  agents,
  agent,
  setAgent,
  onOpenApprovals,
  onRunFinished,
  visible,
  conversationToOpen,
  onConversationOpened,
  promptToSend,
  onPromptSent,
}) {
  const [messages, setMessages] = useState([])
  const [conversationId, setConversationId] = useState(null)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [trace, setTrace] = useState(emptyTrace)
  const [side, setSide] = useState('trace')
  const [history, setHistory] = useState([])
  const [speakReplies, setSpeakReplies] = useState(false)
  const endRef = useRef(null)
  const baseInput = useRef('')
  const speech = useSpeech((text, final) => {
    setInput((baseInput.current ? baseInput.current + ' ' : '') + text)
    if (final) baseInput.current = ''
  })
  const loadHistory = useCallback(() => {
    api('/api/conversations')
      .then(setHistory)
      .catch(() => {})
  }, [])
  useEffect(() => {
    if (visible) loadHistory()
  }, [visible, loadHistory])
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages, busy])
  async function send(text = input, convId = conversationId) {
    const message = text.trim()
    if (!message || busy) return
    setInput('')
    setError('')
    setBusy(true)
    setSide('trace')
    setTrace({ ...emptyTrace(), phase: 'understand', runId: 'pending' })
    setMessages((m) => [...m, { role: 'user', content: message }])
    try {
      const final = await streamChat({ message, agent, conversation_id: convId }, (ev) =>
        setTrace((t) => reduceTrace(t, ev)),
      )
      const d = final.data
      setConversationId(d.conversation_id)
      setMessages((m) => [...m, { role: 'assistant', content: d.response, agent: d.agent, run_id: final.run_id }])
      if (speakReplies) speech.speak(d.response)
      loadHistory()
      onRunFinished()
    } catch (e) {
      setError(e.message || 'Request failed')
      setTrace(emptyTrace())
    } finally {
      setBusy(false)
    }
  }
  async function openConversation(id) {
    try {
      const d = await api(`/api/conversations/${id}`)
      setConversationId(id)
      setMessages(d.messages)
      setTrace(emptyTrace())
      setError('')
    } catch (e) {
      setError(e.message)
    }
  }
  useEffect(() => {
    // "Ask AI" from universal search: start a fresh conversation with that question
    if (!promptToSend || busy) return
    setConversationId(null)
    setMessages([])
    onPromptSent?.()
    void send(promptToSend, null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promptToSend])
  useEffect(() => {
    if (!conversationToOpen) return
    void openConversation(conversationToOpen)
    onConversationOpened?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationToOpen])

  async function deleteConversation(id) {
    try {
      await api(`/api/conversations/${id}`, { method: 'DELETE' })
      if (id === conversationId) newChat()
      loadHistory()
    } catch (e) {
      setError(e.message)
    }
  }
  function newChat() {
    setMessages([])
    setConversationId(null)
    setTrace(emptyTrace())
    setError('')
  }
  const current = agents.find((a) => a.id === agent)
  return (
    <div className="workspace">
      <section className="chat panel">
        <div className="chat-head">
          <div className="agent-picker">
            <label htmlFor="agent-select">Agent</label>
            <select id="agent-select" value={agent} onChange={(e) => setAgent(e.target.value)}>
              <option value="auto">Auto — orchestrator decides</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.status === 'restricted' ? ' (restricted)' : ''}
                </option>
              ))}
            </select>
            <span className="muted small hide-sm">
              {current ? current.description : 'Plans and delegates to the best specialists.'}
            </span>
          </div>
          <button className="btn ghost sm" onClick={newChat}>
            <Plus size={15} /> New
          </button>
        </div>

        <div className="messages">
          {messages.length === 0 ? (
            <div className="welcome">
              <ResponsiveImage
                image={IMAGES.commandHub}
                sizes="(max-width: 700px) 90vw, 520px"
                eager
                className="welcome-img"
              />
              <div className="eyebrow">
                <span className="pulse" /> Multi-agent intelligence
              </div>
              <h2>
                What should your copilot <em>accomplish</em>?
              </h2>
              <p className="sub">
                Describe a goal. The orchestrator plans it, delegates to specialists and asks before anything risky.
              </p>
              <div className="starters">
                {STARTERS.map(([t, d]) => (
                  <button key={t} className="starter" onClick={() => setInput(d)}>
                    <b>{t}</b>
                    <span>{d}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m, i) => <MessageView key={m.id || i} m={m} agents={agents} />)
          )}
          {busy && (
            <div className="thinking">
              <span />
              <span />
              <span />{' '}
              {(() => {
                const running = trace.steps.filter((s) => s.status === 'running').map((s) => s.agent)
                if (running.length > 1) return `${running.length} agents working in parallel: ${running.join(', ')}…`
                if (running.length === 1) return `${running[0]} agent is working…`
                if (trace.phase === 'verify') return 'Reviewing and combining results…'
                return 'Orchestrator is planning…'
              })()}
            </div>
          )}
          <div ref={endRef} />
        </div>

        {error && <div className="alert">{error}</div>}

        <div className="composer">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void send()
              }
            }}
            placeholder={
              speech.listening ? 'Listening…' : 'Describe a task, ask a question, or tell your copilot what to build…'
            }
            rows={2}
            aria-label="Task"
          />
          <div className="composer-foot">
            <span className="muted small">
              <ShieldCheck size={13} /> Risky actions require your approval
            </span>
            <div className="composer-actions">
              {speech.ttsSupported && (
                <button
                  className={`icon-btn ${speakReplies ? 'on' : ''}`}
                  title="Speak replies aloud"
                  onClick={() => {
                    if (speakReplies) speech.silence()
                    setSpeakReplies(!speakReplies)
                  }}
                >
                  {speakReplies ? <Volume2 size={17} /> : <VolumeX size={17} />}
                </button>
              )}
              <button
                className={`icon-btn ${speech.listening ? 'rec' : ''}`}
                disabled={!speech.sttSupported}
                title={speech.sttSupported ? 'Voice input' : 'Voice input not supported in this browser'}
                onClick={() => {
                  if (speech.listening) speech.stop()
                  else {
                    baseInput.current = input
                    speech.start()
                  }
                }}
              >
                {speech.listening ? <MicOff size={17} /> : <Mic size={17} />}
              </button>
              <button className="btn primary" onClick={() => void send()} disabled={!input.trim() || busy}>
                <Send size={15} /> {busy ? 'Working' : 'Send'}
              </button>
            </div>
          </div>
        </div>
      </section>

      <aside className="side panel">
        <div className="tabs">
          <button className={side === 'trace' ? 'on' : ''} onClick={() => setSide('trace')}>
            <ListTree size={14} /> Live trace
          </button>
          <button className={side === 'history' ? 'on' : ''} onClick={() => setSide('history')}>
            <History size={14} /> History
          </button>
        </div>
        {side === 'trace' ? (
          <TracePanel trace={trace} onOpenApprovals={onOpenApprovals} />
        ) : (
          <ul className="history">
            {history.length === 0 && <li className="muted small">No saved conversations yet.</li>}
            {history.map((c) => (
              <li key={c.id} className={c.id === conversationId ? 'on' : ''}>
                <button className="history-open" onClick={() => void openConversation(c.id)}>
                  <b>{c.title}</b>
                  <small>{timeAgo(c.updated_at)}</small>
                </button>
                <button
                  className="icon-btn"
                  aria-label="Delete conversation"
                  onClick={() => void deleteConversation(c.id)}
                >
                  <Trash2 size={14} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  )
}
function MessageView({ m, agents }) {
  if (m.role === 'user') {
    return (
      <div className="msg user">
        <div className="bubble">{m.content}</div>
      </div>
    )
  }
  const a = agents.find((x) => x.id === m.agent)
  const Icon = a ? agentIcon(a.id) : Bot
  const color = a ? agentColor(a.id) : '#22d3ee'
  return (
    <div className="msg assistant">
      <div className="avatar" style={{ color, borderColor: color }}>
        <Icon size={16} />
      </div>
      <div className="msg-body">
        <div className="msg-name" style={{ color }}>
          {a ? a.name : 'Orchestrator'}
        </div>
        <Markdown text={m.content} />
      </div>
    </div>
  )
}

import {
  AudioLines,
  Bot,
  Check,
  Copy,
  Download,
  FileJson,
  FileText,
  History,
  ListTree,
  Mic,
  MicOff,
  Plus,
  Printer,
  RefreshCw,
  Send,
  ShieldCheck,
  Square,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Markdown } from '../components/Markdown'
import { ResponsiveImage } from '../components/Media'
import { TracePanel } from '../components/TracePanel'
import { api, download, streamChat } from '../lib/api'
import { agentColor, agentIcon, timeAgo } from '../lib/agents'
import { BRAND } from '../lib/brand'
import { emptyTrace, reduceTrace } from '../lib/events'
import { VoiceMode } from '../components/VoiceMode'
import { useI18n } from '../lib/i18n'
import { IMAGES } from '../lib/images'
import { toast } from '../lib/toast'
import { useSpeech } from '../lib/useSpeech'
import { MODES, isImage, readImage, uploadDocument } from '../lib/chatTools'
import { ComposerPlus } from '../components/chat/ComposerPlus'
import { CameraCapture } from '../components/chat/CameraCapture'
import { StudyPanel } from '../components/chat/StudyPanel'
import { ToolsGallery } from '../components/chat/ToolsGallery'
import { PresentationMaker } from '../components/chat/PresentationMaker'
import './chat-tools.css'

// [title, English prompt, Hindi prompt] — one starter per kind of problem the platform solves
const STARTERS = [
  [
    'Fix my resume',
    'Review my resume for a data analyst role, make it ATS-friendly and list the skills I am missing. Ask me for my resume text first.',
    'डेटा एनालिस्ट की नौकरी के लिए मेरा रिज़्यूमे जाँचें, उसे ATS-फ़्रेंडली बनाएँ और बताएँ कि कौन-सी स्किल्स कम हैं। पहले मुझसे रिज़्यूमे का टेक्स्ट माँगें।',
  ],
  [
    'Explain a medical report',
    'Explain these blood test values in simple language and give me questions to ask my doctor: Hemoglobin 10.8 g/dL, TSH 6.2 mIU/L, Vitamin D 14 ng/mL.',
    'इन ब्लड टेस्ट वैल्यू को आसान भाषा में समझाइए और डॉक्टर से पूछने के लिए सवाल दीजिए: हीमोग्लोबिन 10.8 g/dL, TSH 6.2 mIU/L, विटामिन D 14 ng/mL।',
  ],
  [
    'Plan my budget',
    'My monthly take-home pay is ₹60,000 and rent is ₹15,000. Build a realistic budget with savings and an emergency fund plan.',
    'मेरी मासिक सैलरी ₹60,000 है और किराया ₹15,000 है। बचत और इमरजेंसी फ़ंड के साथ एक व्यावहारिक बजट बनाइए।',
  ],
  [
    'Start a business',
    'Create a lean business plan for a home bakery in Pune: target customers, competitors, pricing, marketing and first-month costs.',
    'पुणे में होम बेकरी के लिए एक संक्षिप्त बिज़नेस प्लान बनाइए: ग्राहक, प्रतिस्पर्धी, कीमतें, मार्केटिंग और पहले महीने का खर्च।',
  ],
  [
    'Build an app',
    'Create a FastAPI app with a /health endpoint and a test, save it to the workspace, and run the test.',
    'एक FastAPI ऐप बनाइए जिसमें /health endpoint और एक टेस्ट हो, उसे वर्कस्पेस में सहेजिए और टेस्ट चलाइए।',
  ],
  [
    'Learn a skill',
    'Make me a 6-week roadmap to learn machine learning from scratch, with free resources and a weekly quiz.',
    'मशीन लर्निंग शुरू से सीखने के लिए 6 हफ़्ते का रोडमैप बनाइए, मुफ़्त संसाधनों और हर हफ़्ते एक क्विज़ के साथ।',
  ],
  [
    'Understand a contract',
    'Explain the key clauses of a residential rental agreement, which ones are unusual, and when I should talk to a lawyer.',
    'किराये के समझौते (रेंट एग्रीमेंट) की मुख्य शर्तें समझाइए, कौन-सी असामान्य हैं, और कब वकील से बात करनी चाहिए।',
  ],
  [
    'Create content',
    'Write 3 Instagram captions and a short blog intro announcing the launch of my eco-friendly clothing brand.',
    'मेरे इको-फ़्रेंडली कपड़ों के ब्रांड के लॉन्च के लिए 3 इंस्टाग्राम कैप्शन और एक छोटा ब्लॉग परिचय लिखिए।',
  ],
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
  draftToFill,
  go,
}) {
  const { t, lang, speechLang } = useI18n()
  const [messages, setMessages] = useState([])
  const [conversationId, setConversationId] = useState(null)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [streaming, setStreaming] = useState('')
  const [error, setError] = useState('')
  const [trace, setTrace] = useState(emptyTrace)
  const [side, setSide] = useState('trace')
  const [history, setHistory] = useState([])
  const [speakReplies, setSpeakReplies] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [voiceOpen, setVoiceOpen] = useState(false)
  // "+" menu: answer mode, data sources, attachments (documents -> knowledge base, photos -> on-device OCR), tools
  const [mode, setMode] = useState('')
  const [useKnowledge, setUseKnowledge] = useState(true)
  const [attachments, setAttachments] = useState([]) // {key, kind: doc|image, name, status: reading|ready|error, ...}
  const [cameraOpen, setCameraOpen] = useState(false)
  const [study, setStudy] = useState(null) // 'quiz' | 'flashcards'
  const [presOpen, setPresOpen] = useState(false)
  const inputRef = useRef(null)
  const convRef = useRef(null) // latest conversation id, for callbacks created before it changed
  const sendRef = useRef(null)
  useEffect(() => {
    convRef.current = conversationId
  }, [conversationId])
  const voiceAsk = useCallback((text) => sendRef.current(text, convRef.current), [])
  const endRef = useRef(null)
  const baseInput = useRef('')
  const abortRef = useRef(null)
  const speech = useSpeech((text, final) => {
    setInput((baseInput.current ? baseInput.current + ' ' : '') + text)
    if (final) baseInput.current = ''
  }, speechLang)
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
  }, [messages, busy, streaming])

  const patchAttachment = (key, patch) =>
    setAttachments((list) => list.map((a) => (a.key === key ? { ...a, ...patch } : a)))
  function addFiles(files) {
    for (const file of files.slice(0, 5)) {
      const key = `${Date.now()}-${Math.random()}`
      const kind = isImage(file) ? 'image' : 'doc'
      setAttachments((list) => [...list, { key, kind, name: file.name, status: 'reading', step: 'Uploading…' }])
      const job =
        kind === 'image'
          ? readImage(file, file.name, (step) => patchAttachment(key, { step })).then((image) => ({ image }))
          : uploadDocument(file).then((doc) => ({ doc }))
      job
        .then((r) => patchAttachment(key, { ...r, status: 'ready', preview: r.image?.preview }))
        .catch((e) => patchAttachment(key, { status: 'error', error: e.message }))
    }
  }
  function addPhoto(dataUrl) {
    const key = `${Date.now()}-photo`
    setAttachments((list) => [
      ...list,
      { key, kind: 'image', name: 'camera-photo.jpg', status: 'reading', preview: dataUrl },
    ])
    readImage(dataUrl, 'camera-photo.jpg', (step) => patchAttachment(key, { step }))
      .then((image) => patchAttachment(key, { image, status: 'ready' }))
      .catch((e) => patchAttachment(key, { status: 'error', error: e.message }))
  }
  function runTool(id) {
    const focus = () => setTimeout(() => inputRef.current?.focus(), 0)
    if (id === 'quiz' || id === 'flashcards') return setStudy(id)
    if (id === 'slides') return setPresOpen(true)
    if (id === 'notebooks') return go?.('knowledge')
    const prefill = { homework: '', learning: 'Teach me ', research: 'Research ', coding: '' }[id]
    setMode(id)
    if (prefill !== undefined && !input.trim()) setInput(prefill)
    toast.ok(`${MODES.find((m) => m.id === id)?.label || 'Mode'} is on — type or photograph your question.`)
    focus()
  }

  async function send(text = input, convId = conversationId, { regenerate = false } = {}) {
    const ready = attachments.filter((a) => a.status === 'ready')
    if (attachments.some((a) => a.status === 'reading')) return toast.err(t('Wait until the attachments are ready.'))
    const message = text.trim() || (ready.length && !regenerate ? 'Please analyse the attached files.' : '')
    if (!message || busy) return
    const docs = ready.filter((a) => a.doc).map((a) => a.doc)
    const images = ready.filter((a) => a.image).map((a) => a.image)
    const names = [...docs.map((d) => d.title), ...images.map((i) => i.name)]
    setAttachments([])
    setInput('')
    setError('')
    setBusy(true)
    setStreaming('')
    setSide('trace')
    setTrace({ ...emptyTrace(), phase: 'receive', runId: 'pending' })
    setMessages((m) => [
      ...m,
      {
        role: 'user',
        content: names.length
          ? `${message}

📎 Attached: ${names.join(', ')}`
          : message,
      },
    ])
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const final = await streamChat(
        {
          message,
          agent,
          conversation_id: convId,
          regenerate,
          language: lang === 'hi' ? 'hi' : null,
          mode: mode || null,
          use_knowledge: useKnowledge,
          attachments: docs.map((d) => d.id),
          images: images.map(({ name, text, description }) => ({ name, text, description })),
        },
        (ev) => {
          if (ev.type === 'token') {
            setStreaming((s) => (ev.data.reset ? '' : s + ev.data.text))
            return
          }
          setTrace((tr) => reduceTrace(tr, ev))
        },
        { signal: controller.signal },
      )
      const d = final.data
      setConversationId(d.conversation_id)
      setMessages((m) => [
        ...m,
        {
          id: d.message_id,
          role: 'assistant',
          content: d.response,
          agent: d.agent,
          run_id: final.run_id,
          status: d.status,
        },
      ])
      convRef.current = d.conversation_id
      if (speakReplies && !voiceOpen && d.status !== 'cancelled') speech.speak(d.response)
      loadHistory()
      onRunFinished()
      return d.response
    } catch (e) {
      if (e.status === 499) {
        toast.ok(t('Stopped. The partial answer was saved.'))
        if (convId) void openConversation(convId, { keepTrace: true })
      } else {
        setError(e.message || 'Request failed')
        setTrace(emptyTrace())
      }
    } finally {
      abortRef.current = null
      setStreaming('')
      setBusy(false)
    }
  }

  sendRef.current = send

  function stop() {
    abortRef.current?.abort()
  }

  function regenerate(index) {
    const prior = messages.slice(0, index).findLastIndex((m) => m.role === 'user')
    if (prior < 0 || busy) return
    const question = messages[prior].content
    setMessages((m) => m.slice(0, prior))
    void send(question, conversationId, { regenerate: true })
  }

  async function openConversation(id, { keepTrace = false } = {}) {
    try {
      const d = await api(`/api/conversations/${id}`)
      setConversationId(id)
      setMessages(d.messages)
      if (!keepTrace) setTrace(emptyTrace())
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
    // a page's suggestion card prepared a prompt: put it in the composer for the user to finish and send
    if (draftToFill?.text) setInput(draftToFill.text)
  }, [draftToFill])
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
    if (busy) return
    setMessages([])
    setConversationId(null)
    setTrace(emptyTrace())
    setError('')
  }

  async function exportAs(format) {
    setExportOpen(false)
    if (format === 'pdf') {
      // the browser's print dialog offers "Save as PDF"; print CSS shows only the conversation
      document.body.classList.add('print-chat')
      window.addEventListener('afterprint', () => document.body.classList.remove('print-chat'), { once: true })
      window.print()
      return
    }
    const title = history.find((c) => c.id === conversationId)?.title || 'conversation'
    const name = `${title.replace(/[^\w.-]+/g, '-').slice(0, 60) || 'conversation'}.${format}`
    try {
      await download(`/api/conversations/${conversationId}/export?format=${format}`, name)
    } catch (e) {
      toast.err(e)
    }
  }

  function setFeedback(id, feedback) {
    setMessages((list) => list.map((m) => (m.id === id ? { ...m, feedback } : m)))
  }

  const current = agents.find((a) => a.id === agent)
  const last = messages[messages.length - 1]
  const awaitingAnswers = !busy && last?.role === 'assistant' && last.status === 'needs_clarification'
  const running = trace.steps.filter((s) => s.status === 'running').map((s) => s.agent)
  const thinking = streaming
    ? t('Writing the answer…')
    : running.length > 1
      ? t('{n} agents working in parallel: {list}…', { n: running.length, list: running.join(', ') })
      : running.length === 1
        ? t('{agent} is working…', { agent: running[0] })
        : ['verify', 'deliver'].includes(trace.phase)
          ? t('Reviewing and combining results…')
          : t('Orchestrator is planning…')

  return (
    <div className="workspace">
      <VoiceMode open={voiceOpen} onClose={() => setVoiceOpen(false)} ask={voiceAsk} busy={busy} stop={stop} />
      <CameraCapture open={cameraOpen} onClose={() => setCameraOpen(false)} onPhoto={addPhoto} />
      {study && (
        <StudyPanel
          kind={study}
          onClose={() => setStudy(null)}
          docs={attachments.filter((a) => a.doc).map((a) => a.doc)}
          initialTopic={input.trim()}
        />
      )}
      {presOpen && <PresentationMaker onClose={() => setPresOpen(false)} />}
      <section className="chat panel">
        <div className="chat-head">
          <div className="agent-picker">
            <label htmlFor="agent-select">{t('Agent')}</label>
            <select id="agent-select" value={agent} onChange={(e) => setAgent(e.target.value)}>
              <option value="auto">{t('Auto — orchestrator decides')}</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.status === 'restricted' ? ' (restricted)' : ''}
                </option>
              ))}
            </select>
            <span className="muted small hide-sm">
              {current ? current.description : t('Plans and delegates to the best specialists.')}
            </span>
          </div>
          <div className="row" style={{ gap: 6 }}>
            {conversationId && messages.length > 0 && (
              <div className="menu-wrap">
                <button
                  className="btn ghost sm"
                  aria-haspopup="menu"
                  aria-expanded={exportOpen}
                  onClick={() => setExportOpen((o) => !o)}
                  disabled={busy}
                >
                  <Download size={15} /> {t('Export')}
                </button>
                {exportOpen && (
                  <div className="menu" role="menu" onMouseLeave={() => setExportOpen(false)}>
                    <button role="menuitem" onClick={() => void exportAs('md')}>
                      <FileText size={14} /> {t('Markdown (.md)')}
                    </button>
                    <button role="menuitem" onClick={() => void exportAs('json')}>
                      <FileJson size={14} /> {t('JSON (.json)')}
                    </button>
                    <button role="menuitem" onClick={() => void exportAs('pdf')}>
                      <Printer size={14} /> {t('Print / save as PDF')}
                    </button>
                  </div>
                )}
              </div>
            )}
            <button className="btn ghost sm" onClick={newChat} disabled={busy}>
              <Plus size={15} /> {t('New')}
            </button>
          </div>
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
                <span className="pulse" /> {BRAND.name} · {t('Universal problem solver')}
              </div>
              <h2>{t('What problem should we solve today?')}</h2>
              <p className="sub">
                {t(
                  'Describe your goal or problem. Autopilot understands it, asks only what it must, plans the work, hands it to specialist agents, checks the result and asks before anything risky.',
                )}
              </p>
              <ToolsGallery onTool={runTool} onFiles={addFiles} />
              <div className="starters">
                {STARTERS.map(([title, en, hi]) => (
                  <button key={title} className="starter" onClick={() => setInput(lang === 'hi' ? hi : en)}>
                    <b>{t(title)}</b>
                    <span>{lang === 'hi' ? hi : en}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m, i) => (
              <MessageView
                key={m.id || i}
                m={m}
                agents={agents}
                isLast={i === messages.length - 1}
                busy={busy}
                onRegenerate={() => regenerate(i)}
                onFeedback={setFeedback}
              />
            ))
          )}
          {busy && streaming && (
            <div className="msg assistant streaming" aria-live="polite">
              <div className="avatar" style={{ color: '#22d3ee', borderColor: '#22d3ee' }}>
                <Bot size={16} />
              </div>
              <div className="msg-body">
                <div className="msg-name">{BRAND.name}</div>
                <Markdown text={streaming} />
                <span className="caret" aria-hidden="true" />
              </div>
            </div>
          )}
          {busy && (
            <div className="thinking" role="status">
              <span />
              <span />
              <span /> {thinking}
            </div>
          )}
          <div ref={endRef} />
        </div>

        {error && <div className="alert">{error}</div>}

        <div className="composer">
          {awaitingAnswers && <div className="composer-hint">{t('Answer the questions above to continue.')}</div>}
          {(attachments.length > 0 || mode) && (
            <div className="composer-attach">
              {mode && (
                <span className="att-chip mode">
                  {MODES.find((m) => m.id === mode)?.label}
                  <button aria-label="Turn off the answer mode" onClick={() => setMode('')}>
                    ×
                  </button>
                </span>
              )}
              {attachments.map((a) => (
                <span key={a.key} className={`att-chip ${a.status}`} title={a.error || a.image?.note || a.step || ''}>
                  {a.preview ? <img src={a.preview} alt="" /> : <FileText size={14} />}
                  <span className="att-name">{a.name}</span>
                  <small>
                    {a.status === 'reading'
                      ? a.step || 'Reading…'
                      : a.status === 'error'
                        ? a.error
                        : a.image
                          ? a.image.note
                          : 'Ready'}
                  </small>
                  <button
                    aria-label={`Remove ${a.name}`}
                    onClick={() => setAttachments((l) => l.filter((x) => x.key !== a.key))}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void send()
              }
            }}
            placeholder={speech.listening ? t('Listening…') : t('Describe your problem or task…')}
            rows={2}
            aria-label={t('Describe your problem or task…')}
          />
          <div className="composer-foot">
            <span className="muted small">
              <ShieldCheck size={13} /> {t('Risky actions require your approval')}
            </span>
            <div className="composer-actions">
              <ComposerPlus
                onFiles={addFiles}
                onCamera={() => setCameraOpen(true)}
                mode={mode}
                setMode={setMode}
                useKnowledge={useKnowledge}
                setUseKnowledge={setUseKnowledge}
                onStudy={setStudy}
                goKnowledge={() => go?.('knowledge')}
              />
              <button
                className="icon-btn"
                title="Voice mode: talk hands-free"
                aria-label="Open voice mode"
                onClick={() => setVoiceOpen(true)}
                disabled={busy}
              >
                <AudioLines size={17} />
              </button>
              {speech.ttsSupported && (
                <button
                  className={`icon-btn ${speakReplies ? 'on' : ''}`}
                  title={t('Speak replies aloud')}
                  aria-label={t('Speak replies aloud')}
                  aria-pressed={speakReplies}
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
                title={speech.sttSupported ? t('Voice input') : t('Voice input not supported in this browser')}
                aria-label={t('Voice input')}
                aria-pressed={speech.listening}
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
              {busy ? (
                <button className="btn danger" onClick={stop}>
                  <Square size={14} /> {t('Stop')}
                </button>
              ) : (
                <button
                  className="btn primary"
                  onClick={() => void send()}
                  disabled={!input.trim() && !attachments.some((a) => a.status === 'ready')}
                >
                  <Send size={15} /> {t('Send')}
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      <aside className="side panel">
        <div className="tabs">
          <button className={side === 'trace' ? 'on' : ''} onClick={() => setSide('trace')}>
            <ListTree size={14} /> {t('Live trace')}
          </button>
          <button className={side === 'history' ? 'on' : ''} onClick={() => setSide('history')}>
            <History size={14} /> {t('History')}
          </button>
        </div>
        {side === 'trace' ? (
          <TracePanel trace={trace} onOpenApprovals={onOpenApprovals} />
        ) : (
          <ul className="history">
            {history.length === 0 && <li className="muted small">{t('No saved conversations yet.')}</li>}
            {history.map((c) => (
              <li key={c.id} className={c.id === conversationId ? 'on' : ''}>
                <button className="history-open" onClick={() => void openConversation(c.id)} disabled={busy}>
                  <b>{c.title}</b>
                  <small>{timeAgo(c.updated_at)}</small>
                </button>
                <button
                  className="icon-btn"
                  aria-label={t('Delete conversation')}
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

function MessageView({ m, agents, isLast, busy, onRegenerate, onFeedback }) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  const [noteOpen, setNoteOpen] = useState(false)
  const [note, setNote] = useState(m.feedback?.comment || '')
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
  const rating = m.feedback?.rating ?? null

  async function copy() {
    try {
      await navigator.clipboard.writeText(m.content)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
      toast.ok(t('Copied to clipboard'))
    } catch {
      toast.err('Copy failed: the browser blocked clipboard access.')
    }
  }

  async function rate(value, comment = '') {
    if (!m.id) return
    try {
      if (rating === value && !comment) {
        await api(`/api/messages/${m.id}/feedback`, { method: 'DELETE' })
        onFeedback(m.id, null)
        setNoteOpen(false)
        return
      }
      const r = await api(`/api/messages/${m.id}/feedback`, { method: 'PUT', json: { rating: value, comment } })
      onFeedback(m.id, { rating: r.rating, comment: r.comment })
      if (value < 0 && !comment) setNoteOpen(true)
      if (comment) {
        setNoteOpen(false)
        toast.ok(t('Thanks — future answers will take this into account.'))
      }
    } catch (e) {
      toast.err(e)
    }
  }

  return (
    <div className="msg assistant">
      <div className="avatar" style={{ color, borderColor: color }}>
        <Icon size={16} />
      </div>
      <div className="msg-body">
        <div className="msg-name" style={{ color }}>
          {a ? a.name : 'Autopilot'}
        </div>
        <Markdown text={m.content} />
        <div className="msg-actions" role="toolbar" aria-label="Answer actions">
          <button className="icon-btn sm" title={t('Copy')} aria-label={t('Copy')} onClick={() => void copy()}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
          {isLast && (
            <button
              className="icon-btn sm"
              title={t('Regenerate')}
              aria-label={t('Regenerate')}
              onClick={onRegenerate}
              disabled={busy}
            >
              <RefreshCw size={14} />
            </button>
          )}
          {m.id && (
            <>
              <button
                className={`icon-btn sm ${rating === 1 ? 'on' : ''}`}
                title={t('Helpful')}
                aria-label={t('Helpful')}
                aria-pressed={rating === 1}
                onClick={() => void rate(1)}
              >
                <ThumbsUp size={14} />
              </button>
              <button
                className={`icon-btn sm ${rating === -1 ? 'on bad' : ''}`}
                title={t('Not helpful')}
                aria-label={t('Not helpful')}
                aria-pressed={rating === -1}
                onClick={() => void rate(-1)}
              >
                <ThumbsDown size={14} />
              </button>
            </>
          )}
        </div>
        {noteOpen && (
          <form
            className="feedback-note"
            onSubmit={(e) => {
              e.preventDefault()
              void rate(rating ?? -1, note.trim())
            }}
          >
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={1000}
              placeholder={t('What could be better? (optional)')}
              aria-label={t('What could be better? (optional)')}
              autoFocus
            />
            <button className="btn ghost sm" disabled={!note.trim()}>
              {t('Save note')}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}

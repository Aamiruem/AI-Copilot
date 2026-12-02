import {
  AudioLines,
  Bot,
  Check,
  Copy,
  Download,
  FileJson,
  FileText,
  Film,
  Languages,
  ListTree,
  Maximize2,
  Mic,
  MicOff,
  MoreHorizontal,
  Music,
  PanelLeft,
  Pencil,
  Play,
  Plus,
  Printer,
  RefreshCw,
  Send,
  Settings,
  Share2,
  ShieldCheck,
  Sparkles,
  Square,
  ThumbsDown,
  ThumbsUp,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Markdown } from '../components/Markdown'
import { TracePanel } from '../components/TracePanel'
import { api, currentUser, download, streamChat } from '../lib/api'
import { agentColor, agentIcon } from '../lib/agents'
import { BRAND } from '../lib/brand'
import { emptyTrace, reduceTrace } from '../lib/events'
import { VoiceMode } from '../components/VoiceMode'
import { useI18n } from '../lib/i18n'
import { toast } from '../lib/toast'
import { useSpeech } from '../lib/useSpeech'
import { MODES, kindOf, readImage, uploadDocument } from '../lib/chatTools'
import { LANGUAGES, useChatSettings } from '../lib/chatSettings'
import { ComposerPlus } from '../components/chat/ComposerPlus'
import { CameraCapture } from '../components/chat/CameraCapture'
import { StudyPanel } from '../components/chat/StudyPanel'
import { ToolsGallery } from '../components/chat/ToolsGallery'
import { PresentationMaker } from '../components/chat/PresentationMaker'
import { ChatSidebar } from '../components/chat/ChatSidebar'
import { ChatSettings } from '../components/chat/ChatSettings'
import { AudioRecorder } from '../components/chat/AudioRecorder'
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

// Follow-up instructions behind each answer's "rewrite" actions (sent as a normal, visible message)
const REWRITE = {
  improve: 'Improve this answer: make it more accurate, complete and clearly structured, and fix anything wrong.',
  shorter: 'Rewrite this answer to be much shorter, keeping only the key points.',
  longer: 'Expand this answer with more detail, examples and edge cases.',
  simple: 'Explain this answer again in very simple words for a beginner, with an everyday example.',
}

const narrow = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 1100px)').matches
const greeting = () => {
  const h = new Date().getHours()
  return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}
function saveText(text, name, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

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
  const [settings, setSettings] = useChatSettings()
  const [messages, setMessages] = useState([])
  const [conversationId, setConversationId] = useState(null)
  const [title, setTitle] = useState('')
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [streaming, setStreaming] = useState('')
  const [error, setError] = useState('')
  const [trace, setTrace] = useState(emptyTrace)
  const [refreshKey, setRefreshKey] = useState(0)
  const [drawer, setDrawer] = useState(false) // conversation list as a drawer on narrow screens
  const [exportOpen, setExportOpen] = useState(false)
  const [voiceOpen, setVoiceOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [recorderOpen, setRecorderOpen] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [zoom, setZoom] = useState(null) // { src, name } image lightbox
  const [reading, setReading] = useState(null) // message being read aloud
  // "+" menu: answer mode, data sources, attachments, tools
  const [mode, setMode] = useState(settings.mode)
  const [useKnowledge, setUseKnowledge] = useState(settings.useKnowledge)
  const [attachments, setAttachments] = useState([]) // {key, kind, name, status: reading|ready|error, ...}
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
  useEffect(() => {
    if (!speech.speaking) setReading(null)
  }, [speech.speaking])
  useEffect(() => {
    if (visible) setRefreshKey((k) => k + 1)
  }, [visible])
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages, busy, streaming])
  useEffect(() => {
    // the composer grows with its text (CSS caps the height)
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [input])

  const patchAttachment = (key, patch) =>
    setAttachments((list) => list.map((a) => (a.key === key ? { ...a, ...patch } : a)))
  function addFiles(files) {
    const room = Math.max(0, 5 - attachments.length)
    if (files.length > room) toast.err(t('Up to 5 attachments per message.'))
    for (const file of files.slice(0, room)) {
      const key = `${Date.now()}-${Math.random()}`
      const kind = kindOf(file)
      const url = kind === 'audio' || kind === 'video' ? URL.createObjectURL(file) : ''
      setAttachments((list) => [...list, { key, kind, name: file.name, url, status: 'reading', step: 'Uploading…' }])
      const step = (s) => patchAttachment(key, { step: s })
      const job =
        kind === 'image'
          ? readImage(file, file.name, step).then((image) => ({ image, preview: image.preview }))
          : kind === 'audio' || kind === 'video'
            ? import('../lib/media').then(({ analyseMedia }) =>
                analyseMedia(file, kind, {
                  model: settings.transcriber,
                  language: settings.language,
                  onStep: step,
                }).then((r) => ({ doc: r.doc, preview: r.preview, note: r.note })),
              )
            : uploadDocument(file).then((doc) => ({ doc }))
      job
        .then((r) => patchAttachment(key, { ...r, status: 'ready' }))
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
  function removeAttachment(a) {
    if (a.url) URL.revokeObjectURL(a.url)
    setAttachments((l) => l.filter((x) => x.key !== a.key))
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

  async function send(text = input, convId = conversationId, { regenerate = false, edit = false } = {}) {
    const ready = attachments.filter((a) => a.status === 'ready')
    if (attachments.some((a) => a.status === 'reading')) return toast.err(t('Wait until the attachments are ready.'))
    const message = text.trim() || (ready.length && !regenerate ? 'Please analyse the attached files.' : '')
    if (!message || busy) return
    const docs = ready.filter((a) => a.doc).map((a) => a.doc)
    const images = ready.filter((a) => a.image).map((a) => a.image)
    const names = [...docs.map((d) => d.title), ...images.map((i) => i.name)]
    const media = ready
      .filter((a) => a.preview || a.url)
      .map(({ name, kind, preview, url }) => ({ name, kind, preview, url }))
    setAttachments((list) => list.filter((a) => a.status === 'error'))
    setInput('')
    setError('')
    setBusy(true)
    setStreaming('')
    setTrace({ ...emptyTrace(), phase: 'receive', runId: 'pending' })
    setMessages((m) => [
      ...m,
      {
        role: 'user',
        content: names.length
          ? `${message}

📎 Attached: ${names.join(', ')}`
          : message,
        media,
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
          edit,
          language: settings.language || (lang === 'hi' ? 'hi' : null),
          mode: mode || null,
          style: settings.style !== 'balanced' ? settings.style : null,
          length: settings.length !== 'medium' ? settings.length : null,
          model: settings.model || null,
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
      if (settings.speakReplies && !voiceOpen && d.status !== 'cancelled') readAloud(d.message_id, d.response)
      setRefreshKey((k) => k + 1)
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
  function editLast(index, text) {
    if (busy || !text.trim()) return
    setMessages((m) => m.slice(0, index))
    void send(text, conversationId, { edit: Boolean(conversationId) })
  }
  function rewrite(index, kind, language) {
    const m = messages[index]
    const isLast = index === messages.length - 1
    const ask =
      kind === 'translate'
        ? `Translate this answer into ${language}. Keep the formatting, code and numbers unchanged.`
        : REWRITE[kind]
    const quote = isLast ? '' : `\n\n"""\n${m.content.slice(0, 4000)}\n"""`
    void send(`${ask.replace('this answer', isLast ? 'your previous answer' : 'the answer below')}${quote}`)
  }
  function readAloud(id, text) {
    setReading(id)
    speech.speak(text, { voice: settings.voice, rate: settings.rate })
  }
  function stopReading() {
    speech.silence()
    setReading(null)
  }

  async function openConversation(id, { keepTrace = false } = {}) {
    try {
      const d = await api(`/api/conversations/${id}`)
      setConversationId(id)
      setTitle(d.title)
      setMessages(d.messages)
      if (!keepTrace) setTrace(emptyTrace())
      setError('')
      setDrawer(false)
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

  function newChat() {
    if (busy) return
    setMessages([])
    setConversationId(null)
    setTitle('')
    setTrace(emptyTrace())
    setError('')
    setMode(settings.mode)
    setDrawer(false)
    setTimeout(() => inputRef.current?.focus(), 0)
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
    const name = `${(title || 'conversation').replace(/[^\w.-]+/g, '-').slice(0, 60) || 'conversation'}.${format}`
    try {
      await download(`/api/conversations/${conversationId}/export?format=${format}`, name)
    } catch (e) {
      toast.err(e)
    }
  }

  function setFeedback(id, feedback) {
    setMessages((list) => list.map((m) => (m.id === id ? { ...m, feedback } : m)))
  }
  function toggleSidebar() {
    if (narrow()) setDrawer((d) => !d)
    else setSettings({ sidebar: !settings.sidebar })
  }

  const current = agents.find((a) => a.id === agent)
  const last = messages[messages.length - 1]
  const lastUser = messages.findLastIndex((m) => m.role === 'user')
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
  const name = (currentUser()?.name || '').split(' ')[0]
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files')

  return (
    <div className={`workspace ${settings.sidebar ? 'with-list' : ''} ${settings.trace ? '' : 'no-trace'}`}>
      <VoiceMode open={voiceOpen} onClose={() => setVoiceOpen(false)} ask={voiceAsk} busy={busy} stop={stop} />
      <CameraCapture open={cameraOpen} onClose={() => setCameraOpen(false)} onPhoto={addPhoto} />
      <AudioRecorder open={recorderOpen} onClose={() => setRecorderOpen(false)} onRecorded={(f) => addFiles([f])} />
      <ChatSettings
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onHistoryCleared={() => {
          newChat()
          setRefreshKey((k) => k + 1)
        }}
        goMemory={
          go
            ? () => {
                setSettingsOpen(false)
                go('memory')
              }
            : null
        }
      />
      {study && (
        <StudyPanel
          kind={study}
          onClose={() => setStudy(null)}
          docs={attachments.filter((a) => a.doc).map((a) => a.doc)}
          initialTopic={input.trim()}
        />
      )}
      {presOpen && <PresentationMaker onClose={() => setPresOpen(false)} />}
      {zoom && <Lightbox {...zoom} onClose={() => setZoom(null)} />}

      {drawer && <div className="cs-scrim" onClick={() => setDrawer(false)} aria-hidden="true" />}
      <div className={`cs-wrap ${drawer ? 'open' : ''}`}>
        <ChatSidebar
          conversationId={conversationId}
          onOpen={(id) => void openConversation(id)}
          onNew={newChat}
          onDeleted={(id) => id === conversationId && newChat()}
          onSettings={() => setSettingsOpen(true)}
          busy={busy}
          refreshKey={refreshKey}
          onClose={drawer ? () => setDrawer(false) : null}
        />
      </div>

      <section
        className={`chat panel ${dragging ? 'dragging' : ''}`}
        onDragEnter={(e) => hasFiles(e) && setDragging(true)}
        onDragOver={(e) => {
          if (!hasFiles(e)) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setDragging(false)}
        onDrop={(e) => {
          if (!hasFiles(e)) return
          e.preventDefault()
          setDragging(false)
          addFiles([...e.dataTransfer.files])
        }}
      >
        {dragging && (
          <div className="drop-zone" aria-hidden="true">
            <Upload size={34} />
            <b>Drop files to attach</b>
            <span>Documents, images, audio and video</span>
          </div>
        )}
        <div className="chat-head">
          <div className="agent-picker">
            <button
              className="icon-btn"
              aria-label="Show or hide conversations"
              title="Conversations"
              onClick={toggleSidebar}
            >
              <PanelLeft size={17} />
            </button>
            <label htmlFor="agent-select" className="hide-sm">
              {t('Agent')}
            </label>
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
              {title || (current ? current.description : t('Plans and delegates to the best specialists.'))}
            </span>
          </div>
          <div className="row" style={{ gap: 6 }}>
            {settings.model && (
              <button className="chip model-chip hide-sm" onClick={() => setSettingsOpen(true)} title="Change model">
                <Sparkles size={12} /> {settings.model}
              </button>
            )}
            {conversationId && messages.length > 0 && (
              <div className="menu-wrap">
                <button
                  className="btn ghost sm"
                  aria-haspopup="menu"
                  aria-expanded={exportOpen}
                  onClick={() => setExportOpen((o) => !o)}
                  disabled={busy}
                >
                  <Download size={15} /> <span className="hide-sm">{t('Export')}</span>
                </button>
                {exportOpen && (
                  <div className="menu" role="menu" onMouseLeave={() => setExportOpen(false)}>
                    <button role="menuitem" onClick={() => void exportAs('md')}>
                      <FileText size={14} /> {t('Markdown (.md)')}
                    </button>
                    <button role="menuitem" onClick={() => void exportAs('txt')}>
                      <FileText size={14} /> Text (.txt)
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
            <button
              className={`icon-btn hide-sm ${settings.trace ? 'on' : ''}`}
              aria-label="Show or hide the live trace"
              aria-pressed={settings.trace}
              title="Live trace"
              onClick={() => setSettings({ trace: !settings.trace })}
            >
              <ListTree size={16} />
            </button>
            <button
              className="icon-btn"
              aria-label="Chat settings"
              title="Chat settings"
              onClick={() => setSettingsOpen(true)}
            >
              <Settings size={16} />
            </button>
            <button className="btn ghost sm" onClick={newChat} disabled={busy}>
              <Plus size={15} /> <span className="hide-sm">{t('New')}</span>
            </button>
          </div>
        </div>

        <div className="messages">
          {messages.length === 0 ? (
            <div className="welcome">
              <div className="eyebrow">
                <span className="pulse" /> {BRAND.name} · {t('Universal problem solver')}
              </div>
              <h2>
                {name ? `${greeting()}, ${name}. ` : ''}
                {t('What problem should we solve today?')}
              </h2>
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
                canEdit={i === lastUser && !busy}
                busy={busy}
                reading={reading === (m.id || i)}
                onRead={() => readAloud(m.id || i, m.content)}
                onStopReading={stopReading}
                onRegenerate={() => regenerate(i)}
                onEdit={(text) => editLast(i, text)}
                onRewrite={(kind, language) => rewrite(i, kind, language)}
                onFeedback={setFeedback}
                onZoom={setZoom}
                ttsSupported={speech.ttsSupported}
                title={title}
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
                <Markdown text={streaming} streaming />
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

        {error && (
          <div className="alert">
            {error}{' '}
            <button className="btn ghost sm" onClick={() => setError('')}>
              {t('Dismiss')}
            </button>
          </div>
        )}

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
                <AttachmentChip key={a.key} a={a} onRemove={() => removeAttachment(a)} onZoom={setZoom} />
              ))}
            </div>
          )}
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
              const submit = settings.enterToSend ? !e.shiftKey : e.ctrlKey || e.metaKey
              if (submit) {
                e.preventDefault()
                void send()
              }
            }}
            onPaste={(e) => {
              const files = [...(e.clipboardData?.files || [])]
              if (files.length) {
                e.preventDefault()
                addFiles(files)
              }
            }}
            placeholder={speech.listening ? t('Listening…') : t('Describe your problem or task…')}
            rows={2}
            aria-label={t('Describe your problem or task…')}
          />
          <div className="composer-foot">
            <span className="muted small">
              <ShieldCheck size={13} /> <span className="hide-sm">{t('Risky actions require your approval')}</span>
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
                onRecord={() => setRecorderOpen(true)}
                onSettings={() => setSettingsOpen(true)}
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
                  className={`icon-btn ${settings.speakReplies ? 'on' : ''}`}
                  title={t('Speak replies aloud')}
                  aria-label={t('Speak replies aloud')}
                  aria-pressed={settings.speakReplies}
                  onClick={() => {
                    if (settings.speakReplies) stopReading()
                    setSettings({ speakReplies: !settings.speakReplies })
                  }}
                >
                  {settings.speakReplies ? <Volume2 size={17} /> : <VolumeX size={17} />}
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
                  <Send size={15} /> <span className="hide-xs">{t('Send')}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      <aside className="side panel">
        <div className="tabs">
          <button className="on">
            <ListTree size={14} /> {t('Live trace')}
          </button>
        </div>
        <TracePanel trace={trace} onOpenApprovals={onOpenApprovals} />
      </aside>
    </div>
  )
}

function AttachmentChip({ a, onRemove, onZoom }) {
  const [play, setPlay] = useState(false)
  const Icon = a.kind === 'audio' ? Music : a.kind === 'video' ? Film : FileText
  return (
    <span className={`att-chip ${a.status}`} title={a.error || a.image?.note || a.note || a.step || ''}>
      {a.preview ? (
        <button
          className="att-thumb"
          aria-label={`Preview ${a.name}`}
          onClick={() => onZoom({ src: a.preview, name: a.name })}
        >
          <img src={a.preview} alt="" />
        </button>
      ) : (
        <Icon size={14} />
      )}
      <span className="att-name">{a.name}</span>
      <small>
        {a.status === 'reading'
          ? a.step || 'Reading…'
          : a.status === 'error'
            ? a.error
            : a.image
              ? a.image.note
              : a.note || 'Ready'}
      </small>
      {a.url && (
        <button aria-label={`Play ${a.name}`} onClick={() => setPlay((p) => !p)}>
          <Play size={12} />
        </button>
      )}
      <button aria-label={`Remove ${a.name}`} onClick={onRemove}>
        ×
      </button>
      {a.status === 'reading' && <i className="att-progress" aria-hidden="true" />}
      {play && a.url && (
        <span className="att-player">
          {a.kind === 'video' ? <video src={a.url} controls playsInline /> : <audio src={a.url} controls />}
        </span>
      )}
    </span>
  )
}

function Lightbox({ src, name, onClose }) {
  const [big, setBig] = useState(false)
  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [onClose])
  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={name} onClick={onClose}>
      <div className="lightbox-bar" onClick={(e) => e.stopPropagation()}>
        <span>{name}</span>
        <button className="icon-btn" aria-label={big ? 'Fit to screen' : 'Zoom in'} onClick={() => setBig(!big)}>
          <Maximize2 size={16} />
        </button>
        <a className="icon-btn" href={src} download={name} aria-label="Download image">
          <Download size={16} />
        </a>
        <button className="icon-btn" aria-label="Close" onClick={onClose}>
          <X size={18} />
        </button>
      </div>
      <div className={`lightbox-stage ${big ? 'big' : ''}`} onClick={(e) => e.stopPropagation()}>
        <img src={src} alt={name} onClick={() => setBig(!big)} />
      </div>
    </div>
  )
}

function MessageView({
  m,
  agents,
  isLast,
  canEdit,
  busy,
  reading,
  onRead,
  onStopReading,
  onRegenerate,
  onEdit,
  onRewrite,
  onFeedback,
  onZoom,
  ttsSupported,
  title,
}) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  const [noteOpen, setNoteOpen] = useState(false)
  const [note, setNote] = useState(m.feedback?.comment || '')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [more, setMore] = useState(false)
  const [translate, setTranslate] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!more) return undefined
    const close = (e) => {
      if (e.type === 'keydown' ? e.key === 'Escape' : !ref.current?.contains(e.target)) setMore(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [more])
  useEffect(() => {
    if (!more) setTranslate(false)
  }, [more])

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

  if (m.role === 'user') {
    const [text, attachedNote] = m.content.split('\n\n📎 Attached:')
    return (
      <div className="msg user">
        <div className="user-col">
          {m.media?.length > 0 && (
            <div className="user-media">
              {m.media.map((x, i) =>
                x.kind === 'video' && x.url ? (
                  <video key={i} src={x.url} controls playsInline poster={x.preview || undefined} />
                ) : x.kind === 'audio' && x.url ? (
                  <audio key={i} src={x.url} controls />
                ) : x.preview ? (
                  <button key={i} className="user-thumb" onClick={() => onZoom({ src: x.preview, name: x.name })}>
                    <img src={x.preview} alt={x.name} />
                  </button>
                ) : null,
              )}
            </div>
          )}
          {editing ? (
            <form
              className="bubble editing"
              onSubmit={(e) => {
                e.preventDefault()
                setEditing(false)
                onEdit(draft)
              }}
            >
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                aria-label="Edit your message"
                autoFocus
                rows={Math.min(8, draft.split('\n').length + 1)}
              />
              <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                <button type="button" className="btn ghost sm" onClick={() => setEditing(false)}>
                  Cancel
                </button>
                <button className="btn primary sm" disabled={!draft.trim()}>
                  Save and resend
                </button>
              </div>
            </form>
          ) : (
            <div className="bubble">
              {text}
              {attachedNote !== undefined && <span className="bubble-att">📎 {attachedNote.trim()}</span>}
            </div>
          )}
          {!editing && (
            <div className="msg-actions user-actions" role="toolbar" aria-label="Message actions">
              <button className="icon-btn sm" title={t('Copy')} aria-label={t('Copy')} onClick={() => void copy()}>
                {copied ? <Check size={14} /> : <Copy size={14} />}
              </button>
              {canEdit && (
                <button
                  className="icon-btn sm"
                  title="Edit and resend"
                  aria-label="Edit message"
                  onClick={() => {
                    setDraft(text.trim())
                    setEditing(true)
                  }}
                >
                  <Pencil size={14} />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    )
  }
  const a = agents.find((x) => x.id === m.agent)
  const Icon = a ? agentIcon(a.id) : Bot
  const color = a ? agentColor(a.id) : '#22d3ee'
  const rating = m.feedback?.rating ?? null
  const fileBase = (title || 'answer').replace(/[^\w.-]+/g, '-').slice(0, 50) || 'answer'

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
  async function share() {
    setMore(false)
    if (navigator.share) {
      try {
        await navigator.share({ title: title || 'Answer from Autopilot', text: m.content })
        return
      } catch (e) {
        if (e.name === 'AbortError') return
      }
    }
    await copy()
  }
  function printAnswer() {
    setMore(false)
    const el = ref.current?.closest('.msg')
    el?.classList.add('print-target')
    document.body.classList.add('print-chat', 'print-one')
    window.addEventListener(
      'afterprint',
      () => {
        el?.classList.remove('print-target')
        document.body.classList.remove('print-chat', 'print-one')
      },
      { once: true },
    )
    window.print()
  }
  const act = (fn) => () => {
    setMore(false)
    fn()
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
        <div className="msg-actions" role="toolbar" aria-label="Answer actions" ref={ref}>
          <button className="icon-btn sm" title={t('Copy')} aria-label={t('Copy')} onClick={() => void copy()}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
          {ttsSupported &&
            (reading ? (
              <button className="icon-btn sm on" title="Stop reading" aria-label="Stop reading" onClick={onStopReading}>
                <Square size={13} />
              </button>
            ) : (
              <button className="icon-btn sm" title="Read aloud" aria-label="Read aloud" onClick={onRead}>
                <Volume2 size={14} />
              </button>
            ))}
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
          <span className="menu-wrap">
            <button
              className={`icon-btn sm ${more ? 'on' : ''}`}
              title="More actions"
              aria-label="More actions"
              aria-haspopup="menu"
              aria-expanded={more}
              onClick={() => setMore(!more)}
            >
              <MoreHorizontal size={14} />
            </button>
            {more && (
              <div className="menu answer-menu" role="menu">
                {translate ? (
                  <>
                    <button role="menuitem" className="menu-back" onClick={() => setTranslate(false)}>
                      ← Translate into…
                    </button>
                    <div className="answer-langs">
                      {LANGUAGES.filter(([c]) => c).map(([c, label]) => (
                        <button
                          key={c}
                          role="menuitem"
                          disabled={busy}
                          onClick={act(() => onRewrite('translate', label))}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <>
                    <button role="menuitem" disabled={busy} onClick={act(() => onRewrite('improve'))}>
                      <Sparkles size={14} /> Improve answer
                    </button>
                    <button role="menuitem" disabled={busy} onClick={act(() => onRewrite('shorter'))}>
                      <FileText size={14} /> Make shorter
                    </button>
                    <button role="menuitem" disabled={busy} onClick={act(() => onRewrite('longer'))}>
                      <FileText size={14} /> Make longer
                    </button>
                    <button role="menuitem" disabled={busy} onClick={act(() => onRewrite('simple'))}>
                      <Bot size={14} /> Explain simply
                    </button>
                    <button role="menuitem" disabled={busy} onClick={() => setTranslate(true)}>
                      <Languages size={14} /> Translate…
                    </button>
                    <div className="cs-sep" />
                    <button role="menuitem" onClick={act(() => saveText(m.content, `${fileBase}.md`, 'text/markdown'))}>
                      <Download size={14} /> Save as Markdown
                    </button>
                    <button role="menuitem" onClick={act(() => saveText(m.content, `${fileBase}.txt`))}>
                      <FileText size={14} /> Export as TXT
                    </button>
                    <button role="menuitem" onClick={printAnswer}>
                      <Printer size={14} /> Save as PDF / print
                    </button>
                    <button role="menuitem" onClick={() => void share()}>
                      <Share2 size={14} /> Share
                    </button>
                    {m.id && (
                      <button role="menuitem" onClick={act(() => setNoteOpen(true))}>
                        <ThumbsDown size={14} /> Give detailed feedback
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </span>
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

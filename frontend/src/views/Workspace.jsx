import { ArrowDown, ListTree, RotateCcw, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { TracePanel } from '../components/TracePanel'
import { VoiceMode } from '../components/VoiceMode'
import { AudioRecorder } from '../components/chat/AudioRecorder'
import { CameraCapture } from '../components/chat/CameraCapture'
import { ChatComposer } from '../components/chat/ChatComposer'
import { DropOverlay, ImageViewer, ShareDialog, ShortcutsDialog, UsageDialog } from '../components/chat/ChatDialogs'
import { ChatHeader } from '../components/chat/ChatHeader'
import {
  AIMessage,
  StreamingMessage,
  ThinkingIndicator,
  UserMessage,
  activityLabel,
} from '../components/chat/ChatMessage'
import { modalOpen, useConfirm } from '../components/chat/ChatModal'
import { ChatSettings } from '../components/chat/ChatSettings'
import { ChatSidebar } from '../components/chat/ChatSidebar'
import { PresentationMaker } from '../components/chat/PresentationMaker'
import { StudyPanel } from '../components/chat/StudyPanel'
import { WelcomeScreen } from '../components/chat/WelcomeScreen'
import { api, currentUser, download, streamChat } from '../lib/api'
import { safeName } from '../lib/chatHistory'
import { modeById } from '../lib/chatModes'
import { CHAT_ACCENTS, useChatSettings } from '../lib/chatSettings'
import { ACCEPTS, kindOf, readImage, uploadDocument } from '../lib/chatTools'
import { emptyTrace, reduceTrace } from '../lib/events'
import { useI18n } from '../lib/i18n'
import { toast } from '../lib/toast'
import { useSpeech } from '../lib/useSpeech'
import { chatHandoff } from '../lib/chatHandoff'
import './chat-tools.css' // camera, recorder, study and presentation panels
import './ai-chat.css'

// Follow-up instructions behind each answer's "rewrite" actions (sent as a normal, visible message)
const REWRITE = {
  improve: 'Improve this answer: make it more accurate, complete and clearly structured, and fix anything wrong.',
  shorter: 'Rewrite this answer to be much shorter, keeping only the key points.',
  longer: 'Expand this answer with more detail, examples and edge cases.',
  simple: 'Explain this answer again in very simple words for a beginner, with an everyday example.',
}
const CONTINUE = 'Continue exactly where you stopped. Do not repeat what you already wrote.'
const MAX_ATTACHMENTS = 5
const NARROW = '(max-width: 1100px)'
const rgbOf = (hex) => {
  const n = parseInt(hex.slice(1), 16)
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`
}

function useNarrow() {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(NARROW).matches)
  useEffect(() => {
    const mq = window.matchMedia?.(NARROW)
    if (!mq) return undefined
    const on = () => setNarrow(mq.matches)
    mq.addEventListener?.('change', on)
    return () => mq.removeEventListener?.('change', on)
  }, [])
  return narrow
}

/**
 * The AI Chat page: conversation sidebar, header with model selector, welcome screen or conversation, and the
 * floating composer. All state and server calls live here; the components under components/chat/ render it.
 */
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
  const narrow = useNarrow()
  const [confirmDialog, confirm] = useConfirm()
  const [caps, setCaps] = useState(null)
  const [messages, setMessages] = useState([])
  const [conversationId, setConversationId] = useState(null)
  const [title, setTitle] = useState('')
  const [shared, setShared] = useState(false)
  const [loadingConv, setLoadingConv] = useState(false)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [streaming, setStreaming] = useState('')
  const [error, setError] = useState('')
  const [trace, setTrace] = useState(emptyTrace)
  const [hadFiles, setHadFiles] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const [savedKey, setSavedKey] = useState(0)
  const [saved, setSaved] = useState({}) // message id -> saved response id
  const [recent, setRecent] = useState([])
  const [drawer, setDrawer] = useState(false)
  const [dialog, setDialog] = useState(null) // settings | share | usage | shortcuts
  const [settingsTab, setSettingsTab] = useState('appearance')
  const [voiceOpen, setVoiceOpen] = useState(false)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [recorderOpen, setRecorderOpen] = useState(false)
  const [study, setStudy] = useState(null)
  const [presOpen, setPresOpen] = useState(false)
  const [zoom, setZoom] = useState(null)
  const [dragging, setDragging] = useState(false)
  const [reading, setReading] = useState(null)
  const [atBottom, setAtBottom] = useState(true)
  const [mode, setMode] = useState(settings.mode)
  const [useKnowledge, setUseKnowledge] = useState(settings.useKnowledge)
  const [attachments, setAttachments] = useState([])
  const inputRef = useRef(null)
  const fileRef = useRef(null)
  const scrollRef = useRef(null)
  const convRef = useRef(null)
  const sendRef = useRef(null)
  const abortRef = useRef(null)
  const baseInput = useRef('')
  const stick = useRef(true)
  const user = currentUser()

  useEffect(() => {
    convRef.current = conversationId
  }, [conversationId])
  const speech = useSpeech((text, final) => {
    setInput((baseInput.current ? baseInput.current + ' ' : '') + text)
    if (final) baseInput.current = ''
  }, speechLang)
  useEffect(() => {
    if (!speech.speaking) setReading(null)
  }, [speech.speaking])

  // ------------------------------------------------------------ server data
  const loadCaps = useCallback(
    () =>
      api('/api/chat/capabilities').then(setCaps, (e) =>
        // keep what we knew; on a first failure show everything as unavailable with the reason
        setCaps((c) => c || { error: e.message, model: { available: false, models: [], note: e.message }, tools: {} }),
      ),
    [],
  )
  const loadSaved = useCallback(
    () =>
      api('/api/chat/saved').then(
        (rows) => setSaved(Object.fromEntries(rows.filter((r) => r.message_id).map((r) => [r.message_id, r.id]))),
        () => {},
      ),
    [],
  )
  useEffect(() => {
    if (!visible) return
    setRefreshKey((k) => k + 1)
    void loadCaps()
    void loadSaved()
  }, [visible, loadCaps, loadSaved])
  useEffect(() => {
    if (messages.length || !visible) return
    api('/api/conversations').then(
      (rows) => setRecent(rows.slice(0, 3)),
      () => setRecent([]),
    )
  }, [messages.length, visible, refreshKey])

  // ------------------------------------------------------------ scrolling
  const scrollToEnd = (behavior = 'smooth') => {
    const el = scrollRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior })
  }
  useEffect(() => {
    // the welcome screen starts at its heading; a conversation follows its newest message
    if (!messages.length) scrollRef.current?.scrollTo({ top: 0 })
    else if (stick.current) scrollToEnd(streaming ? 'auto' : 'smooth')
  }, [messages, busy, streaming])
  const onScroll = () => {
    const el = scrollRef.current
    if (!el) return
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    stick.current = bottom
    if (bottom !== atBottom) setAtBottom(bottom)
  }

  // ------------------------------------------------------------ attachments
  const patchAttachment = (key, patch) =>
    setAttachments((list) => list.map((a) => (a.key === key ? { ...a, ...patch } : a)))
  function processFile(key, file, kind) {
    const step = (s) => patchAttachment(key, { step: s })
    const job =
      kind === 'image'
        ? readImage(file, file.name, step, { detect: settings.detectObjects }).then((image) => ({
            image,
            preview: image.preview,
          }))
        : kind === 'audio' || kind === 'video'
          ? import('../lib/media').then(({ analyseMedia }) =>
              analyseMedia(file, kind, { model: settings.transcriber, language: settings.language, onStep: step }).then(
                (r) => ({ doc: r.doc, preview: r.preview, note: r.note }),
              ),
            )
          : uploadDocument(file, (p) =>
              patchAttachment(key, { progress: p, step: p >= 100 ? 'Reading the file…' : '' }),
            ).then((doc) => ({ doc }))
    job
      .then((r) => patchAttachment(key, { ...r, status: 'ready', progress: null }))
      .catch((e) => patchAttachment(key, { status: 'error', error: e.message, progress: null }))
  }
  function addFiles(files) {
    const room = Math.max(0, MAX_ATTACHMENTS - attachments.length)
    if (files.length > room) toast.err(t('Up to 5 attachments per message.'))
    for (const file of files.slice(0, room)) {
      const key = `${Date.now()}-${Math.random()}`
      const kind = kindOf(file)
      const url = kind === 'audio' || kind === 'video' ? URL.createObjectURL(file) : ''
      setAttachments((list) => [
        ...list,
        { key, kind, name: file.name, size: file.size, file, url, status: 'reading', step: 'Preparing…' },
      ])
      processFile(key, file, kind)
    }
  }
  function retryAttachment(a) {
    patchAttachment(a.key, { status: 'reading', error: '', step: 'Retrying…' })
    processFile(a.key, a.file, a.kind)
  }
  function addPhoto(dataUrl, name = 'camera-photo.jpg') {
    const key = `${Date.now()}-${Math.random()}-photo`
    setAttachments((list) => [...list, { key, kind: 'image', name, status: 'reading', preview: dataUrl }])
    readImage(dataUrl, name, (step) => patchAttachment(key, { step }), { detect: settings.detectObjects })
      .then((image) => patchAttachment(key, { image, status: 'ready' }))
      .catch((e) => patchAttachment(key, { status: 'error', error: e.message }))
  }
  function removeAttachment(a) {
    if (a.url) URL.revokeObjectURL(a.url)
    setAttachments((l) => l.filter((x) => x.key !== a.key))
  }
  function pick(kind = 'any') {
    const el = fileRef.current
    if (!el) return
    el.accept = ACCEPTS[kind] || ACCEPTS.any
    el.click()
  }
  const focusInput = () => setTimeout(() => inputRef.current?.focus(), 0)

  // ------------------------------------------------------------ sending
  async function send(text = input, convId = conversationId, { regenerate = false, edit = false, modeOverride } = {}) {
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
    const useMode = modeOverride !== undefined ? modeOverride : mode
    setAttachments((list) => list.filter((a) => a.status === 'error'))
    setInput('')
    setError('')
    setBusy(true)
    setStreaming('')
    setHadFiles(names.length > 0)
    setTrace({ ...emptyTrace(), phase: 'receive', runId: 'pending' })
    stick.current = true
    setMessages((m) => [
      ...m,
      {
        role: 'user',
        content: names.length ? `${message}\n\n📎 Attached: ${names.join(', ')}` : message,
        media,
        created_at: new Date().toISOString(),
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
          mode: useMode || null,
          style: settings.style !== 'balanced' ? settings.style : null,
          length: settings.length !== 'medium' ? settings.length : null,
          model: settings.model || null,
          use_knowledge: useKnowledge,
          attachments: docs.map((d) => d.id),
          images: images.map(({ name, text, labels, description }) => ({
            name,
            text,
            labels: labels || [],
            description,
          })),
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
      convRef.current = d.conversation_id
      setMessages((m) => [
        ...m,
        {
          id: d.message_id,
          role: 'assistant',
          content: d.response,
          agent: d.agent,
          run_id: final.run_id,
          status: d.status,
          created_at: new Date().toISOString(),
        },
      ])
      if (!convId) {
        // a new conversation: show the title the server gave it
        api(`/api/conversations/${d.conversation_id}`).then(
          (c) => convRef.current === c.id && setTitle(c.title),
          () => {},
        )
      }
      if (settings.speakReplies && !voiceOpen && d.status !== 'cancelled') readAloud(d.message_id, d.response)
      setRefreshKey((k) => k + 1)
      onRunFinished()
      return d.response
    } catch (e) {
      if (e.status === 499 || e.name === 'AbortError') {
        toast.ok(t('Stopped. The partial answer was saved.'))
        const id = convId || convRef.current
        if (id) void openConversation(id, { keepTrace: true, quiet: true })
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
  const voiceAsk = useCallback((text) => sendRef.current(text, convRef.current), [])
  const stop = () => abortRef.current?.abort()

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

  // ------------------------------------------------------------ conversations
  async function openConversation(id, { keepTrace = false, quiet = false } = {}) {
    if (!quiet) setLoadingConv(true)
    try {
      const d = await api(`/api/conversations/${id}`)
      setConversationId(id)
      convRef.current = id
      setTitle(d.title)
      setShared(Boolean(d.shared))
      setMessages(d.messages)
      if (!keepTrace) setTrace(emptyTrace())
      setError('')
      setDrawer(false)
      stick.current = true
      setTimeout(() => scrollToEnd('auto'), 0)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoadingConv(false)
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
    if (!draftToFill?.text) return
    setInput(draftToFill.text)
    if (draftToFill.mode !== undefined) setMode(draftToFill.mode)
    if (draftToFill.useKnowledge !== undefined) setUseKnowledge(draftToFill.useKnowledge)
  }, [draftToFill])

  // a message handed over from the home page: fresh chat, its files attached, then sent once they are ready
  const handoffSend = useRef(false)
  const [handoffTick, setHandoffTick] = useState(0)
  useEffect(() => chatHandoff.subscribe(() => setHandoffTick((n) => n + 1)), [])
  useEffect(() => {
    if (!visible || busy || !chatHandoff.peek()) return
    const item = chatHandoff.take()
    newChat()
    setAttachments([])
    if (item.mode !== undefined) setMode(item.mode)
    if (item.model !== undefined) setSettings({ model: item.model })
    setInput(item.text || '')
    if (item.files.length) addFiles(item.files)
    item.photos.forEach((p) => addPhoto(p.dataUrl, p.name))
    if (!item.send) return
    if (item.files.length || item.photos.length) handoffSend.current = true
    else void send(item.text || '', null, { modeOverride: item.mode })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, handoffTick])
  useEffect(() => {
    if (!handoffSend.current || busy || !attachments.length) return
    if (attachments.some((a) => a.status === 'error')) {
      handoffSend.current = false
      toast.err(t('An attachment could not be read. Remove it or retry, then press Send.'))
    } else if (attachments.every((a) => a.status === 'ready')) {
      handoffSend.current = false
      void send(input, null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attachments, busy])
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
    convRef.current = null
    setTitle('')
    setShared(false)
    setTrace(emptyTrace())
    setError('')
    setMode(settings.mode)
    setDrawer(false)
    focusInput()
  }
  async function rename(next) {
    try {
      const r = await api(`/api/conversations/${conversationId}`, { method: 'PATCH', json: { title: next } })
      setTitle(r.title)
      setRefreshKey((k) => k + 1)
      toast.ok('Renamed')
    } catch (e) {
      toast.err(e)
    }
  }
  async function clearConversation() {
    const ok = await confirm({
      title: 'Clear this conversation?',
      body: `“${title || 'This conversation'}” and all its messages will be permanently deleted.`,
      confirmLabel: 'Delete conversation',
      danger: true,
      icon: Trash2,
    })
    if (!ok) return
    try {
      await api(`/api/conversations/${conversationId}`, { method: 'DELETE' })
      toast.ok('Conversation deleted')
      newChat()
      setRefreshKey((k) => k + 1)
    } catch (e) {
      toast.err(e)
    }
  }
  async function exportAs(format) {
    if (format === 'pdf') {
      // the browser's print dialog offers "Save as PDF"; print CSS shows only the conversation
      document.body.classList.add('print-chat')
      window.addEventListener('afterprint', () => document.body.classList.remove('print-chat'), { once: true })
      window.print()
      return
    }
    try {
      await download(`/api/conversations/${conversationId}/export?format=${format}`, `${safeName(title)}.${format}`)
    } catch (e) {
      toast.err(e)
    }
  }
  async function toggleSave(m) {
    const existing = saved[m.id]
    try {
      if (existing) {
        await api(`/api/chat/saved/${existing}`, { method: 'DELETE' })
        setSaved((s) => {
          const next = { ...s }
          delete next[m.id]
          return next
        })
        toast.ok('Removed from saved responses')
      } else {
        const r = await api('/api/chat/saved', { method: 'POST', json: { message_id: m.id } })
        setSaved((s) => ({ ...s, [m.id]: r.id }))
        toast.ok('Saved — find it under Saved responses')
      }
      setSavedKey((k) => k + 1)
    } catch (e) {
      toast.err(e)
    }
  }
  const setFeedback = useCallback(
    (id, feedback) => setMessages((list) => list.map((m) => (m.id === id ? { ...m, feedback } : m))),
    [],
  )
  function toggleSidebar() {
    if (narrow) setDrawer((d) => !d)
    else setSettings({ sidebar: !settings.sidebar })
  }

  // ------------------------------------------------------------ welcome cards, tools, quick actions
  function start(item) {
    setInput(lang === 'hi' && item.hi ? item.hi : item.prompt)
    if (item.mode) setMode(item.mode)
    if (item.pick) pick(item.pick)
    focusInput()
  }
  function onTool(tool, action) {
    if (action === 'voice') return setVoiceOpen(true)
    if (action === 'record') return setRecorderOpen(true)
    if (action === 'slides') return setPresOpen(true)
    if (action === 'quiz' || action === 'flashcards') return setStudy(action)
    if (tool.mode) {
      setMode(tool.mode)
      toast.ok(`${tool.label} is on for your next messages.`)
    }
    if (action === 'pick') pick(tool.pick)
    focusInput()
  }
  function quick(text, m) {
    // one-off: the action's mode applies to this message only; anything already typed is kept as extra context
    const typed = input.trim()
    void send(typed ? `${text}\n\n${typed}` : text, conversationId, { modeOverride: m || mode })
  }
  function toggleMic() {
    if (speech.listening) speech.stop()
    else {
      baseInput.current = input
      speech.start()
    }
  }

  // ------------------------------------------------------------ keyboard shortcuts (only while this page is shown)
  const keyState = useRef({})
  keyState.current = { busy, messages, newChat, toggleSidebar }
  useEffect(() => {
    if (!visible) return undefined
    const onKey = (e) => {
      if (modalOpen()) return
      const s = keyState.current
      const mod = e.ctrlKey || e.metaKey
      if (e.key === 'Escape' && s.busy) {
        e.preventDefault()
        abortRef.current?.abort()
      } else if (mod && e.shiftKey && e.code === 'KeyO') {
        e.preventDefault()
        s.newChat()
      } else if (mod && e.shiftKey && e.code === 'KeyS') {
        e.preventDefault()
        s.toggleSidebar()
      } else if (mod && e.shiftKey && e.code === 'KeyL') {
        e.preventDefault()
        inputRef.current?.focus()
      } else if (mod && e.shiftKey && e.code === 'Semicolon') {
        e.preventDefault()
        const last = [...s.messages].reverse().find((m) => m.role === 'assistant')
        if (last)
          navigator.clipboard?.writeText(last.content).then(
            () => toast.ok('Last answer copied'),
            () => toast.err('Copy failed: the browser blocked clipboard access.'),
          )
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [visible])

  // ------------------------------------------------------------ render
  const last = messages[messages.length - 1]
  const lastUser = messages.findLastIndex((m) => m.role === 'user')
  const awaitingAnswers = !busy && last?.role === 'assistant' && last.status === 'needs_clarification'
  const name = (user?.name || '').split(' ')[0]
  const initial = (user?.name || user?.email || 'Y')[0].toUpperCase()
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files')
  const agentById = useMemo(() => Object.fromEntries(agents.map((a) => [a.id, a])), [agents])
  const accent = CHAT_ACCENTS.find(([id]) => id === settings.accent) || CHAT_ACCENTS[0]
  const sidebarShown = narrow ? drawer : settings.sidebar
  const label = activityLabel({ trace, streaming, hadFiles, t })
  const openSettings = (tab = 'appearance') => {
    setSettingsTab(tab)
    setDialog('settings')
  }

  return (
    <div
      className={`ac ${sidebarShown ? 'with-side' : ''} ${settings.trace && !narrow ? 'with-trace' : ''}`}
      data-size={settings.fontSize}
      data-density={settings.density}
      style={{
        '--ac-accent': accent[2],
        '--ac-accent-2': accent[3],
        '--accent-rgb': rgbOf(accent[2]),
        '--accent-2-rgb': rgbOf(accent[3]),
      }}
    >
      <input
        ref={fileRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files || [])]
          e.target.value = ''
          if (files.length) addFiles(files)
        }}
      />
      {confirmDialog}
      <VoiceMode open={voiceOpen} onClose={() => setVoiceOpen(false)} ask={voiceAsk} busy={busy} stop={stop} />
      <CameraCapture open={cameraOpen} onClose={() => setCameraOpen(false)} onPhoto={addPhoto} />
      <AudioRecorder open={recorderOpen} onClose={() => setRecorderOpen(false)} onRecorded={(f) => addFiles([f])} />
      {dialog === 'settings' && (
        <ChatSettings
          onClose={() => setDialog(null)}
          initialTab={settingsTab}
          caps={caps}
          go={go}
          confirm={confirm}
          onHistoryCleared={() => {
            newChat()
            setRefreshKey((k) => k + 1)
          }}
          onSavedCleared={() => {
            setSaved({})
            setSavedKey((k) => k + 1)
          }}
        />
      )}
      {dialog === 'share' && conversationId && (
        <ShareDialog
          conversationId={conversationId}
          title={title}
          onClose={() => setDialog(null)}
          onChanged={(on) => {
            setShared(on)
            setRefreshKey((k) => k + 1)
          }}
        />
      )}
      {dialog === 'usage' && <UsageDialog onClose={() => setDialog(null)} go={go} />}
      {dialog === 'shortcuts' && <ShortcutsDialog onClose={() => setDialog(null)} />}
      {study && (
        <StudyPanel
          kind={study}
          onClose={() => setStudy(null)}
          docs={attachments.filter((a) => a.doc).map((a) => a.doc)}
          initialTopic={input.trim()}
        />
      )}
      {presOpen && <PresentationMaker onClose={() => setPresOpen(false)} />}
      {zoom && <ImageViewer {...zoom} onClose={() => setZoom(null)} />}

      {narrow && drawer && <div className="ac-scrim" onClick={() => setDrawer(false)} aria-hidden="true" />}
      <aside className={`ac-side-wrap ${sidebarShown ? 'open' : ''}`} aria-hidden={!sidebarShown || undefined}>
        <ChatSidebar
          conversationId={conversationId}
          onOpen={(id) => void openConversation(id)}
          onNew={newChat}
          onDeleted={(id) => id === conversationId && newChat()}
          onChanged={(c) => {
            if (c.id === conversationId) setTitle(c.title)
          }}
          busy={busy}
          refreshKey={refreshKey}
          savedKey={savedKey}
          onClose={narrow ? () => setDrawer(false) : null}
          onCollapse={() => setSettings({ sidebar: false })}
          user={user}
          go={go}
          onSettings={openSettings}
          onUsage={() => setDialog('usage')}
          onShortcuts={() => setDialog('shortcuts')}
          confirm={confirm}
        />
      </aside>

      <section
        className="ac-main"
        aria-label="Conversation"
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
        {dragging && <DropOverlay />}
        <ChatHeader
          title={title}
          conversationId={conversationId}
          onRename={(next) => void rename(next)}
          showSidebarToggle={!sidebarShown}
          onToggleSidebar={toggleSidebar}
          caps={caps}
          model={settings.model}
          setModel={(m) => setSettings({ model: m })}
          onNew={newChat}
          onShare={() => setDialog('share')}
          shared={shared}
          onExport={(f) => void exportAs(f)}
          busy={busy}
          hasMessages={messages.length > 0}
          trace={settings.trace}
          onToggleTrace={() => setSettings({ trace: !settings.trace })}
          onSettings={() => openSettings()}
          onShortcuts={() => setDialog('shortcuts')}
          onClear={() => void clearConversation()}
        />

        <div className="ac-scroll" ref={scrollRef} onScroll={onScroll}>
          <div className="ac-thread">
            {loadingConv ? (
              <div className="ac-loading" role="status" aria-label="Loading conversation">
                {[0, 1, 2].map((i) => (
                  <div key={i} className={`ac-skel-msg ${i % 2 ? '' : 'right'}`}>
                    <i />
                    <i />
                    <i />
                  </div>
                ))}
              </div>
            ) : messages.length === 0 && !busy ? (
              <WelcomeScreen
                name={name}
                onStart={start}
                recent={recent}
                onOpenConversation={(id) => void openConversation(id)}
                showSuggestions={settings.showSuggestions}
              />
            ) : (
              messages.map((m, i) =>
                m.role === 'user' ? (
                  <UserMessage
                    key={m.id || i}
                    m={m}
                    canEdit={i === lastUser && !busy}
                    onEdit={(text) => editLast(i, text)}
                    onZoom={setZoom}
                    initial={initial}
                  />
                ) : (
                  <AIMessage
                    key={m.id || i}
                    m={m}
                    agent={agentById[m.agent]}
                    isLast={i === messages.length - 1}
                    busy={busy}
                    reading={reading === (m.id || i)}
                    onRead={() => readAloud(m.id || i, m.content)}
                    onStopReading={stopReading}
                    onRegenerate={() => regenerate(i)}
                    onRewrite={(kind, language) => rewrite(i, kind, language)}
                    onContinue={() => void send(CONTINUE)}
                    onFeedback={setFeedback}
                    onSave={(msg) => void toggleSave(msg)}
                    saved={Boolean(m.id && saved[m.id])}
                    ttsSupported={speech.ttsSupported}
                    title={title}
                  />
                ),
              )
            )}
            {busy && streaming && <StreamingMessage text={streaming} />}
            {busy && !streaming && <ThinkingIndicator label={label} />}
            {error && (
              <div className="ac-alert" role="alert">
                <span>{error}</span>
                {lastUser >= 0 && !busy && (
                  <button
                    className="ac-btn ghost sm"
                    onClick={() => {
                      const q = messages[lastUser].content
                      setMessages((m) => m.slice(0, lastUser))
                      void send(q, conversationId)
                    }}
                  >
                    <RotateCcw size={14} /> Retry
                  </button>
                )}
                <button className="ac-icon-btn sm" aria-label={t('Dismiss')} onClick={() => setError('')}>
                  <X size={15} />
                </button>
              </div>
            )}
          </div>
        </div>
        {!atBottom && messages.length > 0 && (
          <button
            className="ac-jump"
            aria-label="Jump to the latest message"
            onClick={() => {
              stick.current = true
              scrollToEnd()
            }}
          >
            <ArrowDown size={16} />
          </button>
        )}

        <ChatComposer
          inputRef={inputRef}
          input={input}
          setInput={setInput}
          attachments={attachments}
          onPick={pick}
          onFiles={addFiles}
          onRemove={removeAttachment}
          onRetry={retryAttachment}
          onZoom={setZoom}
          mode={mode}
          setMode={setMode}
          caps={caps}
          onTool={onTool}
          onCamera={() => setCameraOpen(true)}
          onRecord={() => setRecorderOpen(true)}
          speech={speech}
          onMic={toggleMic}
          onVoice={() => setVoiceOpen(true)}
          busy={busy}
          onSend={() => void send()}
          onStop={stop}
          onQuick={quick}
          enterToSend={settings.enterToSend}
          awaitingAnswers={awaitingAnswers}
          useKnowledge={useKnowledge}
          setUseKnowledge={setUseKnowledge}
          agentName={agent !== 'auto' ? agentById[agent]?.name || agent : ''}
          onClearAgent={() => setAgent('auto')}
          speakReplies={settings.speakReplies}
          setSpeakReplies={(v) => {
            if (!v) stopReading()
            setSettings({ speakReplies: v })
          }}
        />
      </section>

      {settings.trace && !narrow && (
        <aside className="ac-trace" aria-label="Live agent trace">
          <div className="ac-trace-head">
            <ListTree size={15} aria-hidden="true" /> Live agent trace
            <span className="ac-muted ac-small">{modeById(mode).label} mode</span>
            <button
              className="ac-icon-btn sm"
              aria-label="Hide the trace"
              onClick={() => setSettings({ trace: false })}
            >
              <X size={15} />
            </button>
          </div>
          <TracePanel trace={trace} onOpenApprovals={onOpenApprovals} />
        </aside>
      )}
    </div>
  )
}

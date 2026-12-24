// Advanced AI input: expandable text, voice input, uploads (image, PDF, documents, video, audio), camera, screen
// capture, drag-and-drop, clipboard paste, previews, model / agent / mode selection and suggestions. Sending hands
// the message to AI Chat, which reads the files with its normal pipeline and streams the answer there (editing,
// regenerate, copy, read-aloud, stop, markdown, code, tables, charts and history all live in AI Chat).
import {
  Bot,
  Camera,
  FileAudio,
  FileText,
  FileVideo,
  History,
  ImagePlus,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorUp,
  Paperclip,
  Plus,
  Send,
  Sparkles,
  Upload,
  X,
} from 'lucide-react'
import { forwardRef, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { CameraCapture } from '../../components/chat/CameraCapture'
import { chatHandoff } from '../../lib/chatHandoff'
import { modeById } from '../../lib/chatModes'
import { getChatSettings, setChatSettings } from '../../lib/chatSettings'
import { ACCEPTS } from '../../lib/chatTools'
import { toast } from '../../lib/toast'
import { useSpeech } from '../../lib/useSpeech'
import { SUGGESTIONS } from './homeData'
import { Modal, bytes } from './kit'

const MAX_FILES = 5
const UPLOADS = [
  ['image', 'Image', ImagePlus, ACCEPTS.image, 'JPG, PNG, WebP, GIF'],
  ['pdf', 'PDF', FileText, '.pdf,application/pdf', 'Up to 20 MB'],
  ['file', 'Document', FileText, ACCEPTS.file, 'Word, Excel, PowerPoint, CSV, text'],
  ['video', 'Video', FileVideo, ACCEPTS.video, 'Transcribed on your device'],
  ['audio', 'Audio', FileAudio, ACCEPTS.audio, 'Transcribed on your device'],
]
const ACCEPT_ALL = [ACCEPTS.any, ACCEPTS.image, ACCEPTS.video, ACCEPTS.audio].join(',')

export const HomeComposer = forwardRef(function HomeComposer({ go, caps, agents, agent, setAgent }, ref) {
  const [text, setText] = useState('')
  const [files, setFiles] = useState([]) // { key, file, url }
  const [photos, setPhotos] = useState([]) // { key, dataUrl, name }
  const [mode, setMode] = useState(undefined)
  const [model, setModelState] = useState(() => getChatSettings().model || '')
  const [expanded, setExpanded] = useState(false)
  const [drag, setDrag] = useState(false)
  const [upload, setUpload] = useState(null) // null | 'all' | kind
  const [camera, setCamera] = useState(false)
  const [picker, setPicker] = useState(false)
  const area = useRef(null)
  const input = useRef(null)
  const base = useRef('')
  const speech = useSpeech((t, final) => {
    setText((base.current ? `${base.current} ` : '') + t)
    if (final) base.current = ''
  })

  const count = files.length + photos.length
  const addFiles = (list) => {
    const room = MAX_FILES - count
    const arr = [...list]
    if (arr.length > room) toast.err(`Up to ${MAX_FILES} attachments per message.`)
    const next = arr.slice(0, Math.max(0, room)).map((file) => ({
      key: `${Date.now()}-${Math.random()}`,
      file,
      url: file.type.startsWith('image/') ? URL.createObjectURL(file) : '',
    }))
    if (next.length) setFiles((f) => [...f, ...next])
  }
  const remove = (key) => {
    setFiles((f) => {
      const hit = f.find((x) => x.key === key)
      if (hit?.url) URL.revokeObjectURL(hit.url)
      return f.filter((x) => x.key !== key)
    })
    setPhotos((p) => p.filter((x) => x.key !== key))
  }
  const addPhoto = (dataUrl, name) => {
    if (count >= MAX_FILES) return toast.err(`Up to ${MAX_FILES} attachments per message.`)
    setPhotos((p) => [...p, { key: `${Date.now()}-photo`, dataUrl, name }])
  }

  const captureScreen = async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) return toast.err('Screen capture is not supported in this browser.')
    let stream
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
      const video = document.createElement('video')
      video.srcObject = stream
      video.muted = true
      await video.play()
      await new Promise((r) => setTimeout(r, 250))
      const canvas = document.createElement('canvas')
      const scale = Math.min(1, 1920 / video.videoWidth)
      canvas.width = Math.round(video.videoWidth * scale)
      canvas.height = Math.round(video.videoHeight * scale)
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height)
      addPhoto(canvas.toDataURL('image/jpeg', 0.88), 'screen-capture.jpg')
      toast.ok('Screen captured. It is attached and will be read when you send.')
    } catch (e) {
      if (e?.name !== 'NotAllowedError' && e?.name !== 'AbortError') toast.err(e)
    } finally {
      stream?.getTracks().forEach((t) => t.stop())
    }
  }

  const send = (e) => {
    e?.preventDefault()
    if (!text.trim() && !count) return
    if (speech.listening) speech.stop()
    chatHandoff.put({
      text: text.trim(),
      files: files.map((f) => f.file),
      photos: photos.map(({ dataUrl, name }) => ({ dataUrl, name })),
      mode,
      model,
      send: true,
    })
    files.forEach((f) => f.url && URL.revokeObjectURL(f.url))
    setText('')
    setFiles([])
    setPhotos([])
    setMode(undefined)
    go('workspace')
  }

  const pickModel = (m) => {
    setModelState(m)
    setChatSettings({ model: m })
  }

  useImperativeHandle(ref, () => ({
    focus: () => area.current?.focus(),
    openUpload: (kind) => setUpload(kind || 'all'),
    draft: (draft, nextMode) => {
      setText(draft)
      setMode(nextMode)
      requestAnimationFrame(() => {
        area.current?.focus()
        area.current?.setSelectionRange(draft.length, draft.length)
      })
    },
  }))

  const models = caps?.model?.models || []
  const modelOk = caps?.model?.available
  const agentName = useMemo(
    () => (agent === 'auto' ? 'Auto' : agents.find((a) => a.id === agent)?.name || agent),
    [agent, agents],
  )
  const openPicker = (kind) => {
    const spec = UPLOADS.find(([k]) => k === kind)
    input.current.accept = spec ? spec[3] : ACCEPT_ALL
    input.current.click()
  }

  return (
    <section id="jh-chat" className="jh-composer-wrap" aria-label="Ask JARVIS">
      <form
        className={`jh-composer ${expanded ? 'expanded' : ''} ${drag ? 'drag' : ''}`}
        onSubmit={send}
        onDragOver={(e) => {
          if ([...e.dataTransfer.types].includes('Files')) {
            e.preventDefault()
            setDrag(true)
          }
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setDrag(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDrag(false)
          addFiles(e.dataTransfer.files)
        }}
      >
        {drag && (
          <div className="jh-drop" aria-hidden="true">
            <Upload size={22} /> Drop files to attach
          </div>
        )}
        {(count > 0 || mode !== undefined) && (
          <div className="jh-attach-row">
            {mode !== undefined && (
              <span className="jh-chip mode">
                <Sparkles size={13} aria-hidden="true" /> {modeById(mode).label}
                <button type="button" onClick={() => setMode(undefined)} aria-label="Clear the answer mode">
                  <X size={12} />
                </button>
              </span>
            )}
            {files.map((f) => (
              <span key={f.key} className="jh-file">
                {f.url ? <img src={f.url} alt="" /> : <Paperclip size={16} aria-hidden="true" />}
                <span>
                  <b>{f.file.name}</b>
                  <small>{bytes(f.file.size)}</small>
                </span>
                <button type="button" onClick={() => remove(f.key)} aria-label={`Remove ${f.file.name}`}>
                  <X size={13} />
                </button>
              </span>
            ))}
            {photos.map((p) => (
              <span key={p.key} className="jh-file">
                <img src={p.dataUrl} alt="" />
                <span>
                  <b>{p.name}</b>
                  <small>Captured</small>
                </span>
                <button type="button" onClick={() => remove(p.key)} aria-label={`Remove ${p.name}`}>
                  <X size={13} />
                </button>
              </span>
            ))}
          </div>
        )}
        <textarea
          ref={area}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) send(e)
          }}
          onPaste={(e) => {
            const pasted = [...(e.clipboardData?.files || [])]
            if (pasted.length) {
              e.preventDefault()
              addFiles(pasted)
            }
          }}
          placeholder="Tell Autopilot what to do, or drop files here…"
          aria-label="Message Autopilot"
          rows={expanded ? 8 : 2}
          maxLength={20000}
        />
        <div className="jh-composer-bar">
          <div className="jh-row">
            <button
              type="button"
              className="jh-icon-btn"
              onClick={() => setUpload('all')}
              aria-label="Attach files"
              data-tip="Attach files"
            >
              <Plus size={18} />
            </button>
            <button
              type="button"
              className="jh-icon-btn"
              onClick={() => setCamera(true)}
              aria-label="Take a photo with the camera"
              data-tip="Camera"
            >
              <Camera size={17} />
            </button>
            <button
              type="button"
              className="jh-icon-btn"
              onClick={captureScreen}
              aria-label="Capture your screen (asks permission)"
              data-tip="Screen capture"
            >
              <MonitorUp size={17} />
            </button>
            <button
              type="button"
              className={`jh-icon-btn ${speech.listening ? 'live' : ''}`}
              onClick={() => {
                if (speech.listening) return speech.stop()
                if (!speech.sttSupported) return toast.err('Voice input is not supported in this browser.')
                base.current = text
                speech.start()
              }}
              aria-pressed={speech.listening}
              aria-label={speech.listening ? 'Stop voice input' : 'Voice input'}
              data-tip={speech.listening ? 'Stop dictation' : 'Dictate'}
            >
              {speech.listening ? <MicOff size={17} /> : <Mic size={17} />}
            </button>
            <button
              type="button"
              className="jh-chip"
              onClick={() => setPicker(true)}
              aria-label={`Agent: ${agentName}`}
            >
              <Bot size={14} aria-hidden="true" /> {agentName}
            </button>
            <label className="jh-model" data-tip={modelOk ? 'Model for this chat' : caps?.model?.note || ''}>
              <span className="sr-only">AI model</span>
              <select
                value={model}
                onChange={(e) => pickModel(e.target.value)}
                disabled={!modelOk || !models.length}
                aria-label="AI model"
              >
                <option value="">
                  {modelOk
                    ? `Default${caps?.model?.default ? ` · ${caps.model.default}` : ''}`
                    : 'No model (demo mode)'}
                </option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="jh-row">
            <button
              type="button"
              className="jh-icon-btn"
              onClick={() => setExpanded((v) => !v)}
              aria-label={expanded ? 'Shrink the input' : 'Expand the input'}
              data-tip={expanded ? 'Shrink' : 'Expand'}
            >
              {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
            <button className="jh-btn primary" disabled={!text.trim() && !count} aria-label="Send to AI Chat">
              <Send size={16} aria-hidden="true" /> Send
            </button>
          </div>
        </div>
      </form>
      <div className="jh-suggest" role="list" aria-label="Suggestions">
        {SUGGESTIONS.map((s) => (
          <button
            key={s.label}
            role="listitem"
            className="jh-chip"
            style={s.color ? { '--c': s.color } : undefined}
            onClick={() => {
              setText(s.text)
              setMode(s.mode)
              area.current?.focus()
            }}
          >
            {s.icon && <s.icon size={14} aria-hidden="true" className="jh-chip-ico" />}
            {s.label}
          </button>
        ))}
        <span className="jh-suggest-links">
          <button
            className="jh-link"
            onClick={() => {
              chatHandoff.put({ text: '', send: false })
              go('workspace')
            }}
          >
            <Plus size={13} aria-hidden="true" /> New conversation
          </button>
          <button className="jh-link" onClick={() => go('workspace')}>
            <History size={13} aria-hidden="true" /> Conversation history
          </button>
        </span>
      </div>
      {!modelOk && caps && (
        <p className="jh-note">
          No AI model is connected, so these are placeholder answers. Open AI Models and paste a free Gemini key to get
          real ones.
        </p>
      )}
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          addFiles(e.target.files)
          e.target.value = ''
          setUpload(null)
        }}
      />
      {upload && (
        <Modal title="Upload files" icon={Upload} onClose={() => setUpload(null)}>
          <div className="jh-upload-grid">
            {UPLOADS.map(([kind, label, Icon, , hint]) => (
              <button
                key={kind}
                className={`jh-upload ${upload === kind ? 'on' : ''}`}
                onClick={() => openPicker(kind)}
              >
                <Icon size={22} aria-hidden="true" />
                <b>{label}</b>
                <small>{hint}</small>
              </button>
            ))}
          </div>
          <div
            className="jh-dropzone"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              addFiles(e.dataTransfer.files)
              setUpload(null)
            }}
          >
            <Upload size={20} aria-hidden="true" />
            <span>Drag files here, paste with Ctrl+V in the input, or</span>
            <button className="jh-btn sm" onClick={() => openPicker('all')}>
              Browse all files
            </button>
          </div>
          <p className="jh-muted small">
            Up to {MAX_FILES} files per message. Documents up to 20 MB are read on the server; audio and video up to 300
            MB are transcribed on your device. {count}/{MAX_FILES} attached.
          </p>
        </Modal>
      )}
      {picker && (
        <Modal title="Choose an agent" icon={Bot} onClose={() => setPicker(false)}>
          <div className="jh-agent-pick">
            {[{ id: 'auto', name: 'Auto', description: 'The orchestrator picks the best specialists' }, ...agents].map(
              (a) => (
                <button
                  key={a.id}
                  className={agent === a.id ? 'on' : ''}
                  aria-pressed={agent === a.id}
                  onClick={() => {
                    setAgent(a.id)
                    setPicker(false)
                    toast.ok(`AI Chat will use ${a.name}`)
                  }}
                >
                  <b>{a.name}</b>
                  <small>{a.description}</small>
                </button>
              ),
            )}
          </div>
        </Modal>
      )}
      <CameraCapture
        open={camera}
        onClose={() => setCamera(false)}
        onPhoto={(shot) => {
          addPhoto(shot, 'camera-photo.jpg')
          setCamera(false)
        }}
      />
    </section>
  )
})

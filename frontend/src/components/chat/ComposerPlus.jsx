import {
  BookOpenCheck,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Database,
  Layers,
  Mic,
  Paperclip,
  Plus,
  Settings,
  Sparkles,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { ACCEPT, MODES } from '../../lib/chatTools'

/**
 * The composer's "+" menu: attach files and images, take a photo, pick an answer mode, choose data sources and open
 * the study tools. Every item calls a real handler from the chat.
 */
export function ComposerPlus({
  onFiles,
  onCamera,
  mode,
  setMode,
  useKnowledge,
  setUseKnowledge,
  onStudy,
  goKnowledge,
  onRecord,
  onSettings,
}) {
  const [open, setOpen] = useState(false)
  const [panel, setPanel] = useState('main') // main | modes | sources | study
  const wrap = useRef(null)
  const fileRef = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const close = (e) => {
      if (e.type === 'keydown' ? e.key === 'Escape' : !wrap.current?.contains(e.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])
  useEffect(() => {
    if (!open) setPanel('main')
  }, [open])
  const camera = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia)
  const current = MODES.find((m) => m.id === (mode || ''))

  const back = (
    <button className="cp-back" onClick={() => setPanel('main')}>
      <ChevronLeft size={15} /> Back
    </button>
  )
  return (
    <div className="cp" ref={wrap}>
      <input
        ref={fileRef}
        type="file"
        multiple
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          const files = [...(e.target.files || [])]
          e.target.value = ''
          if (files.length) onFiles(files)
        }}
      />
      <button
        className={`cp-btn ${open ? 'on' : ''}`}
        aria-label="Add files, photos, modes and tools"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Plus size={18} />
      </button>
      {open && (
        <div className="cp-pop" role="menu">
          {panel === 'main' && (
            <>
              <button
                role="menuitem"
                onClick={() => {
                  setOpen(false)
                  fileRef.current?.click()
                }}
              >
                <Paperclip size={17} /> Upload files and images
                <small>Documents, images, audio and video</small>
              </button>
              <button
                role="menuitem"
                disabled={!camera}
                title={camera ? '' : 'This browser cannot open the camera'}
                onClick={() => {
                  setOpen(false)
                  onCamera()
                }}
              >
                <Camera size={17} /> Take a photo
                <small>Read a document, a screen or a whiteboard</small>
              </button>
              <button
                role="menuitem"
                disabled={typeof window === 'undefined' || !window.MediaRecorder}
                onClick={() => {
                  setOpen(false)
                  onRecord()
                }}
              >
                <Mic size={17} /> Record audio
                <small>Voice note or meeting, transcribed on your device</small>
              </button>
              <div className="cp-sep" />
              <button role="menuitem" onClick={() => setPanel('modes')}>
                <Sparkles size={17} /> Answer mode
                <small>{current?.label || 'Auto'}</small>
                <ChevronRight size={15} className="cp-chev" />
              </button>
              <button role="menuitem" onClick={() => setPanel('study')}>
                <BookOpenCheck size={17} /> Study tools
                <small>Quiz and flashcards</small>
                <ChevronRight size={15} className="cp-chev" />
              </button>
              <div className="cp-sep" />
              <button role="menuitem" onClick={() => setPanel('sources')}>
                <Database size={17} /> Data sources
                <small>{useKnowledge ? 'Your knowledge base is on' : 'Knowledge base off'}</small>
                <ChevronRight size={15} className="cp-chev" />
              </button>
              <button
                role="menuitem"
                onClick={() => {
                  setOpen(false)
                  onSettings()
                }}
              >
                <Settings size={17} /> Chat settings
                <small>Model, style, language, voice</small>
              </button>
            </>
          )}
          {panel === 'modes' && (
            <>
              {back}
              {MODES.map((m) => (
                <button
                  key={m.id || 'auto'}
                  role="menuitemradio"
                  aria-checked={(mode || '') === m.id}
                  className={(mode || '') === m.id ? 'on' : ''}
                  onClick={() => {
                    setMode(m.id)
                    setOpen(false)
                  }}
                >
                  <Layers size={16} /> {m.label}
                  <small>{m.hint}</small>
                  {(mode || '') === m.id && <Check size={15} className="cp-chev" />}
                </button>
              ))}
            </>
          )}
          {panel === 'study' && (
            <>
              {back}
              {[
                ['quiz', 'Quiz', 'Multiple choice with a score'],
                ['flashcards', 'Flashcards', 'Flip cards, mark what you know'],
              ].map(([kind, label, hint]) => (
                <button
                  key={kind}
                  role="menuitem"
                  onClick={() => {
                    setOpen(false)
                    onStudy(kind)
                  }}
                >
                  <BookOpenCheck size={16} /> {label}
                  <small>{hint}</small>
                </button>
              ))}
            </>
          )}
          {panel === 'sources' && (
            <>
              {back}
              <button
                role="menuitemcheckbox"
                aria-checked={useKnowledge}
                className={useKnowledge ? 'on' : ''}
                onClick={() => setUseKnowledge(!useKnowledge)}
              >
                <Database size={16} /> Use my knowledge base
                <small>Answers cite your uploaded documents</small>
                {useKnowledge && <Check size={15} className="cp-chev" />}
              </button>
              <button
                role="menuitem"
                onClick={() => {
                  setOpen(false)
                  goKnowledge()
                }}
              >
                <Layers size={16} /> Manage documents
                <small>Open the knowledge base</small>
              </button>
              <p className="cp-note">Web search is used when the question needs current facts, or in Research mode.</p>
            </>
          )}
        </div>
      )}
    </div>
  )
}

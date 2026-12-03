import { Camera, FileText, Film, Image, Mic, Music, Plus } from 'lucide-react'
import { useRef, useState } from 'react'
import { useDismiss } from './ChatModal'

const can = {
  camera: () => typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia),
  record: () => typeof window !== 'undefined' && Boolean(window.MediaRecorder),
}

/**
 * The composer's "+" button: upload a file, image, audio or video, take a photo or record audio. A popover on
 * desktop, a bottom sheet on phones (CSS). Items the browser cannot do are disabled with the reason.
 */
export function AttachmentMenu({ onPick, onCamera, onRecord, disabled }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useDismiss(open, setOpen, ref)
  const items = [
    ['file', FileText, 'Upload file', 'PDF, Word, Excel, PowerPoint, CSV, text', () => onPick('file')],
    ['image', Image, 'Upload image', 'Photos and screenshots — text, objects, scene', () => onPick('image')],
    ['audio', Music, 'Upload audio', 'Transcribed on your device', () => onPick('audio')],
    ['video', Film, 'Upload video', 'Frames read and audio transcribed', () => onPick('video')],
    [
      'camera',
      Camera,
      'Take a photo',
      can.camera() ? 'Use your camera' : 'This browser cannot open the camera',
      onCamera,
      !can.camera(),
    ],
    [
      'record',
      Mic,
      'Record audio',
      can.record() ? 'Voice note or meeting' : 'Recording is not supported here',
      onRecord,
      !can.record(),
    ],
  ]
  return (
    <div className="ac-menu-wrap" ref={ref}>
      <button
        className={`ac-tool-btn ac-plus ${open ? 'on' : ''}`}
        aria-label="Add attachments"
        data-tip="Attach files, photos, audio, video"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
      >
        <Plus size={19} />
      </button>
      {open && (
        <>
          <div className="ac-sheet-scrim" aria-hidden="true" onClick={() => setOpen(false)} />
          <div className="ac-pop ac-attach-pop" role="menu" aria-label="Add attachments">
            <div className="ac-sheet-grip" aria-hidden="true" />
            <div className="ac-pop-label">Add to your message</div>
            <div className="ac-attach-grid">
              {items.map(([id, Icon, label, hint, fn, off]) => (
                <button
                  key={id}
                  role="menuitem"
                  className={`ac-attach-item k-${id}`}
                  disabled={off}
                  onClick={() => {
                    setOpen(false)
                    fn()
                  }}
                >
                  <span className="ac-attach-ico" aria-hidden="true">
                    <Icon size={18} />
                  </span>
                  <b>{label}</b>
                  <small>{hint}</small>
                </button>
              ))}
            </div>
            <p className="ac-pop-note">You can also drag files here or paste images. Up to 5 per message.</p>
          </div>
        </>
      )}
    </div>
  )
}

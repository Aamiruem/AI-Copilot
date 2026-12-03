import { CircleAlert, FileSpreadsheet, FileText, Film, Music, Play, RotateCcw, X } from 'lucide-react'
import { useState } from 'react'
import { fileSize } from '../../lib/chatHistory'

const ICON = { audio: Music, video: Film, data: FileSpreadsheet, doc: FileText }

/**
 * One attachment above the composer: thumbnail or type icon, name and size, the real processing step (upload %,
 * OCR, transcription…), retry when it failed, play for audio / video, remove.
 */
export function AttachmentPreview({ a, onRemove, onRetry, onZoom }) {
  const [play, setPlay] = useState(false)
  const isData = a.kind === 'doc' && /\.(csv|tsv|xlsx|json)$/i.test(a.name)
  const Icon = ICON[isData ? 'data' : a.kind] || FileText
  const status =
    a.status === 'reading'
      ? a.progress != null && a.progress < 100
        ? `Uploading ${a.progress}%`
        : a.step || 'Reading…'
      : a.status === 'error'
        ? a.error || 'Failed'
        : a.image?.note || a.note || 'Ready'
  return (
    <div className={`ac-att ${a.status}`} title={status}>
      {a.preview ? (
        <button
          className="ac-att-thumb"
          aria-label={`Preview ${a.name}`}
          onClick={() => onZoom({ src: a.preview, name: a.name })}
        >
          <img src={a.preview} alt="" />
        </button>
      ) : (
        <span className={`ac-att-ico k-${isData ? 'data' : a.kind}`} aria-hidden="true">
          {a.status === 'error' ? <CircleAlert size={18} /> : <Icon size={18} />}
        </span>
      )}
      <span className="ac-att-text">
        <b>{a.name}</b>
        <small>
          {a.size ? `${fileSize(a.size)} · ` : ''}
          {status}
        </small>
      </span>
      {a.url && a.status !== 'error' && (
        <button className="ac-att-btn" aria-label={`Play ${a.name}`} data-tip="Play" onClick={() => setPlay((p) => !p)}>
          <Play size={14} />
        </button>
      )}
      {a.status === 'error' && a.file && (
        <button className="ac-att-btn" aria-label={`Retry ${a.name}`} data-tip="Retry" onClick={onRetry}>
          <RotateCcw size={14} />
        </button>
      )}
      <button className="ac-att-btn" aria-label={`Remove ${a.name}`} data-tip="Remove" onClick={onRemove}>
        <X size={14} />
      </button>
      {a.status === 'reading' && (
        <i
          className={`ac-att-bar ${a.progress != null && a.progress < 100 ? '' : 'indeterminate'}`}
          style={a.progress != null && a.progress < 100 ? { '--p': `${a.progress}%` } : undefined}
          aria-hidden="true"
        />
      )}
      {play && a.url && (
        <span className="ac-att-player">
          {a.kind === 'video' ? <video src={a.url} controls playsInline /> : <audio src={a.url} controls />}
        </span>
      )}
    </div>
  )
}

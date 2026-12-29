import { ArrowDown, ArrowUp, Film, ImagePlus, Loader2, Plus, Trash2, Upload, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { mediaUrl } from './PostDetail'
import { Modal } from './shared'

export const blankScene = () => ({ headline: '', say: '', media_id: '' })
/** Roughly how long the voice needs (about 2.3 words a second, plus a short pause per scene). */
export const estimate = (scenes) =>
  scenes.reduce(
    (n, s) => n + Math.max(1.5, `${s.say || s.headline}`.split(/\s+/).filter(Boolean).length / 2.3) + 0.35,
    0,
  )

/** The scenes of an AI video: words on screen, words spoken and an optional picture or clip behind them. */
export function SceneEditor({ scenes, onChange, max = 14, videos = [] }) {
  const [picking, setPicking] = useState(null) // scene index
  const [media, setMedia] = useState([])
  const loadMedia = () =>
    api('/api/social/media')
      .then(setMedia)
      .catch(() => {})
  useEffect(() => {
    loadMedia()
  }, [])
  const set = (i, patch) => onChange(scenes.map((s, k) => (k === i ? { ...s, ...patch } : s)))
  const move = (i, by) => {
    const next = [...scenes]
    ;[next[i], next[i + by]] = [next[i + by], next[i]]
    onChange(next)
  }
  const clips = videos.filter((v) => v.origin === 'upload' && v.state === 'ready')
  const coverOf = (id) => [...media, ...clips].find((m) => m.id === id)?.slides?.[0]
  return (
    <ol className="scene-list">
      {scenes.map((s, i) => (
        <li key={i} className="scene">
          <button
            className="scene-thumb"
            onClick={() => setPicking(i)}
            aria-label={`Picture or clip for scene ${i + 1}`}
            title="Choose a picture or clip"
          >
            {coverOf(s.media_id) ? <img src={mediaUrl(coverOf(s.media_id))} alt="" /> : <ImagePlus size={18} />}
            <em>{i + 1}</em>
          </button>
          <div className="scene-text">
            <input
              aria-label={`Scene ${i + 1}: words on screen`}
              placeholder="Words on screen"
              maxLength={200}
              value={s.headline}
              onChange={(e) => set(i, { headline: e.target.value })}
            />
            <textarea
              aria-label={`Scene ${i + 1}: what the voice says`}
              placeholder="What the voice says"
              rows={2}
              value={s.say}
              onChange={(e) => set(i, { say: e.target.value })}
            />
          </div>
          <div className="scene-tools">
            <button
              className="icon-btn"
              aria-label={`Move scene ${i + 1} up`}
              disabled={!i}
              onClick={() => move(i, -1)}
            >
              <ArrowUp size={14} />
            </button>
            <button
              className="icon-btn"
              aria-label={`Move scene ${i + 1} down`}
              disabled={i === scenes.length - 1}
              onClick={() => move(i, 1)}
            >
              <ArrowDown size={14} />
            </button>
            <button
              className="icon-btn"
              aria-label={`Delete scene ${i + 1}`}
              disabled={scenes.length === 1}
              onClick={() => onChange(scenes.filter((_, k) => k !== i))}
            >
              <Trash2 size={14} />
            </button>
          </div>
        </li>
      ))}
      <li>
        <button
          className="btn sm ghost"
          disabled={scenes.length >= max}
          onClick={() => onChange([...scenes, blankScene()])}
        >
          <Plus size={14} /> Add scene
        </button>
      </li>
      {picking != null && (
        <MediaPicker
          media={media}
          clips={clips}
          current={scenes[picking]?.media_id}
          onUploaded={(m) => setMedia((l) => [m, ...l])}
          onPick={(id) => {
            set(picking, { media_id: id })
            setPicking(null)
          }}
          onClose={() => setPicking(null)}
        />
      )}
    </ol>
  )
}

function MediaPicker({ media, clips, current, onUploaded, onPick, onClose }) {
  const file = useRef(null)
  const [busy, setBusy] = useState(false)
  const upload = async (f) => {
    if (!f) return
    setBusy(true)
    try {
      const form = new FormData()
      form.append('file', f)
      const m = await api('/api/social/media/upload', { method: 'POST', form })
      onUploaded(m)
      onPick(m.id)
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title="Picture or clip behind this scene" onClose={onClose} wide>
      <div className="stack">
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn" disabled={busy} onClick={() => file.current?.click()}>
            {busy ? <Loader2 size={15} className="spin" /> : <Upload size={15} />} Upload a picture
          </button>
          {current && (
            <button className="btn ghost" onClick={() => onPick('')}>
              <X size={15} /> Use the brand background
            </button>
          )}
          <input
            ref={file}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            onChange={(e) => upload(e.target.files[0])}
          />
        </div>
        {media.length + clips.length === 0 ? (
          <p className="muted">Nothing here yet. Upload a picture, or upload a video in the video studio.</p>
        ) : (
          <div className="media-grid small">
            {[...clips, ...media].map((m) => (
              <button key={m.id} className="media-card pick" onClick={() => onPick(m.id)}>
                {m.slides[0] && <img src={mediaUrl(m.slides[0])} alt={m.alt_text || ''} loading="lazy" />}
                <span>
                  {m.kind === 'video' && <Film size={13} />} {m.title || 'Untitled'}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}

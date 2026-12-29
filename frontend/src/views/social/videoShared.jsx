// Shared by the video studio, the studio home and the automation page.
import { AlertTriangle, CheckCircle2, Film, Loader2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { live } from '../../lib/live'
import { mediaUrl } from './PostDetail'

export const LENGTHS = [
  [20, 'Short · 20 s'],
  [35, 'Standard · 35 s'],
  [60, 'Long · 60 s'],
  [90, 'Extra long · 90 s'],
]

export const ORIGIN = {
  ai: 'AI video',
  upload: 'Uploaded',
  daily: 'Daily video',
  creator: 'Creator Studio',
  nexora: 'NEXORA edit',
}

export function fmtSeconds(value) {
  const s = Math.max(0, Math.round(value || 0))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** The video library, kept up to date by live events and, while something is being made, by polling. */
export function useVideos() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(
    () =>
      api('/api/social/videos')
        .then((d) => {
          setData(d)
          setError('')
        })
        .catch((e) => setError(e.message)),
    [],
  )
  const busy = (data?.items || []).some((v) => v.state === 'rendering')
  useEffect(() => {
    load()
    return live.on('social', load)
  }, [load])
  useEffect(() => {
    if (!busy) return
    const id = setInterval(load, 4000)
    return () => clearInterval(id)
  }, [busy, load])
  return { videos: data?.items || null, options: data?.options || null, error, load }
}

export function VideoState({ video }) {
  if (video.state === 'rendering')
    return (
      <span className="chip tiny cyan">
        <Loader2 size={11} className="spin" /> {video.percent}%
      </span>
    )
  if (video.state === 'failed')
    return (
      <span className="chip tiny red">
        <AlertTriangle size={11} /> Failed
      </span>
    )
  if (video.state === 'ready')
    return (
      <span className="chip tiny green">
        <CheckCircle2 size={11} /> Ready
      </span>
    )
  return <span className="chip tiny">Draft</span>
}

/** One video in a grid: cover, length, state and progress. */
export function VideoCard({ video, onOpen }) {
  return (
    <button className="vid-card" onClick={() => onOpen(video.id)} aria-label={`Open ${video.title}`}>
      <span className="vid-cover">
        {video.slides?.[0] ? <img src={mediaUrl(video.slides[0])} alt="" loading="lazy" /> : <Film size={30} />}
        {video.seconds ? <em>{fmtSeconds(video.seconds)}</em> : null}
        {video.state === 'rendering' && (
          <span
            className="vid-bar"
            role="progressbar"
            aria-valuenow={video.percent}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <i style={{ width: `${video.percent}%` }} />
          </span>
        )}
      </span>
      <span className="vid-meta">
        <b>{video.title}</b>
        <span className="row" style={{ gap: 6 }}>
          <VideoState video={video} />
          <small className="muted">
            {video.state === 'rendering' ? video.step : ORIGIN[video.origin] || video.origin}
          </small>
        </span>
      </span>
    </button>
  )
}

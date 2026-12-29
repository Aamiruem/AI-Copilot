import {
  Copy,
  Image as ImageIcon,
  Magnet,
  Music2,
  Plus,
  Redo2,
  Scissors,
  Trash2,
  Undo2,
  Video,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { allClips, clipEnd, clipLen, formatTime, mainTrack, moveClip, totalSeconds, trimClip } from './timeline'

const ICON = { video: Video, audio: Music2, image: ImageIcon }
const STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600]
const MIN_ZOOM = 0.5
const MAX_ZOOM = 240

export function TimelineView({
  history,
  assets,
  clock,
  selected,
  onSelect,
  onSplit,
  onDuplicate,
  onDelete,
  onDropAsset,
  onAddTrack,
  onRemoveTrack,
}) {
  const { timeline } = history
  const scroller = useRef(null)
  const head = useRef(null)
  const drag = useRef(null)
  const [zoom, setZoom] = useState(null) // pixels per second; null = fit the whole video
  const [room, setRoom] = useState(800)
  const [snap, setSnap] = useState(true)
  const total = totalSeconds(timeline)
  const longest = Math.max(total, ...allClips(timeline).map(clipEnd))
  const pps = zoom ?? Math.min(80, Math.max(MIN_ZOOM, (room - 60) / Math.max(5, longest)))
  const main = mainTrack(timeline)
  const width = Math.max(room, longest * pps + (zoom === null ? 0 : 160))
  const every = STEPS.find((s) => s * pps >= 64) || 1200

  useEffect(() => {
    const el = scroller.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const watch = new ResizeObserver(() => setRoom(Math.max(200, el.clientWidth)))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  useEffect(() => {
    const place = () => {
      if (head.current) head.current.style.transform = `translateX(${clock.t * pps}px)`
      const el = scroller.current
      if (clock.playing && el) {
        const x = clock.t * pps
        if (x > el.scrollLeft + el.clientWidth - 40 || x < el.scrollLeft) el.scrollLeft = Math.max(0, x - 80)
      }
    }
    place()
    return clock.on(place)
  }, [clock, pps])

  const timeAt = (clientX) => {
    const el = scroller.current
    return Math.max(0, (clientX - el.getBoundingClientRect().left + el.scrollLeft) / pps)
  }
  const seek = (e) => clock.set({ t: Math.min(total, timeAt(e.clientX)) })

  const zoomTo = (next) => {
    const el = scroller.current
    const value = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, next))
    setZoom(value)
    requestAnimationFrame(() => {
      if (el) el.scrollLeft = Math.max(0, clock.t * value - el.clientWidth / 2)
    })
  }

  // ---- drag a clip or one of its edges; the whole drag is one undo step
  const down = (e, clip, mode) => {
    if (e.button) return
    e.stopPropagation()
    onSelect(clip.id)
    drag.current = { id: clip.id, mode, x: e.clientX, base: history.saved, moved: false }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  const nearest = (time, id) => {
    if (!snap) return time
    const edges = [
      0,
      clock.t,
      ...allClips(drag.current.base)
        .filter((c) => c.id !== id)
        .flatMap((c) => [c.start, clipEnd(c)]),
    ]
    const best = edges.reduce((a, b) => (Math.abs(b - time) < Math.abs(a - time) ? b : a))
    return Math.abs(best - time) * pps < 9 ? best : time
  }
  const move = (e) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x
    if (!d.moved && Math.abs(dx) < 4) return
    d.moved = true
    const clip = allClips(d.base).find((c) => c.id === d.id)
    const asset = assets.find((a) => a.id === clip.asset_id)
    const story = mainTrack(d.base).clips.includes(clip)
    if (d.mode === 'move') {
      let start = clip.start + dx / pps
      if (!story) {
        const byStart = nearest(start, clip.id)
        start = byStart !== start ? byStart : nearest(start + clipLen(clip), clip.id) - clipLen(clip)
      }
      d.next = moveClip(d.base, clip.id, start)
    } else {
      const edge = d.mode === 'end' ? clipEnd(clip) : clip.start
      const to = story ? edge + dx / pps : nearest(edge + dx / pps, clip.id)
      d.next = trimClip(d.base, clip.id, d.mode, to - edge, asset)
    }
    history.setDraft(d.next)
  }
  const up = () => {
    const d = drag.current
    drag.current = null
    if (d?.moved && d.next) history.commit(d.next)
  }
  const cancel = () => {
    drag.current = null
    history.setDraft(null)
  }

  const drop = (e, track) => {
    const id = e.dataTransfer.getData('text/nexora-asset')
    if (!id) return
    e.preventDefault()
    onDropAsset(id, track.id, timeAt(e.clientX))
  }
  const tool = (label, Icon, onClick, disabled, extra = {}) => (
    <button
      className="nx-button nx-icon-button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      {...extra}
    >
      <Icon size={15} />
    </button>
  )

  return (
    <section className="nx-timeline-panel" aria-label="Timeline editor">
      <div className="nx-timeline-heading">
        <div className="nx-tools">
          {tool('Undo (Ctrl+Z)', Undo2, history.undo, !history.canUndo)}
          {tool('Redo (Ctrl+Y)', Redo2, history.redo, !history.canRedo)}
          <i />
          <button className="nx-button" onClick={onSplit} title="Cut at the playhead (S)" disabled={!total}>
            <Scissors size={15} /> Split
          </button>
          {tool('Duplicate clip (Ctrl+D)', Copy, onDuplicate, !selected)}
          {tool('Delete clip (Delete)', Trash2, onDelete, !selected)}
          <i />
          {tool('Snap to edges', Magnet, () => setSnap(!snap), false, { 'aria-pressed': snap })}
        </div>
        <div className="nx-tools">
          <span className="nx-muted">
            {allClips(timeline).length} clips · {formatTime(total)}
          </span>
          {tool('Zoom out', ZoomOut, () => zoomTo(pps / 1.5))}
          <button className="nx-button" onClick={() => setZoom(null)} aria-pressed={zoom === null}>
            Fit
          </button>
          {tool('Zoom in', ZoomIn, () => zoomTo(pps * 1.5))}
        </div>
      </div>
      <div className="nx-tl">
        <div className="nx-tl-labels">
          <div className="nx-ruler" />
          {timeline.tracks.map((track) => {
            const Icon = ICON[track.kind]
            return (
              <div className="nx-track-label" key={track.id}>
                <Icon size={14} />
                <span>
                  <b>{track.name}</b>
                  <small>{track === main ? 'Story' : track.kind === 'video' ? 'On top' : 'Sound'}</small>
                </span>
                {!track.clips.length && track !== main && (
                  <button aria-label={`Remove ${track.name}`} onClick={() => onRemoveTrack(track.id)}>
                    <X size={13} />
                  </button>
                )}
              </div>
            )
          })}
        </div>
        <div className="nx-tl-scroll" ref={scroller}>
          <div style={{ width, position: 'relative' }}>
            <div
              className="nx-ruler"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture?.(e.pointerId)
                seek(e)
              }}
              onPointerMove={(e) => e.buttons === 1 && seek(e)}
            >
              {Array.from({ length: Math.min(600, Math.ceil(width / (every * pps))) }, (_, i) => (
                <span key={i} style={{ left: i * every * pps }}>
                  {formatTime(i * every).slice(0, every < 1 ? 8 : 5)}
                </span>
              ))}
            </div>
            {timeline.tracks.map((track) => (
              <div
                key={track.id}
                className={`nx-track-lane${track === main ? ' story' : ''}`}
                onPointerDown={(e) => {
                  onSelect('')
                  seek(e)
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => drop(e, track)}
              >
                {track.clips.map((clip, index) => {
                  const asset = assets.find((a) => a.id === clip.asset_id)
                  const Icon = ICON[asset?.kind] || Video
                  return (
                    <div
                      key={clip.id}
                      className={`nx-clip ${clip.id === selected ? 'selected' : ''} ${track.kind}`}
                      style={{
                        left: clip.start * pps,
                        width: Math.max(6, clipLen(clip) * pps - 1),
                        backgroundImage: asset?.thumb
                          ? `linear-gradient(#0b1a2ecc, #0b1a2e99), url(${asset.thumb})`
                          : undefined,
                      }}
                      title={`${asset?.name || 'Missing media'} · ${formatTime(clipLen(clip))}`}
                      onPointerDown={(e) => down(e, clip, 'move')}
                      onPointerMove={move}
                      onPointerUp={up}
                      onPointerCancel={cancel}
                    >
                      <button className="nx-clip-name" onClick={() => onSelect(clip.id)}>
                        <span>
                          <Icon size={13} />
                          <b>{asset?.name || 'Missing media'}</b>
                        </span>
                        <small>
                          Clip {index + 1} · {formatTime(clipLen(clip))}
                          {(clip.speed || 1) !== 1 && ` · ${clip.speed}×`}
                        </small>
                      </button>
                      <i className="nx-edge" onPointerDown={(e) => down(e, clip, 'start')} />
                      <i className="nx-edge end" onPointerDown={(e) => down(e, clip, 'end')} />
                    </div>
                  )
                })}
                {!track.clips.length && (
                  <span className="nx-track-empty">
                    {track.kind === 'audio' ? 'Drop music or a voice here' : 'Drop videos or pictures here'}
                  </span>
                )}
              </div>
            ))}
            {timeline.captions?.length > 0 && (
              <div className="nx-cap-lane" aria-hidden="true">
                {timeline.captions.map((c, i) => (
                  <i key={i} style={{ left: c.start * pps, width: Math.max(2, (c.end - c.start) * pps - 1) }}>
                    {c.text}
                  </i>
                ))}
              </div>
            )}
            <div className="nx-playhead" ref={head} />
          </div>
        </div>
      </div>
      <div className="nx-timeline-footer">
        <span>Space plays · S cuts · Delete removes · drag edges to trim · arrows move one frame</span>
        <span>
          <button className="nx-button" onClick={() => onAddTrack('video')} disabled={timeline.tracks.length >= 16}>
            <Plus size={14} /> Video track
          </button>
          <button className="nx-button" onClick={() => onAddTrack('audio')} disabled={timeline.tracks.length >= 16}>
            <Plus size={14} /> Audio track
          </button>
        </span>
      </div>
    </section>
  )
}

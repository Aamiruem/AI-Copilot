import { Maximize, Pause, Play, Rewind, StepBack, StepForward } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, getApiBase } from '../../lib/api'
import { LOOKS, clipEnd, clipLen, formatTime, mainTrack, totalSeconds } from './timeline'

const PRELOAD = 2.5 // seconds before a clip starts that its player gets ready
const FRAME = 1 / 30

/** Signed player addresses for the project's media, renewed when one runs out or cannot be played yet. */
function useSources(projectId, ids) {
  const [urls, setUrls] = useState({})
  const asked = useRef({})
  const ask = useCallback(
    (id) =>
      api(`/api/nexora/projects/${projectId}/assets/${id}/stream-url`)
        .then(({ url }) => setUrls((cur) => ({ ...cur, [id]: `${getApiBase()}${url}` })))
        .catch(() => {
          delete asked.current[id]
        }),
    [projectId],
  )
  const key = [...new Set(ids)].sort().join()
  useEffect(() => {
    for (const id of key.split(',').filter(Boolean))
      if (!asked.current[id]) {
        asked.current[id] = 1
        void ask(id)
      }
  }, [key, ask])
  const timers = useRef([])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])
  const retry = (id) => {
    // new footage may still be getting its light preview copy: look again a few times, more slowly each time
    const n = (asked.current[id] = (asked.current[id] || 0) + 1)
    if (n < 12) timers.current.push(setTimeout(() => ask(id), n * 1500))
  }
  return [urls, retry]
}

const fadeAt = (clip, into) => {
  const left = clipLen(clip) - into
  let level = 1
  if (clip.fade_in) level = Math.min(level, into / clip.fade_in)
  if (clip.fade_out) level = Math.min(level, left / clip.fade_out)
  return Math.max(0, Math.min(1, level))
}

/** Plays the whole edit: story, layers, sound, texts and captions. The export is made by the server from the same data. */
export function Monitor({ project, timeline, assets, clock, aspect, preview, onClosePreview }) {
  const stage = useRef(null)
  const parts = useRef(new Map()) // clip id -> {box, media}
  const label = useRef(null)
  const bar = useRef(null)
  const [near, setNear] = useState([]) // ids of the clips that need a player now
  const [caption, setCaption] = useState('')
  const [playing, setPlaying] = useState(false)
  const [broken, setBroken] = useState({})
  const total = totalSeconds(timeline)
  const main = mainTrack(timeline)
  const byAsset = Object.fromEntries(assets.map((a) => [a.id, a]))
  const layers = timeline.tracks.flatMap((track) =>
    track.clips.filter((c) => near.includes(c.id)).map((clip) => ({ clip, track, asset: byAsset[clip.asset_id] })),
  )
  const [urls, retry] = useSources(project.id, [...layers.map((l) => l.asset?.id), preview?.id].filter(Boolean))
  const live = useRef({})
  live.current = { timeline, total, main, byAsset, near, caption, broken }

  const sync = useCallback(() => {
    const { timeline: tl, total: end, main: story, byAsset: files, near: had, caption: shown } = live.current
    const t = clock.t
    const wanted = []
    const isOn = (c, track) =>
      t >= c.start - 1e-6 && (t < clipEnd(c) - 1e-6 || (track === story && t >= end && clipEnd(c) >= end - 1e-6))
    const talking = tl.tracks.some((track) =>
      track.clips.some(
        (c) =>
          (track.kind === 'video'
            ? files[c.asset_id]?.kind === 'video'
            : files[c.asset_id]?.name.startsWith('Voice: ')) &&
          (c.volume ?? 1) > 0 &&
          isOn(c, track),
      ),
    )
    for (const track of tl.tracks)
      for (const c of track.clips) {
        const active = isOn(c, track)
        if (active || (c.start > t && c.start - t < PRELOAD)) wanted.push(c.id)
        const part = parts.current.get(c.id)
        if (!part) continue
        if (part.box) part.box.style.visibility = active ? 'visible' : 'hidden'
        const into = Math.min(Math.max(0, t - c.start), clipLen(c))
        const level = active ? fadeAt(c, into) : 0
        if (part.inner) part.inner.style.opacity = level
        const el = part.media
        if (!el || !('playbackRate' in el)) continue
        const speed = c.speed || 1
        const want = Math.min(c.source_start + (active ? into * speed : 0), c.source_end - 0.04) // never past the last picture
        const music = track.kind === 'audio' && !files[c.asset_id]?.name.startsWith('Voice: ')
        el.playbackRate = speed
        el.volume = Math.min(1, (c.volume ?? 1) * level * (music && tl.duck && talking ? 0.3 : 1))
        if (Math.abs(el.currentTime - want) > (clock.playing && active ? 0.3 : 0.03) && !el.seeking)
          el.currentTime = want
        if (clock.playing && active && t < end) {
          if (el.paused && !el.ended) el.play()?.catch?.(() => {})
        } else if (!el.paused) el.pause()
      }
    if (wanted.join() !== had.join()) setNear(wanted)
    const cap = tl.captions?.find((c) => t >= c.start && t < c.end)?.text || ''
    if (cap !== shown) setCaption(cap)
    if (label.current) label.current.textContent = `${formatTime(t)} / ${formatTime(end)}`
    if (bar.current) bar.current.value = t
  }, [clock])

  useEffect(() => clock.on(sync), [clock, sync])
  useEffect(() => clock.on((c) => setPlaying(c.playing)), [clock])
  useLayoutEffect(() => {
    if (clock.t > total) clock.set({ t: total })
    else sync()
  }, [timeline, near, urls, total, clock, sync])

  // while playing, real time moves the playhead; it waits for a story clip that is still loading
  useEffect(() => {
    if (!playing) return undefined
    let last = performance.now()
    let waited = 0
    let frame = requestAnimationFrame(function step(now) {
      const passed = Math.min(0.25, (now - last) / 1000)
      last = now
      const { main: story, total: end, broken: bad } = live.current
      const clip = story?.clips.find((c) => clock.t >= c.start && clock.t < clipEnd(c))
      const el = clip && parts.current.get(clip.id)?.media
      const player = el && 'playbackRate' in el && !bad[clip.asset_id] ? el : null
      if (player && (player.seeking || player.readyState < 3) && !player.ended && waited < 6) {
        waited += passed
        clock.set({}) // starts the player as soon as it can
      } else {
        waited = 0
        let t = clock.t + passed
        if (player && !player.paused) {
          const drift = clip.start + (player.currentTime - clip.source_start) / (clip.speed || 1) - t
          if (Math.abs(drift) < 0.3) t = Math.max(clock.t, t + drift * 0.15)
        }
        if (t >= end) {
          clock.set({ t: end, playing: false })
          return
        }
        clock.set({ t })
      }
      frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [playing, clock])
  useEffect(() => () => clock.set({ playing: false }), [clock])

  const toggle = () => clock.set({ playing: !clock.playing, t: clock.t >= total - 0.01 ? 0 : clock.t })
  const jump = (t) => clock.set({ t: Math.max(0, Math.min(total, t)) })
  const failed = (asset) => {
    setBroken((cur) => ({ ...cur, [asset.id]: true }))
    retry(asset.id)
  }
  const works = (asset) => setBroken((cur) => (cur[asset.id] ? { ...cur, [asset.id]: false } : cur))
  const waiting = layers.some((l) => broken[l.asset?.id])
  const [rw, rh] = aspect.split(':').map(Number)

  return (
    <section className="nx-preview-panel" aria-label="Preview">
      <div className="nx-preview-stage">
        {preview ? (
          <SourcePreview asset={preview} url={urls[preview.id]} onError={() => failed(preview)} />
        ) : (
          <div
            className="nx-frame"
            ref={stage}
            style={{ aspectRatio: `${rw} / ${rh}`, '--ratio': rw / rh }}
            data-testid="nx-frame"
          >
            {!total && (
              <div className="nx-frame-empty">
                <Play size={26} />
                <b>Your video plays here</b>
                <small>Import media on the left, then press + to add it.</small>
              </div>
            )}
            {layers.map(({ clip, track, asset }) =>
              asset ? (
                <Layer
                  key={clip.id}
                  clip={clip}
                  asset={asset}
                  url={urls[asset.id]}
                  over={track !== main}
                  parts={parts}
                  onError={() => failed(asset)}
                  onReady={() => {
                    works(asset)
                    sync()
                  }}
                />
              ) : null,
            )}
            {caption && <div className={`nx-caption${rh > rw ? ' tall' : ''}`}>{caption}</div>}
            {waiting && <div className="nx-waiting">Preparing a preview of this footage…</div>}
          </div>
        )}
      </div>
      {preview ? (
        <div className="nx-transport">
          <span className="nx-muted">Source: {preview.name}</span>
          <button className="nx-button" onClick={onClosePreview}>
            Back to my video
          </button>
        </div>
      ) : (
        <>
          <input
            ref={bar}
            className="nx-seek"
            type="range"
            aria-label="Position"
            min={0}
            max={total || 0.01}
            step={FRAME}
            defaultValue={0}
            disabled={!total}
            onChange={(e) => jump(Number(e.target.value))}
          />
          <div className="nx-transport">
            <span className="nx-time" ref={label} />
            <div>
              <button className="nx-button nx-icon-button" aria-label="Go to the start" onClick={() => jump(0)}>
                <Rewind size={15} />
              </button>
              <button
                className="nx-button nx-icon-button"
                aria-label="Back one frame"
                onClick={() => jump(clock.t - FRAME)}
              >
                <StepBack size={15} />
              </button>
              <button
                className="nx-button nx-primary nx-play"
                aria-label={playing ? 'Pause' : 'Play'}
                disabled={!total}
                onClick={toggle}
              >
                {playing ? <Pause size={18} /> : <Play size={18} />}
              </button>
              <button
                className="nx-button nx-icon-button"
                aria-label="Forward one frame"
                onClick={() => jump(clock.t + FRAME)}
              >
                <StepForward size={15} />
              </button>
            </div>
            <button
              className="nx-button nx-icon-button"
              aria-label="Full screen"
              onClick={() => stage.current?.requestFullscreen?.()?.catch?.(() => {})}
            >
              <Maximize size={15} />
            </button>
          </div>
        </>
      )}
    </section>
  )
}

function Layer({ clip, asset, url, over, parts, onError, onReady }) {
  const box = useRef(null)
  const inner = useRef(null)
  const media = useRef(null)
  useLayoutEffect(() => {
    const all = parts.current
    all.set(clip.id, { box: box.current, inner: inner.current, media: media.current })
    return () => all.delete(clip.id)
  }, [clip.id, parts, url, asset.kind])
  if (asset.kind === 'audio')
    return url ? <audio ref={media} src={url} preload="auto" onError={onError} onLoadedData={onReady} /> : null
  const turn = clip.rotate || 0
  const sideways = turn % 180 !== 0
  const style = {
    filter: LOOKS.find(([id]) => id === (clip.look || 'none'))[2] || undefined,
    objectFit: clip.fit === 'crop' ? 'cover' : 'contain',
    width: sideways ? '100cqh' : '100cqw',
    height: sideways ? '100cqw' : '100cqh',
    transform: `translate(-50%, -50%)${clip.flip ? ' scaleX(-1)' : ''} rotate(${turn}deg)`,
  }
  const blur = (clip.fit || 'blur') === 'blur' && asset.thumb
  return (
    <div
      ref={box}
      className={`nx-layer${over && clip.box === 'corner' ? ' corner' : ''}`}
      style={{ visibility: 'hidden' }}
    >
      <div ref={inner} className="nx-layer-in">
        {blur && <i className="nx-blur" style={{ backgroundImage: `url(${asset.thumb})` }} />}
        {url &&
          (asset.kind === 'image' ? (
            <img ref={media} src={url} alt="" style={style} onError={onError} onLoad={onReady} />
          ) : (
            <video
              ref={media}
              src={url}
              style={style}
              preload="auto"
              playsInline
              onError={onError}
              onLoadedData={onReady}
              onSeeked={onReady}
            />
          ))}
        {clip.text && (
          <div className={`nx-title ${clip.text_pos || 'bottom'}`}>
            <span>{clip.text}</span>
          </div>
        )}
      </div>
    </div>
  )
}

function SourcePreview({ asset, url, onError }) {
  if (!url) return <span className="nx-muted">Loading…</span>
  if (asset.kind === 'image') return <img className="nx-source" src={url} alt={asset.name} />
  if (asset.kind === 'audio') return <audio src={url} controls autoPlay aria-label={asset.name} />
  return (
    <video className="nx-source" src={url} controls autoPlay playsInline aria-label={asset.name} onError={onError} />
  )
}

// The NEXORA edit as plain data. Every function returns a new timeline, so each change is one undo step.
// The first video track is the story: its clips always sit end to end. Clips on other tracks start where you put them.
import { useCallback, useMemo, useRef, useState } from 'react'

export const FPS = 30
export const PICTURE_SECONDS = 4 // how long a new picture is shown
const MIN_CLIP = 0.1

export const LOOKS = [
  ['none', 'Original', ''],
  ['bright', 'Bright', 'brightness(1.1) contrast(1.05)'],
  ['vivid', 'Vivid', 'saturate(1.45) contrast(1.08)'],
  ['warm', 'Warm', 'sepia(.25) saturate(1.2)'],
  ['cool', 'Cool', 'hue-rotate(12deg) saturate(.95)'],
  ['mono', 'Black & white', 'grayscale(1)'],
  ['cinema', 'Cinema', 'contrast(1.18) saturate(.85) brightness(.95)'],
]

export const newId = () =>
  globalThis.crypto?.randomUUID?.() || `clip-${Date.now()}-${Math.random().toString(16).slice(2)}`

export function formatTime(seconds = 0) {
  const value = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${(value % 60).toFixed(2).padStart(5, '0')}`
}

/** Seconds a clip takes on the timeline, on whole frames exactly like the export. */
export const clipLen = (clip) =>
  Math.max(1, Math.round(((clip.source_end - clip.source_start) / (clip.speed || 1)) * FPS)) / FPS
export const clipEnd = (clip) => clip.start + clipLen(clip)
export const mainTrack = (tl) => tl?.tracks.find((t) => t.kind === 'video')
export const allClips = (tl) => (tl?.tracks || []).flatMap((t) => t.clips)
export const trackOf = (tl, id) => tl?.tracks.find((t) => t.clips.some((c) => c.id === id))
/** The video is as long as its main track; before there is one, as long as whatever is there. */
export function totalSeconds(tl) {
  const main = mainTrack(tl)?.clips || []
  return main.length ? clipEnd(main[main.length - 1]) : Math.max(0, ...allClips(tl).map(clipEnd))
}

const pack = (clips) => {
  let start = 0
  return clips.map((clip) => {
    const placed = clip.start === start ? clip : { ...clip, start }
    start += clipLen(clip)
    return placed
  })
}

/** Captions belong to the clip they are spoken in: they move with it, and go when their part is cut away. */
function followCaptions(before, after) {
  if (!before.captions?.length) return after
  const old = new Map(allClips(before).map((c) => [c.id, c]))
  const now = allClips(after)
  const captions = before.captions.flatMap((cap) => {
    const was = old.get(cap.clip)
    if (!was) return [cap]
    const speed = was.speed || 1
    const from = was.source_start + (cap.start - was.start) * speed
    const to = was.source_start + (cap.end - was.start) * speed
    let best = null
    for (const c of now) {
      if (c.asset_id !== was.asset_id || (c.id !== was.id && old.has(c.id))) continue
      const shared = Math.min(to, c.source_end) - Math.max(from, c.source_start)
      if (shared > 0.05 && (!best || shared > best.shared)) best = { c, shared }
    }
    if (!best) return []
    const { c } = best
    if (c === was) return [cap]
    const at = (source) => c.start + (source - c.source_start) / (c.speed || 1)
    return [
      {
        ...cap,
        clip: c.id,
        start: Math.max(0, at(Math.max(from, c.source_start))),
        end: at(Math.min(to, c.source_end)),
      },
    ]
  })
  return { ...after, captions }
}

/** Change the clips of some tracks, then put everything that depends on them in place. */
function change(tl, edit) {
  const main = mainTrack(tl)
  const tracks = tl.tracks.map((track) => {
    const clips = edit(track)
    return clips === track.clips ? track : { ...track, clips: track === main ? pack(clips) : clips }
  })
  return followCaptions(tl, { ...tl, tracks })
}

/** Old projects can hold clips with gaps or lack the newer settings. */
export function openTimeline(saved) {
  const tl = {
    version: 1,
    fps: FPS,
    captions: [],
    duck: true,
    logo: false,
    ...saved,
    tracks: [...(saved?.tracks || [])],
  }
  for (const kind of ['video', 'audio'])
    if (!tl.tracks.some((t) => t.kind === kind))
      tl.tracks.push({ id: `${kind}-1`, kind, name: kind === 'video' ? 'Video 1' : 'Audio 1', clips: [] })
  return change(tl, (track) => [...track.clips])
}

export function addTrack(tl, kind) {
  if (tl.tracks.length >= 16) return tl
  const n = tl.tracks.filter((t) => t.kind === kind).length + 1
  const track = { id: newId(), kind, name: `${kind === 'video' ? 'Video' : 'Audio'} ${n}`, clips: [] }
  return { ...tl, tracks: [...tl.tracks, track] }
}

export function removeTrack(tl, id) {
  const next = { ...tl, tracks: tl.tracks.filter((t) => t.id !== id) }
  return followCaptions(tl, next)
}

/** The first moment from `at` where `seconds` fit between the clips of a free track. */
function freeSpot(clips, at, seconds) {
  let start = Math.max(0, at)
  for (const c of [...clips].sort((a, b) => a.start - b.start))
    if (start + seconds > c.start + 0.001 && start < clipEnd(c) - 0.001) start = clipEnd(c)
  return start
}

/** Put media on the timeline. `where`: '' = the story (or the first audio track), 'top' = over the story, or a track id. */
export function addAsset(tl, asset, { where = '', at = 0, id = newId() } = {}) {
  const picture = asset.kind === 'image'
  const kind = asset.kind === 'audio' ? 'audio' : 'video'
  const clip = {
    id,
    asset_id: asset.id,
    start: 0,
    source_start: 0,
    source_end: picture ? PICTURE_SECONDS : asset.duration_seconds,
  }
  let next = tl
  const main = mainTrack(tl)
  let track = tl.tracks.find((t) => t.id === where && t.kind === kind)
  if (!track) track = tl.tracks.find((t) => t.kind === kind && (where !== 'top' || t !== main))
  if (!track) {
    next = addTrack(tl, kind)
    track = next.tracks[next.tracks.length - 1]
    if (next === tl) return tl
  }
  if (track.id !== main?.id) {
    clip.start = freeSpot(track.clips, at, clipLen(clip))
    if (kind === 'video') clip.box = 'corner'
  }
  return change(next, (t) => (t.id === track.id ? [...t.clips, clip] : t.clips))
}

export const patchClip = (tl, id, patch) =>
  change(tl, (t) =>
    t.clips.some((c) => c.id === id) ? t.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)) : t.clips,
  )

export const removeClip = (tl, id) =>
  change(tl, (t) => (t.clips.some((c) => c.id === id) ? t.clips.filter((c) => c.id !== id) : t.clips))

export function duplicateClip(tl, id, copyId = newId()) {
  return change(tl, (t) => {
    const i = t.clips.findIndex((c) => c.id === id)
    if (i < 0) return t.clips
    const copy = { ...t.clips[i], id: copyId }
    if (t !== mainTrack(tl)) copy.start = freeSpot(t.clips, clipEnd(copy), clipLen(copy))
    return [...t.clips.slice(0, i + 1), copy, ...t.clips.slice(i + 1)]
  })
}

/** Cut a clip in two at a moment of the timeline. Nothing happens when a piece would be too short to see. */
export function splitClip(tl, id, at, secondId = newId()) {
  const clip = allClips(tl).find((c) => c.id === id)
  if (!clip) return tl
  const cut = clip.source_start + (at - clip.start) * (clip.speed || 1)
  if (cut - clip.source_start < MIN_CLIP || clip.source_end - cut < MIN_CLIP) return tl
  return change(tl, (t) => {
    const i = t.clips.indexOf(clip)
    if (i < 0) return t.clips
    const first = { ...clip, source_end: cut, fade_out: 0 }
    const second = { ...clip, id: secondId, source_start: cut, fade_in: 0, start: clipEnd(first) }
    return [...t.clips.slice(0, i), first, second, ...t.clips.slice(i + 1)]
  })
}

/** Move one edge of a clip by `delta` timeline seconds. */
export function trimClip(tl, id, edge, delta, asset) {
  const clip = allClips(tl).find((c) => c.id === id)
  if (!clip) return tl
  const speed = clip.speed || 1
  const picture = asset?.kind === 'image'
  const max = asset?.duration_seconds ?? clip.source_end
  const min = MIN_CLIP * speed
  if (edge === 'end')
    return patchClip(tl, id, {
      source_end: Math.min(max, Math.max(clip.source_start + min, clip.source_end + delta * speed)),
    })
  let move = Math.min(delta * speed, clip.source_end - clip.source_start - min)
  if (!picture) move = Math.max(move, -clip.source_start) // a picture has no beginning to run out of
  move = Math.max(move, -clip.start * speed - (trackOf(tl, id) === mainTrack(tl) ? 1e9 : 0))
  const source_start = clip.source_start + move
  const patch = { source_start, start: clip.start + move / speed }
  if (source_start < 0) Object.assign(patch, { source_start: 0, source_end: clip.source_end - source_start })
  return patchClip(tl, id, patch)
}

/** Drag a clip: on the main track it changes places with its neighbours, elsewhere it starts at the new moment. */
export function moveClip(tl, id, start) {
  const main = mainTrack(tl)
  return change(tl, (t) => {
    const clip = t.clips.find((c) => c.id === id)
    if (!clip) return t.clips
    if (t !== main) return t.clips.map((c) => (c === clip ? { ...c, start: Math.max(0, start) } : c))
    // the edge that leads the drag passes the middle of a neighbour, so long clips can reach both ends
    const lead = start < clip.start ? start : start + clipLen(clip)
    const others = t.clips.filter((c) => c !== clip)
    const i = others.filter((c) => c.start + clipLen(c) / 2 < lead).length
    return [...others.slice(0, i), clip, ...others.slice(i)]
  })
}

/** Lay a story clip over the story, or bring it back down. */
export function switchLayer(tl, id) {
  const clip = allClips(tl).find((c) => c.id === id)
  const from = trackOf(tl, id)
  if (!clip || from.kind !== 'video') return tl
  const main = mainTrack(tl)
  let next = tl
  let to = main
  if (from === main) {
    to = tl.tracks.find((t) => t.kind === 'video' && t !== main)
    if (!to) {
      next = addTrack(tl, 'video')
      if (next === tl) return tl
      to = next.tracks[next.tracks.length - 1]
    }
  }
  const moved = { ...clip, box: from === main ? 'corner' : 'full' }
  if (from === main) moved.start = freeSpot(to.clips, clip.start, clipLen(clip))
  return change(next, (t) => {
    if (t.id === from.id) return t.clips.filter((c) => c.id !== id)
    return t.id === to.id ? [...t.clips, moved] : t.clips
  })
}

/** Keep only these parts of the story, in this order (the answer of the automatic cutting tools). */
export function applyRanges(tl, ranges) {
  const main = mainTrack(tl)
  const seen = new Set()
  return change(tl, (t) => {
    if (t !== main) return t.clips
    return ranges.flatMap((r, i) => {
      const clip = main.clips.find((c) => c.id === r.clip_id)
      if (!clip) return []
      const id = seen.has(clip.id) ? newId() : clip.id
      seen.add(clip.id)
      const same = (other) => other?.clip_id === r.clip_id
      return [
        {
          ...clip,
          id,
          source_start: r.source_start,
          source_end: r.source_end,
          fade_in: same(ranges[i - 1]) ? 0 : clip.fade_in || 0,
          fade_out: same(ranges[i + 1]) ? 0 : clip.fade_out || 0,
        },
      ]
    })
  })
}

/** Captions arrive in the time of their source file; put them on the timeline in place of the clip's old ones. */
export function setClipCaptions(tl, byClip) {
  const clips = allClips(tl)
  const added = Object.entries(byClip).flatMap(([id, items]) => {
    const c = clips.find((x) => x.id === id)
    if (!c) return []
    const at = (s) => c.start + (Math.min(Math.max(s, c.source_start), c.source_end) - c.source_start) / (c.speed || 1)
    return items
      .map((x) => ({ start: at(x.start), end: at(x.end), text: x.text.slice(0, 200), clip: id }))
      .filter((x) => x.end - x.start > 0.05)
  })
  const rest = (tl.captions || []).filter((c) => !(c.clip in byClip))
  return { ...tl, captions: [...rest, ...added].sort((a, b) => a.start - b.start) }
}

/** The timeline with undo. `draft` is what a drag shows before it is let go; it is not a step of its own. */
export function useHistory() {
  const [state, setState] = useState({ past: [], now: null, future: [] })
  const [draft, setDraft] = useState(null)
  const latest = useRef(state)
  latest.current = state
  const write = useCallback((next) => {
    latest.current = next
    setState(next)
  }, [])
  const actions = useMemo(
    () => ({
      open(tl) {
        setDraft(null)
        write({ past: [], now: tl, future: [] })
      },
      commit(edit) {
        setDraft(null)
        const { past, now } = latest.current
        const next = typeof edit === 'function' ? edit(now) : edit
        if (!next || next === now) return false
        write({ past: [...past.slice(-99), now], now: next, future: [] })
        return true
      },
      undo() {
        const { past, now, future } = latest.current
        if (past.length) write({ past: past.slice(0, -1), now: past[past.length - 1], future: [now, ...future] })
      },
      redo() {
        const { past, now, future } = latest.current
        if (future.length) write({ past: [...past, now], now: future[0], future: future.slice(1) })
      },
      current: () => latest.current.now,
      setDraft,
    }),
    [write],
  )
  return {
    ...actions,
    saved: state.now,
    timeline: draft || state.now,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
  }
}

/** The playhead. It changes many times a second, so parts of the screen listen to it instead of re-rendering. */
export function makeClock() {
  const listeners = new Set()
  const clock = {
    t: 0,
    playing: false,
    on(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    set(patch) {
      Object.assign(clock, patch)
      listeners.forEach((fn) => fn(clock))
    },
  }
  return clock
}

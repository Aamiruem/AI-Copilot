// The detection loop shared by the live camera and video files: detect -> track (IDs, trails, movement) -> draw.
// It measures everything it reports (detection time, detections per second) and adapts its pace to this device.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Tracker } from '../../lib/vision/tracker'
import { boxArr, detectFrame, drawBoxes, nice, PEOPLE } from '../../lib/visionx'

export const STILL_ALERT_S = 30 // an object still this long with nobody near it is reported

const fresh = () => ({
  tracker: new Tracker({ maxMissing: 10, minHits: 3 }),
  lastDet: 0,
  interval: 100,
  ms: 0,
  frames: 0,
  scoreSum: 0,
  scoreN: 0,
  stamps: [],
  unique: {},
  log: [],
  timeline: [],
  stillSince: {},
  alerted: new Set(),
  tracks: [],
  W: 0,
  H: 0,
})

const near = (a, b) => {
  const ax = a.x + a.w / 2
  const ay = a.y + a.h / 2
  const bx = b.x + b.w / 2
  const by = b.y + b.h / 2
  return Math.hypot(ax - bx, ay - by) < Math.max(a.w, a.h, b.w, b.h) * 1.5
}

const clock = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

export function useDetectLoop({ mediaRef, canvasRef, detector, active, minScore, trails, scale = 1 }) {
  const S = useRef(fresh())
  const opts = useRef({ minScore, trails, scale })
  opts.current = { minScore, trails, scale }
  const [stats, setStats] = useState(null)

  const reset = useCallback(() => {
    S.current = fresh()
    setStats(null)
    const c = canvasRef.current
    c?.getContext('2d').clearRect(0, 0, c.width, c.height)
  }, [canvasRef])

  useEffect(() => {
    if (!active || !detector) return undefined
    let raf = 0
    let lastPush = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const v = mediaRef.current
      const s = S.current
      if (!v || v.readyState < 2 || v.paused || v.ended || !v.videoWidth) return
      const now = performance.now()
      if (now - s.lastDet < s.interval) return
      s.lastDet = now
      const W = v.videoWidth
      const H = v.videoHeight
      let found
      try {
        found = detectFrame(detector, v, W, H)
      } catch {
        return // a frame the decoder was not ready to hand over; the next one will do
      }
      const { minScore: min, trails: tr, scale: sc } = opts.current
      const kept = found.dets.filter((d) => d.score >= min)
      s.ms = s.ms ? s.ms * 0.8 + found.ms * 0.2 : found.ms
      s.interval = Math.max(66, s.ms * 1.6) * sc
      s.frames += 1
      for (const d of kept) {
        s.scoreSum += d.score
        s.scoreN += 1
      }
      s.stamps.push(now)
      while (s.stamps.length && s.stamps[0] < now - 2000) s.stamps.shift()
      const live = Boolean(v.srcObject)
      const t = live ? now : v.currentTime * 1000
      const { tracks, events } = s.tracker.update(kept, t)
      s.tracks = tracks
      s.W = W
      s.H = H
      for (const trk of tracks) (s.unique[trk.label] ||= new Set()).add(trk.id)
      const stamp = live ? clock() : `${v.currentTime.toFixed(1)} s`
      for (const e of events) {
        const name = nice(e.track.label)
        const stillFor = s.stillSince[e.track.id] ? (t - s.stillSince[e.track.id]) / 1000 : 0
        if (e.type === 'leave' && !PEOPLE.has(e.track.label) && stillFor >= STILL_ALERT_S)
          s.log.push({
            at: stamp,
            kind: 'alert',
            text: `${name} #${e.track.id} was removed after ${Math.round(stillFor)} s in place.`,
          })
        else
          s.log.push({
            at: stamp,
            kind: e.type,
            text: `${name} #${e.track.id} ${e.type === 'enter' ? 'entered' : 'left'}.`,
          })
        if (e.type === 'leave') delete s.stillSince[e.track.id]
      }
      const people = tracks.filter((x) => PEOPLE.has(x.label))
      for (const trk of tracks) {
        if (trk.motion === 'still') s.stillSince[trk.id] ||= t
        else if (trk.motion !== 'occluded') delete s.stillSince[trk.id]
        const since = s.stillSince[trk.id]
        if (
          since &&
          !PEOPLE.has(trk.label) &&
          !s.alerted.has(trk.id) &&
          (t - since) / 1000 >= STILL_ALERT_S &&
          !people.some((p) => near(p.box, trk.box))
        ) {
          s.alerted.add(trk.id)
          s.log.push({
            at: stamp,
            kind: 'alert',
            text: `${nice(trk.label)} #${trk.id} has been still for ${STILL_ALERT_S} s with nobody near it.`,
          })
        }
      }
      if (s.log.length > 200) s.log.splice(0, s.log.length - 200)
      if (!live) {
        const sec = Math.floor(v.currentTime)
        s.timeline[sec] = Math.max(s.timeline[sec] || 0, tracks.length)
      }
      const c = canvasRef.current
      if (c) {
        if (c.width !== W || c.height !== H) {
          c.width = W
          c.height = H
        }
        drawBoxes(c, tracks, { trails: tr })
      }
      if (now - lastPush > 400) {
        lastPush = now
        setStats(summary(s))
      }
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      setStats(summary(S.current))
    }
  }, [active, detector, mediaRef, canvasRef])

  return { stats, reset, S }
}

export function summary(s) {
  const span = s.stamps.length > 1 ? (s.stamps[s.stamps.length - 1] - s.stamps[0]) / 1000 : 0
  const unique = Object.fromEntries(Object.entries(s.unique).map(([k, v]) => [k, v.size]))
  return {
    objects: s.tracks.map((t) => ({ id: t.id, label: t.label, score: t.score, box: { ...t.box }, motion: t.motion })),
    fps: span ? (s.stamps.length - 1) / span : 0,
    ms: s.ms,
    frames: s.frames,
    unique,
    uniqueTotal: Object.values(unique).reduce((a, b) => a + b, 0),
    avg: s.scoreN ? s.scoreSum / s.scoreN : 0,
    log: s.log.slice(-60),
    timeline: Array.from(s.timeline, (v) => v || 0),
    W: s.W,
    H: s.H,
  }
}

/** The record saved to the history for a camera session or a video. */
export function recordOf(st, { source, name, model, snapshot = '' }) {
  return {
    source,
    name: name.slice(0, 160),
    model,
    objects: st.objects
      .slice(0, 200)
      .map((o) => ({ label: o.label, score: +o.score.toFixed(4), box: boxArr(o.box), id: o.id })),
    counts: st.unique,
    avg_confidence: +st.avg.toFixed(4),
    detect_ms: +st.ms.toFixed(2),
    fps: +st.fps.toFixed(2),
    frames: Math.max(1, st.frames),
    width: st.W,
    height: st.H,
    snapshot,
  }
}

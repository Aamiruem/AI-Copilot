// Multi-object tracker (SORT-style): greedy IoU matching per class with a centre-distance fallback for fast motion,
// smoothed boxes, velocity, temporary IDs, enter/leave events, occlusion grace period and movement status.
// Boxes are normalised display coordinates {x, y, w, h} in 0..1.

export function iou(a, b) {
  const x1 = Math.max(a.x, b.x)
  const y1 = Math.max(a.y, b.y)
  const x2 = Math.min(a.x + a.w, b.x + b.w)
  const y2 = Math.min(a.y + a.h, b.y + b.h)
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1)
  const union = a.w * a.h + b.w * b.h - inter
  return union > 0 ? inter / union : 0
}

export const center = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })

export function movement(track) {
  const speed = Math.hypot(track.vx, track.vy)
  if (track.missing > 0) return 'occluded'
  if (track.growth > 0.25) return 'approaching'
  if (track.growth < -0.25) return 'moving away'
  if (speed < 0.06) return 'still'
  if (Math.abs(track.vx) >= Math.abs(track.vy)) return track.vx < 0 ? 'moving left' : 'moving right'
  return track.vy < 0 ? 'moving up' : 'moving down'
}

export class Tracker {
  constructor({ maxMissing = 12, minHits = 3, iouMin = 0.15 } = {}) {
    this.maxMissing = maxMissing
    this.minHits = minHits
    this.iouMin = iouMin
    this.tracks = []
    this.nextId = 1
  }

  reset() {
    this.tracks = []
  }

  /** dets: [{label, score, box}] ; t: ms timestamp. Returns {tracks (visible + occluded), events}. */
  update(dets, t) {
    const events = []
    const unmatched = new Set(dets.map((_, i) => i))
    const pairs = []
    for (const tr of this.tracks) {
      dets.forEach((d, i) => {
        if (d.label !== tr.label) return
        const o = iou(tr.box, d.box)
        const c1 = center(tr.box)
        const c2 = center(d.box)
        const dist = Math.hypot(c1.x - c2.x, c1.y - c2.y)
        const near = dist < Math.max(0.12, Math.sqrt(tr.box.w * tr.box.h) * 0.9)
        if (o >= this.iouMin || near) pairs.push({ tr, i, score: o + (near ? 0.5 - dist : 0) })
      })
    }
    pairs.sort((a, b) => b.score - a.score)
    const usedTracks = new Set()
    for (const { tr, i } of pairs) {
      if (usedTracks.has(tr) || !unmatched.has(i)) continue
      usedTracks.add(tr)
      unmatched.delete(i)
      const d = dets[i]
      const dt = Math.max(1, t - tr.lastSeen) / 1000
      const c0 = center(tr.box)
      const c1 = center(d.box)
      const a0 = tr.box.w * tr.box.h
      const a1 = d.box.w * d.box.h
      const k = 0.55 // box smoothing
      tr.box = {
        x: tr.box.x * (1 - k) + d.box.x * k,
        y: tr.box.y * (1 - k) + d.box.y * k,
        w: tr.box.w * (1 - k) + d.box.w * k,
        h: tr.box.h * (1 - k) + d.box.h * k,
      }
      tr.vx = tr.vx * 0.7 + ((c1.x - c0.x) / dt) * 0.3
      tr.vy = tr.vy * 0.7 + ((c1.y - c0.y) / dt) * 0.3
      tr.growth = tr.growth * 0.7 + (a0 > 0 ? (a1 - a0) / a0 / dt : 0) * 0.3
      tr.score = tr.score * 0.6 + d.score * 0.4
      tr.hits += 1
      tr.missing = 0
      tr.lastSeen = t
      tr.trail.push(c1)
      if (tr.trail.length > 30) tr.trail.shift()
      if (!tr.confirmed && tr.hits >= this.minHits) {
        tr.confirmed = true
        events.push({ type: 'enter', track: tr })
      }
    }
    for (const tr of this.tracks) if (!usedTracks.has(tr)) tr.missing += 1
    for (const i of unmatched) {
      const d = dets[i]
      this.tracks.push({
        id: this.nextId++,
        label: d.label,
        score: d.score,
        box: { ...d.box },
        vx: 0,
        vy: 0,
        growth: 0,
        hits: 1,
        missing: 0,
        firstSeen: t,
        lastSeen: t,
        confirmed: this.minHits <= 1,
        trail: [center(d.box)],
      })
      if (this.minHits <= 1) events.push({ type: 'enter', track: this.tracks[this.tracks.length - 1] })
    }
    const keep = []
    for (const tr of this.tracks) {
      if (tr.missing > this.maxMissing) {
        if (tr.confirmed) events.push({ type: 'leave', track: tr })
      } else keep.push(tr)
    }
    this.tracks = keep
    for (const tr of this.tracks) tr.motion = movement(tr)
    return { tracks: this.tracks.filter((tr) => tr.confirmed), events }
  }
}

// Body pose and face/eye/head analysis from MediaPipe landmarks (display coordinates, y grows downward).
// Everything here is geometry on visible keypoints and is reported as an estimate. Nothing infers emotions,
// identity, health or other personal characteristics.

const vis = (p) => p && (p.visibility ?? 1) > 0.5
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
function angle(a, b, c) {
  const v1 = { x: a.x - b.x, y: a.y - b.y }
  const v2 = { x: c.x - b.x, y: c.y - b.y }
  const cos = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y) || 1)
  return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI
}

// Display-side indices: MediaPipe's "left/right" are the subject's; on a mirrored display the subject's left
// appears on the left. We only report what is on which side of the screen.
const P = { nose: 0, ls: 11, rs: 12, le: 13, re: 14, lw: 15, rw: 16, lh: 23, rh: 24, lk: 25, rk: 26, la: 27, ra: 28 }

/** One person's pose: posture, raised hands, pointing, facing and (with history) motion. */
export function analyzePose(lm, history = [], t = 0) {
  const g = (k) => lm[P[k]]
  const out = {
    posture: 'unknown',
    activities: [],
    raised: 0,
    facing: 'unknown',
    motion: 'still',
    bodyVisible: 'partial',
  }
  if (!vis(g('ls')) || !vis(g('rs'))) return out
  const sh = mid(g('ls'), g('rs'))
  const shW = Math.abs(g('ls').x - g('rs').x) || 0.01
  const hipsVis = vis(g('lh')) && vis(g('rh'))
  const kneesVis = vis(g('lk')) || vis(g('rk'))
  const hp = hipsVis ? mid(g('lh'), g('rh')) : null

  // posture
  if (hipsVis && kneesVis) {
    const side = vis(g('lk')) ? ['lh', 'lk', 'la'] : ['rh', 'rk', 'ra']
    const hip = g(side[0])
    const knee = g(side[1])
    const ankle = g(side[2])
    const thighDx = Math.abs(knee.x - hip.x)
    const thighDy = knee.y - hip.y
    const kneeAngle = vis(ankle) ? angle(hip, knee, ankle) : null
    const torsoLean = (Math.atan2(Math.abs(sh.x - hp.x), Math.abs(hp.y - sh.y)) * 180) / Math.PI
    if (thighDy < thighDx * 0.9 || (kneeAngle !== null && kneeAngle < 120)) out.posture = 'sitting'
    else if (torsoLean > 40) out.posture = 'bending'
    else out.posture = 'standing'
    out.bodyVisible = vis(ankle) ? 'full' : 'most'
  } else if (hipsVis) {
    out.posture = 'upper body visible'
  } else out.posture = 'upper body visible'

  // raised hands and pointing
  for (const [w, e, s] of [
    ['lw', 'le', 'ls'],
    ['rw', 're', 'rs'],
  ]) {
    const wr = g(w)
    if (!vis(wr)) continue
    if (wr.y < g(s).y - shW * 0.25) {
      out.raised += 1
    } else if (vis(g(e))) {
      const straight = angle(g(s), g(e), wr) > 150
      if (straight && Math.abs(wr.x - g(s).x) > shW * 0.9)
        out.activities.push(`pointing ${wr.x < g(s).x ? 'left' : 'right'}`)
    }
  }
  if (out.raised === 2) out.activities.push('both hands raised')
  else if (out.raised === 1) out.activities.push('a hand raised')

  // facing
  const nose = g('nose')
  if (!vis(nose)) out.facing = 'away from the camera'
  else {
    const off = (nose.x - sh.x) / shW
    out.facing = off < -0.35 ? 'turned left' : off > 0.35 ? 'turned right' : 'facing the camera'
  }

  // motion from history [{t, cx, cy, w, facing}]
  const now = { t, cx: (hp || sh).x, cy: (hp || sh).y, w: shW, facing: out.facing }
  const h = history.filter((e) => t - e.t < 1200)
  if (h.length >= 4) {
    const a = h[0]
    const dt = (t - a.t) / 1000 || 1
    const vx = (now.cx - a.cx) / dt
    const vy = (now.cy - a.cy) / dt
    const grow = (now.w - a.w) / a.w / dt
    const speed = Math.hypot(vx, vy)
    if (Math.abs(grow) > 0.25 && Math.abs(grow) > speed * 2) out.motion = grow > 0 ? 'approaching' : 'moving away'
    else if (speed > 0.9) out.motion = 'running'
    else if (speed > 0.18)
      out.motion = Math.abs(vx) > Math.abs(vy) ? (vx < 0 ? 'moving left' : 'moving right') : 'moving'
    if (vy < -0.8 && out.posture === 'standing') out.motion = 'jumping'
    const turnedEarlier = h.some((e) => e.facing === 'facing the camera')
    if (turnedEarlier && out.facing === 'away from the camera') out.activities.push('turned around')
    if (out.posture === 'standing' && speed > 0.18 && speed <= 0.9) out.activities.push('walking')
  }
  if (out.motion === 'running') out.activities.push('running')
  out.sample = now
  return out
}

// ------------------------------------------------------------------ face, eyes, head
const F = {
  nose: 1,
  cheekL: 234,
  cheekR: 454,
  eyeTop: 159,
  eyeBottom: 145,
  mouth: 13,
  forehead: 10,
  chin: 152,
  e1o: 33,
  e1i: 133,
  e2i: 362,
  e2o: 263,
  iris1: 468,
  iris2: 473,
  e1t: 159,
  e1b: 145,
  e2t: 386,
  e2b: 374,
}

/**
 * What the face shows right now, from MediaPipe's blendshape scores: a visible expression, not an inner feeling.
 * Returns null when no scores came with the face.
 */
export function readExpression(bs) {
  if (!Object.keys(bs).length) return null
  const both = (k) => ((bs[`${k}Left`] ?? 0) + (bs[`${k}Right`] ?? 0)) / 2
  const raised = Math.max(bs.browInnerUp ?? 0, both('browOuterUp'))
  if (both('mouthSmile') > 0.4) return 'smiling'
  if ((bs.jawOpen ?? 0) > 0.3 && raised > 0.35) return 'surprised'
  if (both('mouthFrown') > 0.25 || ((bs.browInnerUp ?? 0) > 0.5 && (bs.mouthShrugLower ?? 0) > 0.4)) return 'sad'
  if (both('browDown') > 0.45) return 'tense'
  return 'neutral'
}

/** Head direction, gaze, blink state from 478 face landmarks + blendshapes. */
export function analyzeFace(lm, blend = []) {
  const p = (k) => lm[F[k]]
  const bs = Object.fromEntries(blend.map((c) => [c.categoryName, c.score]))
  const left = p('cheekL').x < p('cheekR').x ? p('cheekL') : p('cheekR')
  const right = left === p('cheekL') ? p('cheekR') : p('cheekL')
  const yaw = (p('nose').x - left.x) / (right.x - left.x || 0.01) - 0.5 // <0: nose toward screen-left
  const eyeMidY = (p('e1t').y + p('e2t').y) / 2
  const pitch = (p('nose').y - eyeMidY) / (p('chin').y - eyeMidY || 0.01) // ~0.4 level; smaller = looking up
  const head =
    yaw < -0.12
      ? 'turned left'
      : yaw > 0.12
        ? 'turned right'
        : pitch < 0.3
          ? 'tilted up'
          : pitch > 0.55
            ? 'tilted down'
            : 'facing forward'
  let gaze = 'unknown'
  if (lm.length > 473) {
    const ratio = (iris, a, b) => {
      const l = a.x < b.x ? a : b
      const r = l === a ? b : a
      return (iris.x - l.x) / (r.x - l.x || 0.01)
    }
    const h = (ratio(p('iris1'), p('e1o'), p('e1i')) + ratio(p('iris2'), p('e2i'), p('e2o'))) / 2
    const v1 = (p('iris1').y - p('e1t').y) / (p('e1b').y - p('e1t').y || 0.01)
    const v2 = (p('iris2').y - p('e2t').y) / (p('e2b').y - p('e2t').y || 0.01)
    const v = (v1 + v2) / 2
    gaze =
      h < 0.4
        ? 'looking left'
        : h > 0.6
          ? 'looking right'
          : v < 0.3
            ? 'looking up'
            : v > 0.75
              ? 'looking down'
              : 'looking at the camera'
  }
  const eyesClosed = (bs.eyeBlinkLeft ?? 0) > 0.5 && (bs.eyeBlinkRight ?? 0) > 0.5
  return { head, gaze, yaw, pitch, eyesClosed, expression: readExpression(bs) }
}

/** Tracks blinks and head nod / shake from successive face analyses. */
export class FaceMotion {
  constructor() {
    this.closedAt = 0
    this.blinks = []
    this.hist = []
    this.looks = [] // expressions of the last 1.5 s: the most frequent one counts, so a flicker changes nothing
  }

  feed(t, f) {
    const events = []
    if (f.eyesClosed && !this.closedAt) this.closedAt = t
    if (!f.eyesClosed && this.closedAt) {
      if (t - this.closedAt < 450) this.blinks.push(t)
      this.closedAt = 0
    }
    this.blinks = this.blinks.filter((b) => t - b < 60000)
    this.hist = this.hist.filter((e) => t - e.t < 1400)
    this.hist.push({ t, yaw: f.yaw, pitch: f.pitch })
    const osc = (key, amp) => {
      let turns = 0
      let dir = 0
      let lo = Infinity
      let hi = -Infinity
      for (let i = 1; i < this.hist.length; i++) {
        const v = this.hist[i][key] - this.hist[i - 1][key]
        lo = Math.min(lo, this.hist[i][key])
        hi = Math.max(hi, this.hist[i][key])
        if (Math.abs(v) < amp / 8) continue
        if (dir && Math.sign(v) !== dir) turns += 1
        dir = Math.sign(v)
      }
      return turns >= 2 && hi - lo > amp
    }
    if (this.hist.length >= 8) {
      if (osc('pitch', 0.12) && !osc('yaw', 0.08)) {
        events.push('nod')
        this.hist = []
      } else if (osc('yaw', 0.12)) {
        events.push('head_shake')
        this.hist = []
      }
    }
    this.looks = this.looks.filter((e) => t - e.t < 1500)
    if (f.expression) this.looks.push({ t, look: f.expression })
    const votes = {}
    for (const { look } of this.looks) votes[look] = (votes[look] || 0) + 1
    const expression = Object.keys(votes).sort((a, b) => votes[b] - votes[a])[0] || null
    return { events, blinksPerMin: this.blinks.length, expression }
  }
}

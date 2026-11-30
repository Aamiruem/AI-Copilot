// Hand gesture recognition on top of MediaPipe's hand landmarks (21 points, display coordinates).
// Static gestures combine MediaPipe's trained gesture classifier (Thumb_Up, Victory, ...) with landmark geometry
// (finger counting, pointing direction). Dynamic gestures (wave, swipes, pinch, spread, open-close, circle,
// hands raised) come from short motion histories. Accidental-activation protection: a gesture fires only after
// it is held steadily for `holdMs` with score >= minScore, then that gesture is blocked for `cooldownMs` and
// must be released before it can fire again.

export const GESTURE_LABELS = {
  open_palm: 'Open palm',
  fist: 'Closed fist',
  thumbs_up: 'Thumbs up',
  thumbs_down: 'Thumbs down',
  point_up: 'Point up / one finger',
  point_left: 'Point left',
  point_right: 'Point right',
  point_down: 'Point down',
  victory: 'Two fingers / victory',
  three_fingers: 'Three fingers',
  four_fingers: 'Four fingers',
  i_love_you: 'I-love-you sign',
  pinch: 'Pinch (close)',
  spread: 'Spread (pinch open)',
  wave: 'Wave',
  swipe_left: 'Swipe left',
  swipe_right: 'Swipe right',
  swipe_up: 'Swipe up',
  swipe_down: 'Swipe down',
  open_close: 'Open → close → open',
  circle: 'Circle with finger',
  hand_raised: 'Hand raised',
  both_hands_raised: 'Both hands raised',
  nod: 'Head nod',
  head_shake: 'Head shake',
}
export const DYNAMIC = new Set([
  'pinch',
  'spread',
  'wave',
  'swipe_left',
  'swipe_right',
  'swipe_up',
  'swipe_down',
  'open_close',
  'circle',
  'nod',
  'head_shake',
])
const POSE_LEVEL = new Set(['hand_raised', 'both_hands_raised'])

const d2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
function angle(a, b, c) {
  const v1 = { x: a.x - b.x, y: a.y - b.y }
  const v2 = { x: c.x - b.x, y: c.y - b.y }
  const cos = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y) || 1)
  return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI
}

/** Which fingers are extended: [thumb, index, middle, ring, pinky]. */
export function fingerStates(lm) {
  const w = lm[0]
  const finger = (mcp, pip, tip) => d2(lm[tip], w) > d2(lm[pip], w) * 1.12 && angle(lm[mcp], lm[pip], lm[tip]) > 140
  const thumb = d2(lm[4], lm[5]) > d2(lm[3], lm[5]) * 1.15 && angle(lm[2], lm[3], lm[4]) > 140
  return [thumb, finger(5, 6, 8), finger(9, 10, 12), finger(13, 14, 16), finger(17, 18, 20)]
}

export const palmSize = (lm) => d2(lm[0], lm[9]) || 0.1

const BUILTIN = {
  Thumb_Up: 'thumbs_up',
  Thumb_Down: 'thumbs_down',
  Closed_Fist: 'fist',
  Open_Palm: 'open_palm',
  Victory: 'victory',
  ILoveYou: 'i_love_you',
}

/** Static gesture for one hand: {gesture, score, fingers, source}. */
export function classifyHand(lm, builtin) {
  const f = fingerStates(lm)
  const [th, ix, md, rg, pk] = f
  const count = [ix, md, rg, pk].filter(Boolean).length
  if (builtin && builtin.score >= 0.55 && BUILTIN[builtin.categoryName]) {
    return { gesture: BUILTIN[builtin.categoryName], score: builtin.score, fingers: f, source: 'model' }
  }
  let g = null
  if (ix && !md && !rg && !pk) {
    const v = { x: lm[8].x - lm[5].x, y: lm[8].y - lm[5].y }
    if (Math.abs(v.x) > Math.abs(v.y) * 1.2) g = v.x < 0 ? 'point_left' : 'point_right'
    else g = v.y < 0 ? 'point_up' : 'point_down'
    if (builtin?.categoryName === 'Pointing_Up' && g === 'point_up') {
      return { gesture: g, score: builtin.score, fingers: f, source: 'model' }
    }
  } else if (ix && md && !rg && !pk) g = 'victory'
  else if (ix && md && rg && !pk) g = 'three_fingers'
  else if (count === 4 && !th) g = 'four_fingers'
  else if (count === 4 && th) g = 'open_palm'
  else if (ix && pk && !md && !rg && th) g = 'i_love_you'
  else if (count === 0 && th) g = lm[4].y < lm[2].y ? 'thumbs_up' : 'thumbs_down'
  else if (count === 0 && !th) g = 'fist'
  return g ? { gesture: g, score: 0.8, fingers: f, source: 'geometry' } : { gesture: null, score: 0, fingers: f }
}

/**
 * Turns per-frame hand observations into stable gesture events.
 * feed(t, hands, extras) -> [{gesture, score, hand}] events that fired this frame.
 */
export class GestureEngine {
  constructor(opts = {}) {
    this.set(opts)
    this.hist = new Map() // hand key -> [{t, g, score, wrist, tip, palm, pinch, open}]
    this.hold = new Map() // key -> {g, since, wrist}
    this.lastFire = new Map() // gesture -> t
    this.released = new Map() // gesture -> released since last fire
    this.raisedSince = { one: 0, both: 0 }
  }

  set({ holdMs = 600, cooldownMs = 1500, minScore = 0.6 } = {}) {
    this.holdMs = holdMs
    this.cooldownMs = cooldownMs
    this.minScore = minScore
  }

  canFire(g, t) {
    if (t - (this.lastFire.get(g) ?? -1e9) < this.cooldownMs) return false
    if (!DYNAMIC.has(g) && this.released.get(g) === false) return false
    return true
  }

  fire(g, t, score, hand, out) {
    if (!this.canFire(g, t)) return
    this.lastFire.set(g, t)
    this.released.set(g, false)
    out.push({ gesture: g, score, hand })
  }

  /** hands: [{key, lm, static: {gesture, score}}]; extras: {raised: count of raised hands (pose), head: events} */
  feed(t, hands, extras = {}) {
    const out = []
    const seen = new Set()
    const present = new Set() // static hand gestures shown by any hand this frame
    for (const h of hands) {
      seen.add(h.key)
      const lm = h.lm
      const palm = palmSize(lm)
      const st = h.static || {}
      const entry = {
        t,
        g: st.score >= this.minScore ? st.gesture : null,
        score: st.score || 0,
        wrist: { x: lm[0].x, y: lm[0].y },
        tip: { x: lm[8].x, y: lm[8].y },
        palm,
        pinch: d2(lm[4], lm[8]) / palm,
        middleOut: Boolean(st.fingers?.[2]), // pinch/spread are made with the middle finger extended (not a fist)
      }
      const hist = (this.hist.get(h.key) || []).filter((e) => t - e.t < 1600)
      hist.push(entry)
      this.hist.set(h.key, hist)

      // ---- static: held steadily for holdMs
      if (entry.g) present.add(entry.g)
      const cur = this.hold.get(h.key)
      if (entry.g && cur && cur.g === entry.g) {
        const moved = d2(cur.wrist, entry.wrist) / palm
        if (moved > 0.9) this.hold.set(h.key, { g: entry.g, since: t, wrist: entry.wrist })
        else if (t - cur.since >= this.holdMs && !cur.fired) {
          cur.fired = true
          this.fire(entry.g, t, entry.score, h.key, out)
        }
      } else {
        this.hold.set(h.key, entry.g ? { g: entry.g, since: t, wrist: entry.wrist } : null)
      }

      // ---- dynamic
      const recent = hist.filter((e) => t - e.t < 450)
      if (recent.length >= 4) {
        const a = recent[0]
        const dx = (entry.wrist.x - a.wrist.x) / palm
        const dy = (entry.wrist.y - a.wrist.y) / palm
        const notFist = recent.filter((e) => e.g !== 'fist').length / recent.length > 0.7
        if (notFist && Math.max(Math.abs(dx), Math.abs(dy)) > 2.4) {
          const g =
            Math.abs(dx) > Math.abs(dy) * 1.5
              ? dx < 0
                ? 'swipe_left'
                : 'swipe_right'
              : Math.abs(dy) > Math.abs(dx) * 1.5
                ? dy < 0
                  ? 'swipe_up'
                  : 'swipe_down'
                : null
          if (g) {
            this.fire(g, t, 0.8, h.key, out)
            hist.length = 0 // a swipe consumes the motion
          }
        }
      }
      const win = hist.filter((e) => t - e.t < 1300)
      if (
        win.length >= 8 &&
        win.filter((e) => e.g === 'open_palm' || e.g === 'four_fingers').length / win.length > 0.6
      ) {
        let turns = 0
        let dir = 0
        let minX = 1
        let maxX = 0
        for (let i = 1; i < win.length; i++) {
          const v = win[i].wrist.x - win[i - 1].wrist.x
          minX = Math.min(minX, win[i].wrist.x)
          maxX = Math.max(maxX, win[i].wrist.x)
          if (Math.abs(v) < 0.003) continue
          const s = Math.sign(v)
          if (dir && s !== dir) turns += 1
          dir = s
        }
        if (turns >= 3 && (maxX - minX) / palm > 0.5 && (maxX - minX) / palm < 3) this.fire('wave', t, 0.8, h.key, out)
      }
      // pinch close / spread open within 700 ms
      const pw = hist.filter((e) => t - e.t < 700)
      if (pw.length >= 3 && pw[0].middleOut && entry.middleOut) {
        const first = pw[0].pinch
        if (first > 0.6 && entry.pinch < 0.25) this.fire('pinch', t, 0.8, h.key, out)
        if (first < 0.25 && entry.pinch > 0.7) this.fire('spread', t, 0.8, h.key, out)
      }
      // open -> fist -> open within 1.5 s
      const seq = []
      for (const e of hist)
        if (e.g && (e.g === 'open_palm' || e.g === 'fist') && seq[seq.length - 1] !== e.g) seq.push(e.g)
      const fists = hist.filter((e) => e.g === 'fist')
      const quickFist = fists.length && fists[fists.length - 1].t - fists[0].t < 600
      if (quickFist && seq.slice(-3).join() === 'open_palm,fist,open_palm') {
        this.fire('open_close', t, 0.8, h.key, out)
        hist.length = 0
      }
      // circle drawn with the index finger
      const cw = hist.filter(
        (e) =>
          t - e.t < 1500 &&
          (e.g === 'point_up' || e.g === 'point_left' || e.g === 'point_right' || e.g === 'point_down'),
      )
      if (cw.length >= 10) {
        const cx = cw.reduce((s, e) => s + e.tip.x, 0) / cw.length
        const cy = cw.reduce((s, e) => s + e.tip.y, 0) / cw.length
        const r = cw.reduce((s, e) => s + Math.hypot(e.tip.x - cx, e.tip.y - cy), 0) / cw.length
        let sweep = 0
        for (let i = 1; i < cw.length; i++) {
          let da =
            Math.atan2(cw[i].tip.y - cy, cw[i].tip.x - cx) - Math.atan2(cw[i - 1].tip.y - cy, cw[i - 1].tip.x - cx)
          if (da > Math.PI) da -= 2 * Math.PI
          if (da < -Math.PI) da += 2 * Math.PI
          sweep += da
        }
        if (Math.abs(sweep) > 1.7 * Math.PI && r / palm > 0.5) {
          this.fire('circle', t, 0.75, h.key, out)
          hist.length = 0
        }
      }
    }
    // a static hand gesture re-arms only once no hand shows it any more; raised hands re-arm below, head events are dynamic
    for (const [g, rel] of this.released) {
      if (rel === false && !DYNAMIC.has(g) && !POSE_LEVEL.has(g) && !present.has(g)) this.released.set(g, true)
    }
    for (const k of [...this.hist.keys()])
      if (!seen.has(k)) {
        this.hist.delete(k)
        this.hold.delete(k)
      }
    // hands raised (from pose, or a hand in the top fifth of the frame), held like a static gesture
    const raised = extras.raised ?? hands.filter((h) => h.lm[0].y < 0.2).length
    for (const [kind, n] of [
      ['both', 2],
      ['one', 1],
    ]) {
      if (raised >= n) {
        this.raisedSince[kind] = this.raisedSince[kind] || t
        if (t - this.raisedSince[kind] >= this.holdMs) {
          const g = kind === 'both' ? 'both_hands_raised' : 'hand_raised'
          if (kind === 'one' && raised >= 2) continue
          if (this.released.get(g) !== false) this.fire(g, t, 0.8, 'pose', out)
        }
      } else {
        this.raisedSince[kind] = 0
        this.released.set(kind === 'both' ? 'both_hands_raised' : 'hand_raised', true)
      }
    }
    for (const e of extras.head || []) this.fire(e, t, 0.75, 'head', out)
    return out
  }
}

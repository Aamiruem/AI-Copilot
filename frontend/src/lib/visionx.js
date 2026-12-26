// VisionX helpers. Detection runs on this device with MediaPipe EfficientDet (COCO, 80 everyday object types); the
// verification decision is made by the server from the evidence collected here (see backend services/visionx.py).
// Everything shown is measured: detection time, frame rate, confidence. Nothing is simulated.
import { api, download } from './api'
import { loadObjects } from './vision/models'
import * as scene from './vision/scene'

export const COCO = [
  'person', 'bicycle', 'car', 'motorcycle', 'airplane', 'bus', 'train', 'truck', 'boat', 'traffic light',
  'fire hydrant', 'stop sign', 'parking meter', 'bench', 'bird', 'cat', 'dog', 'horse', 'sheep', 'cow', 'elephant',
  'bear', 'zebra', 'giraffe', 'backpack', 'umbrella', 'handbag', 'tie', 'suitcase', 'frisbee', 'skis', 'snowboard',
  'sports ball', 'kite', 'baseball bat', 'baseball glove', 'skateboard', 'surfboard', 'tennis racket', 'bottle',
  'wine glass', 'cup', 'fork', 'knife', 'spoon', 'bowl', 'banana', 'apple', 'sandwich', 'orange', 'broccoli',
  'carrot', 'hot dog', 'pizza', 'donut', 'cake', 'chair', 'couch', 'potted plant', 'bed', 'dining table', 'toilet',
  'tv', 'laptop', 'mouse', 'remote', 'keyboard', 'cell phone', 'microwave', 'oven', 'toaster', 'sink',
  'refrigerator', 'book', 'clock', 'vase', 'scissors', 'teddy bear', 'hair drier', 'toothbrush',
] // prettier-ignore

export const PEOPLE = new Set(['person'])
export const VEHICLES = new Set(['bicycle', 'car', 'motorcycle', 'bus', 'train', 'truck', 'boat', 'airplane'])

export const MODELS = {
  lite0: { name: 'EfficientDet Lite0', hint: 'Fast. Best on phones and older PCs.' },
  lite2: { name: 'EfficientDet Lite2', hint: 'More accurate, about 3x slower.' },
}

// Categorical colours (validated set, dark steps). A label keeps its colour for the whole session; labels past the
// eighth share a neutral grey and are always named on screen, so identity never rests on colour alone.
export const PALETTE = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263']
const slots = new Map()
export function colorFor(label) {
  if (!slots.has(label)) slots.set(label, slots.size < PALETTE.length ? PALETTE[slots.size] : '#8b95a7')
  return slots.get(label)
}

export const pct = (v) => `${Math.round((v || 0) * 100)}%`
export const nice = (label) => scene.friendly(label)

// ------------------------------------------------------------------------------------------- the detector
let shared = null // {model, promise}
let lastTs = 0

/** One detector for the page (VIDEO mode works for still images too: it keeps no state between frames). */
export function getDetector(model = 'lite0') {
  if (shared?.model === model) return shared.promise
  const old = shared
  const promise = loadObjects(model, 0.2, 40)
    .then((d) => {
      // the first run compiles GPU shaders (seconds); do it now so measured detection times are real ones
      try {
        const c = document.createElement('canvas')
        c.width = 64
        c.height = 64
        c.getContext('2d')?.fillRect(0, 0, 64, 64)
        lastTs = Math.max(lastTs + 1, Math.floor(performance.now()))
        d.task.detectForVideo(c, lastTs)
      } catch {
        /* warm-up is best effort */
      }
      return d
    })
    .catch((e) => {
      if (shared?.promise === promise) shared = null
      throw e
    })
  shared = { model, promise }
  old?.promise.then((d) => d.task.close?.()).catch(() => {})
  return promise
}

/** Detect on a video, image or canvas. Returns {dets: [{label, score, box}], ms}; boxes are 0..1 of the frame. */
export function detectFrame(detector, source, W, H, { mirrored = false } = {}) {
  const t0 = performance.now()
  lastTs = Math.max(lastTs + 1, Math.floor(t0))
  const res = detector.task.detectForVideo(source, lastTs)
  const ms = performance.now() - t0
  return { dets: toDets(res, W, H, mirrored), ms }
}

export function toDets(res, W, H, mirrored = false) {
  return (res?.detections || []).map((d) => {
    const b = d.boundingBox
    const c = d.categories[0]
    const x = b.originX / W
    const w = b.width / W
    return {
      label: c.categoryName,
      score: c.score,
      box: { x: mirrored ? 1 - x - w : x, y: b.originY / H, w, h: b.height / H },
    }
  })
}

// ------------------------------------------------------------------------------------------- drawing
/** Boxes, labels ("#id label 91%"), optional movement trails. Canvas is sized to the displayed media. */
export function drawBoxes(canvas, items, { trails = false, selected = null } = {}) {
  const ctx = canvas.getContext('2d')
  const W = canvas.width
  const H = canvas.height
  ctx.clearRect(0, 0, W, H)
  const font = Math.max(11, Math.round(Math.min(W, H) / 42))
  ctx.font = `600 ${font}px Inter, system-ui, sans-serif`
  ctx.textBaseline = 'top'
  for (const o of items) {
    const col = colorFor(o.label)
    const x = o.box.x * W
    const y = o.box.y * H
    const w = o.box.w * W
    const h = o.box.h * H
    if (trails && o.trail?.length > 1) {
      ctx.strokeStyle = col
      ctx.globalAlpha = 0.7
      ctx.lineWidth = 2
      ctx.beginPath()
      o.trail.forEach((p, i) => (i ? ctx.lineTo(p.x * W, p.y * H) : ctx.moveTo(p.x * W, p.y * H)))
      ctx.stroke()
      ctx.globalAlpha = 1
    }
    ctx.lineWidth = o.id != null && o.id === selected ? 3 : 2
    ctx.strokeStyle = col
    ctx.strokeRect(x, y, w, h)
    const text = `${o.id != null ? `#${o.id} ` : ''}${o.label} ${pct(o.score)}`
    const tw = ctx.measureText(text).width + 10
    const th = font + 8
    const ty = y - th < 0 ? y : y - th
    ctx.fillStyle = col
    ctx.fillRect(x - 1, ty, tw, th)
    ctx.fillStyle = '#fff'
    ctx.fillText(text, x + 4, ty + 4)
  }
}

// ------------------------------------------------------------------------------------------- picture quality
function grey(source, sw, sh, size = 160) {
  const scale = Math.min(1, size / Math.max(sw, sh))
  const w = Math.max(8, Math.round(sw * scale))
  const h = Math.max(8, Math.round(sh * scale))
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(source, 0, 0, w, h)
  const { data } = ctx.getImageData(0, 0, w, h)
  const g = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) g[i] = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) / 255
  return { g, w, h, data }
}

/** Measured picture quality: brightness (mean light, 0..1) and sharpness (Laplacian variance, scaled to 0..1). */
export function quality(source, sw, sh) {
  const { g, w, h } = grey(source, sw, sh)
  return qualityOf(g, w, h)
}

export function qualityOf(g, w, h) {
  let sum = 0
  for (let i = 0; i < g.length; i++) sum += g[i]
  let n = 0
  let mean = 0
  let m2 = 0
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      const lap = (g[i - 1] + g[i + 1] + g[i - w] + g[i + w] - 4 * g[i]) * 255
      n += 1
      const d = lap - mean
      mean += d / n
      m2 += d * (lap - mean)
    }
  const variance = n > 1 ? m2 / (n - 1) : 0
  return { brightness: +(sum / g.length).toFixed(3), sharpness: +Math.min(1, variance / 500).toFixed(3) }
}

// ------------------------------------------------------------------------------------------- reference matching
/** Colour histogram (4 bins per channel) and a 64-bit difference hash of a picture region. */
export function signature(source, sw, sh, crop) {
  const c = document.createElement('canvas')
  const cx = crop ? crop.x * sw : 0
  const cy = crop ? crop.y * sh : 0
  const cw = Math.max(1, crop ? crop.w * sw : sw)
  const ch = Math.max(1, crop ? crop.h * sh : sh)
  c.width = 64
  c.height = 64
  const ctx = c.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(source, cx, cy, cw, ch, 0, 0, 64, 64)
  const { data } = ctx.getImageData(0, 0, 64, 64)
  const hist = new Float32Array(64)
  for (let i = 0; i < data.length; i += 4) hist[(data[i] >> 6) * 16 + (data[i + 1] >> 6) * 4 + (data[i + 2] >> 6)] += 1
  for (let i = 0; i < 64; i++) hist[i] /= 64 * 64
  const s = document.createElement('canvas')
  s.width = 9
  s.height = 8
  const sctx = s.getContext('2d', { willReadFrequently: true })
  sctx.drawImage(c, 0, 0, 9, 8)
  const px = sctx.getImageData(0, 0, 9, 8).data
  const bits = []
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      const a = px[(y * 9 + x) * 4] + px[(y * 9 + x) * 4 + 1] + px[(y * 9 + x) * 4 + 2]
      const b = px[(y * 9 + x + 1) * 4] + px[(y * 9 + x + 1) * 4 + 1] + px[(y * 9 + x + 1) * 4 + 2]
      bits.push(a > b ? 1 : 0)
    }
  return { hist, bits }
}

/** 0..1 visual similarity: half colour (histogram intersection), half layout (hash agreement). Not proof of identity. */
export function similarity(a, b) {
  let inter = 0
  for (let i = 0; i < 64; i++) inter += Math.min(a.hist[i], b.hist[i])
  let same = 0
  for (let i = 0; i < 64; i++) same += a.bits[i] === b.bits[i] ? 1 : 0
  const layout = Math.max(0, (same / 64 - 0.5) * 2) // 50% agreement is chance level
  return +(0.5 * inter + 0.5 * layout).toFixed(3)
}

// ------------------------------------------------------------------------------------------- summaries
export function summarise(objects) {
  const counts = {}
  let sum = 0
  for (const o of objects) {
    counts[o.label] = (counts[o.label] || 0) + 1
    sum += o.score
  }
  const top = objects.reduce((best, o) => (!best || o.score > best.score ? o : best), null)
  return { counts, total: objects.length, avg: objects.length ? sum / objects.length : 0, top }
}

/** Plain-language answers about what was detected. Uses only the detections; says so when it cannot tell. */
export function ask(question, objects, expected = []) {
  const q = question.toLowerCase().trim()
  const s = summarise(objects)
  const list = Object.entries(s.counts).sort((a, b) => b[1] - a[1])
  if (!objects.length) return 'Nothing is detected yet. Start the camera or add a picture first.'
  if (/how many|count|number of/.test(q)) {
    const label = COCO.find((l) => q.includes(l) || q.includes(nice(l)) || q.includes(`${l}s`))
    if (label) return `${s.counts[label] || 0} ${scene.plural(nice(label), s.counts[label] || 0)} detected.`
    return `${s.total} objects detected: ${list.map(([l, n]) => scene.phrase(nice(l), n)).join(', ')}.`
  }
  if (/highest|most (confident|sure)|best/.test(q) && s.top)
    return `The ${nice(s.top.label)} has the highest confidence, ${pct(s.top.score)}.`
  if (/missing|absent/.test(q)) {
    if (!expected.length) return 'Add the objects you expect on the Verify page, then I can say what is missing.'
    const miss = expected.filter((e) => (s.counts[e.label] || 0) < (e.min ?? 1))
    return miss.length ? `Missing: ${miss.map((e) => nice(e.label)).join(', ')}.` : 'Nothing expected is missing.'
  }
  if (/unexpected|extra|shouldn.?t be/.test(q)) {
    if (!expected.length) return 'Add the objects you expect on the Verify page, then I can say what is unexpected.'
    const want = new Set(expected.map((e) => e.label))
    const extra = list.filter(([l]) => !want.has(l)).map(([l]) => nice(l))
    return extra.length ? `Unexpected: ${extra.join(', ')}.` : 'No unexpected objects.'
  }
  if (/moving|move|still|stationary/.test(q)) {
    const moving = objects.filter((o) => o.motion && o.motion !== 'still' && o.motion !== 'occluded')
    if (!objects.some((o) => o.motion)) return 'Movement is only measured on the live camera and in videos.'
    return moving.length
      ? `Moving: ${moving.map((o) => `${nice(o.label)} #${o.id} (${o.motion})`).join(', ')}.`
      : 'Everything in view is still.'
  }
  if (/damag|broken|defect|crack|scratch|authentic|fake|real/.test(q))
    return 'The detector names object types only. It cannot see damage or prove that something is genuine. Use a reference image on the Verify page and have a person review it.'
  const label = COCO.find((l) => new RegExp(`\\b(${l}|${nice(l)})s?\\b`).test(q))
  if (label && /is there|are there|any|do you see|present|visible/.test(q)) {
    const n = s.counts[label] || 0
    return n ? `Yes, ${scene.phrase(nice(label), n)} detected.` : `No ${nice(label)} detected.`
  }
  return scene.describe({ objects })
}

// ------------------------------------------------------------------------------------------- API
const P = '/api/visionx'
export const vx = {
  saveRecord: (body) => api(`${P}/records`, { method: 'POST', json: body }),
  records: (params = {}) => api(`${P}/records?${new URLSearchParams(params)}`),
  record: (id) => api(`${P}/records/${id}`),
  deleteRecord: (id) => api(`${P}/records/${id}`, { method: 'DELETE' }),
  check: (body) => api(`${P}/checks`, { method: 'POST', json: body }),
  checks: (params = {}) => api(`${P}/checks?${new URLSearchParams(params)}`),
  review: (id, decision, note = '') => api(`${P}/checks/${id}/review`, { method: 'POST', json: { decision, note } }),
  stats: (days = 7) => api(`${P}/stats?days=${days}`),
  settings: () => api(`${P}/settings`),
  saveSettings: (body) => api(`${P}/settings`, { method: 'PUT', json: body }),
  clear: () => api(`${P}/data`, { method: 'DELETE' }),
  exportCsv: (kind, days) => download(`${P}/export.csv?kind=${kind}&days=${days}`, `visionx-${kind}.csv`),
}

/** Box as [x, y, w, h] in 0..1 with 4 decimals, the shape the server stores. */
export const boxArr = (b) => [b.x, b.y, b.w, b.h].map((v) => +v.toFixed(4))

/** Small JPEG of a frame for the history (only stored when the user turned snapshots on). */
export function snapshotOf(source, sw, sh, max = 480) {
  const scale = Math.min(1, max / Math.max(sw, sh))
  const c = document.createElement('canvas')
  c.width = Math.round(sw * scale)
  c.height = Math.round(sh * scale)
  c.getContext('2d').drawImage(source, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', 0.72)
}

export const prefs = {
  get: () => {
    try {
      return {
        model: 'lite0',
        minScore: 0.5,
        trails: true,
        ...JSON.parse(localStorage.getItem('visionx.prefs') || '{}'),
      }
    } catch {
      return { model: 'lite0', minScore: 0.5, trails: true }
    }
  },
  set: (p) => localStorage.setItem('visionx.prefs', JSON.stringify(p)),
}

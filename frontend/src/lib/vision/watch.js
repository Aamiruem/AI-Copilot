// Watch mode: notices movement in the picture, and keeps a picture of each alert on this device.
//
// Movement is measured on a tiny grey copy of the frame, so it costs almost nothing and works in any language of
// objects: it also sees what the object detector has no name for.

export const GRID = [64, 36]
/** How much of the watched area must change before it counts. */
export const LEVELS = { low: 0.06, normal: 0.02, high: 0.006 }

export class MotionWatch {
  constructor() {
    this.reset()
  }
  reset() {
    this.base = null
    this.hits = 0
    this.warm = 0
  }
  /** grey: one byte for each cell of GRID. zone: {x,y,w,h} 0..1 or null. -> {moving, whole, area, box} */
  feed(grey, level = 'normal', zone = null) {
    const [W, H] = GRID
    const none = { moving: false, whole: false, area: 0, box: null }
    if (!this.base) {
      this.base = Float32Array.from(grey)
      return none
    }
    // a lamp or a cloud changes every cell by about the same amount: that is light, not movement
    let shift = 0
    for (let i = 0; i < grey.length; i++) shift += grey[i] - this.base[i]
    shift /= grey.length
    let seen = 0
    let hit = 0
    let [x0, y0, x1, y1] = [W, H, -1, -1]
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x
        const d = grey[i] - this.base[i]
        this.base[i] += d * 0.12
        if (zone) {
          const nx = (x + 0.5) / W
          const ny = (y + 0.5) / H
          if (nx < zone.x || nx > zone.x + zone.w || ny < zone.y || ny > zone.y + zone.h) continue
        }
        seen++
        if (Math.abs(d - shift) < 18) continue
        hit++
        x0 = Math.min(x0, x)
        x1 = Math.max(x1, x)
        y0 = Math.min(y0, y)
        y1 = Math.max(y1, y)
      }
    if (this.warm < 4) {
      this.warm++ // the camera is still setting its light
      return none
    }
    const area = seen ? hit / seen : 0
    this.hits = area >= (LEVELS[level] || LEVELS.normal) ? this.hits + 1 : 0
    return {
      moving: this.hits >= 2, // one odd frame is noise
      whole: area > 0.75,
      area,
      box: hit ? { x: x0 / W, y: y0 / H, w: (x1 - x0 + 1) / W, h: (y1 - y0 + 1) / H } : null,
    }
  }
}

/** Sharpness of a grey picture: how strongly neighbouring cells differ (variance of the Laplacian). */
export function sharpness(grey, w, h) {
  let sum = 0
  let sq = 0
  let n = 0
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      const v = 4 * grey[i] - grey[i - 1] - grey[i + 1] - grey[i - w] - grey[i + w]
      sum += v
      sq += v * v
      n++
    }
  return n ? sq / n - (sum / n) ** 2 : 0
}

export function greyOf(data) {
  const out = new Uint8Array(data.length / 4)
  for (let i = 0, j = 0; i < data.length; i += 4, j++)
    out[j] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
  return out
}

/** A steady tick that keeps going when the page is in the background, where normal timers are slowed down. */
export function ticker(ms, fn) {
  try {
    const src = `setInterval(() => postMessage(0), ${ms})`
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }))
    const w = new Worker(url)
    URL.revokeObjectURL(url)
    w.onmessage = fn
    return () => w.terminate()
  } catch {
    const t = setInterval(fn, ms)
    return () => clearInterval(t)
  }
}

// ---- pictures of alerts: only in this browser, the newest KEEP
export const KEEP = 60
let memory = [] // when the browser gives no storage (private window), they last until the page closes

const store = (mode, run) =>
  new Promise((ok, bad) => {
    const open = indexedDB.open('jarvis-eyes', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('evidence', { keyPath: 'id' })
    open.onerror = () => bad(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('evidence', mode)
      const req = run(tx.objectStore('evidence'))
      tx.oncomplete = () => (db.close(), ok(req?.result))
      tx.onerror = tx.onabort = () => (db.close(), bad(tx.error))
    }
  })
const newest = (list) => [...list].sort((a, b) => b.t - a.t || (b.id > a.id ? 1 : -1)).slice(0, KEEP)

export async function loadEvidence() {
  try {
    return newest(await store('readonly', (s) => s.getAll()))
  } catch {
    return newest(memory)
  }
}
export async function saveEvidence(item) {
  memory = newest([item, ...memory])
  try {
    await store('readwrite', (s) => s.put(item))
    const keys = await store('readonly', (s) => s.getAllKeys()) // ids start with the time, so they sort by age
    const old = keys.sort().slice(0, -KEEP)
    if (old.length) await store('readwrite', (s) => old.map((k) => s.delete(k))[0])
  } catch {
    /* kept in memory */
  }
}
export async function clearEvidence() {
  memory = []
  try {
    await store('readwrite', (s) => s.clear())
  } catch {
    /* nothing was stored */
  }
}

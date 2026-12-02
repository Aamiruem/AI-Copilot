// OCR (Tesseract.js, Apache-2.0) and QR codes (jsQR, Apache-2.0) — both run in the browser.
// Tesseract downloads its worker, engine and language data (English / Hindi) on first use.
import jsQR from 'jsqr'

let worker = null
let workerLangs = ''

/** Read text from a canvas. Returns {text, confidence (0-100), lines}. */
export async function readText(canvas, langs = 'eng') {
  const { createWorker } = await import('tesseract.js')
  if (!worker || workerLangs !== langs) {
    await worker?.terminate()
    // self-hosted worker + engine (see vite.config.js): the CSP allows scripts from this site only
    worker = await createWorker(langs, 1, {
      workerPath: '/tesseract/worker.min.js',
      corePath: '/tesseract/core',
      workerBlobURL: false,
    })
    workerLangs = langs
  }
  const { data } = await worker.recognize(canvas)
  const text = (data.text || '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return { text, confidence: Math.round(data.confidence || 0), lines: text.split('\n').filter((l) => l.trim()).length }
}

export async function closeOcr() {
  await worker?.terminate()
  worker = null
  workerLangs = ''
}

/** Prepare a frame region for OCR: crop, upscale small text, greyscale + contrast stretch. */
export function ocrCanvas(source, sw, sh, crop) {
  const c = crop || { x: 0, y: 0, w: 1, h: 1 }
  const sx = Math.max(0, c.x * sw)
  const sy = Math.max(0, c.y * sh)
  const cw = Math.min(sw - sx, c.w * sw)
  const ch = Math.min(sh - sy, c.h * sh)
  const scale = Math.max(1, Math.min(2.5, 1600 / Math.max(cw, ch)))
  const out = document.createElement('canvas')
  out.width = Math.round(cw * scale)
  out.height = Math.round(ch * scale)
  const g = out.getContext('2d', { willReadFrequently: true })
  g.drawImage(source, sx, sy, cw, ch, 0, 0, out.width, out.height)
  const img = g.getImageData(0, 0, out.width, out.height)
  const d = img.data
  let lo = 255
  let hi = 0
  for (let i = 0; i < d.length; i += 4) {
    const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
    d[i] = y
    if (y < lo) lo = y
    if (y > hi) hi = y
  }
  const span = Math.max(1, hi - lo)
  let sum = 0
  for (let i = 0; i < d.length; i += 4) sum += ((d[i] - lo) / span) * 255
  // Tesseract reads dark text on a light page; light-on-dark (screens, dark mode, signs) is inverted first
  const invert = sum / (d.length / 4) < 110
  for (let i = 0; i < d.length; i += 4) {
    const y = ((d[i] - lo) / span) * 255
    d[i] = d[i + 1] = d[i + 2] = invert ? 255 - y : y
  }
  g.putImageData(img, 0, 0)
  return out
}

/** Find a QR code in a frame. Returns {text, isUrl} or null. */
export function scanQr(source, sw, sh) {
  const scale = Math.min(1, 900 / Math.max(sw, sh))
  const c = document.createElement('canvas')
  c.width = Math.round(sw * scale)
  c.height = Math.round(sh * scale)
  const g = c.getContext('2d', { willReadFrequently: true })
  g.drawImage(source, 0, 0, c.width, c.height)
  const img = g.getImageData(0, 0, c.width, c.height)
  const code = jsQR(img.data, c.width, c.height, { inversionAttempts: 'attemptBoth' })
  if (!code?.data) return null
  return { text: code.data, isUrl: /^https?:\/\/\S+$/i.test(code.data.trim()) }
}

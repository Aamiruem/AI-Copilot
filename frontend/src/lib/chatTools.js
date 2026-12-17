// AI Chat attachment helpers: document upload (with real progress), photo reading (OCR, on-device object detection,
// vision-model description), study tools. Answer modes live in ./chatModes.
import { ApiError, api, freshAccessToken, getApiBase } from './api'

export { MODES } from './chatModes'

export const DOC_EXT = [
  'pdf',
  'docx',
  'pptx',
  'xlsx',
  'txt',
  'md',
  'csv',
  'tsv',
  'json',
  'html',
  'htm',
  'xml',
  'log',
  'rtf',
]
export const IMG_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']
export const AUDIO_EXT = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'weba']
export const VIDEO_EXT = ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi']
// old binary Office formats: say how to convert instead of failing silently
export const LEGACY = { doc: 'docx', xls: 'xlsx', ppt: 'pptx' }
export const ACCEPT = [...DOC_EXT, ...IMG_EXT, ...AUDIO_EXT, ...VIDEO_EXT, ...Object.keys(LEGACY), 'tif', 'tiff']
  .map((e) => `.${e}`)
  .join(',')
const dotted = (list) => list.map((e) => `.${e}`).join(',')
/** accept= value for each upload button in the attachment menu */
export const ACCEPTS = {
  file: dotted([...DOC_EXT, ...Object.keys(LEGACY)]),
  image: `image/*,${dotted([...IMG_EXT, 'tif', 'tiff'])}`,
  audio: `audio/*,${dotted(AUDIO_EXT)}`,
  video: `video/*,${dotted(VIDEO_EXT)}`,
  data: dotted(['csv', 'tsv', 'xlsx', 'json']),
  any: ACCEPT,
}
const MAX_MB = 20

export const ext = (name) => (name.split('.').pop() || '').toLowerCase()
export const isImage = (file) =>
  (file.type.startsWith('image/') && !/tiff/.test(file.type)) || IMG_EXT.includes(ext(file.name))
export const isVideo = (file) => file.type.startsWith('video/') || VIDEO_EXT.includes(ext(file.name))
export const isAudio = (file) =>
  !isVideo(file) && (file.type.startsWith('audio/') || AUDIO_EXT.includes(ext(file.name)))
export const isTiff = (file) => /tiff?$/.test(ext(file.name)) || file.type === 'image/tiff'
/** 'image' | 'audio' | 'video' | 'doc' */
export const kindOf = (file) =>
  isTiff(file) ? 'image' : isImage(file) ? 'image' : isVideo(file) ? 'video' : isAudio(file) ? 'audio' : 'doc'

/** POST a form with XMLHttpRequest so the browser reports real upload progress (fetch cannot). */
function xhrUpload(path, form, token, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${getApiBase()}${path}`)
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    xhr.timeout = 180000
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100))
    xhr.onload = () => {
      let data = null
      try {
        data = JSON.parse(xhr.responseText || 'null')
      } catch {
        data = null
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data)
      else
        reject(new ApiError(data?.detail && typeof data.detail === 'string' ? data.detail : xhr.statusText, xhr.status))
    }
    xhr.onerror = () => reject(new ApiError(`Cannot reach the server at ${getApiBase()}.`, 0))
    xhr.ontimeout = () => reject(new ApiError('The upload timed out.', 0))
    xhr.send(form)
  })
}

/**
 * Upload one document to the knowledge base (it becomes searchable too). Returns the stored document.
 * onProgress(percent) reports the real upload progress; then the server reads the file.
 */
export async function uploadDocument(file, onProgress) {
  if (file.size > MAX_MB * 1024 * 1024) throw new Error(`${file.name} is larger than ${MAX_MB} MB.`)
  const e = ext(file.name)
  if (LEGACY[e]) throw new Error(`Old .${e} format: save it as .${LEGACY[e]} (File → Save as) and attach again.`)
  if (!DOC_EXT.includes(e)) throw new Error(`${file.name}: this file type can't be read yet.`)
  const form = new FormData()
  form.append('file', file)
  if (onProgress && typeof XMLHttpRequest !== 'undefined') {
    try {
      return await xhrUpload('/api/knowledge/upload', form, await freshAccessToken(), onProgress)
    } catch (err) {
      if (err.status !== 401) throw err // an expired token: retry below, where api() refreshes the session
    }
  }
  return api('/api/knowledge/upload', { method: 'POST', form, timeout: 180000 }) // refreshes the session if needed
}

/** Objects in a still image, detected on this device (MediaPipe EfficientDet-Lite0). [] when unavailable. */
async function detectObjects(canvas) {
  try {
    const { loadObjectsImage } = await import('./vision/models')
    const { task } = await loadObjectsImage()
    const found = task.detect(canvas).detections || []
    const counts = {}
    for (const d of found) {
      const label = d.categories?.[0]?.categoryName
      if (label) counts[label] = (counts[label] || 0) + 1
    }
    return Object.entries(counts).map(([label, n]) => (n > 1 ? `${label} ×${n}` : label))
  } catch {
    return [] // model download blocked or WebAssembly unavailable: OCR and the vision model still run
  }
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('This image could not be opened.'))
    img.src = src
  })
}

/** A downscaled JPEG data URL (thumbnail + what a vision model receives); the original never leaves the device. */
async function toDataUrl(img, max = 1280) {
  const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
  const c = document.createElement('canvas')
  c.width = Math.round(img.naturalWidth * s)
  c.height = Math.round(img.naturalHeight * s)
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
  return { url: c.toDataURL('image/jpeg', 0.85), canvas: c }
}

let visionStatus = null
async function visionAvailable() {
  if (visionStatus === null) {
    try {
      const s = await api('/api/jarvis/vision/status')
      visionStatus = Boolean(s.available ?? s.local ?? s.cloud)
    } catch {
      visionStatus = false
    }
  }
  return visionStatus
}

/**
 * Read a photo/screenshot for the chat: text via on-device OCR (Tesseract, self-hosted), objects via on-device
 * detection (when `detect` is on) and, when a vision model is connected, a description.
 * Returns { name, preview, text, labels, description, note }.
 */
export async function readImage(source, name = 'photo.jpg', onStep = () => {}, { detect = false, question = '' } = {}) {
  const src = typeof source === 'string' ? source : URL.createObjectURL(source)
  try {
    const img = await loadImage(src)
    const { url, canvas } = await toDataUrl(img)
    let labels = []
    if (detect) {
      onStep('Detecting objects…')
      labels = await detectObjects(canvas)
    }
    onStep('Reading the text in the image…')
    let text = ''
    try {
      const { readText, ocrCanvas } = await import('./vision/ocr')
      const prepared = ocrCanvas(canvas, canvas.width, canvas.height)
      text = (await readText(prepared, 'eng')).text
    } catch {
      text = ''
    }
    let description = ''
    if (await visionAvailable()) {
      onStep('Describing the image…')
      try {
        const r = await api('/api/jarvis/vision/describe', {
          method: 'POST',
          json: {
            image: url,
            question: (question || 'Describe everything visible in this image in detail.').slice(0, 500),
          },
        })
        description = r.text || ''
      } catch {
        description = ''
      }
    }
    const seen = labels.length ? ` · ${labels.length} object type${labels.length === 1 ? '' : 's'} found` : ''
    const note =
      (description
        ? 'Text read and image described'
        : text
          ? 'Text read on your device (connect a vision model to also describe pictures)'
          : 'No text found (connect a vision model to describe pictures)') + seen
    return {
      name,
      preview: url,
      text: text.slice(0, 6000),
      labels: labels.slice(0, 30),
      description: description.slice(0, 4000),
      note,
    }
  } finally {
    if (typeof source !== 'string') URL.revokeObjectURL(src)
  }
}

export const generateStudy = (json) => api('/api/study/generate', { method: 'POST', json, timeout: 120000 })

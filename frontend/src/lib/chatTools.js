// AI Chat "+" menu helpers: answer modes, document upload, photo reading, study tools.
import { api } from './api'

export const MODES = [
  { id: '', label: 'Auto', hint: 'The orchestrator decides' },
  { id: 'quick', label: 'Quick answer', hint: 'Short and direct' },
  { id: 'deep', label: 'Deep thinking', hint: 'Careful, step by step' },
  { id: 'research', label: 'Research', hint: 'Web search with real sources' },
  { id: 'coding', label: 'Coding', hint: 'Working code, tests, pitfalls' },
  { id: 'math', label: 'Mathematics', hint: 'Every step, formulas, checked answer' },
  { id: 'data', label: 'Data analysis', hint: 'Statistics, tables and charts' },
  { id: 'creative', label: 'Creative', hint: 'Original ideas and drafts' },
  { id: 'learning', label: 'Guided learning', hint: 'Teaches, then checks understanding' },
  { id: 'homework', label: 'Homework helper', hint: 'Step-by-step solutions' },
  { id: 'business', label: 'Business consultant', hint: 'Options, numbers, next actions' },
  { id: 'troubleshoot', label: 'Troubleshooting', hint: 'Causes, diagnostics, fix' },
  { id: 'document', label: 'Document analysis', hint: 'Summary, key facts, risks' },
  { id: 'personal', label: 'Personal assistant', hint: 'Plans, checklists, drafts' },
  { id: 'agentic', label: 'Agentic task', hint: 'Plans, uses tools, reports back' },
  { id: 'problem', label: 'Problem-solving', hint: 'Root cause, options, plan, verify' },
]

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

/** Upload one document to the knowledge base (it becomes searchable too). Returns the stored document. */
export async function uploadDocument(file) {
  if (file.size > MAX_MB * 1024 * 1024) throw new Error(`${file.name} is larger than ${MAX_MB} MB.`)
  const e = ext(file.name)
  if (LEGACY[e]) throw new Error(`Old .${e} format: save it as .${LEGACY[e]} (File → Save as) and attach again.`)
  if (!DOC_EXT.includes(e)) throw new Error(`${file.name}: this file type can't be read yet.`)
  const form = new FormData()
  form.append('file', file)
  return api('/api/knowledge/upload', { method: 'POST', form, timeout: 180000 }) // refreshes the session if needed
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
 * Read a photo/screenshot for the chat: text via on-device OCR (Tesseract, self-hosted) and, when a vision model is
 * connected, a description. Returns { name, preview, text, description, note }.
 */
export async function readImage(source, name = 'photo.jpg', onStep = () => {}) {
  const src = typeof source === 'string' ? source : URL.createObjectURL(source)
  try {
    const img = await loadImage(src)
    const { url, canvas } = await toDataUrl(img)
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
          json: { image: url, question: 'Describe everything visible in this image in detail.' },
        })
        description = r.text || ''
      } catch {
        description = ''
      }
    }
    const note = description
      ? 'Text read and image described'
      : text
        ? 'Text read on your device (connect a vision model to also describe pictures)'
        : 'No text found (connect a vision model to describe pictures)'
    return { name, preview: url, text: text.slice(0, 6000), description: description.slice(0, 4000), note }
  } finally {
    if (typeof source !== 'string') URL.revokeObjectURL(src)
  }
}

export const generateStudy = (json) => api('/api/study/generate', { method: 'POST', json, timeout: 120000 })

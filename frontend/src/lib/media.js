// Audio and video understanding for the AI Chat, on the user's device.
//  - audio (and a video's sound track): decoded by the browser, resampled to 16 kHz mono, transcribed by Whisper in a
//    Web Worker, with [mm:ss] timestamps
//  - video: frames sampled across the clip, each read with on-device OCR (and described when a vision model is
//    connected)
// The result is saved as a text document in the user's knowledge base and attached to the message, so follow-up
// questions can use it too. The media file itself is never uploaded.
import { readImage, uploadDocument } from './chatTools'

export const MAX_MEDIA_MB = 300
export const MAX_SECONDS = 30 * 60 // transcribe at most 30 minutes per file

export const clock = (s) => {
  const t = Math.max(0, Math.round(s || 0))
  const h = Math.floor(t / 3600)
  const mm = String(Math.floor((t % 3600) / 60)).padStart(h ? 2 : 1, '0')
  const ss = String(t % 60).padStart(2, '0')
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

/** Decode any audio/video file the browser can play into 16 kHz mono samples (Whisper's input). */
export async function decodeAudio(file) {
  const AC = window.AudioContext || window.webkitAudioContext
  if (!AC) throw new Error('This browser cannot decode audio.')
  const ctx = new AC()
  let decoded
  try {
    decoded = await ctx.decodeAudioData(await file.arrayBuffer())
  } catch {
    throw new Error('The browser could not decode this file’s sound (try MP3, WAV, M4A or MP4).')
  } finally {
    void ctx.close?.()
  }
  const seconds = Math.min(decoded.duration, MAX_SECONDS)
  const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(seconds * 16000)), 16000)
  const src = offline.createBufferSource()
  src.buffer = decoded
  src.connect(offline.destination)
  src.start(0, 0, seconds)
  const out = await offline.startRendering()
  return { samples: out.getChannelData(0), duration: decoded.duration, trimmed: decoded.duration > MAX_SECONDS }
}

let worker = null
let seq = 0
const jobs = new Map()
function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('./whisper.worker.js', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }) => jobs.get(data.id)?.(data)
    worker.onerror = (e) => {
      for (const fn of jobs.values()) fn({ type: 'error', message: e.message || 'The speech engine failed to start.' })
      jobs.clear()
      worker = null
    }
  }
  return worker
}

/** Whisper transcription → { text, chunks: [{ timestamp: [start, end], text }] }. onStep(label) reports progress. */
export function transcribe(samples, { model = 'tiny', language = '', onStep = () => {} } = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq
    const files = {}
    jobs.set(id, (msg) => {
      if (msg.type === 'download') {
        files[msg.file] = msg.progress || 0
        const pct = Object.values(files).reduce((a, b) => a + b, 0) / Math.max(1, Object.keys(files).length)
        onStep(`Downloading the speech model (first time only) ${Math.round(pct)}%`)
      } else if (msg.type === 'transcribing') onStep('Transcribing on your device…')
      else if (msg.type === 'done') {
        jobs.delete(id)
        resolve(msg)
      } else if (msg.type === 'error') {
        jobs.delete(id)
        reject(new Error(`Transcription failed: ${msg.message}`))
      }
    })
    onStep('Starting the speech engine…')
    getWorker().postMessage({ id, audio: samples, model, language: language || undefined }, [samples.buffer])
  })
}

const once = (el, ev) =>
  new Promise((resolve, reject) => {
    const ok = () => {
      el.removeEventListener('error', bad)
      resolve()
    }
    const bad = () => {
      el.removeEventListener(ev, ok)
      reject(new Error('This video format can’t be played in the browser (try MP4 or WebM).'))
    }
    el.addEventListener(ev, ok, { once: true })
    el.addEventListener('error', bad, { once: true })
  })

/** Sample `count` frames across a video → { duration, frames: [{ t, url }] } (JPEG data URLs, max 960 px). */
export async function videoFrames(file, count = 6) {
  const url = URL.createObjectURL(file)
  const v = document.createElement('video')
  Object.assign(v, { muted: true, playsInline: true, preload: 'auto', src: url })
  try {
    await once(v, 'loadedmetadata')
    const duration = Number.isFinite(v.duration) ? v.duration : 0
    const n = duration < 20 ? Math.min(count, 3) : count
    const scale = Math.min(1, 960 / Math.max(v.videoWidth || 1, v.videoHeight || 1))
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round((v.videoWidth || 640) * scale))
    c.height = Math.max(1, Math.round((v.videoHeight || 360) * scale))
    const g = c.getContext('2d')
    const frames = []
    for (let i = 0; i < n; i++) {
      const t = duration ? (duration * (i + 0.5)) / n : 0
      v.currentTime = t
      await once(v, 'seeked')
      g.drawImage(v, 0, 0, c.width, c.height)
      frames.push({ t, url: c.toDataURL('image/jpeg', 0.82) })
    }
    return { duration, frames }
  } finally {
    v.removeAttribute('src')
    v.load()
    URL.revokeObjectURL(url)
  }
}

function transcriptLines(chunks, fallback) {
  const lines = (chunks || []).filter((c) => c.text?.trim()).map((c) => `[${clock(c.timestamp?.[0])}] ${c.text.trim()}`)
  return lines.length ? lines.join('\n') : fallback.trim()
}

/**
 * Understand one audio or video file and save the result as a knowledge-base document.
 * Returns { doc, preview, duration, note }.
 */
export async function analyseMedia(file, kind, { model = 'tiny', language = '', onStep = () => {} } = {}) {
  if (file.size > MAX_MEDIA_MB * 1024 * 1024) throw new Error(`${file.name} is larger than ${MAX_MEDIA_MB} MB.`)
  const sections = []
  const notes = []
  let duration = 0
  let preview = ''

  if (kind === 'video') {
    onStep('Looking at the video…')
    try {
      const v = await videoFrames(file)
      duration = v.duration
      preview = v.frames[0]?.url || ''
      const seen = []
      for (const [i, f] of v.frames.entries()) {
        onStep(`Reading frame ${i + 1} of ${v.frames.length}…`)
        const img = await readImage(f.url, `frame-${i + 1}.jpg`)
        const parts = []
        if (img.description) parts.push(`Scene: ${img.description}`)
        if (img.text.trim()) parts.push(`Text on screen: ${img.text.trim().replace(/\s+/g, ' ').slice(0, 600)}`)
        seen.push(
          `[${clock(f.t)}] ${parts.join(' | ') || 'No readable text (connect a vision model to describe scenes).'}`,
        )
      }
      sections.push(`## What is on screen (sampled frames)\n${seen.join('\n')}`)
      notes.push(`${v.frames.length} frames read`)
    } catch (e) {
      notes.push(e.message)
    }
  }

  onStep('Decoding the sound…')
  try {
    const audio = await decodeAudio(file)
    duration ||= audio.duration
    const out = await transcribe(audio.samples, { model, language, onStep })
    const text = transcriptLines(out.chunks, out.text)
    if (text) {
      sections.unshift(`## Transcript${audio.trimmed ? ` (first ${MAX_SECONDS / 60} minutes)` : ''}\n${text}`)
      notes.unshift('transcribed')
    } else notes.unshift('no speech found')
  } catch (e) {
    if (kind === 'audio') throw e
    notes.unshift(/decode/i.test(e.message) ? 'no sound track' : e.message)
  }
  if (!sections.length) throw new Error(notes.join('; ') || 'Nothing could be read from this file.')

  const header =
    `${kind === 'video' ? 'Video' : 'Audio'}: ${file.name} (${clock(duration)})\n` +
    `Transcribed on the user's device with Whisper (${model}); automatic transcripts can contain errors.`
  onStep('Saving the transcript…')
  const base = file.name.replace(/\.[^.]+$/, '')
  const txt = new File([`${header}\n\n${sections.join('\n\n')}\n`], `${base} - transcript.txt`, { type: 'text/plain' })
  const doc = await uploadDocument(txt)
  return { doc, preview, duration, note: `${clock(duration)} · ${notes.join(', ')}` }
}

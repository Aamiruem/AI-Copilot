// Voice ID: Ultron answers only your voice. Everything happens in this browser: the microphone sound of the last few
// seconds is compared with your voiceprint and thrown away. The voiceprint (256 numbers) stays in this browser too.
// Model: WeSpeaker ResNet34 trained on VoxCeleb, CC BY 4.0. Method and threshold follow Open Ultron (Apache 2.0).
import { freshAccessToken, getApiBase } from '../../lib/api'

const RATE = 16000
const KEY = 'ultron.voiceprint'
export const THRESHOLD = 0.3 // Open Ultron measured 0.36 to 0.54 for the owner and about 0.1 for others
const MIN_SECONDS = 0.8 // a short "yes" can't be judged
export const LINES = [
  "Ultron, what's the weather like today?",
  'Ultron, open my email and read the latest message.',
  'Ultron, set a timer for ten minutes and remind me to stretch.',
]

// ---------------------------------------------------------------- features: 80 Kaldi-style log-mel bands
const mel = (f) => 1127 * Math.log(1 + f / 700)
const BANK = (() => {
  const lo = mel(20)
  const step = (mel(RATE / 2) - lo) / 81
  return Array.from({ length: 80 }, (_, b) => {
    const row = []
    for (let k = 0; k < 256; k++) {
      const m = (mel((k * RATE) / 512) - lo) / step - b
      const w = Math.min(m, 2 - m)
      if (w > 0) row.push([k, w])
    }
    return row
  })
})()
const WINDOW = Float64Array.from({ length: 400 }, (_, i) => (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 399)) ** 0.85)

function fft(re, im) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < len / 2; k++) {
        const [c, s] = [Math.cos(a * k), Math.sin(a * k)]
        const [p, q] = [i + k, i + k + len / 2]
        const [x, y] = [re[q] * c - im[q] * s, re[q] * s + im[q] * c]
        ;[re[q], im[q]] = [re[p] - x, im[p] - y]
        re[p] += x
        im[p] += y
      }
  }
}

/** { data, frames }: frames x 80 values with the mean of every band taken out. */
export function features(audio) {
  const frames = 1 + Math.floor((audio.length - 400) / 160)
  const data = new Float32Array(Math.max(0, frames) * 80)
  const mean = new Float64Array(80)
  for (let f = 0; f < frames; f++) {
    const re = new Float64Array(512)
    const im = new Float64Array(512)
    let avg = 0
    for (let i = 0; i < 400; i++) avg += audio[f * 160 + i] * 32768
    avg /= 400
    let last = audio[f * 160] * 32768 - avg
    for (let i = 0; i < 400; i++) {
      const x = audio[f * 160 + i] * 32768 - avg
      re[i] = (x - 0.97 * last) * WINDOW[i]
      last = x
    }
    fft(re, im)
    for (let b = 0; b < 80; b++) {
      let e = 0
      for (const [k, w] of BANK[b]) e += w * (re[k] ** 2 + im[k] ** 2)
      const v = Math.log(Math.max(e, 1.19e-7))
      data[f * 80 + b] = v
      mean[b] += v / frames
    }
  }
  for (let i = 0; i < data.length; i++) data[i] -= mean[i % 80]
  return { data, frames }
}

/** Seconds of real voice: 20 ms pieces above 15% of the loudest one. */
export function speechSeconds(audio) {
  const rms = []
  for (let i = 0; i + 320 <= audio.length; i += 320) {
    let s = 0
    for (let k = 0; k < 320; k++) s += audio[i + k] ** 2
    rms.push(Math.sqrt(s / 320))
  }
  const top = Math.max(0, ...rms)
  return top > 0 ? rms.filter((r) => r > 0.15 * top).length * 0.02 : 0
}

// ---------------------------------------------------------------- the model
let loading = null
function model() {
  loading ??= (async () => {
    const [ort, token] = [await import('onnxruntime-web/wasm'), await freshAccessToken()]
    ort.env.wasm.wasmPaths = { mjs: '/ort/ort-wasm-simd-threaded.mjs', wasm: '/ort/ort-wasm-simd-threaded.wasm' }
    ort.env.wasm.numThreads = 1
    const res = await fetch(`${getApiBase()}/api/jarvis/voice-id/model`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.detail || 'The voice model did not load.')
    return {
      ort,
      session: await ort.InferenceSession.create(await res.arrayBuffer(), { executionProviders: ['wasm'] }),
    }
  })().catch((e) => {
    loading = null
    throw e
  })
  return loading
}
const unit = (v) => {
  const n = Math.hypot(...v)
  return Array.from(v, (x) => x / n)
}
export async function embed(audio) {
  const { ort, session } = await model()
  const { data, frames } = features(audio)
  const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', data, [1, frames, 80]) })
  return unit(out[session.outputNames[0]].data)
}

export function voiceprint() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null')
    return Array.isArray(v) && v.length === 256 ? v : null
  } catch {
    return null
  }
}
export const forgetVoice = () => localStorage.removeItem(KEY)
export async function learnVoice(clips) {
  for (const c of clips)
    if (speechSeconds(c) < MIN_SECONDS) throw new Error('I heard too little. Read the sentences a bit louder.')
  const all = []
  for (const c of clips) all.push(await embed(c))
  const print = unit(all[0].map((_, i) => all.reduce((s, v) => s + v[i], 0)))
  // the three readings must be alike, or something else (music, another person) was recorded
  if (all.some((v) => v.reduce((s, x, i) => s + x * print[i], 0) < 0.5))
    throw new Error('The three readings did not sound alike. Try again in a quiet room.')
  localStorage.setItem(KEY, JSON.stringify(print))
}
/** How much `audio` sounds like you, about -1 to 1; null when there is no voiceprint or too little speech. */
export async function likeOwner(audio) {
  const print = voiceprint()
  if (!print || !audio || speechSeconds(audio) < MIN_SECONDS) return null
  return (await embed(audio)).reduce((s, x, i) => s + x * print[i], 0)
}

// ---------------------------------------------------------------- the microphone's last seconds
/** Keeps the newest `seconds` of sound in memory: { last(seconds), level(), stop() }. */
export async function listenTo(seconds = 6) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  })
  const ctx = new AudioContext({ sampleRate: RATE })
  void ctx.resume()
  const ring = new Float32Array(RATE * seconds)
  let at = 0
  let level = 0
  const src = ctx.createMediaStreamSource(stream)
  // an AudioWorklet would need its own script file; this old node does the same for one small copy
  const tap = ctx.createScriptProcessor(1024, 1, 1)
  tap.onaudioprocess = (e) => {
    const x = e.inputBuffer.getChannelData(0)
    let s = 0
    for (let i = 0; i < x.length; i++) {
      ring[at] = x[i]
      at = (at + 1) % ring.length
      s += x[i] * x[i]
    }
    level = Math.sqrt(s / x.length)
  }
  src.connect(tap)
  tap.connect(ctx.destination)
  return {
    level: () => level,
    last(sec) {
      const n = Math.min(ring.length, Math.round(sec * RATE))
      const out = new Float32Array(n)
      for (let i = 0; i < n; i++) out[i] = ring[(at - n + i + ring.length) % ring.length]
      return out
    },
    stop() {
      tap.disconnect()
      src.disconnect()
      stream.getTracks().forEach((t) => t.stop())
      void ctx.close()
    },
  }
}

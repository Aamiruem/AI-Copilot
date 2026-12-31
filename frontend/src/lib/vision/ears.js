// JARVIS EARS: names everyday sounds (521 kinds, Google YAMNet) in the browser. Sound is never recorded or uploaded;
// only the names of sounds are kept, and they are sent only when the user asks what a sound means.
import { AudioClassifier } from '@mediapipe/tasks-audio'
import wasmLoaderPath from '@mediapipe/tasks-audio/audio_wasm_internal.js?url'
import wasmBinaryPath from '@mediapipe/tasks-audio/audio_wasm_internal.wasm?url'

const MODEL = 'https://storage.googleapis.com/mediapipe-models/audio_classifier/yamnet/float32/1/yamnet.tflite'
const RATE = 16000

/** Sounds worth an alert while watching, in plain words. */
export const ALARMS = {
  'Smoke detector, smoke alarm': 'a smoke alarm',
  'Fire alarm': 'a fire alarm',
  Siren: 'a siren',
  'Civil defense siren': 'a siren',
  'Car alarm': 'a car alarm',
  Glass: 'glass',
  Shatter: 'something breaking',
  Breaking: 'something breaking',
  Explosion: 'an explosion',
  'Gunshot, gunfire': 'a very loud bang',
  Screaming: 'someone screaming',
  'Baby cry, infant cry': 'a baby crying',
  'Crying, sobbing': 'someone crying',
  Cough: 'coughing',
  Bark: 'a dog barking',
  Dog: 'a dog',
  Knock: 'a knock at the door',
  Doorbell: 'the doorbell',
  Slam: 'a door slamming',
  'Water tap, faucet': 'running water',
  Drip: 'dripping water',
}
const DULL =
  /^(Silence|Speech|Inside, small room|Inside, large room or hall|Outside.*|Noise|Environmental noise|Static)$/

let model = null
const load = () =>
  (model ||= AudioClassifier.createFromOptions(
    { wasmLoaderPath, wasmBinaryPath },
    { baseOptions: { modelAssetPath: MODEL }, maxResults: 6, scoreThreshold: 0.12 },
  ).catch((e) => {
    model = null
    throw e
  }))

const names = (results) =>
  results.map((r) => (r.classifications?.[0]?.categories || []).map((c) => ({ name: c.categoryName, score: c.score })))

/** Many short moments -> the sounds that matter, strongest first. */
export function sum(moments) {
  const by = new Map()
  for (const list of moments)
    for (const { name, score } of list) {
      const x = by.get(name) || { name, score: 0, times: 0 }
      by.set(name, { name, score: Math.max(x.score, score), times: x.times + 1 })
    }
  const all = [...by.values()].sort((a, b) => b.score * Math.sqrt(b.times) - a.score * Math.sqrt(a.times))
  const real = all.filter((x) => !DULL.test(x.name))
  return (real.length ? real : all).slice(0, 6)
}

export const asText = (sounds, extra = '') =>
  sounds.length
    ? `${sounds.map((s) => `${s.name} ${Math.round(s.score * 100)}% (${s.times}×)`).join(', ')}${extra ? `; ${extra}` : ''}`
    : ''

/** The sounds in an audio or video file (its first minute). */
export async function hearFile(file) {
  if (file.size > 200e6) throw new Error('The file is too large to listen to (max 200 MB).')
  const [m, pcm] = await Promise.all([
    load(),
    file.arrayBuffer().then((b) => new OfflineAudioContext(1, 1, RATE).decodeAudioData(b)),
  ])
  return sum(names(m.classify(pcm.getChannelData(0).slice(0, RATE * 60), RATE)))
}

/** Listens to the microphone. on({level, sounds}) runs about twice a second. Returns {stop, text}. */
export async function listen(on) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false },
  })
  let ctx
  try {
    const m = await load()
    ctx = new AudioContext({ sampleRate: RATE })
    const an = ctx.createAnalyser()
    an.fftSize = 16384 // one second
    ctx.createMediaStreamSource(stream).connect(an)
    void ctx.resume()
    const pcm = new Float32Array(an.fftSize)
    const bins = new Float32Array(an.frequencyBinCount)
    let past = []
    let last = { level: -90, tone: 0 }
    const timer = setInterval(() => {
      an.getFloatTimeDomainData(pcm)
      let sq = 0
      for (const v of pcm) sq += v * v
      const level = Math.max(-90, Math.round(10 * Math.log10(sq / pcm.length + 1e-9)))
      const sounds = level > -62 ? names(m.classify(pcm, RATE))[0] || [] : []
      an.getFloatFrequencyData(bins)
      let top = 4
      for (let i = 4; i < bins.length; i++) if (bins[i] > bins[top]) top = i
      last = { level, tone: Math.round((top * RATE) / an.fftSize) }
      const now = Date.now()
      past = [...past.filter((p) => now - p.t < 15000), { t: now, sounds }]
      on({ level, sounds })
    }, 500)
    return {
      stop: () => {
        clearInterval(timer)
        stream.getTracks().forEach((t) => t.stop())
        void ctx.close()
      },
      text: () => asText(sum(past.map((p) => p.sounds)), `loudness ${last.level} dB, strongest tone ${last.tone} Hz`),
    }
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop())
    void ctx?.close()
    throw e
  }
}

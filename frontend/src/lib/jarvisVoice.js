// JARVIS voice output: natural neural speech made loud and clear.
//
// Neural engine: the server turns each sentence into MP3 (/api/jarvis/tts), and the browser plays it through
//   high-pass (cuts rumble) -> presence + air EQ (clarity) -> [ULTRON warp: dry + bass/saturation/comb wet mix]
//   -> per-sentence loudness normalization
//   -> master volume x boost -> compressor (evens out quiet syllables) -> brick-wall limiter (never clips)
//   -> analyser (live waveform) -> the selected speaker.
// Sentences are fetched ahead while the previous one plays, so JARVIS starts talking after the first sentence.
// Browser engine (fallback, on-device): speechSynthesis with the best male voice installed; it cannot be
// amplified beyond 100% or visualised — the browser does not expose its audio.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { apiBlob } from './api'

export const BOOST = { normal: 1, loud: 1.8, max: 2.8, ultra: 4 }
// 'ultra' also pushes the evened-out voice into the limiter and rounds off the last peaks: 5 dB over 'loud' on real
// speech, and it never clips
const DRIVE = { ultra: 2.4 }
/** Leaves sound below 0.7 alone and bends anything above it smoothly under 1. */
export function softTop(n = 4097) {
  return Float32Array.from({ length: n }, (_, i) => {
    const x = (i * 2) / (n - 1) - 1
    const a = Math.abs(x)
    return a < 0.7 ? x : Math.sign(x) * (0.7 + 0.28 * Math.tanh((a - 0.7) / 0.28))
  })
}
const TARGET_RMS = 0.12 // ≈ -18 dBFS speech loudness before the master volume
const PERSONA_PROSODY = {
  professional: { rate: 0, pitch: -2 },
  deep: { rate: -6, pitch: -14 },
  ultron: { rate: -8, pitch: -12 },
  natural: { rate: 0, pitch: 0 },
  command: { rate: 4, pitch: -6 },
  calm: { rate: -10, pitch: -4 },
}
const MALE_HINTS = [
  'prabhat',
  'madhur',
  'ryan',
  'thomas',
  'christopher',
  'guy',
  'andrew',
  'brian',
  'davis',
  'eric',
  'roger',
  'uk english male',
  'daniel',
  'david',
  'mark',
  'george',
  'rishi',
  'hemant',
  'ravi',
  'male',
]
const SINK_KEY = 'jarvis.sink'

const ECHO_MS = 20000 // how long after speaking JARVIS's own words can still come back through the microphone
const words = (t) =>
  String(t || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1)
/** True when what the microphone heard is (mostly) what JARVIS itself said a moment ago. */
export function echoOf(heard, spoken, ageMs = 0) {
  if (!spoken || ageMs > ECHO_MS) return false
  const h = words(heard)
  if (!h.length) return false
  const bag = new Set(words(spoken))
  return h.filter((w) => bag.has(w)).length / h.length >= 0.6
}

const HINGLISH =
  /\b(hai|hain|nahi|nahin|kya|kyun|kaise|aap|aapka|aapke|aapki|mujhe|mera|meri|karo|karna|karke|kar|raha|rahe|rahi|abhi|aur|lekin|bhi|kuch|sab|theek|accha|haan|chahiye|liye|tha|thi|hoga|hogi|ho|ka|ki|ke|ko|se|mein|main|yeh|woh|ab|pehle)\b/gi
/** Hindi written in Latin letters. */
export function isHinglish(text) {
  const all = String(text || '').match(/[A-Za-z']+/g) || []
  return all.length >= 3 && (text.match(HINGLISH) || []).length / all.length >= 0.25
}
/**
 * True when someone is clearly talking over the assistant: several words, mostly not its own. Only judged for English
 * speech, because an English recogniser hears spoken Hindi as unrelated words and would always "detect" the user.
 */
export function talkedOver(heard, spoken) {
  if (!spoken || /[\u0900-\u097f]/.test(spoken) || isHinglish(spoken)) return false
  const h = words(heard)
  if (h.length < 3) return false
  const bag = new Set(words(spoken))
  return h.filter((w) => bag.has(w)).length / h.length < 0.34
}

/** Plain speakable text: no code blocks, link targets, markdown symbols or bare URLs. */
export function speakable(markdown) {
  return String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' (code omitted) ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' link ')
    .replace(/[`*_#>|~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 4000)
}

/** Sentence chunks: a short first chunk (fast start), then up to ~240 characters each. */
export function chunkSentences(text) {
  const parts = text.match(/[^.!?।\n]+[.!?।]*\s*/g) || [text]
  const out = []
  let cur = ''
  for (const p of parts) {
    // the first sentence goes alone (unless it is tiny) so audio starts as soon as possible
    const full = out.length === 0 ? cur.trim().length >= 12 : (cur + p).length > 240
    if (cur && full) {
      out.push(cur.trim())
      cur = p
    } else cur += p
  }
  if (cur.trim()) out.push(cur.trim())
  return out.flatMap((c) => (c.length > 1400 ? c.match(/.{1,1400}(\s|$)/g) : [c])).filter((c) => c.trim())
}

const isHindi = (t) => {
  const letters = t.match(/\p{L}/gu) || []
  return letters.length > 0 && (t.match(/[ऀ-ॿ]/g) || []).length / letters.length > 0.3
}

function pickBrowserVoice(lang) {
  const voices = window.speechSynthesis?.getVoices?.() || []
  const want = lang.toLowerCase()
  const base = want.slice(0, 2)
  const score = (v) => {
    const n = v.name.toLowerCase()
    const l = v.lang.toLowerCase().replace('_', '-')
    let s = l === want ? 40 : l.startsWith(base) ? 20 : 0
    if (/natural|online|neural/.test(n)) s += 15
    if (MALE_HINTS.some((h) => n.includes(h))) s += 10
    if (/female|zira|heera|kalpana|swara|aria|jenny|samantha/.test(n)) s -= 12
    return s
  }
  return voices.slice().sort((a, b) => score(b) - score(a))[0] || null
}

/** Soft-clip transfer curve for the warp branch: k sets how hard it saturates. */
export function warpCurve(k, n = 1024) {
  const curve = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1
    curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x))
  }
  return curve
}

/** One sentence as decoded audio. Gemini answers with WAV, the neural voice with MP3: that tells which one spoke. */
async function fetchSpeech(a, json) {
  const blob = await apiBlob('/api/jarvis/tts', { json })
  const buffer = await a.ctx.decodeAudioData(await blob.arrayBuffer())
  buffer.engine = blob.type?.includes('wav') ? 'gemini' : 'neural'
  return buffer
}

/** Play one decoded sentence with per-sentence loudness normalization (RMS of the voiced part). */
function playBuffer(a, buffer, onSource) {
  return new Promise((resolve) => {
    const data = buffer.getChannelData(0)
    let sum = 0
    let n = 0
    for (let i = 0; i < data.length; i += 4) {
      const x = data[i]
      if (Math.abs(x) > 0.01) {
        sum += x * x
        n += 1
      }
    }
    const rms = n ? Math.sqrt(sum / n) : TARGET_RMS
    const norm = a.ctx.createGain()
    norm.gain.value = Math.min(4, Math.max(0.5, TARGET_RMS / rms))
    const src = a.ctx.createBufferSource()
    src.buffer = buffer
    src.connect(norm).connect(a.hp)
    src.onended = () => resolve()
    onSource(src)
    src.start()
  })
}

export function useJarvisVoice(prefs) {
  const p = useRef(prefs)
  p.current = prefs
  const [speaking, setSpeaking] = useState(false)
  const [engineUsed, setEngineUsed] = useState('')
  const [notice, setNotice] = useState('')
  const [sinkId, setSinkIdState] = useState(() => {
    try {
      return localStorage.getItem(SINK_KEY) || ''
    } catch {
      return ''
    }
  })
  const audio = useRef(null) // { ctx, input, hp, presence, air, master, comp, limiter, analyser }
  const gone = useRef(false) // true after the page using this voice has closed
  const gen = useRef(0)
  const current = useRef(null) // playing AudioBufferSourceNode
  const neuralDownUntil = useRef(0)
  const streamOver = useRef(null) // tells the caller of speakStream() that its reply was said or cut off

  const graph = useCallback(() => {
    if (audio.current) return audio.current
    if (gone.current) return null // the page was closed: never start sound again
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return null
    const ctx = new AC()
    const hp = Object.assign(ctx.createBiquadFilter(), { type: 'highpass' })
    const presence = Object.assign(ctx.createBiquadFilter(), { type: 'peaking' })
    presence.frequency.value = 3000
    presence.Q.value = 0.9
    const air = Object.assign(ctx.createBiquadFilter(), { type: 'highshelf' })
    air.frequency.value = 7000
    const master = ctx.createGain()
    const comp = ctx.createDynamicsCompressor()
    comp.threshold.value = -22
    comp.knee.value = 10
    comp.ratio.value = 4
    comp.attack.value = 0.003
    comp.release.value = 0.25
    const limiter = ctx.createDynamicsCompressor()
    const drive = ctx.createGain()
    const soft = ctx.createWaveShaper()
    soft.oversample = '4x'
    limiter.threshold.value = -1.5
    limiter.knee.value = 0
    limiter.ratio.value = 20
    limiter.attack.value = 0.001
    limiter.release.value = 0.08
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    // ULTRON deep-vocal warp (parallel wet branch, silent unless prefs.warp > 0):
    // sub-bass shelf -> soft saturation -> two short feedback combs (metallic resonance) -> a slow ring modulator
    // (machine buzz) mixed under the dry voice
    const dry = ctx.createGain()
    const wet = ctx.createGain()
    wet.gain.value = 0
    const bass = Object.assign(ctx.createBiquadFilter(), { type: 'lowshelf' })
    bass.frequency.value = 90
    const shaper = ctx.createWaveShaper()
    shaper.curve = warpCurve(10)
    shaper.oversample = '2x'
    const ring = ctx.createGain()
    const ringDepth = ctx.createGain()
    ringDepth.gain.value = 0
    const ringOsc = Object.assign(ctx.createOscillator(), { type: 'sine' })
    ringOsc.frequency.value = 46
    ringOsc.connect(ringDepth).connect(ring.gain)
    ringOsc.start()
    hp.connect(presence).connect(air)
    air.connect(dry).connect(master)
    air.connect(bass).connect(shaper).connect(wet)
    for (const ms of [8.5, 13.2]) {
      const d = ctx.createDelay(0.05)
      d.delayTime.value = ms / 1000
      const fb = ctx.createGain()
      fb.gain.value = 0.38
      shaper.connect(d)
      d.connect(fb).connect(d)
      d.connect(ring)
    }
    ring.connect(wet)
    wet.connect(master)
    master.connect(comp).connect(drive).connect(limiter).connect(soft).connect(analyser)
    analyser.connect(ctx.destination)
    audio.current = { ctx, hp, presence, air, dry, wet, bass, ringDepth, master, comp, drive, limiter, soft, analyser }
    return audio.current
  }, [])

  // live settings: volume, boost and clarity apply immediately, even mid-sentence
  const apply = useCallback(() => {
    const a = audio.current
    if (!a) return
    const { volume = 100, boost = 'loud', clarity = true, muted = false } = p.current
    const warp = Math.min(1, Math.max(0, Number(p.current.warp) || 0))
    const t = a.ctx.currentTime
    a.dry.gain.setTargetAtTime(1 - 0.35 * warp, t, 0.03)
    a.wet.gain.setTargetAtTime(0.55 * warp, t, 0.03)
    a.bass.gain.setTargetAtTime(9 * warp, t, 0.03)
    a.ringDepth.gain.setTargetAtTime(0.7 * warp, t, 0.03)
    a.master.gain.setTargetAtTime(muted ? 0 : (volume / 100) * (BOOST[boost] || 1), t, 0.03)
    if (Boolean(a.soft.curve) !== Boolean(DRIVE[boost])) a.soft.curve = DRIVE[boost] ? softTop() : null
    a.drive.gain.setTargetAtTime(DRIVE[boost] || 1, t, 0.03)
    a.hp.frequency.setTargetAtTime(clarity ? 90 : 20, t, 0.03)
    a.presence.gain.setTargetAtTime(clarity ? 4.5 : 0, t, 0.03)
    a.air.gain.setTargetAtTime(clarity ? 2.5 : 0, t, 0.03)
  }, [])
  useEffect(apply, [apply, prefs.volume, prefs.boost, prefs.clarity, prefs.muted, prefs.warp])

  /** Call from a click/tap: browsers only allow audio after a user gesture. */
  const unlock = useCallback(() => {
    const a = graph()
    if (!a) return
    if (a.ctx.state === 'suspended') a.ctx.resume().catch(() => {})
    apply()
    if (sinkId && a.ctx.setSinkId && a.sinkApplied !== sinkId) {
      a.sinkApplied = sinkId
      a.ctx.setSinkId(sinkId).catch(() => setNotice('That speaker is not available; using the default output.'))
    }
  }, [graph, apply, sinkId])

  const setSinkId = useCallback(
    async (id) => {
      setSinkIdState(id)
      try {
        localStorage.setItem(SINK_KEY, id)
      } catch {
        /* per-device preference only */
      }
      const a = graph()
      if (a?.ctx.setSinkId) {
        a.sinkApplied = id
        await a.ctx.setSinkId(id || '')
      }
    },
    [graph],
  )

  // What JARVIS said in the last few seconds: the microphone hears it back through the speakers, and that must never
  // count as the user talking (e.g. JARVIS saying its own name would look like the wake word and cut itself off).
  const said = useRef({ text: '', at: 0 })
  const remember = useCallback((t) => {
    const recent = Date.now() - said.current.at < ECHO_MS
    said.current = { text: ((recent ? said.current.text + ' ' : '') + t).slice(-3000), at: Date.now() }
  }, [])
  const isEcho = useCallback((heard) => echoOf(heard, said.current.text, Date.now() - said.current.at), [])

  const isUser = useCallback((heard) => talkedOver(heard, said.current.text), [])

  const stop = useCallback(() => {
    gen.current += 1
    streamOver.current?.()
    streamOver.current = null
    try {
      current.current?.stop()
    } catch {
      /* already stopped */
    }
    current.current = null
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
    setSpeaking(false)
  }, [])

  const speakBrowser = useCallback((text, lang, myGen) => {
    if (!('speechSynthesis' in window)) return Promise.resolve()
    const { persona = 'professional', rate = 0, pitch = 0, volume = 100, muted } = p.current
    const pr = PERSONA_PROSODY[persona] || PERSONA_PROSODY.professional
    return new Promise((resolve) => {
      if (myGen !== gen.current || muted) return resolve()
      const u = new SpeechSynthesisUtterance(text)
      u.lang = lang
      const v = pickBrowserVoice(lang)
      if (v) u.voice = v
      u.rate = Math.min(2, Math.max(0.5, 1 + (pr.rate + rate) / 100))
      u.pitch = Math.min(2, Math.max(0, 1 + (pr.pitch + pitch) / 40))
      u.volume = Math.min(1, volume / 100)
      u.onend = () => resolve()
      u.onerror = () => resolve()
      window.speechSynthesis.speak(u)
    })
  }, [])

  /** Speak a reply. Returns when finished or interrupted. `lang` is a hint from the server ('hi' / 'en'). */
  const speak = useCallback(
    async (markdown, { lang: hint } = {}) => {
      stop()
      const myGen = gen.current
      const text = speakable(markdown)
      const prefs = p.current
      if (!text || prefs.muted) return
      remember(text)
      const hindi = hint === 'hi' || isHindi(text)
      const sttLang = prefs.lang === 'auto' ? (hindi ? 'hi-IN' : 'en-IN') : prefs.lang
      const chunks = chunkSentences(text)
      setSpeaking(true)
      setNotice('')
      const a = prefs.engine === 'neural' && Date.now() > neuralDownUntil.current ? graph() : null
      try {
        if (a) {
          if (a.ctx.state === 'suspended') await a.ctx.resume().catch(() => {})
          apply()
          const body = (t) => ({
            text: t,
            persona: prefs.persona,
            lang: prefs.lang,
            rate: prefs.rate,
            pitch: prefs.pitch,
          })
          const fetches = []
          const get = (i) => {
            if (i < chunks.length && !fetches[i]) fetches[i] = fetchSpeech(a, body(chunks[i]))
            return fetches[i]
          }
          for (let i = 0; i < chunks.length; i++) {
            get(i)
            get(i + 1) // prefetch the next sentence while this one plays
            let buffer
            try {
              buffer = await get(i)
            } catch (e) {
              if (myGen !== gen.current) return
              // neural voice unavailable: finish this reply with the on-device voice and retry neural later
              neuralDownUntil.current = Date.now() + 60000
              setNotice(`Neural voice unavailable (${e.message}). Using the browser voice for now.`)
              setEngineUsed('browser')
              for (const c of chunks.slice(i)) await speakBrowser(c, sttLang, myGen)
              return
            }
            if (myGen !== gen.current) return
            setEngineUsed(buffer.engine || 'neural')
            await playBuffer(a, buffer, (src) => (current.current = src))
          }
        } else {
          setEngineUsed('browser')
          for (const c of chunks) await speakBrowser(c, sttLang, myGen)
        }
      } finally {
        if (myGen === gen.current) setSpeaking(false)
      }
    },
    [stop, graph, apply, speakBrowser],
  )

  /**
   * Speak a reply while it is still being written: `push(delta)` as tokens arrive, `end()` when done. Each finished
   * sentence is voiced (and the next one synthesized) immediately, so JARVIS starts talking after the first
   * sentence instead of after the whole answer. Code blocks are never read out. `finished` resolves when it was all
   * said, or cut off.
   */
  const speakStream = useCallback(
    ({ lang: hint } = {}) => {
      stop()
      const myGen = gen.current
      const prefs = p.current
      const none = { push: () => {}, end: () => {}, cancel: stop, finished: Promise.resolve() }
      if (prefs.muted) return none
      let neural = prefs.engine === 'neural' && Date.now() > neuralDownUntil.current ? graph() : null
      const body = (t) => ({ text: t, persona: prefs.persona, lang: prefs.lang, rate: prefs.rate, pitch: prefs.pitch })
      const items = []
      let over
      const finished = new Promise((r) => (over = r))
      streamOver.current = over
      let buf = ''
      let ended = false
      let started = false
      let wake = null
      let first = true
      const synth = (t) => {
        if (!neural) return null
        const a = neural
        const job = fetchSpeech(a, body(t))
        job.catch(() => {}) // handled when it is played
        return job
      }
      const enqueue = (raw) => {
        const t = speakable(raw)
        if (!t) return
        remember(t)
        items.push({ text: t, audio: synth(t) })
        wake?.()
        if (!started) {
          started = true
          void run()
        }
      }
      const run = async () => {
        setSpeaking(true)
        setNotice('')
        try {
          if (neural?.ctx.state === 'suspended') await neural.ctx.resume().catch(() => {})
          apply()
          while (myGen === gen.current) {
            const item = items.shift()
            if (!item) {
              if (ended) break
              await new Promise((r) => (wake = r))
              wake = null
              continue
            }
            if (item.audio) {
              try {
                const buffer = await item.audio
                if (myGen !== gen.current) return
                setEngineUsed(buffer.engine || 'neural')
                await playBuffer(neural, buffer, (src) => (current.current = src))
                continue
              } catch (e) {
                if (myGen !== gen.current) return
                neuralDownUntil.current = Date.now() + 60000
                setNotice(`Neural voice unavailable (${e.message}). Using the browser voice for now.`)
                neural = null
                for (const it of items) it.audio = null
              }
            }
            setEngineUsed('browser')
            const lang = prefs.lang === 'auto' ? (hint === 'hi' || isHindi(item.text) ? 'hi-IN' : 'en-IN') : prefs.lang
            await speakBrowser(item.text, lang, myGen)
          }
        } finally {
          if (myGen === gen.current) setSpeaking(false)
          over()
        }
      }
      // the longest prefix ending a sentence, never inside an unfinished ``` code block
      const cut = (text, final) => {
        const fences = text.split('```').length - 1
        const safe = fences % 2 ? text.slice(0, text.lastIndexOf('```')) : text
        if (final) return safe.length
        let end = -1
        const re = /[.!?।](?=\s)|\n/g
        let m
        while ((m = re.exec(safe))) end = m.index + 1
        return end
      }
      return {
        push(delta) {
          if (myGen !== gen.current) return
          buf += delta
          const end = cut(buf, false)
          // the first sentence goes alone so speech starts fast; later ones are batched for fewer requests
          if (end > 0 && (first ? end >= 12 : end >= 120)) {
            enqueue(buf.slice(0, end))
            buf = buf.slice(end)
            first = false
          }
        },
        end() {
          if (myGen !== gen.current) return
          const end = cut(buf, true)
          if (end > 0) enqueue(buf.slice(0, end))
          buf = ''
          ended = true
          wake?.()
          if (!started) over() // there was nothing to say
        },
        cancel: stop,
        finished,
      }
    },
    [stop, graph, apply, speakBrowser],
  )

  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
      gen.current += 1
      try {
        current.current?.stop()
      } catch {
        /* ignore */
      }
      if ('speechSynthesis' in window) window.speechSynthesis.cancel()
      audio.current?.ctx.close().catch(() => {})
      audio.current = null
    }
  }, [])

  const analyser = useCallback(() => audio.current?.analyser || null, [])
  return useMemo(
    () => ({
      speak,
      speakStream,
      stop,
      isEcho,
      isUser,
      unlock,
      speaking,
      engineUsed,
      notice,
      analyser,
      sinkId,
      setSinkId,
      canPickSpeaker: typeof window !== 'undefined' && 'setSinkId' in (window.AudioContext?.prototype || {}),
    }),
    [speak, speakStream, stop, isEcho, isUser, unlock, speaking, engineUsed, notice, analyser, sinkId, setSinkId],
  )
}

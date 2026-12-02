import { useCallback, useEffect, useRef, useState } from 'react'
/** Voice assistant: speech-to-text (Web Speech API) and text-to-speech (speechSynthesis). */
export function useSpeech(onTranscript, lang) {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition
  const sttSupported = Boolean(Recognition)
  const ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window
  const [listening, setListening] = useState(false)
  const recRef = useRef(null)
  const cbRef = useRef(onTranscript)
  cbRef.current = onTranscript
  const stop = useCallback(() => {
    recRef.current?.stop()
    setListening(false)
  }, [])
  const start = useCallback(() => {
    if (!Recognition) return
    const rec = new Recognition()
    rec.lang = lang || navigator.language || 'en-US'
    rec.interimResults = true
    rec.continuous = false
    rec.onresult = (e) => {
      let text = ''
      let final = false
      for (let i = e.resultIndex; i < e.results.length; i++) {
        text += e.results[i][0].transcript
        final = final || e.results[i].isFinal
      }
      cbRef.current(text, final)
    }
    rec.onend = () => setListening(false)
    rec.onerror = () => setListening(false)
    recRef.current = rec
    rec.start()
    setListening(true)
  }, [Recognition, lang])
  const [speaking, setSpeaking] = useState(false)
  /**
   * Read text aloud. Long answers are split into sentence-sized chunks (some browsers stop a long utterance after
   * ~15 s). opts: { voice: name, rate, lang, onEnd }.
   */
  const speak = useCallback(
    (markdown, opts = {}) => {
      if (!ttsSupported) return
      const plain = String(markdown)
        .replace(/```[\s\S]*?```/g, ' (code block omitted) ')
        .replace(/\$\$[\s\S]*?\$\$/g, ' (formula) ')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/\[(.*?)\]\(.*?\)/g, '$1')
        .replace(/[`*_#>|~]/g, '')
        .replace(/📎 Attached:.*$/m, '')
        .slice(0, 12000)
      const chunks = plain.match(/[^.!?।\n]+[.!?।]*|\n+/g)?.reduce((acc, part) => {
        const last = acc[acc.length - 1]
        if (last && last.length + part.length < 220) acc[acc.length - 1] = last + part
        else if (part.trim()) acc.push(part)
        return acc
      }, []) || [plain]
      const synth = window.speechSynthesis
      synth.cancel()
      const voices = synth.getVoices()
      const voice = opts.voice ? voices.find((v) => v.name === opts.voice) : null
      setSpeaking(true)
      chunks.forEach((chunk, i) => {
        const u = new SpeechSynthesisUtterance(chunk.trim())
        if (voice) u.voice = voice
        const l = opts.lang || lang
        if (l && !voice) u.lang = l
        u.rate = Math.min(1.6, Math.max(0.6, Number(opts.rate) || 1))
        if (i === chunks.length - 1) {
          u.onend = () => {
            setSpeaking(false)
            opts.onEnd?.()
          }
        }
        u.onerror = () => setSpeaking(false)
        synth.speak(u)
      })
    },
    [ttsSupported, lang],
  )
  const silence = useCallback(() => {
    if (ttsSupported) window.speechSynthesis.cancel()
    setSpeaking(false)
  }, [ttsSupported])
  useEffect(() => () => recRef.current?.abort?.(), [])
  return { sttSupported, ttsSupported, listening, speaking, start, stop, speak, silence }
}

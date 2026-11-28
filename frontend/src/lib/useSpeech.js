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
  const speak = useCallback(
    (markdown) => {
      if (!ttsSupported) return
      const plain = markdown
        .replace(/```[\s\S]*?```/g, ' (code block omitted) ')
        .replace(/[`*_#>|]/g, '')
        .replace(/\[(.*?)\]\(.*?\)/g, '$1')
        .slice(0, 1500)
      window.speechSynthesis.cancel()
      const utterance = new SpeechSynthesisUtterance(plain)
      if (lang) utterance.lang = lang
      window.speechSynthesis.speak(utterance)
    },
    [ttsSupported, lang],
  )
  const silence = useCallback(() => {
    if (ttsSupported) window.speechSynthesis.cancel()
  }, [ttsSupported])
  useEffect(() => () => recRef.current?.abort?.(), [])
  return { sttSupported, ttsSupported, listening, start, stop, speak, silence }
}

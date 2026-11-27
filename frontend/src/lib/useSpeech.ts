import { useCallback, useEffect, useRef, useState } from 'react'

/** Voice assistant: speech-to-text (Web Speech API) and text-to-speech (speechSynthesis). */
export function useSpeech(onTranscript: (text: string, final: boolean) => void) {
  const Recognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
  const sttSupported = Boolean(Recognition)
  const ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window
  const [listening, setListening] = useState(false)
  const recRef = useRef<any>(null)
  const cbRef = useRef(onTranscript)
  cbRef.current = onTranscript

  const stop = useCallback(() => {
    recRef.current?.stop()
    setListening(false)
  }, [])

  const start = useCallback(() => {
    if (!Recognition) return
    const rec = new Recognition()
    rec.lang = navigator.language || 'en-US'
    rec.interimResults = true
    rec.continuous = false
    rec.onresult = (e: any) => {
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
  }, [Recognition])

  const speak = useCallback((markdown: string) => {
    if (!ttsSupported) return
    const plain = markdown
      .replace(/```[\s\S]*?```/g, ' (code block omitted) ')
      .replace(/[`*_#>|]/g, '')
      .replace(/\[(.*?)\]\(.*?\)/g, '$1')
      .slice(0, 1500)
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(plain))
  }, [ttsSupported])

  const silence = useCallback(() => {
    if (ttsSupported) window.speechSynthesis.cancel()
  }, [ttsSupported])

  useEffect(() => () => recRef.current?.abort?.(), [])

  return { sttSupported, ttsSupported, listening, start, stop, speak, silence }
}

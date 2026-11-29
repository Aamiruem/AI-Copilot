import { Mic, MicOff, PhoneOff, Square } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useI18n } from '../lib/i18n'
import { IMAGES } from '../lib/images'

const GREETING = { en: 'Hi, how can I help you?', hi: 'नमस्ते, मैं आपकी क्या मदद कर सकती हूँ?' }

function plain(markdown) {
  return markdown
    .replace(/```[\s\S]*?```/g, ' (code omitted) ')
    .replace(/[`*_#>|]/g, '')
    .replace(/\[(.*?)\]\(.*?\)/g, '$1')
    .slice(0, 1500)
}

/**
 * Hands-free voice conversation: listen -> the multi-agent pipeline answers (shown in the chat too)
 * -> the answer is read aloud -> listen again. Uses the browser's speech recognition and voices.
 */
export function VoiceMode({ open, onClose, ask, busy, stop }) {
  const { lang, speechLang } = useI18n()
  const Recognition = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)
  const [state, setState] = useState('idle') // idle | listening | thinking | speaking
  const [heard, setHeard] = useState('')
  const [reply, setReply] = useState('')
  const [error, setError] = useState('')
  const recRef = useRef(null)
  const activeRef = useRef(false)

  const speak = useCallback(
    (text, then) => {
      if (!('speechSynthesis' in window)) {
        then?.()
        return
      }
      window.speechSynthesis.cancel()
      const u = new SpeechSynthesisUtterance(plain(text))
      u.lang = speechLang
      u.onend = () => then?.()
      u.onerror = () => then?.()
      setState('speaking')
      window.speechSynthesis.speak(u)
    },
    [speechLang],
  )

  const listen = useCallback(() => {
    if (!Recognition || !activeRef.current) return
    const rec = new Recognition()
    rec.lang = speechLang
    rec.interimResults = true
    rec.continuous = false
    let finalText = ''
    rec.onresult = (e) => {
      let text = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        text += e.results[i][0].transcript
        if (e.results[i].isFinal) finalText += e.results[i][0].transcript
      }
      setHeard(text)
    }
    rec.onerror = (e) => {
      if (e.error === 'not-allowed') setError('Microphone permission was denied. Allow it in the browser to talk.')
    }
    rec.onend = async () => {
      if (!activeRef.current) return
      const said = finalText.trim()
      if (!said) {
        setState('idle') // silence: wait for the user to tap the mic again
        return
      }
      setState('thinking')
      try {
        const answer = await ask(said)
        if (!activeRef.current) return
        setReply(answer || '')
        speak(answer || '', () => activeRef.current && listen())
      } catch (err) {
        setError(err.message || 'The request failed.')
        setState('idle')
      }
    }
    recRef.current = rec
    setHeard('')
    setState('listening')
    rec.start()
  }, [Recognition, ask, speak, speechLang])

  useEffect(() => {
    if (!open) return undefined
    activeRef.current = true
    setError('')
    setReply('')
    speak(GREETING[lang] || GREETING.en, () => listen())
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => {
      activeRef.current = false
      recRef.current?.abort?.()
      window.speechSynthesis?.cancel()
      window.removeEventListener('keydown', onKey)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  if (!open) return null
  const label = {
    idle: 'Tap the microphone and speak',
    listening: 'Listening…',
    thinking: 'Your AI team is working on it…',
    speaking: 'Speaking…',
  }[state]
  return (
    <div className="voice-mode" role="dialog" aria-modal="true" aria-label="Voice assistant">
      <div className={`voice-orb ${state}`}>
        <img
          src={IMAGES.voiceAssistant.src}
          srcSet={IMAGES.voiceAssistant.srcSet}
          sizes="(max-width: 600px) 80vw, 420px"
          alt={IMAGES.voiceAssistant.alt}
          width={IMAGES.voiceAssistant.width}
          height={IMAGES.voiceAssistant.height}
        />
      </div>
      <p className="voice-state" role="status" aria-live="polite">
        {label}
      </p>
      {heard && <p className="voice-heard">“{heard}”</p>}
      {reply && state !== 'thinking' && <p className="voice-reply">{plain(reply).slice(0, 400)}</p>}
      {!Recognition && (
        <p className="alert">Voice input needs Chrome or Edge. You can still type in the chat.</p>
      )}
      {error && <p className="alert">{error}</p>}
      <div className="voice-controls">
        {state === 'listening' ? (
          <button className="voice-btn" aria-label="Stop listening" onClick={() => recRef.current?.stop()}>
            <MicOff size={22} />
          </button>
        ) : state === 'speaking' ? (
          <button
            className="voice-btn"
            aria-label="Stop speaking"
            onClick={() => {
              window.speechSynthesis.cancel()
              setState('idle')
            }}
          >
            <Square size={20} />
          </button>
        ) : state === 'thinking' ? (
          <button className="voice-btn" aria-label="Stop the task" onClick={stop} disabled={!busy}>
            <Square size={20} />
          </button>
        ) : (
          <button className="voice-btn" aria-label="Speak" onClick={listen} disabled={!Recognition}>
            <Mic size={22} />
          </button>
        )}
        <button className="voice-btn end" aria-label="End voice mode" onClick={onClose}>
          <PhoneOff size={22} />
        </button>
      </div>
    </div>
  )
}

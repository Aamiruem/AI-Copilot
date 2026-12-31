// Three sentences read aloud teach an assistant your voice. Used by Open Ultron and ALTRON (`p` is the CSS prefix).
import { Mic } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { learnVoice, LINES, listenTo } from './voiceId'

export function Learn({ onDone, onClose, p = 'ou' }) {
  const [step, setStep] = useState(0)
  const [rec, setRec] = useState(false)
  const [text, setText] = useState('')
  const clips = useRef([])
  const ears = useRef(null)
  useEffect(() => () => ears.current?.stop(), [])
  const read = async () => {
    setText('')
    try {
      ears.current ??= await listenTo(8)
      setRec(true)
      await new Promise((r) => setTimeout(r, 5000))
      clips.current[step] = ears.current.last(5)
      setRec(false)
      if (step < 2) return setStep(step + 1)
      setText('Learning your voice. The first time this downloads a 26 MB model…')
      await learnVoice(clips.current)
      onDone()
    } catch (e) {
      setRec(false)
      setStep(0)
      clips.current = []
      setText(e.name === 'NotAllowedError' ? 'Allow the microphone first.' : e.message)
    }
    return undefined
  }
  return (
    <div className={`${p}-modal`} role="dialog" aria-modal="true" aria-label="Learn my voice">
      <div>
        <h2>Learn my voice</h2>
        <p>Read this sentence aloud. {step + 1} of 3</p>
        <blockquote>{LINES[step]}</blockquote>
        {text && <p aria-live="polite">{text}</p>}
        <footer>
          <button type="button" className={`${p}-main`} disabled={rec || text.startsWith('Learning')} onClick={read}>
            <Mic size={17} /> {rec ? 'Listening, 5 seconds…' : 'Start reading'}
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </footer>
        <small>
          Your voice stays in this browser. Only a small voiceprint is kept, and “forget my voice” deletes it.
        </small>
      </div>
    </div>
  )
}

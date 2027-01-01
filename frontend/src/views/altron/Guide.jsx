// The list of what can be said. Pressing an example does it, so the list is also a way to work.
import { X } from 'lucide-react'
import { useEffect, useRef } from 'react'

export const COMMANDS = [
  [
    'Move around',
    ['Go to PC control', 'Next page', 'Scroll down', 'Go to the top', 'Show numbers', 'New conversation'],
    'Say “press” and the name of any button, or “show numbers” and then the number.',
  ],
  [
    'This PC',
    ['Volume 40', 'Brightness 70', 'Take a screenshot', 'Open Calculator', 'Find my PDF files', 'Speed up my PC'],
    'Several steps work in one sentence: “volume 30 and open YouTube”.',
  ],
  [
    'Let ALTRON work',
    ['Prepare my work environment', 'Handle my daily tasks', 'What is happening on my PC'],
    'Say “Pilot” and a job to let it use the mouse and keyboard.',
  ],
  [
    'Mail and social',
    ['Go to inbox', 'Connect Gmail', 'Connect Telegram'],
    'Say “make a post about …”. Nothing is sent or published without your yes.',
  ],
  ['Eyes', ['What do you see', 'Close your eyes'], 'Show an object and ask “what is wrong with this?”'],
  [
    'ALTRON itself',
    [
      'Commander mode',
      'Advisor mode',
      'Always listen',
      'Mute yourself',
      'Unmute yourself',
      'Check systems',
      'Stop everything',
    ],
    'Say “stop” at any moment. Answer questions with “yes” or “no”.',
  ],
]

export function Guide({ onRun, onClose }) {
  const close = useRef(null)
  useEffect(() => {
    const back = document.activeElement
    close.current?.focus()
    const key = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('keydown', key)
      back?.focus?.()
    }
  }, [onClose])
  return (
    <div className="al-guide" role="dialog" aria-modal="true" aria-label="What you can say" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>What you can say</h2>
          <button ref={close} onClick={onClose} aria-label="Close the list">
            <X size={18} />
          </button>
        </header>
        <div>
          {COMMANDS.map(([name, list, hint]) => (
            <section key={name}>
              <h3>{name}</h3>
              <div className="al-say">
                {list.map((t) => (
                  <button key={t} onClick={() => (onClose(), onRun(t))}>
                    {t}
                  </button>
                ))}
              </div>
              <p>{hint}</p>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}

import { Check, CircleDashed, Hand, Loader2, MonitorPlay, OctagonX, X, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { handsReady, screenShot } from '../../lib/hands'
import './handsPanel.css'

const ICONS = { now: Loader2, done: Check, ask: Hand, failed: XCircle, stopped: XCircle, next: CircleDashed }
const WORDS = {
  now: 'working',
  done: 'done',
  ask: 'waiting for your yes',
  failed: 'failed',
  stopped: 'stopped',
  next: 'next',
}

/** What JARVIS is doing on this PC: a live picture of the screen and every step, one by one. */
export function HandsPanel({ view, onStop, onClose, pending, onYes, onNo, every = 500 }) {
  const [shot, setShot] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!view.open) return undefined
    let alive = true
    let timer
    const tick = async () => {
      if (!document.hidden) {
        try {
          const s = await screenShot()
          if (alive) {
            setShot(s)
            setError('')
          }
        } catch (e) {
          if (alive) setError(e.message)
        }
      }
      if (alive) timer = setTimeout(tick, every)
    }
    handsReady().then(tick, (e) => alive && setError(e.message))
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [view.open, every])
  if (!view.open) return null
  const asking = pending && view.steps.some((s) => s.state === 'ask')
  return (
    <aside className="jv-hands" aria-label="My screen">
      <header>
        <MonitorPlay size={15} aria-hidden="true" />
        <b>{view.title || 'My screen'}</b>
        {view.running && (
          <button type="button" className="stop" onClick={onStop}>
            <OctagonX size={13} aria-hidden="true" /> Stop
          </button>
        )}
        <button type="button" className="x" aria-label="Close the live screen" onClick={onClose}>
          <X size={15} />
        </button>
      </header>
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : shot ? (
        <img src={shot.image} width={shot.w} height={shot.h} alt="Live picture of your screen" />
      ) : (
        <p className="wait">Getting the picture…</p>
      )}
      {view.steps.length > 0 && (
        <ol aria-live="polite">
          {view.steps.map((s, i) => {
            const Icon = ICONS[s.state]
            return (
              <li key={i} className={s.state}>
                <Icon size={14} className={s.state === 'now' ? 'spin' : ''} aria-hidden="true" />
                <span>
                  {s.label}
                  <small>{s.state === 'failed' && s.note ? s.note : WORDS[s.state]}</small>
                </span>
              </li>
            )
          })}
        </ol>
      )}
      {asking && (
        <div className="ask">
          <p>{pending.label}?</p>
          <button type="button" className="yes" onClick={onYes}>
            Yes
          </button>
          <button type="button" onClick={onNo}>
            No
          </button>
        </div>
      )}
    </aside>
  )
}

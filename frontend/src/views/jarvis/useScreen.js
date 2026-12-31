import { useEffect, useState } from 'react'
import { handsReady, screenShot } from '../../lib/hands'

/** A live picture of this PC's screen while `on`. It never leaves the PC: the page asks the program running on it. */
export function useScreen(on, every = 500) {
  const [shot, setShot] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!on) return undefined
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
  }, [on, every])
  return { shot, error }
}

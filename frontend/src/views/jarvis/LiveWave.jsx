// The real microphone signal for the Voice HUD and the dashboard (Web Audio), opened only while listening.
import { useEffect, useRef, useState } from 'react'

/** The microphone's own signal, opened only while `listening`: { micRef: { an }, mic: off|connecting|live|blocked }. */
export function useMicSignal(listening) {
  const micRef = useRef(null) // { stream, ctx, an }
  const [mic, setMic] = useState('off') // off | connecting | live | blocked
  // open the microphone only while listening
  useEffect(() => {
    if (!listening) return undefined
    let cancelled = false
    const AC = window.AudioContext || window.webkitAudioContext
    if (!navigator.mediaDevices?.getUserMedia || !AC) return undefined
    setMic('connecting')
    navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      .then((stream) => {
        if (cancelled) return stream.getTracks().forEach((t) => t.stop())
        const ctx = new AC()
        const an = ctx.createAnalyser()
        an.fftSize = 2048
        ctx.createMediaStreamSource(stream).connect(an)
        micRef.current = { stream, ctx, an }
        setMic('live')
      })
      .catch(() => !cancelled && setMic('blocked'))
    return () => {
      cancelled = true
      const m = micRef.current
      micRef.current = null
      m?.stream.getTracks().forEach((t) => t.stop())
      m?.ctx.close?.()
      setMic('off')
    }
  }, [listening])
  return { micRef, mic }
}

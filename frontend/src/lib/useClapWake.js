// Clap to wake: a double clap starts listening, without saying the wake word.
//
// Idea from JARVIS-MARK5's clap detector (github.com/Likhithsai2580/JARVIS-MARK5, MIT), which used a trained CNN
// in Python. Here it runs in the browser on the microphone level alone: a clap is a sharp spike well above the
// room's background noise that dies away within ~120 ms. Two claps 0.15–0.8 s apart fire `onDoubleClap`.
// Audio never leaves the device; nothing is recorded.

import { useEffect, useRef, useState } from 'react'

export function useClapWake({ enabled, paused = false, onDoubleClap }) {
  const [error, setError] = useState('')
  const [active, setActive] = useState(false)
  const cb = useRef(onDoubleClap)
  const pausedRef = useRef(paused)
  cb.current = onDoubleClap
  pausedRef.current = paused

  useEffect(() => {
    if (!enabled) return undefined
    let stopped = false
    let stream = null
    let ctx = null
    let raf = 0
    ;(async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        })
        if (stopped) return stream.getTracks().forEach((t) => t.stop())
        const AC = window.AudioContext || window.webkitAudioContext
        ctx = new AC()
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 1024
        ctx.createMediaStreamSource(stream).connect(analyser)
        const buf = new Float32Array(analyser.fftSize)
        let floor = 0.02 // running background level (RMS)
        let spikeAt = 0 // when the current spike started (0 = none)
        let lastClap = 0
        let cooldownUntil = 0
        setActive(true)
        setError('')
        const tick = () => {
          if (stopped) return
          analyser.getFloatTimeDomainData(buf)
          let peak = 0
          let sum = 0
          for (let i = 0; i < buf.length; i++) {
            const v = Math.abs(buf[i])
            if (v > peak) peak = v
            sum += v * v
          }
          const rms = Math.sqrt(sum / buf.length)
          const now = performance.now()
          const loud = peak > Math.max(0.3, floor * 8)
          if (pausedRef.current || now < cooldownUntil) {
            spikeAt = 0
          } else if (loud && !spikeAt) {
            spikeAt = now
          } else if (spikeAt && !loud && rms < floor * 3 + 0.02) {
            // the spike ended: short = clap, long = speech, music or a door
            if (now - spikeAt < 160) {
              if (lastClap && now - lastClap > 150 && now - lastClap < 800) {
                lastClap = 0
                cooldownUntil = now + 2000
                cb.current?.()
              } else lastClap = now
            }
            spikeAt = 0
          } else if (spikeAt && now - spikeAt > 400) spikeAt = 0
          if (!spikeAt) floor = floor * 0.98 + Math.min(rms, 0.2) * 0.02
          raf = requestAnimationFrame(tick)
        }
        tick()
      } catch (e) {
        setError(
          e?.name === 'NotAllowedError'
            ? 'Microphone permission is needed for clap to wake.'
            : 'Clap detection could not start.',
        )
      }
    })()
    return () => {
      stopped = true
      cancelAnimationFrame(raf)
      stream?.getTracks().forEach((t) => t.stop())
      ctx?.close().catch(() => {})
      setActive(false)
    }
  }, [enabled])

  return { active, error }
}

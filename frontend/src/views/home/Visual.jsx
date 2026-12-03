// The JARVIS orb and the live waveform. The waveform only ever draws real audio: the microphone while JARVIS
// listens, JARVIS's own voice while it speaks, and a flat line otherwise.
import { useEffect, useRef } from 'react'

export function Orb({ state = 'idle', size = 220, label }) {
  return (
    <div
      className={`jh-orb ${state}`}
      style={{ '--orb': `${size}px` }}
      role="img"
      aria-label={label || `JARVIS is ${state === 'idle' ? 'ready' : state}`}
    >
      <span className="jh-orb-ring r1" />
      <span className="jh-orb-ring r2" />
      <span className="jh-orb-ring r3" />
      <span className="jh-orb-core" />
      <span className="jh-orb-glint" />
    </div>
  )
}

export function Waveform({ getAnalyser, active, height = 64, label = 'Voice waveform' }) {
  const canvas = useRef(null)
  useEffect(() => {
    const el = canvas.current
    if (!el) return undefined
    const ctx = el.getContext('2d')
    let raf = 0
    let buf = null
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const draw = () => {
      const w = (el.width = el.clientWidth * devicePixelRatio)
      const h = (el.height = el.clientHeight * devicePixelRatio)
      ctx.clearRect(0, 0, w, h)
      const css = getComputedStyle(el)
      ctx.lineWidth = 2 * devicePixelRatio
      ctx.strokeStyle = css.getPropertyValue('--wave').trim() || '#14c8d4'
      const analyser = active ? getAnalyser?.() : null
      ctx.beginPath()
      if (analyser) {
        if (!buf || buf.length !== analyser.fftSize) buf = new Uint8Array(analyser.fftSize)
        analyser.getByteTimeDomainData(buf)
        const step = buf.length / w
        for (let x = 0; x < w; x++) {
          const v = (buf[Math.floor(x * step)] - 128) / 128
          const y = h / 2 + v * (h / 2) * 0.9
          if (x) ctx.lineTo(x, y)
          else ctx.moveTo(x, y)
        }
      } else {
        ctx.moveTo(0, h / 2)
        ctx.lineTo(w, h / 2)
      }
      ctx.stroke()
      if (analyser && !reduce) raf = requestAnimationFrame(draw)
      else if (analyser) raf = window.setTimeout(draw, 250)
    }
    draw()
    const onResize = () => draw()
    window.addEventListener('resize', onResize)
    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(raf)
      window.removeEventListener('resize', onResize)
    }
  }, [active, getAnalyser])
  return <canvas ref={canvas} className="jh-wave" style={{ height }} role="img" aria-label={label} />
}

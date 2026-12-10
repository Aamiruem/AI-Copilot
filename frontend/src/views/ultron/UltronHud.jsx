// ULTRON HUD: a procedural canvas whose look follows the task mode (CODE, SEARCH, PURGE, GHOST, SENTRY, MATRIX,
// SONIC, COGNITION). Original artwork drawn every frame; SONIC follows ULTRON's live voice. Honors reduced motion.
import { useEffect, useRef } from 'react'

export const HUD_COLORS = {
  CODE: '#22d3ee',
  SEARCH: '#ffb020',
  PURGE: '#ff4d3d',
  GHOST: '#9aa3b5',
  SENTRY: '#ff2d55',
  MATRIX: '#2bff88',
  SONIC: '#d946ef',
  COGNITION: '#ff2d2d',
}
const GLYPHS = 'ULTRON01アカサタナ{}<>/=+*#'

export function UltronHud({ mode = 'COGNITION', analyser, active = false }) {
  const ref = useRef(null)
  const state = useRef({ mode, active, analyser, drops: [], nodes: [] })
  state.current.mode = mode
  state.current.active = active
  state.current.analyser = analyser

  useEffect(() => {
    const cv = ref.current
    if (!cv) return undefined
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    let raf = 0
    const t0 = performance.now()
    let freq = null
    const frame = (now) => {
      const s = state.current
      const dpr = window.devicePixelRatio || 1
      const W = Math.round(cv.clientWidth * dpr)
      const H = Math.round(cv.clientHeight * dpr)
      if (!W || !H) {
        raf = requestAnimationFrame(frame)
        return
      }
      if (cv.width !== W || cv.height !== H) {
        cv.width = W
        cv.height = H
        s.drops = []
        s.nodes = []
      }
      const g = cv.getContext('2d')
      if (!g) return // no canvas support (tests, very old browsers)
      const t = (now - t0) / 1000
      const c = HUD_COLORS[s.mode] || HUD_COLORS.COGNITION
      const cx = W / 2
      const cy = H / 2
      const R = Math.min(W, H) * 0.36
      const speed = s.active ? 1.8 : 1
      // trail fade
      g.fillStyle = s.mode === 'MATRIX' || s.mode === 'CODE' ? 'rgba(5,9,20,0.22)' : 'rgba(6,10,22,0.35)'
      g.fillRect(0, 0, W, H)
      g.lineWidth = 1.5 * dpr
      g.strokeStyle = c
      g.fillStyle = c

      if (s.mode === 'MATRIX' || s.mode === 'CODE') {
        const size = 14 * dpr
        const cols = Math.ceil(W / size)
        if (s.drops.length !== cols) s.drops = Array.from({ length: cols }, () => Math.random() * -H)
        g.font = `${size}px monospace`
        for (let i = 0; i < cols; i++) {
          const ch = GLYPHS[(Math.random() * GLYPHS.length) | 0]
          g.globalAlpha = 0.85
          g.fillText(ch, i * size, s.drops[i])
          s.drops[i] += size * (s.mode === 'MATRIX' ? 0.9 : 0.5) * speed
          if (s.drops[i] > H && Math.random() > 0.97) s.drops[i] = 0
        }
        g.globalAlpha = 1
      } else if (s.mode === 'SONIC') {
        const an = typeof s.analyser === 'function' ? s.analyser() : null
        const bars = 64
        if (an) {
          if (!freq || freq.length !== an.frequencyBinCount) freq = new Uint8Array(an.frequencyBinCount)
          an.getByteFrequencyData(freq)
        }
        for (let i = 0; i < bars; i++) {
          const v = an ? freq[(i * 3) % freq.length] / 255 : 0.15 + 0.12 * Math.sin(t * 3 + i * 0.4)
          const a = (i / bars) * Math.PI * 2
          const r1 = R * 0.62
          const r2 = r1 + v * R * 0.7
          g.beginPath()
          g.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1)
          g.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2)
          g.stroke()
        }
      } else if (s.mode === 'SEARCH' || s.mode === 'SENTRY') {
        for (const k of [1, 0.66, 0.33]) {
          g.globalAlpha = 0.35
          g.beginPath()
          g.arc(cx, cy, R * k, 0, Math.PI * 2)
          g.stroke()
        }
        const a = t * (s.mode === 'SENTRY' ? 2.4 : 1.3) * speed
        const grd = g.createRadialGradient(cx, cy, 0, cx, cy, R)
        grd.addColorStop(0, c)
        grd.addColorStop(1, 'transparent')
        g.globalAlpha = 0.5
        g.fillStyle = grd
        g.beginPath()
        g.moveTo(cx, cy)
        g.arc(cx, cy, R, a, a + 0.5)
        g.closePath()
        g.fill()
        if (s.mode === 'SENTRY') {
          g.globalAlpha = 0.25 + 0.25 * Math.abs(Math.sin(t * 3))
          const hx = 26 * dpr
          for (let y = 0; y < H + hx; y += hx * 0.87) {
            for (let x = (Math.round(y / (hx * 0.87)) % 2) * (hx / 2); x < W + hx; x += hx) {
              g.beginPath()
              for (let k = 0; k < 6; k++) {
                const q = (Math.PI / 3) * k
                g.lineTo(x + Math.cos(q) * hx * 0.45, y + Math.sin(q) * hx * 0.45)
              }
              g.closePath()
              g.stroke()
            }
          }
        }
        g.globalAlpha = 1
      } else if (s.mode === 'PURGE') {
        const y = ((t * 0.45 * speed) % 1) * H
        g.globalAlpha = 0.9
        g.fillRect(0, y, W, 2 * dpr)
        g.globalAlpha = 0.12
        g.fillRect(0, y - 40 * dpr, W, 40 * dpr)
        g.globalAlpha = 1
      } else if (s.mode === 'GHOST') {
        g.globalAlpha = 0.15 + 0.1 * Math.sin(t * 1.2)
        g.beginPath()
        g.arc(cx, cy, R * (0.8 + 0.05 * Math.sin(t)), 0, Math.PI * 2)
        g.stroke()
        g.globalAlpha = 1
      } else {
        // COGNITION: a slowly turning neural constellation
        if (!s.nodes.length)
          s.nodes = Array.from({ length: 34 }, (_, i) => ({ a: (i / 34) * Math.PI * 2, r: 0.3 + Math.random() * 0.7 }))
        const pts = s.nodes.map((n) => {
          const a = n.a + t * 0.15 * speed * (n.r > 0.6 ? 1 : -1)
          return [cx + Math.cos(a) * R * n.r, cy + Math.sin(a) * R * n.r * 0.8]
        })
        g.globalAlpha = 0.22
        for (let i = 0; i < pts.length; i++)
          for (let j = i + 1; j < pts.length; j++) {
            const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1])
            if (d < R * 0.5) {
              g.beginPath()
              g.moveTo(...pts[i])
              g.lineTo(...pts[j])
              g.stroke()
            }
          }
        g.globalAlpha = 0.9
        for (const [x, y] of pts) {
          g.beginPath()
          g.arc(x, y, 2.2 * dpr, 0, Math.PI * 2)
          g.fill()
        }
        g.globalAlpha = 1
      }
      // core eye
      const pulse = 0.85 + 0.15 * Math.sin(t * (s.active ? 7 : 2.5))
      const eye = g.createRadialGradient(cx, cy, 0, cx, cy, R * 0.28 * pulse)
      eye.addColorStop(0, '#fff')
      eye.addColorStop(0.35, c)
      eye.addColorStop(1, 'transparent')
      g.fillStyle = eye
      g.beginPath()
      g.arc(cx, cy, R * 0.28 * pulse, 0, Math.PI * 2)
      g.fill()
      if (!reduce) raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [mode])

  return <canvas ref={ref} className="ud-hud" aria-hidden="true" />
}

// The Intelligence Core: a face of light drawn live (WebGL), inside a neural network whose signals run faster the
// harder ALTRON works. It follows the real state of the page and the real sound of the voice.
import { useEffect, useRef, useState } from 'react'
import { Humanoid } from '../open-ultron/humanoid'

const PACE = { online: 0.35, listening: 0.8, speaking: 1, thinking: 2.2 }
const TAU = Math.PI * 2

/** Nodes around the face and the nearest links between them. The same picture every time. */
function network() {
  let seed = 11
  const rnd = () => ((seed = (seed * 16807) % 2147483647), seed / 2147483647)
  const nodes = Array.from({ length: 64 }, () => {
    const [a, r] = [rnd() * TAU, 0.3 + 0.22 * rnd()]
    return { x: 0.5 + Math.cos(a) * r * 1.1, y: 0.5 + Math.sin(a) * r, p: rnd() * TAU }
  })
  const links = []
  nodes.forEach((n, i) =>
    nodes
      .map((m, j) => [Math.hypot(n.x - m.x, n.y - m.y), j])
      .sort((a, b) => a[0] - b[0])
      .slice(1, 4)
      .forEach(([, j]) => i < j && links.push({ a: i, b: j, p: rnd() })),
  )
  return { nodes, links }
}

function drawNet(c, net, t, rgb, heat) {
  const { width: w, height: h } = c.canvas
  c.clearRect(0, 0, w, h)
  const at = (n) => [(n.x + 0.008 * Math.sin(t * 0.6 + n.p)) * w, (n.y + 0.01 * Math.cos(t * 0.5 + n.p)) * h]
  c.lineWidth = w / 700
  for (const l of net.links) {
    const [[x1, y1], [x2, y2]] = [at(net.nodes[l.a]), at(net.nodes[l.b])]
    c.strokeStyle = `rgba(${rgb},${0.16 + heat * 0.1})`
    c.beginPath()
    c.moveTo(x1, y1)
    c.lineTo(x2, y2)
    c.stroke()
    const k = (t * 0.35 + l.p) % 1 // the signal on this link
    c.fillStyle = `rgba(${rgb},${0.9 * Math.sin(k * Math.PI)})`
    c.beginPath()
    c.arc(x1 + (x2 - x1) * k, y1 + (y2 - y1) * k, w / 330, 0, TAU)
    c.fill()
  }
  for (const n of net.nodes) {
    const [x, y] = at(n)
    c.fillStyle = `rgba(${rgb},${0.45 + 0.3 * Math.sin(t + n.p)})`
    c.beginPath()
    c.arc(x, y, w / 260, 0, TAU)
    c.fill()
  }
}

/** `picture`: the painted face in the middle instead of the drawn one; the light around it follows the voice. */
export function Face({ state, jv, colour, picture }) {
  const face = useRef(null)
  const net = useRef(null)
  const halo = useRef(null)
  const now = useRef({})
  now.current = { state, jv, colour }
  const [flat, setFlat] = useState(false) // no WebGL2 in this browser: the network alone
  const [run, setRun] = useState(0)
  useEffect(() => {
    const canvas = net.current
    const art = picture ? null : Humanoid.create(face.current)
    setFlat(!art)
    const c = net.current.getContext('2d')
    if (!c) return undefined
    const graph = network()
    const slow = matchMedia('(prefers-reduced-motion: reduce)').matches
    const sound = new Uint8Array(128)
    let [raf, last, t, amp, pace, inView] = [0, 0, 0, 0, 0.35, true]
    const seen = new IntersectionObserver(([e]) => (inView = e.isIntersecting))
    seen.observe(canvas)
    const frame = (ms) => {
      raf = requestAnimationFrame(frame)
      if (art?.contextLost) return cancelAnimationFrame(raf), setRun((n) => n + 1)
      if (document.hidden || !inView || ms - last < (document.hasFocus() ? 30 : 60)) return // 30 pictures a second
      const dt = Math.min(0.1, last ? (ms - last) / 1000 : 0)
      last = ms
      const { state: st, jv: voice, colour: tint } = now.current
      const ratio = Math.min(devicePixelRatio || 1, 1.5)
      const [w, h] = [Math.round(canvas.clientWidth * ratio), Math.round(canvas.clientHeight * ratio)]
      if (!w || !h) return
      for (const el of [canvas, face.current])
        if (el) if (el.width !== w || el.height !== h) [el.width, el.height] = [w, h]
      const an = voice.speaking ? voice.analyser() : null
      if (an) an.getByteFrequencyData(sound)
      const level = an ? sound.slice(2, 60).reduce((a, b) => a + b, 0) / 58 / 255 : st === 'speaking' ? 0.35 : 0
      amp += (level - amp) * 0.3
      pace += ((PACE[st] || 0.35) - pace) * 0.08
      t += dt * pace * (slow ? 0.3 : 1)
      const rgb = [1, 3, 5].map((i) => parseInt(tint.slice(i, i + 2), 16)).join(',')
      drawNet(c, graph, t * 2, rgb, st === 'thinking' ? 1 : amp)
      if (halo.current) {
        const breath = 0.18 + 0.08 * Math.sin(t * 4)
        halo.current.style.opacity = Math.min(1, breath + amp * 1.6 + (st === 'thinking' ? 0.25 : 0)).toFixed(3)
      }
      art?.render({ t, amp, listen: st === 'listening' ? 0.5 : 0, work: st === 'thinking' ? 1 : 0, accent: tint })
    }
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      seen.disconnect()
      art?.dispose()
    }
  }, [run, picture])
  return (
    <div className={`al-face ${flat ? 'flat' : ''} ${picture ? 'painted' : ''}`} aria-hidden="true">
      {picture && (
        <>
          <img src={picture} alt="" />
          <i ref={halo} />
        </>
      )}
      <canvas ref={net} />
      {!picture && <canvas key={run} ref={face} />}
    </div>
  )
}

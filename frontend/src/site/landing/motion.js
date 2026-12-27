// Pointer and scroll motion for the homepage. Values go into CSS variables, so moving the mouse never re-renders React.
// Everything stays still for people who ask their device for reduced motion, and tilt is for a mouse only.
const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Props that tilt an element in 3D towards the mouse: --rx / --ry (degrees) and --mx / --my (glow position). */
export function tilt(max = 8) {
  return {
    onPointerMove: (e) => {
      if (e.pointerType !== 'mouse' || still()) return
      const el = e.currentTarget
      const box = el.getBoundingClientRect()
      const x = (e.clientX - box.left) / box.width
      const y = (e.clientY - box.top) / box.height
      el.style.setProperty('--ry', `${((x - 0.5) * 2 * max).toFixed(2)}deg`)
      el.style.setProperty('--rx', `${((0.5 - y) * 2 * max).toFixed(2)}deg`)
      el.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`)
      el.style.setProperty('--my', `${(y * 100).toFixed(1)}%`)
    },
    onPointerLeave: (e) => {
      for (const name of ['--rx', '--ry']) e.currentTarget.style.setProperty(name, '0deg')
    },
  }
}

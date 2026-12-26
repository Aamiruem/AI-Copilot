// JARVIS identity and navigation: an original glowing emblem with the J.A.R.V.I.S wordmark, and one slim tab row
// (the sections used every day) with the rest one tap away in a "More" menu.
import { ChevronDown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import './head.css'

// the sections that stay on the bar; every other tab lives in the More menu
export const PRIMARY_TABS = ['hud', 'console', 'interface', 'pc', 'eyes', 'briefing', 'research']

/** Original JARVIS emblem: tick ring, two counter-rotating arc rings and a glowing core. Colour follows the state. */
export function JarvisEmblem({ state = 'idle', size = 52 }) {
  const ticks = Array.from({ length: 36 }, (_, i) => i * 10)
  return (
    <span className={`jv-emblem s-${state}`} style={{ '--s': `${size}px` }} aria-hidden="true">
      <svg viewBox="0 0 100 100">
        <defs>
          <radialGradient id="jvEmCore" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="45%" style={{ stopColor: 'var(--em)' }} />
            <stop offset="100%" style={{ stopColor: 'var(--em)', stopOpacity: 0 }} />
          </radialGradient>
        </defs>
        <circle cx="50" cy="50" r="47" className="halo" />
        <g className="ticks">
          {ticks.map((a) => (
            <line key={a} x1="50" y1="4" x2="50" y2={a % 30 === 0 ? 10 : 7} transform={`rotate(${a} 50 50)`} />
          ))}
        </g>
        <g className="spin">
          <circle cx="50" cy="50" r="36" className="arc a1" pathLength="100" />
        </g>
        <g className="spin rev">
          <circle cx="50" cy="50" r="28" className="arc a2" pathLength="100" />
        </g>
        <circle cx="50" cy="50" r="20" className="ring" />
        <circle cx="50" cy="50" r="15" fill="url(#jvEmCore)" className="core" />
      </svg>
    </span>
  )
}

const STATE_WORD = {
  idle: 'Online',
  listening: 'Listening',
  thinking: 'Thinking',
  processing: 'Working',
  executing: 'Working',
  speaking: 'Speaking',
  completed: 'Online',
  error: 'Needs attention',
}

export function JarvisBrand({ state }) {
  return (
    <div className="jv-brand">
      <JarvisEmblem state={state} />
      <div>
        <h1 aria-label="JARVIS">J.A.R.V.I.S</h1>
        <small>
          <i className={`dot s-${state}`} aria-hidden="true" />
          {STATE_WORD[state] || 'Online'} · personal AI for voice, your PC, research and memory
        </small>
      </div>
    </div>
  )
}

/** One row of tabs plus a More menu. `tabs` is Jarvis.jsx's TABS list: [id, label, Icon, hue, img, blurb]. */
export function JarvisTabs({ tabs, tab, setTab }) {
  const [open, setOpen] = useState(false)
  const wrap = useRef(null)
  const primary = tabs.filter(([id]) => PRIMARY_TABS.includes(id))
  const more = tabs.filter(([id]) => !PRIMARY_TABS.includes(id))
  const inMore = more.find(([id]) => id === tab)
  useEffect(() => {
    if (!open) return undefined
    const away = (e) => !wrap.current?.contains(e.target) && setOpen(false)
    const esc = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', away)
    window.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away)
      window.removeEventListener('keydown', esc)
    }
  }, [open])
  const pick = (id) => {
    setTab(id)
    setOpen(false)
  }
  const MoreIcon = inMore?.[2]
  return (
    <div className="jv-tabbar" ref={wrap}>
      <nav className="jv-tabs" role="tablist" aria-label="JARVIS tools">
        {primary.map(([id, label, Icon, hue, , blurb]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={`jv-tab ${tab === id ? 'on' : ''}`}
            style={{ '--h': hue }}
            onClick={() => pick(id)}
            title={blurb}
          >
            <span className="jv-ti" aria-hidden="true">
              <Icon size={14} />
            </span>
            {label}
          </button>
        ))}
      </nav>
      <div className="jv-more">
        <button
          type="button"
          className={`jv-tab jv-more-btn ${inMore ? 'on' : ''}`}
          style={inMore ? { '--h': inMore[3] } : undefined}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          {inMore && (
            <span className="jv-ti" aria-hidden="true">
              <MoreIcon size={14} />
            </span>
          )}
          {inMore ? inMore[1] : 'More tools'}
          <ChevronDown size={14} className="chev" aria-hidden="true" />
        </button>
        {open && (
          <div className="jv-more-menu" role="menu" aria-label="More JARVIS tools">
            {more.map(([id, label, Icon, hue, , blurb]) => (
              <button
                key={id}
                type="button"
                role="menuitem"
                className={tab === id ? 'on' : ''}
                style={{ '--h': hue }}
                onClick={() => pick(id)}
              >
                <span className="jv-ti" aria-hidden="true">
                  <Icon size={15} />
                </span>
                <span className="txt">
                  <b>{label}</b>
                  <small>{blurb}</small>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

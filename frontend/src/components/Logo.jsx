import { useId } from 'react'
import { BRAND } from '../lib/brand'

/**
 * Autopilot mark: a heading arrow that doubles as the letter "A", flying a dashed route that it holds by
 * itself towards the next waypoint (the dot) -- set a goal, Autopilot plans the path and gets there.
 * The gradient follows the user's accent colors (Settings > Appearance).
 */
export function LogoMark({ size = 40, title = `${BRAND.name} logo` }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" role="img" aria-label={title} className="logo-mark">
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--accent)' }} />
          <stop offset="1" style={{ stopColor: 'var(--accent-2)' }} />
        </linearGradient>
        <radialGradient id={`${id}-glow`} cx="0.3" cy="0.2" r="0.9">
          <stop offset="0" stopColor="#fff" stopOpacity="0.35" />
          <stop offset="0.6" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="40" height="40" rx="11" fill={`url(#${id}-bg)`} />
      <rect width="40" height="40" rx="11" fill={`url(#${id}-glow)`} />
      {/* the planned route, held automatically */}
      <path
        d="M7.9 27 A14 14 0 0 1 29.9 10.1"
        fill="none"
        stroke="#fff"
        strokeOpacity="0.6"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeDasharray="0.1 3.4"
      />
      {/* next waypoint */}
      <circle cx="29.9" cy="10.1" r="2.4" fill="#fff" />
      {/* heading arrow / "A": lit left face, shaded right face */}
      <path d="M20 9.5 L12 30 L20 24.8 Z" fill="#fff" />
      <path d="M20 9.5 L28 30 L20 24.8 Z" fill="#fff" fillOpacity="0.72" />
    </svg>
  )
}

/** Mark + wordmark, used in the sidebar and on the sign-in page. */
export function Logo({ onClick, size = 40 }) {
  const mark = <LogoMark size={size} />
  return (
    <div className="brand">
      {onClick ? (
        <button className="brand-logo" aria-label={`${BRAND.name} home`} onClick={onClick}>
          {mark}
        </button>
      ) : (
        <span className="brand-logo">{mark}</span>
      )}
      <div className="brand-text">
        <b>{BRAND.name}</b>
        <small>{BRAND.tagline}</small>
      </div>
    </div>
  )
}

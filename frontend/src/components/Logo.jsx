import { useId } from 'react'
import { BRAND } from '../lib/brand'

/**
 * Orchestria mark: a conductor's arc linking three agent nodes to a central hub.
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
      {/* spokes: hub -> agents */}
      <g stroke="#fff" strokeOpacity="0.55" strokeWidth="1.4" strokeLinecap="round">
        <line x1="20" y1="21" x2="20" y2="11" />
        <line x1="20" y1="21" x2="11.3" y2="26" />
        <line x1="20" y1="21" x2="28.7" y2="26" />
      </g>
      {/* conductor's arc */}
      <path d="M11.3 26 A10 10 0 1 1 28.7 26" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="20" cy="11" r="2.6" fill="#fff" />
      <circle cx="11.3" cy="26" r="2.6" fill="#fff" />
      <circle cx="28.7" cy="26" r="2.6" fill="#fff" />
      <circle cx="20" cy="21" r="3.6" fill="#fff" />
      <circle cx="20" cy="21" r="1.5" fill={`url(#${id}-bg)`} />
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

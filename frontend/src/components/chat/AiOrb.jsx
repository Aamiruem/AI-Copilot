import { useId } from 'react'

/**
 * The AI Chat's mark: a glowing core inside two orbits with a small neural constellation. Pure SVG + CSS animation
 * (no image files). `size` in px; `state`: idle | thinking | speaking changes the motion; `hero` adds the outer
 * neural network used on the welcome screen. Motion stops for prefers-reduced-motion (CSS).
 */
export function AiOrb({ size = 32, state = 'idle', hero = false, className = '' }) {
  const id = useId().replace(/:/g, '')
  const g = (n) => `${n}-${id}`
  return (
    <span
      className={`ac-orb ac-orb-${state} ${hero ? 'ac-orb-hero' : ''} ${className}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 120 120" width={size} height={size}>
        <defs>
          <radialGradient id={g('core')} cx="42%" cy="38%" r="62%">
            <stop offset="0" stopColor="#ffffff" />
            <stop offset="0.28" style={{ stopColor: 'var(--ac-orb-a)' }} />
            <stop offset="0.72" style={{ stopColor: 'var(--ac-orb-b)' }} />
            <stop offset="1" style={{ stopColor: 'var(--ac-orb-c)' }} />
          </radialGradient>
          <linearGradient id={g('ring')} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" style={{ stopColor: 'var(--ac-orb-a)', stopOpacity: 0.95 }} />
            <stop offset="1" style={{ stopColor: 'var(--ac-orb-b)', stopOpacity: 0.25 }} />
          </linearGradient>
          <filter id={g('glow')} x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="6" />
          </filter>
        </defs>
        {hero && (
          <g className="ac-orb-net">
            {[
              [12, 34, 34, 18],
              [34, 18, 60, 8],
              [60, 8, 88, 16],
              [88, 16, 108, 38],
              [108, 38, 112, 66],
              [112, 66, 98, 94],
              [98, 94, 70, 112],
              [70, 112, 40, 108],
              [40, 108, 16, 88],
              [16, 88, 8, 60],
              [8, 60, 12, 34],
              [34, 18, 40, 108],
              [88, 16, 98, 94],
            ].map(([x1, y1, x2, y2], i) => (
              <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} />
            ))}
            {[
              [12, 34],
              [34, 18],
              [60, 8],
              [88, 16],
              [108, 38],
              [112, 66],
              [98, 94],
              [70, 112],
              [40, 108],
              [16, 88],
              [8, 60],
            ].map(([cx, cy], i) => (
              <circle key={i} cx={cx} cy={cy} r="2.4" style={{ animationDelay: `${i * 0.28}s` }} />
            ))}
          </g>
        )}
        <circle cx="60" cy="60" r="26" fill={`url(#${g('core')})`} filter={`url(#${g('glow')})`} opacity="0.75" />
        <g className="ac-orb-rings">
          <ellipse
            cx="60"
            cy="60"
            rx="40"
            ry="15"
            fill="none"
            stroke={`url(#${g('ring')})`}
            strokeWidth="3"
            transform="rotate(-28 60 60)"
          />
          <ellipse
            cx="60"
            cy="60"
            rx="40"
            ry="15"
            fill="none"
            stroke={`url(#${g('ring')})`}
            strokeWidth="3"
            transform="rotate(32 60 60)"
          />
        </g>
        <circle className="ac-orb-core" cx="60" cy="60" r="22" fill={`url(#${g('core')})`} />
        <path
          d="M51 66 l9 -18 l9 18 M54.5 60 h11"
          stroke="#fff"
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
          opacity="0.92"
        />
      </svg>
    </span>
  )
}

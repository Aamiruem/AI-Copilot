// Autopilot app logos: every page gets a colourful tile of its own. The flagship modules have an original emblem drawn
// for their name and job (JARVIS a spinning ring, ULTRON a shield with a glowing eye, SkyDive a parachute and so on);
// every other page gets its own two-colour gradient with its icon in white, so no two neighbours look alike.
import { useId } from 'react'
import './app-mark.css'

const S = { fill: 'none', stroke: '#fff', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }

// [gradient from, gradient to, glyph drawn on a 24x24 grid in white]
const MARKS = {
  jarvis: [
    '#0ea5e9',
    '#1e3a8a',
    <>
      <circle cx="12" cy="12" r="8.5" {...S} strokeOpacity="0.55" strokeWidth="1.2" />
      <path
        d="M12 5.2a6.8 6.8 0 0 1 6.6 5.1M18.4 14.6A6.8 6.8 0 0 1 9 18.2M6 14.2A6.8 6.8 0 0 1 8.7 6"
        {...S}
        strokeWidth="2.2"
        className="am-spin"
      />
      <circle cx="12" cy="12" r="2.6" fill="#fff" />
    </>,
  ],
  ultron: [
    '#ef4444',
    '#450a0a',
    <>
      <path d="M12 3.5 19 6.5v5.2c0 4.1-3 7.3-7 8.8-4-1.5-7-4.7-7-8.8V6.5Z" {...S} />
      <path d="M8 11.2h8" {...S} strokeWidth="2.6" stroke="#fecaca" />
      <path d="M12 14.5v2.3" {...S} strokeOpacity="0.7" />
    </>,
  ],
  altron: [
    '#10b981',
    '#065f46',
    <>
      <path d="M12 4.5 6 19h2.6l1.3-3.4h4.2l1.3 3.4H18Z" {...S} />
      <path d="M10.6 13.3h2.8" {...S} />
      <circle cx="4.6" cy="8" r="1.1" fill="#fff" />
      <circle cx="19.4" cy="8" r="1.1" fill="#fff" />
      <path d="M5.6 8.4 8 10M18.4 8.4 16 10" {...S} strokeWidth="1.2" strokeOpacity="0.7" />
    </>,
  ],
  alexa: [
    '#a855f7',
    '#4338ca',
    <>
      <circle cx="12" cy="12" r="8" {...S} strokeOpacity="0.5" strokeWidth="1.2" />
      <path d="M8 10.5v3M10.7 8.5v7M13.3 7.5v9M16 10v4" {...S} strokeWidth="2" />
    </>,
  ],
  'jiwa-ai': [
    '#fb923c',
    '#db2777',
    <>
      <ellipse cx="12" cy="12" rx="9" ry="3.6" {...S} strokeWidth="1.5" transform="rotate(-30 12 12)" />
      <ellipse cx="12" cy="12" rx="9" ry="3.6" {...S} strokeWidth="1.5" transform="rotate(30 12 12)" />
      <circle cx="12" cy="12" r="2.4" fill="#fff" />
    </>,
  ],
  jiwa: [
    '#f59e0b',
    '#16a34a',
    <>
      <path
        d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-7l-4 3v-3H5A1.5 1.5 0 0 1 3.5 15V7A1.5 1.5 0 0 1 5 5.5Z"
        {...S}
      />
      <text
        x="12"
        y="14.6"
        textAnchor="middle"
        fontSize="8.5"
        fontWeight="700"
        fill="#fff"
        fontFamily="'Nirmala UI', 'Mangal', sans-serif"
      >
        जि
      </text>
    </>,
  ],
  skydive: [
    '#38bdf8',
    '#2563eb',
    <>
      <path d="M3.5 10a8.5 6 0 0 1 17 0" {...S} />
      <path
        d="M3.5 10c1.4-1 2.9-1 4.3 0 1.4-1 2.9-1 4.2 0 1.4-1 2.9-1 4.3 0 1.4-1 2.8-1 4.2 0"
        {...S}
        strokeWidth="1.3"
      />
      <path d="M4 10.4 12 18M20 10.4 12 18M12 10v8" {...S} strokeWidth="1.1" strokeOpacity="0.8" />
      <circle cx="12" cy="19" r="1.6" fill="#fff" />
    </>,
  ],
  'nova-ai': [
    '#f472b6',
    '#7c3aed',
    <>
      <path d="M12 3.2v2.4" {...S} strokeWidth="1.6" />
      <circle cx="12" cy="2.9" r="1.3" fill="#fff" />
      <path
        d="M6.5 6.2h11a2.8 2.8 0 0 1 2.8 2.8v5.4a2.8 2.8 0 0 1-2.8 2.8h-4.6l-3.4 2.9v-2.9H6.5a2.8 2.8 0 0 1-2.8-2.8V9a2.8 2.8 0 0 1 2.8-2.8Z"
        {...S}
        fill="#fff"
        fillOpacity="0.18"
      />
      <circle cx="9.2" cy="11.5" r="1.5" fill="#fff" />
      <circle cx="14.8" cy="11.5" r="1.5" fill="#fff" />
      <path d="M10 14.4c1.2.8 2.8.8 4 0" {...S} strokeWidth="1.4" />
    </>,
  ],
  'open-ultron': [
    '#ff2a1f',
    '#4c0610',
    <>
      <path d="M12 4.5c4.6 0 7.5 3 7 7.4-.4 4.2-3.4 7.6-7.4 7.6S4.800 16 4.800 12 7.600 4.500 12 4.500Z" {...S} />
      <path d="M8 13.500c1.500-4 5-5.500 8-4M9.500 16c2-2.500 4.500-3.200 7-2.500" {...S} strokeOpacity="0.8" />
      <circle cx="12" cy="12" r="1.6" fill="#fff" />
    </>,
  ],
  'freefall-ai': [
    '#22d3ee',
    '#0f766e',
    <>
      <path d="M5 6c4 0 5 2.5 9 2.5s4-1.5 5-2.5" {...S} />
      <path d="M4 12c4 0 5 2.5 9 2.5s5-1.5 6.5-2.5" {...S} strokeOpacity="0.85" />
      <path d="M6 18c3 0 4 1.5 7 1.5s3.5-1 4.5-1.5" {...S} strokeOpacity="0.65" />
    </>,
  ],
  freefall: [
    '#a3e635',
    '#059669',
    <>
      <path d="M8 4.5 17.5 13l-4.3.6 2.4 4.9-2.1 1-2.4-4.9L8 17.5Z" {...S} fill="#fff" fillOpacity="0.25" />
      <path d="M3.5 8h2.5M3 11.5h3M4 15h2" {...S} strokeOpacity="0.75" strokeWidth="1.4" />
    </>,
  ],
  workspace: [
    '#6366f1',
    '#06b6d4',
    <>
      <path
        d="M5 4h14a2.5 2.5 0 0 1 2.5 2.5v8A2.5 2.5 0 0 1 19 17h-6.5l-4.5 3.3V17H5a2.5 2.5 0 0 1-2.5-2.5v-8A2.5 2.5 0 0 1 5 4Z"
        {...S}
        fill="#fff"
        fillOpacity="0.14"
      />
      <path d="M8 13.2 12 7.6l4 5.6Z" {...S} strokeWidth="1.3" strokeOpacity="0.85" />
      <circle cx="12" cy="7.6" r="1.7" fill="#fff" />
      <circle cx="8" cy="13.2" r="1.7" fill="#fff" />
      <circle cx="16" cy="13.2" r="1.7" fill="#fff" />
    </>,
  ],
  command: [
    '#6366f1',
    '#1e1b4b',
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="2.5" {...S} strokeOpacity="0.6" strokeWidth="1.3" />
      <path d="m7.5 10 2.5 2-2.5 2M12 15h4.5" {...S} strokeWidth="2" />
    </>,
  ],
  home: [
    '#60a5fa',
    '#7c3aed',
    <>
      <path d="M4 11.2 12 4.5l8 6.7" {...S} />
      <path d="M6.2 9.6V19h11.6V9.6" {...S} />
      <rect x="10" y="12.5" width="4" height="6.5" rx="1" fill="#fff" fillOpacity="0.85" />
    </>,
  ],
  approvals: [
    '#22c55e',
    '#0d9488',
    <>
      <path d="M12 3.5 19 6.5v5.2c0 4.1-3 7.3-7 8.8-4-1.5-7-4.7-7-8.8V6.5Z" {...S} />
      <path d="m8.8 12 2.3 2.3 4.2-4.6" {...S} strokeWidth="2.2" />
    </>,
  ],
  jobs: [
    '#ec4899',
    '#7e22ce',
    <>
      <circle cx="6" cy="7" r="2.3" {...S} />
      <circle cx="18" cy="7" r="2.3" {...S} />
      <circle cx="12" cy="17.5" r="2.3" {...S} />
      <path d="M8.3 7h7.4M7.2 9 10.8 15.4M16.8 9l-3.6 6.4" {...S} strokeWidth="1.4" strokeDasharray="2 1.8" />
    </>,
  ],
  autopilot: [
    '#818cf8',
    '#c026d3',
    <>
      <path d="M12 3.8 6.5 19l5.5-3.6Z" fill="#fff" />
      <path d="M12 3.8 17.5 19 12 15.4Z" fill="#fff" fillOpacity="0.7" />
    </>,
  ],
  control: [
    '#fbbf24',
    '#ea580c',
    <>
      <path d="M4.5 16a7.5 7.5 0 1 1 15 0" {...S} />
      <path d="M12 16 15.5 10" {...S} strokeWidth="2.2" />
      <circle cx="12" cy="16" r="1.6" fill="#fff" />
      <path d="M6.5 11.2l1 .6M12 8.5v1.2M17.5 11.2l-1 .6" {...S} strokeWidth="1.3" />
    </>,
  ],
  visionx: [
    '#2dd4bf',
    '#0369a1',
    <>
      <path d="M2.8 12S6.2 6 12 6s9.2 6 9.2 6-3.4 6-9.2 6-9.2-6-9.2-6Z" {...S} />
      <circle cx="12" cy="12" r="2.8" {...S} />
      <path
        d="M3.5 4.5h3M3.5 4.5v3M20.5 4.5h-3M20.5 4.5v3M3.5 19.5h3M3.5 19.5v-3M20.5 19.5h-3M20.5 19.5v-3"
        {...S}
        strokeWidth="1.2"
      />
    </>,
  ],
  overview: [
    '#38bdf8',
    '#6366f1',
    <>
      <rect x="4" y="4.5" width="7" height="8" rx="1.6" {...S} />
      <rect x="13" y="4.5" width="7" height="5" rx="1.6" {...S} />
      <rect x="13" y="11.5" width="7" height="8" rx="1.6" {...S} fill="#fff" fillOpacity="0.3" />
      <rect x="4" y="14.5" width="7" height="5" rx="1.6" {...S} />
    </>,
  ],
}

// every other page: a vivid pair picked from its id, so pages in one group still look different
const PAIRS = [
  ['#f43f5e', '#9f1239'],
  ['#f97316', '#c2410c'],
  ['#f59e0b', '#b45309'],
  ['#84cc16', '#3f6212'],
  ['#10b981', '#047857'],
  ['#14b8a6', '#0e7490'],
  ['#06b6d4', '#1d4ed8'],
  ['#3b82f6', '#4338ca'],
  ['#6366f1', '#6d28d9'],
  ['#8b5cf6', '#a21caf'],
  ['#d946ef', '#be185d'],
  ['#ec4899', '#e11d48'],
]
function pairFor(id) {
  let h = 0
  for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return PAIRS[h % PAIRS.length]
}

export function markColors(id) {
  const m = MARKS[id]
  return m ? [m[0], m[1]] : pairFor(id)
}

/** The logo tile for a page. `Icon` is its lucide icon, used when the page has no emblem of its own. */
export function AppMark({ id, Icon, size = 32, className = '' }) {
  const gid = `am${useId().replace(/:/g, '')}`
  const m = MARKS[id]
  const [from, to] = markColors(id)
  return (
    <span
      className={`app-mark ${className}`}
      style={{ '--am-size': `${size}px`, '--am-from': from, '--am-to': to }}
      aria-hidden="true"
      data-mark={m ? id : undefined}
    >
      {m ? (
        <svg viewBox="0 0 24 24" width="72%" height="72%">
          <defs>
            <filter id={gid} x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="0" dy="0.6" stdDeviation="0.6" floodColor="#000" floodOpacity="0.35" />
            </filter>
          </defs>
          <g filter={`url(#${gid})`}>{m[2]}</g>
        </svg>
      ) : Icon ? (
        <Icon size={Math.round(size * 0.56)} color="#fff" strokeWidth={2} />
      ) : null}
    </span>
  )
}

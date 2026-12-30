// The top of the SkyDive page: a view over the clouds with the skydiver, and three instruments. The scene shows what
// SkyDive is doing (canopy open: ready; freefall: working; sound rings: speaking or listening). The dials show measured
// numbers only. Everything holds still when the person prefers reduced motion.
import { OctagonX, Loader2, Play } from 'lucide-react'
import { took } from './SkydivePanels'

const SAYS = { idle: 'Ready', thinking: 'Working', speaking: 'Speaking', listening: 'Listening' }

/** Belly-down freefall, seen from the front: arms out and up, legs bent back. */
function Freefall() {
  return (
    <g className="sd-freefall">
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d="M86 112 66 128 58 100M114 112 134 128 142 100" stroke="#0b2447" strokeWidth="13" />
        <path d="M58 102 57 92M142 102 143 92" stroke="#111827" strokeWidth="14" />
        <path d="M80 76 46 80 32 48M120 76 154 80 168 48" stroke="#f97316" strokeWidth="13" />
        <path d="M32 48 31 40M168 48 169 40" stroke="#111827" strokeWidth="13" />
      </g>
      <path d="M72 68Q100 56 128 68L120 116Q100 124 80 116Z" fill="#0ea5e9" />
      <path d="M72 68Q100 56 128 68L126 79Q100 68 74 79Z" fill="#f97316" />
      <path d="M85 66 90 118M115 66 110 118M88 94H112" stroke="#0b2447" strokeWidth="5" fill="none" />
      <circle cx="100" cy="54" r="19" fill="#f8fafc" />
      <path d="M83 55Q100 44 117 55Q115 68 100 69Q85 68 83 55Z" fill="#0f2f57" />
      <path d="M88 56Q95 50 103 51" stroke="#7dd3fc" strokeWidth="3" strokeLinecap="round" fill="none" />
    </g>
  )
}

/** Under an open ram-air canopy. */
function Canopy() {
  const cells = ['#f97316', '#fff7ed', '#0ea5e9', '#fff7ed', '#f97316', '#fff7ed', '#0ea5e9', '#fff7ed', '#f97316']
  const top = (x) => 12 + ((x - 100) / 92) ** 2 * 34
  const at = (i) => 8 + (184 / cells.length) * i
  return (
    <g className="sd-canopy">
      {cells.map((c, i) => {
        const [a, b] = [at(i), at(i + 1)]
        const mid = (a + b) / 2
        return (
          <path
            key={i}
            d={`M${a} ${top(a)}Q${mid} ${top(mid) - 7} ${b} ${top(b)}L${b * 0.93 + 7} ${top(b) + 27}Q${mid * 0.93 + 7} ${top(mid) + 21} ${a * 0.93 + 7} ${top(a) + 27}Z`}
            fill={c}
            stroke="#0b2447"
            strokeOpacity=".25"
          />
        )
      })}
      <path d="M8 46Q100-20 192 46L186 58Q100-2 14 58Z" fill="#fff" opacity=".18" />
      <path
        d={cells
          .map((_, i) => `M${at(i + 0.5) * 0.93 + 7} ${top(at(i + 0.5)) + 23}L${i < 4.5 ? 93 : 107} 132`)
          .join('')}
        stroke="#e2ecf7"
        strokeWidth=".9"
        opacity=".85"
      />
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d="M93 152 86 144 90 130M107 152 114 144 110 130" stroke="#f97316" strokeWidth="6" />
        <path d="M96 176 93 192 96 206M104 176 109 190 107 205" stroke="#0b2447" strokeWidth="7" />
      </g>
      <rect x="91" y="147" width="18" height="31" rx="7" fill="#0ea5e9" />
      <path d="M94 148 97 176M106 148 103 176" stroke="#0b2447" strokeWidth="2.5" />
      <circle cx="100" cy="140" r="8.5" fill="#f8fafc" />
      <path d="M92.5 141Q100 136 107.5 141Q106 147 100 147Q94 147 92.5 141Z" fill="#0f2f57" />
    </g>
  )
}

/** An altimeter-style dial. `value` 0-100 drives the needle; `text` is the measured number. */
export function Dial({ label, value, text, tone = 'ok' }) {
  const known = value != null
  const v = known ? Math.max(0, Math.min(100, value)) : 0
  return (
    <div className={`sd-dial t-${known ? tone : 'wait'}`} role="img" aria-label={`${label}: ${text}`}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="47" className="face" />
        {Array.from({ length: 21 }, (_, i) => (
          <path
            key={i}
            d={i % 5 ? 'M50 8V12' : 'M50 8V16'}
            className={i >= 17 ? 'tick red' : 'tick'}
            transform={`rotate(${-135 + i * 13.5} 50 50)`}
          />
        ))}
        <path d="M50 14 47.5 52H52.5Z" className="needle" style={{ transform: `rotate(${-135 + v * 2.7}deg)` }} />
        <circle cx="50" cy="50" r="5" className="hub" />
      </svg>
      <b>{text}</b>
      <span>{label}</span>
    </div>
  )
}

export function SkyHero({
  state,
  greeting,
  health,
  pulse,
  lastMs,
  active,
  halted,
  canStopAll,
  stopping,
  onStop,
  onResume,
}) {
  const working = state === 'thinking'
  const load = pulse?.cpu
  const tone = (n) => (n > 85 ? 'fail' : n > 65 ? 'warn' : 'ok')
  return (
    <header className={`sd-hero is-${state}`}>
      <picture aria-hidden="true">
        <source media="(max-width: 760px)" srcSet="/images/skydive-sky-900.webp" />
        <img src="/images/skydive-sky.webp" alt="" className="sd-hero-sky" />
      </picture>
      <div className="sd-hero-fx" aria-hidden="true">
        <span className="sd-wisp w1" />
        <span className="sd-wisp w2" />
        {working && Array.from({ length: 9 }, (_, i) => <i key={i} className="sd-wind" style={{ '--i': i }} />)}
      </div>
      <div className="sd-hero-text">
        <h1>SkyDive</h1>
        <p className="sd-state" role="status">
          <i /> {SAYS[state]}
          {active > 0 && ` on ${active} ${active === 1 ? 'request' : 'requests'}`}
        </p>
        <p className="sd-greet">{greeting}</p>
        <div className="sd-stop-row">
          {halted && canStopAll && (
            <button type="button" className="sd-resume" onClick={onResume}>
              <Play size={16} /> Resume
            </button>
          )}
          <button
            type="button"
            className="sd-stop"
            onClick={onStop}
            disabled={stopping}
            title={
              canStopAll
                ? 'Stops every request, all background work, Jiwa and Freefall on this PC, and the voice'
                : 'Stops every request, Jiwa and Freefall on this PC, and the voice'
            }
          >
            {stopping ? <Loader2 size={18} className="sd-spin" /> : <OctagonX size={18} />} STOP
          </button>
          {halted && <span className="sd-halted">STOP is on: actions are blocked</span>}
        </div>
      </div>
      <svg className="sd-diver" viewBox="0 0 200 214" role="img" aria-label={`SkyDive is ${SAYS[state].toLowerCase()}`}>
        {(state === 'speaking' || state === 'listening') && (
          <g className="sd-rings">
            <circle cx="100" cy="140" r="26" />
            <circle cx="100" cy="140" r="26" />
          </g>
        )}
        {working ? <Freefall /> : <Canopy />}
      </svg>
      <div className="sd-dials">
        <Dial
          label="Systems ready"
          value={health ? (health.ok / health.total) * 100 : null}
          text={health ? `${health.ok}/${health.total}` : '…'}
          tone={health && health.ok < health.total ? 'warn' : 'ok'}
        />
        <Dial
          label={pulse?.where === 'Cloud server' ? 'Server load' : 'PC load'}
          value={load}
          text={load == null ? '…' : `${Math.round(load)}%`}
          tone={tone(load)}
        />
        <Dial
          label="Last answer"
          value={lastMs == null ? null : Math.min(100, lastMs / 100)}
          text={lastMs == null ? '–' : took(lastMs)}
          tone={lastMs > 8000 ? 'warn' : 'ok'}
        />
      </div>
    </header>
  )
}

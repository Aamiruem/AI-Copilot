// The armoured JARVIS head on its light platform: original artwork, drawn as one half and mirrored. The eyes, the rings
// and the voice bars follow what JARVIS is doing (`state`).
const half = (
  <>
    <path className="p1" d="M200 60 L152 66 L116 96 L100 146 L104 186 L128 176 L160 150 L200 142 Z" />
    <path className="p2" d="M200 62 L178 64 L168 116 L180 146 L200 142 Z" />
    <path className="p2" d="M104 186 L128 176 L134 226 L124 268 L108 238 Z" />
    <path className="p3" d="M128 178 L160 152 L200 146 L200 196 L176 196 L140 184 Z" />
    <path className="p4" d="M134 206 L142 226 L178 230 L190 204 L200 208 L200 262 L176 268 L150 292 L126 268 Z" />
    <path className="p1" d="M150 294 L176 270 L200 264 L200 336 L178 332 L156 316 Z" />
    <path className="p2" d="M128 272 L148 296 L154 316 L140 306 L126 286 Z" />
    <path className="eye" d="M140 194 L176 206 L186 208 L178 220 L148 216 Z" />
    <path
      className="seam"
      d="M142 240 L162 246 L170 262 M156 300 L176 292 L200 290 M168 116 L152 128 M116 96 L132 108"
    />
    <path className="p5" d="M100 158 L88 166 L84 204 L92 232 L106 236 L102 190 Z" />
    <path className="lamp" d="M91 178 L96 176 L98 218 L93 220 Z" />
    <path className="p5" d="M158 322 L178 336 L200 340 L200 376 L156 370 Z" />
    <path className="p2" d="M154 346 L112 362 L62 384 L44 420 L120 416 L200 420 L200 380 L158 372 Z" />
    <path className="seam" d="M112 362 L126 400 M158 372 L150 416" />
    <path className="lamp" d="M96 384 L126 376 L122 382 L98 390 Z" />
  </>
)

export function ArmorHead({ state = 'idle', onClick, label }) {
  return (
    <button type="button" className={`jd-hero s-${state}`} onClick={onClick} aria-label={label} title={label}>
      <svg viewBox="0 0 400 460" aria-hidden="true">
        <defs>
          <linearGradient id="jdSteel" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#8fc4ff" />
            <stop offset="0.4" stopColor="#2b6cb8" />
            <stop offset="1" stopColor="#0a2450" />
          </linearGradient>
          <linearGradient id="jdDark" x1="0" y1="0" x2="0.6" y2="1">
            <stop offset="0" stopColor="#2a5c9c" />
            <stop offset="1" stopColor="#051230" />
          </linearGradient>
          <linearGradient id="jdFace" x1="0" y1="0" x2="1" y2="0.7">
            <stop offset="0" stopColor="#15407c" />
            <stop offset="0.75" stopColor="#6fb0f4" />
            <stop offset="1" stopColor="#a9d6ff" />
          </linearGradient>
          <radialGradient id="jdGlow">
            <stop offset="0" stopColor="#2f9bff" stopOpacity="0.55" />
            <stop offset="0.6" stopColor="#0a4fc0" stopOpacity="0.18" />
            <stop offset="1" stopColor="#0a4fc0" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="200" cy="205" r="200" fill="url(#jdGlow)" />
        <g className="rings" fill="none">
          <circle cx="200" cy="205" r="172" className="r0" />
          <circle cx="200" cy="205" r="172" className="r1" pathLength="100" />
          <circle cx="200" cy="205" r="184" className="r2" pathLength="360" />
          <circle cx="200" cy="205" r="158" className="r3" pathLength="100" />
        </g>
        <g className="base" fill="none">
          <ellipse cx="200" cy="424" rx="186" ry="30" className="b0" />
          <ellipse cx="200" cy="420" rx="156" ry="23" className="b1" pathLength="100" />
          <ellipse cx="200" cy="416" rx="122" ry="16" className="b2" />
        </g>
        <g className="head">
          {half}
          <g transform="matrix(-1 0 0 1 400 0)">{half}</g>
          <path className="gem" d="M200 104 L209 112 L209 124 L200 132 L191 124 L191 112 Z" />
          <g className="mouth">
            {[-3, -2, -1, 0, 1, 2, 3].map((i) => (
              <rect key={i} x={198 + i * 7} y="302" width="4" height="14" rx="2" style={{ '--i': Math.abs(i) }} />
            ))}
          </g>
        </g>
      </svg>
    </button>
  )
}

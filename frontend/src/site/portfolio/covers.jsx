// Cover illustrations: one SVG per project that depicts what the application actually does (crop yield chart,
// score gauge, retrieval → answer, trading candles, video grid ...). Used where no real screenshot exists.

const HUE = {
  crop: ['#16a34a', '#84cc16'],
  mind: ['#0d9488', '#5eead4'],
  rag: ['#7c3aed', '#38bdf8'],
  retail: ['#f59e0b', '#3b82f6'],
  trading: ['#22c55e', '#ef4444'],
  video: ['#2563eb', '#38bdf8'],
  estate: ['#0ea5e9', '#f59e0b'],
  city: ['#8b5cf6', '#22d3ee'],
  shop: ['#a855f7', '#ec4899'],
  jarvis: ['#00d9ff', '#4285f4'],
  agents: ['#4285f4', '#8b5cf6'],
  stay: ['#f43f5e', '#fb923c'],
  mail: ['#ef4444', '#3b82f6'],
  check: ['#22c55e', '#3b82f6'],
}

function Frame({ id, children, label }) {
  const [a, b] = HUE[id] || HUE.agents
  return (
    <svg
      className="pf-cover-svg"
      viewBox="0 0 320 200"
      role="img"
      aria-label={label}
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <linearGradient id={`bg-${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#0b1428" />
          <stop offset="1" stopColor="#060a16" />
        </linearGradient>
        <radialGradient id={`glow-${id}`} cx="0.75" cy="0.2" r="0.8">
          <stop offset="0" stopColor={a} stopOpacity="0.35" />
          <stop offset="1" stopColor={a} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`ab-${id}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor={a} />
          <stop offset="1" stopColor={b} />
        </linearGradient>
        <pattern id={`grid-${id}`} width="20" height="20" patternUnits="userSpaceOnUse">
          <path d="M20 0H0V20" fill="none" stroke="#ffffff" strokeOpacity="0.04" />
        </pattern>
      </defs>
      <rect width="320" height="200" fill={`url(#bg-${id})`} />
      <rect width="320" height="200" fill={`url(#grid-${id})`} />
      <rect width="320" height="200" fill={`url(#glow-${id})`} />
      <g stroke={`url(#ab-${id})`} fill="none" strokeLinecap="round" strokeLinejoin="round">
        {children(a, b, `url(#ab-${id})`)}
      </g>
    </svg>
  )
}

const card = (x, y, w, h) => (
  <rect
    x={x}
    y={y}
    width={w}
    height={h}
    rx="8"
    fill="#ffffff"
    fillOpacity="0.05"
    stroke="#ffffff"
    strokeOpacity="0.12"
  />
)

const ART = {
  crop: (a, b, g) => (
    <>
      {[0, 1, 2, 3, 4].map((i) => (
        <path
          key={i}
          d={`M${20 + i * 18} 190 Q ${60 + i * 10} 150 ${110 + i * 4} 130`}
          strokeOpacity="0.35"
          strokeWidth="2"
        />
      ))}
      {card(150, 30, 150, 120)}
      {[34, 52, 46, 70, 64, 88].map((h, i) => (
        <rect
          key={i}
          x={166 + i * 21}
          y={135 - h}
          width="12"
          height={h}
          rx="3"
          fill={g}
          stroke="none"
          opacity={0.55 + i * 0.07}
        />
      ))}
      <path d="M163 108 L184 96 L205 100 L226 78 L247 82 L268 58 L288 50" strokeWidth="2.5" />
      <circle cx="288" cy="50" r="4" fill={b} stroke="none" />
      <path d="M60 80 C 60 50, 95 40, 110 42 C 108 70, 90 88, 60 80 Z" fill={a} fillOpacity="0.25" strokeWidth="2" />
      <path d="M60 80 L100 50" strokeWidth="1.5" />
    </>
  ),
  mind: (a, b) => (
    <>
      <path d="M90 140 A70 70 0 0 1 230 140" strokeWidth="14" stroke="#ffffff" strokeOpacity="0.08" />
      <path d="M90 140 A70 70 0 0 1 200 82" strokeWidth="14" />
      <path d="M160 140 L196 96" strokeWidth="3" stroke={b} />
      <circle cx="160" cy="140" r="7" fill={b} stroke="none" />
      <text
        x="160"
        y="178"
        textAnchor="middle"
        fill="#e2f7f4"
        stroke="none"
        fontSize="22"
        fontWeight="700"
        fontFamily="system-ui"
      >
        7.4 / 10
      </text>
      {card(16, 30, 58, 22)}
      {card(16, 60, 58, 22)}
      {card(16, 90, 58, 22)}
      {card(246, 30, 58, 22)}
      {card(246, 60, 58, 22)}
      <text x="24" y="45" fill="#9bd" stroke="none" fontSize="9" fontFamily="system-ui">
        Sleep
      </text>
      <text x="24" y="75" fill="#9bd" stroke="none" fontSize="9" fontFamily="system-ui">
        Screen
      </text>
      <text x="24" y="105" fill="#9bd" stroke="none" fontSize="9" fontFamily="system-ui">
        Stress
      </text>
      <text x="254" y="45" fill="#9bd" stroke="none" fontSize="9" fontFamily="system-ui">
        Study
      </text>
      <text x="254" y="75" fill="#9bd" stroke="none" fontSize="9" fontFamily="system-ui">
        Activity
      </text>
    </>
  ),
  rag: (a, b, g) => (
    <>
      {[0, 1, 2].map((i) => (
        <g key={i} transform={`translate(${24 + i * 8} ${40 + i * 10})`}>
          <rect width="62" height="80" rx="6" fill="#0b1428" stroke="#ffffff" strokeOpacity="0.25" />
          {[14, 26, 38, 50].map((y) => (
            <path key={y} d={`M10 ${y} H${y === 50 ? 36 : 52}`} stroke="#ffffff" strokeOpacity="0.3" />
          ))}
        </g>
      ))}
      <path d="M110 100 H150" strokeWidth="2.5" strokeDasharray="4 5" />
      <circle cx="160" cy="100" r="16" fill={a} fillOpacity="0.2" strokeWidth="2" />
      <path d="M152 100 h16 M160 92 v16" strokeWidth="2" stroke={b} />
      <path d="M176 100 H198" strokeWidth="2.5" strokeDasharray="4 5" />
      <rect
        x="204"
        y="44"
        width="100"
        height="34"
        rx="12"
        fill="#ffffff"
        fillOpacity="0.07"
        stroke="#ffffff"
        strokeOpacity="0.15"
      />
      <rect x="204" y="88" width="100" height="58" rx="12" fill={g} fillOpacity="0.25" />
      <path d="M216 106 H290 M216 118 H282 M216 130 H262" stroke="#ffffff" strokeOpacity="0.6" />
      <rect x="214" y="154" width="38" height="14" rx="7" fill={b} fillOpacity="0.25" stroke="none" />
      <rect x="258" y="154" width="38" height="14" rx="7" fill={a} fillOpacity="0.25" stroke="none" />
    </>
  ),
  retail: (a, b, g) => (
    <>
      {[0, 1, 2].map((i) => card(18 + i * 64, 22, 56, 36))}
      {[0, 1, 2].map((i) => (
        <path key={i} d={`M28 ${46} m${i * 64} 0 h${20 + i * 6}`} strokeWidth="5" stroke={i === 1 ? b : a} />
      ))}
      {card(18, 68, 184, 112)}
      {[50, 72, 60, 88, 76, 98, 84].map((h, i) => (
        <rect
          key={i}
          x={32 + i * 24}
          y={168 - h}
          width="14"
          height={h}
          rx="3"
          fill={i % 2 ? b : a}
          fillOpacity="0.75"
          stroke="none"
        />
      ))}
      {card(212, 22, 92, 158)}
      <circle cx="258" cy="92" r="30" strokeWidth="12" stroke="#ffffff" strokeOpacity="0.08" />
      <circle
        cx="258"
        cy="92"
        r="30"
        strokeWidth="12"
        stroke={a}
        strokeDasharray="110 200"
        transform="rotate(-90 258 92)"
      />
      <circle
        cx="258"
        cy="92"
        r="30"
        strokeWidth="12"
        stroke={b}
        strokeDasharray="55 200"
        strokeDashoffset="-112"
        transform="rotate(-90 258 92)"
      />
      <path d="M228 146 H288 M228 160 H272" stroke="#ffffff" strokeOpacity="0.3" />
    </>
  ),
  trading: (a, b) => (
    <>
      {card(14, 18, 292, 164)}
      {[
        [40, 120, 90, 135, 1],
        [62, 104, 80, 125, 1],
        [84, 112, 96, 130, 0],
        [106, 92, 70, 116, 1],
        [128, 100, 82, 118, 0],
        [150, 78, 60, 102, 1],
        [172, 86, 70, 106, 0],
        [194, 66, 48, 88, 1],
        [216, 72, 56, 94, 0],
        [238, 52, 40, 74, 1],
        [260, 58, 44, 80, 1],
      ].map(([x, o, hi, lo, up]) => (
        <g key={x} stroke={up ? a : b}>
          <path d={`M${x} ${hi - 8} V${lo + 10}`} strokeWidth="1.5" />
          <rect
            x={x - 6}
            y={Math.min(o, hi)}
            width="12"
            height={Math.abs(o - hi) + 10}
            rx="2"
            fill={up ? a : b}
            fillOpacity="0.85"
          />
        </g>
      ))}
      <path
        d="M30 150 C 90 140, 150 120, 286 60"
        stroke="#93c5fd"
        strokeOpacity="0.6"
        strokeWidth="1.5"
        strokeDasharray="3 4"
      />
      <path d="M14 160 H306" stroke="#ffffff" strokeOpacity="0.08" />
    </>
  ),
  video: (a, b) => (
    <>
      {[
        [18, 18],
        [164, 18],
        [18, 98],
        [164, 98],
      ].map(([x, y], i) => (
        <g key={i}>
          <rect
            x={x}
            y={y}
            width="138"
            height="72"
            rx="10"
            fill="#ffffff"
            fillOpacity={i === 0 ? 0.1 : 0.05}
            stroke={i === 0 ? a : '#ffffff'}
            strokeOpacity={i === 0 ? 1 : 0.15}
            strokeWidth={i === 0 ? 2 : 1}
          />
          <circle cx={x + 69} cy={y + 30} r="12" fill={i % 2 ? b : a} fillOpacity="0.4" stroke="none" />
          <path d={`M${x + 49} ${y + 62} q20 -18 40 0`} fill={i % 2 ? b : a} fillOpacity="0.3" stroke="none" />
        </g>
      ))}
      <rect x="110" y="176" width="100" height="18" rx="9" fill="#0b1428" stroke="#ffffff" strokeOpacity="0.2" />
      <circle cx="132" cy="185" r="5" fill={a} stroke="none" />
      <circle cx="160" cy="185" r="5" fill={b} stroke="none" />
      <circle cx="188" cy="185" r="5" fill="#ef4444" stroke="none" />
    </>
  ),
  estate: (a, b) => (
    <>
      <path d="M40 110 L95 62 L150 110" strokeWidth="3" stroke={a} />
      <rect x="54" y="108" width="82" height="62" rx="4" fill={a} fillOpacity="0.12" stroke={a} strokeWidth="2" />
      <rect x="84" y="134" width="22" height="36" rx="2" fill={a} fillOpacity="0.3" stroke="none" />
      <rect x="64" y="118" width="14" height="14" rx="2" stroke="#ffffff" strokeOpacity="0.4" />
      <rect x="112" y="118" width="14" height="14" rx="2" stroke="#ffffff" strokeOpacity="0.4" />
      {card(170, 30, 134, 140)}
      <text x="184" y="58" fill="#e5efff" stroke="none" fontSize="18" fontWeight="700" fontFamily="system-ui">
        ₹ 84.5 L
      </text>
      <text x="184" y="74" fill="#8aa0c0" stroke="none" fontSize="9" fontFamily="system-ui">
        estimated price
      </text>
      {[
        ['Location', 62],
        ['Size', 48],
        ['Age', 26],
        ['Floor', 18],
      ].map(([k, w], i) => (
        <g key={k}>
          <text x="184" y={98 + i * 18} fill="#8aa0c0" stroke="none" fontSize="8" fontFamily="system-ui">
            {k}
          </text>
          <rect
            x="222"
            y={91 + i * 18}
            width={w}
            height="8"
            rx="4"
            fill={b}
            fillOpacity={0.9 - i * 0.15}
            stroke="none"
          />
        </g>
      ))}
    </>
  ),
  city: (a, b) => (
    <>
      {[
        [20, 120],
        [48, 90],
        [76, 130],
        [104, 70],
        [132, 110],
        [160, 56],
        [188, 100],
        [216, 80],
        [244, 120],
        [272, 96],
      ].map(([x, y], i) => (
        <rect
          key={i}
          x={x}
          y={y}
          width="24"
          height={190 - y}
          rx="2"
          fill="#ffffff"
          fillOpacity="0.05"
          stroke="#ffffff"
          strokeOpacity="0.14"
        />
      ))}
      {[
        [32, 60, 116, 40],
        [116, 40, 172, 30],
        [172, 30, 228, 52],
        [228, 52, 284, 44],
        [116, 40, 200, 70],
        [60, 60, 32, 60],
      ].map(([x1, y1, x2, y2], i) => (
        <path key={i} d={`M${x1} ${y1} L${x2} ${y2}`} strokeWidth="1.5" strokeOpacity="0.8" />
      ))}
      {[
        [32, 60],
        [116, 40],
        [172, 30],
        [228, 52],
        [284, 44],
        [200, 70],
      ].map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="5" fill={i % 2 ? b : a} stroke="none" />
      ))}
    </>
  ),
  shop: (a, b) => (
    <>
      {[0, 1, 2].map((i) => (
        <g key={i}>
          {card(18 + i * 72, 26, 62, 92)}
          <rect
            x={26 + i * 72}
            y="34"
            width="46"
            height="46"
            rx="6"
            fill={i === 1 ? b : a}
            fillOpacity="0.25"
            stroke="none"
          />
          <path d={`M${26 + i * 72} 92 h40 M${26 + i * 72} 104 h24`} stroke="#ffffff" strokeOpacity="0.4" />
        </g>
      ))}
      <path d="M240 60 h12 l14 52 h40 l10 -36 h-58" strokeWidth="3" />
      <circle cx="272" cy="126" r="6" fill={a} stroke="none" />
      <circle cx="300" cy="126" r="6" fill={b} stroke="none" />
      {card(18, 134, 286, 46)}
      <path d="M34 168 L80 152 L126 160 L172 146 L218 150 L264 140 L290 142" strokeWidth="2.5" />
    </>
  ),
  jarvis: (a, b) => (
    <>
      <circle cx="160" cy="100" r="74" strokeOpacity="0.25" strokeDasharray="2 6" />
      <circle cx="160" cy="100" r="58" strokeWidth="2" strokeDasharray="70 30" />
      <circle cx="160" cy="100" r="42" strokeOpacity="0.6" strokeDasharray="4 4" />
      <circle cx="160" cy="100" r="22" fill={a} fillOpacity="0.2" stroke={a} strokeWidth="2" />
      {Array.from({ length: 21 }, (_, i) => {
        const h = [6, 12, 20, 14, 26, 34, 22, 40, 28, 18, 44, 18, 28, 40, 22, 34, 26, 14, 20, 12, 6][i]
        return <path key={i} d={`M${20 + i * 3.6} ${100 - h / 2} v${h}`} stroke={a} strokeWidth="2" />
      })}
      {Array.from({ length: 21 }, (_, i) => {
        const h = [6, 12, 20, 14, 26, 34, 22, 40, 28, 18, 44, 18, 28, 40, 22, 34, 26, 14, 20, 12, 6][20 - i]
        return <path key={i} d={`M${228 + i * 3.6} ${100 - h / 2} v${h}`} stroke={b} strokeWidth="2" />
      })}
    </>
  ),
  agents: (a, b) => (
    <>
      {[
        [60, 50],
        [260, 50],
        [40, 140],
        [280, 140],
        [160, 176],
        [160, 24],
      ].map(([x, y], i) => (
        <g key={i}>
          <path d={`M160 100 L${x} ${y}`} strokeWidth="1.5" strokeOpacity="0.7" strokeDasharray="4 4" />
          <circle cx={x} cy={y} r="13" fill={i % 2 ? b : a} fillOpacity="0.25" stroke={i % 2 ? b : a} strokeWidth="2" />
        </g>
      ))}
      <rect x="128" y="74" width="64" height="52" rx="14" fill={a} fillOpacity="0.2" strokeWidth="2.5" />
      <path d="M146 100 h28 M160 88 v24" strokeWidth="2.5" stroke="#ffffff" strokeOpacity="0.8" />
    </>
  ),
  stay: (a, b) => (
    <>
      {card(18, 22, 130, 156)}
      <rect x="28" y="32" width="110" height="70" rx="6" fill={a} fillOpacity="0.2" stroke="none" />
      <path d="M28 118 h80 M28 134 h56 M28 150 h70" stroke="#ffffff" strokeOpacity="0.35" />
      {card(162, 22, 142, 156)}
      <path d="M172 60 Q 200 40 230 70 T 294 80" stroke="#ffffff" strokeOpacity="0.18" />
      <path d="M172 120 Q 210 100 240 130 T 294 140" stroke="#ffffff" strokeOpacity="0.18" />
      <path
        d="M233 64 c -16 0 -24 12 -24 22 c 0 18 24 40 24 40 s 24 -22 24 -40 c 0 -10 -8 -22 -24 -22 z"
        fill={a}
        fillOpacity="0.85"
        stroke="none"
      />
      <circle cx="233" cy="86" r="8" fill="#0b1428" stroke="none" />
      <circle cx="190" cy="150" r="5" fill={b} stroke="none" />
      <circle cx="276" cy="112" r="5" fill={b} stroke="none" />
    </>
  ),
  mail: (a, b) => (
    <>
      <rect
        x="40"
        y="52"
        width="130"
        height="92"
        rx="10"
        fill="#ffffff"
        fillOpacity="0.06"
        strokeWidth="2"
        stroke={b}
      />
      <path d="M40 60 L105 108 L170 60" strokeWidth="2" stroke={b} />
      <path
        d="M200 70 l40 -16 l40 16 v30 c0 26 -20 40 -40 48 c-20 -8 -40 -22 -40 -48 z"
        fill={a}
        fillOpacity="0.2"
        stroke={a}
        strokeWidth="2.5"
      />
      <path d="M226 88 l28 28 M254 88 l-28 28" stroke={a} strokeWidth="3" />
      <text x="105" y="176" textAnchor="middle" fill="#8aa0c0" stroke="none" fontSize="10" fontFamily="system-ui">
        TF-IDF → classifier
      </text>
      <text
        x="240"
        y="176"
        textAnchor="middle"
        fill="#fca5a5"
        stroke="none"
        fontSize="10"
        fontWeight="700"
        fontFamily="system-ui"
      >
        SPAM
      </text>
    </>
  ),
  check: (a, b) => (
    <>
      {[0, 1, 2, 3].map((i) => (
        <g key={i}>
          {card(30, 26 + i * 38, 260, 30)}
          <text x="44" y={45 + i * 38} fill="#cbd5e1" stroke="none" fontSize="10" fontFamily="ui-monospace, monospace">
            {['name@company.com', 'user@tempmail.xyz', 'hello@gmial.con', 'team@startup.io'][i]}
          </text>
          <rect
            x="226"
            y={33 + i * 38}
            width="52"
            height="16"
            rx="8"
            fill={i === 1 || i === 2 ? '#ef4444' : a}
            fillOpacity="0.3"
            stroke="none"
          />
          <text
            x="252"
            y={45 + i * 38}
            textAnchor="middle"
            fill={i === 1 || i === 2 ? '#fca5a5' : '#86efac'}
            stroke="none"
            fontSize="8"
            fontWeight="700"
            fontFamily="system-ui"
          >
            {['VALID', 'DISPOSABLE', 'NO MX', 'VALID'][i]}
          </text>
        </g>
      ))}
      <path d="M0 0" stroke={b} />
    </>
  ),
}

export function Cover({ project, className = '' }) {
  const draw = ART[project.cover] || ART.agents
  return (
    <span className={`pf-cover ${className}`}>
      <Frame id={project.cover} label={`Illustration of ${project.title}`}>
        {draw}
      </Frame>
    </span>
  )
}

/** Real screenshot when the project has one, otherwise its illustration. */
export function Thumb({ project, size = 'sm', className = '' }) {
  if (project.thumb) {
    const base = `/images/projects/${project.thumb}`
    return (
      <span className={`pf-cover ${className}`}>
        <img
          src={size === 'sm' ? `${base}-640.webp` : `${base}.webp`}
          srcSet={`${base}-640.webp 640w, ${base}.webp 1200w`}
          sizes={size === 'sm' ? '(max-width: 700px) 100vw, 420px' : '(max-width: 900px) 100vw, 1100px'}
          alt={`Screenshot of ${project.title}`}
          loading="lazy"
          decoding="async"
          width="1200"
          height="750"
        />
      </span>
    )
  }
  return <Cover project={project} className={className} />
}

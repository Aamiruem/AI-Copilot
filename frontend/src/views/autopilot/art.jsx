// Visual identity of the AI Autopilot: stack and agent icons, generated project covers, the hero illustration and
// the template gallery. Everything is drawn in SVG/CSS from the project's id, so there are no image files to load.
import {
  Atom,
  BookOpen,
  Braces,
  BrainCircuit,
  Bug,
  Camera,
  Coffee,
  Compass,
  Container,
  Database,
  FileText,
  FlaskConical,
  Gauge,
  Globe,
  LayoutDashboard,
  Lightbulb,
  Link2,
  ListChecks,
  MessageSquare,
  Palette,
  Plug,
  Rocket,
  Server,
  Shield,
  ShoppingBag,
  Terminal,
  ShoppingCart,
  Plane,
  HeartPulse,
  Calendar,
  GraduationCap,
  Gamepad2,
  Building2,
  Wallet,
  Wand2,
  Workflow,
} from 'lucide-react'
import { useId } from 'react'

export const STACK_META = {
  '': { icon: Wand2, name: 'Auto', blurb: 'The architect picks the best fit', hue: 258 },
  'static-web': { icon: Globe, name: 'Website', blurb: 'HTML, CSS and JS with live preview', hue: 205, ui: true },
  'react-vite': { icon: Atom, name: 'React app', blurb: 'React + Vite single-page app', hue: 188, ui: true },
  'python-fastapi': { icon: Server, name: 'FastAPI', blurb: 'Python REST API with tests', hue: 158 },
  'python-cli': { icon: Terminal, name: 'Python tool', blurb: 'CLI or automation script', hue: 38 },
  'node-express': { icon: Braces, name: 'Express API', blurb: 'Node.js REST API with tests', hue: 96 },
}
export const stackMeta = (id) => STACK_META[id || ''] || STACK_META['']

export function projectMeta(name = '', description = '', stack = '') {
  const text = `${name} ${description}`.toLowerCase()
  const picks = [
    [/\bnova ai\b|chatbot|chat app|rag|knowledge base/, BrainCircuit, 258],
    [/\becommerce|e-commerce|shop|store|shopping|product catalog/, ShoppingBag, 18],
    [/\bcrm|customer|sales|lead|booking/, Building2, 145],
    [/\btravel|flight|hotel|tour|trip|booking/, Plane, 205],
    [/\bhealth|medical|hospital|fitness|wellness|patient/, HeartPulse, 355],
    [/\bfinance|bank|money|budget|expense|wallet|invoice/, Wallet, 45],
    [/\beducation|school|university|course|learning|tutor|quiz/, GraduationCap, 220],
    [/\bgame|gaming|arcade|puzzle/, Gamepad2, 290],
    [/\bcalendar|schedule|planner|task|todo|reminder/, Calendar, 195],
    [/\bchat|messaging|message|conversation/, MessageSquare, 188],
    [/\bblog|news|content|article|cms/, BookOpen, 30],
    [/\bcamera|photo|image|gallery|video/, Camera, 320],
    [/\bapi|backend|server|database|python|fastapi|express/, stackMeta(stack).icon, stackMeta(stack).hue],
    [/\bdashboard|analytics|admin|monitor|report/, LayoutDashboard, 215],
  ]
  const found = picks.find(([pattern]) => pattern.test(text))
  if (found) return { icon: found[1], hue: found[2] }
  return { icon: stackMeta(stack).icon, hue: stackMeta(stack).hue }
}

export const AGENT_META = {
  pm: { icon: ListChecks, hue: 258 },
  analyst: { icon: Lightbulb, hue: 45 },
  architect: { icon: Compass, hue: 215 },
  designer: { icon: Palette, hue: 320 },
  frontend: { icon: LayoutDashboard, hue: 190 },
  backend: { icon: Server, hue: 160 },
  database: { icon: Database, hue: 140 },
  ml: { icon: BrainCircuit, hue: 280 },
  integration: { icon: Plug, hue: 25 },
  testing: { icon: FlaskConical, hue: 170 },
  debugging: { icon: Bug, hue: 0 },
  security: { icon: Shield, hue: 230 },
  performance: { icon: Gauge, hue: 60 },
  devops: { icon: Container, hue: 200 },
  docs: { icon: FileText, hue: 30 },
  deploy: { icon: Rocket, hue: 300 },
}

export function AgentAvatar({ id, size = 32, working = false }) {
  const m = AGENT_META[id] || { icon: Workflow, hue: 258 }
  const Icon = m.icon
  return (
    <span
      className={`ap-avatar${working ? ' live' : ''}`}
      style={{ '--h': m.hue, width: size, height: size }}
      aria-hidden="true"
    >
      <Icon size={Math.round(size * 0.5)} />
    </span>
  )
}

export function StackBadge({ stack, label }) {
  const m = stackMeta(stack)
  const Icon = m.icon
  return (
    <span className="ap-stack-badge" style={{ '--h': m.hue }} title={label || m.blurb}>
      <Icon size={12} aria-hidden="true" /> {stack ? m.name : 'Stack pending'}
    </span>
  )
}

function hash(s) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** A generated cover image: the stack's colours, a soft light, and a browser or terminal sketch of the project. */
export function ProjectCover({ seed = '', stack = '', className = '' }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
  const h = hash(seed || 'autopilot')
  const m = stackMeta(stack)
  const h1 = (m.hue + (h % 50) - 25 + 360) % 360
  const h2 = (h1 + 35 + ((h >>> 5) % 70)) % 360
  const accent = `hsl(${h2} 90% 66%)`
  const lines = [0, 1, 2, 3, 4].map((i) => 40 + ((h >>> (i * 3)) % 70))
  return (
    <svg
      className={`ap-cover ${className}`}
      viewBox="0 0 320 150"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={`g${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={`hsl(${h1} 62% 24%)`} />
          <stop offset="1" stopColor={`hsl(${h2} 58% 11%)`} />
        </linearGradient>
        <radialGradient id={`r${uid}`}>
          <stop offset="0" stopColor={accent} stopOpacity="0.55" />
          <stop offset="1" stopColor={accent} stopOpacity="0" />
        </radialGradient>
        <pattern id={`p${uid}`} width="18" height="18" patternUnits="userSpaceOnUse">
          <path d="M18 0H0V18" fill="none" stroke="#fff" strokeOpacity="0.06" />
        </pattern>
      </defs>
      <rect width="320" height="150" fill={`url(#g${uid})`} />
      <rect width="320" height="150" fill={`url(#p${uid})`} />
      <circle cx={30 + (h % 140)} cy={10 + ((h >>> 8) % 50)} r="110" fill={`url(#r${uid})`} />
      {m.ui ? (
        <g transform="translate(130 30)">
          <rect width="200" height="140" rx="10" fill="#0b0f1c" fillOpacity="0.55" stroke="#fff" strokeOpacity="0.18" />
          <rect width="200" height="18" rx="10" fill="#fff" fillOpacity="0.07" />
          <circle cx="12" cy="9" r="3" fill="#ff6b6b" fillOpacity="0.8" />
          <circle cx="22" cy="9" r="3" fill="#ffd166" fillOpacity="0.8" />
          <circle cx="32" cy="9" r="3" fill="#06d6a0" fillOpacity="0.8" />
          <rect x="14" y="30" width={lines[0] + 30} height="9" rx="4" fill="#fff" fillOpacity="0.75" />
          <rect x="14" y="45" width={lines[1]} height="5" rx="2.5" fill="#fff" fillOpacity="0.3" />
          <rect x="14" y="58" width="46" height="13" rx="6.5" fill={accent} />
          {[0, 1, 2].map((i) => (
            <rect
              key={i}
              x={14 + i * 58}
              y="82"
              width="50"
              height="40"
              rx="6"
              fill="#fff"
              fillOpacity={0.08 + i * 0.03}
              stroke={i === h % 3 ? accent : 'none'}
              strokeOpacity="0.8"
            />
          ))}
        </g>
      ) : (
        <g transform="translate(140 30)">
          <rect width="190" height="140" rx="10" fill="#05070d" fillOpacity="0.7" stroke="#fff" strokeOpacity="0.16" />
          {lines.map((w, i) => (
            <g key={i} transform={`translate(14 ${22 + i * 18})`}>
              <rect width="8" height="6" rx="2" fill={i === 0 ? accent : '#fff'} fillOpacity={i === 0 ? 1 : 0.25} />
              <rect
                x="14"
                width={w}
                height="6"
                rx="3"
                fill={i % 2 ? accent : '#fff'}
                fillOpacity={i % 2 ? 0.7 : 0.45}
              />
              <rect x={20 + w} width={20 + ((h >>> i) % 30)} height="6" rx="3" fill="#fff" fillOpacity="0.15" />
            </g>
          ))}
        </g>
      )}
    </svg>
  )
}

const ORBIT = ['analyst', 'architect', 'designer', 'frontend', 'backend', 'testing', 'security', 'docs']

/** The home illustration: the specialists orbiting the Autopilot core. */
export function HeroArt({ working = [] }) {
  return (
    <div className="ap-orbit" aria-hidden="true">
      <div className="ap-orbit-halo" />
      <div className="ap-orbit-ring r1" />
      <div className="ap-orbit-glow" />
      <div className="ap-orbit-ring r2" />
      <div className="ap-orbit-spin">
        <svg className="ap-orbit-spokes" viewBox="-158 -158 316 316">
          {ORBIT.map((id, i) => {
            const a = ((360 / ORBIT.length) * i * Math.PI) / 180
            return (
              <line
                key={id}
                x1={Math.sin(a) * 74}
                y1={-Math.cos(a) * 74}
                x2={Math.sin(a) * 108}
                y2={-Math.cos(a) * 108}
                className={working.includes(id) ? 'live' : ''}
              />
            )
          })}
        </svg>
        {ORBIT.map((id, i) => (
          <span key={id} className="ap-orbit-node" style={{ '--a': `${(360 / ORBIT.length) * i}deg` }}>
            <span className="ap-orbit-face">
              <AgentAvatar id={id} size={40} working={working.includes(id)} />
            </span>
          </span>
        ))}
      </div>
      <div className="ap-orbit-core">
        <span className="ap-orbit-pulse" />
        <span className="ap-orbit-pulse p2" />
        <Rocket size={36} />
      </div>
    </div>
  )
}

/** Ready-made starting points; each fills the description, stack and design style. */
export const TEMPLATES = [
  {
    id: 'landing',
    title: 'Business landing page',
    icon: Coffee,
    stack: 'static-web',
    style: 'Modern SaaS',
    text: 'A modern landing page for a coffee shop with a hero section, a menu with prices, opening hours, customer reviews and a contact form with validation.',
  },
  {
    id: 'store',
    title: 'Online store',
    icon: ShoppingBag,
    stack: 'static-web',
    style: 'Minimalist',
    text: 'An online store for handmade candles with a product grid, search and category filters, a cart drawer with totals and a checkout form with validation.',
  },
  {
    id: 'portfolio',
    title: 'Photography portfolio',
    icon: Camera,
    stack: 'static-web',
    style: 'Creative portfolio',
    text: 'A portfolio website for a photographer with a filterable gallery grid, a lightbox viewer, an about section and a booking form.',
  },
  {
    id: 'dashboard',
    title: 'Analytics dashboard',
    icon: LayoutDashboard,
    stack: 'react-vite',
    style: 'Enterprise',
    text: 'A React analytics dashboard for a small business with KPI cards, a sales chart drawn in SVG, a sortable and searchable orders table, date filters and a dark mode toggle.',
  },
  {
    id: 'habits',
    title: 'Habit tracker app',
    icon: ListChecks,
    stack: 'react-vite',
    style: 'Glassmorphism',
    text: 'A React habit tracker: add habits, tick them off each day, show streaks and a weekly progress view, and keep the data in localStorage.',
  },
  {
    id: 'library',
    title: 'Library REST API',
    icon: BookOpen,
    stack: 'python-fastapi',
    style: '',
    text: 'A REST API for a library with books, members and loans: create, list, update and delete, search by title or author, due dates, validation and tests.',
  },
  {
    id: 'shortener',
    title: 'URL shortener API',
    icon: Link2,
    stack: 'node-express',
    style: '',
    text: 'An Express API for a URL shortener with custom aliases, redirect, click counts, optional expiry dates, input validation and tests.',
  },
  {
    id: 'renamer',
    title: 'Photo renamer tool',
    icon: Terminal,
    stack: 'python-cli',
    style: '',
    text: 'A Python command line tool that renames photos in a folder by the date they were taken, with a dry-run mode, a safe undo log and a summary report.',
  },
]

/** A quick, local read of how complete a project description is, with the next things worth adding. */
export function coachRequirement(text, { ui = true, style = '' } = {}) {
  const t = ` ${text.toLowerCase()} `
  const checks = [
    { ok: text.trim().length >= 60, tip: 'Describe it in a sentence or two', add: '' },
    {
      ok: /\b(for|users?|customers?|clients?|students?|teams?|visitors?|admins?|members?|shoppers?)\b/.test(t),
      tip: 'Who is it for?',
      add: ' It is for ',
    },
    {
      ok:
        /\b(with|including|features?|should|can|allows?|lets?|supports?)\b/.test(t) &&
        (t.match(/,/g) || []).length >= 1,
      tip: 'List the key features',
      add: ' Key features: ',
    },
    {
      ok: /\b(page|section|screen|dashboard|form|endpoints?|api|table|chart|menu|cart|login|search|gallery|command)\b/.test(
        t,
      ),
      tip: 'Name the pages, screens or endpoints',
      add: ' Pages / endpoints: ',
    },
    {
      ok: /\b(data|store|stores|save|saved|database|list|items?|records?|csv|json|localstorage|files?)\b/.test(t),
      tip: 'Say what data it keeps',
      add: ' It stores: ',
    },
  ]
  if (ui)
    checks.push({
      ok: Boolean(style) || /\b(style|colou?rs?|dark|light|modern|minimal|theme|fonts?|brand|clean)\b/.test(t),
      tip: 'Pick a look and feel',
      add: ' Style: ',
    })
  const done = checks.filter((c) => c.ok).length
  const score = text.trim() ? Math.round((done / checks.length) * 100) : 0
  return {
    score,
    level: score >= 80 ? 'great' : score >= 50 ? 'good' : 'basic',
    tips: checks.filter((c) => !c.ok && c.add),
  }
}

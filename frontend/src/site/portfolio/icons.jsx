// One real icon per thing: technology logos (Simple Icons) and one distinct, relevant symbol per project.
import {
  BedDouble,
  Bot,
  BrainCircuit,
  Boxes,
  Building2,
  ChartCandlestick,
  ChartColumnBig,
  ChartLine,
  Database,
  FileSearch,
  Filter,
  HeartPulse,
  House,
  MailCheck,
  MailX,
  MessagesSquare,
  Mic,
  Network,
  Sheet,
  ShoppingBag,
  Sigma,
  Sprout,
  Store,
  Video,
} from 'lucide-react'
import { TECH_LOGOS } from './techLogos'

// tools with no free official logo (concepts and Microsoft products): a distinct symbol each, never reused
const TECH_SYMBOL = {
  SQL: [Database, '#0284c7'],
  LLMs: [BrainCircuit, '#7c3aed'],
  RAG: [FileSearch, '#9333ea'],
  'AI Agents': [Bot, '#2563eb'],
  'Vector Databases': [Boxes, '#0d9488'],
  'Power BI': [ChartColumnBig, '#c99700'],
  Excel: [Sheet, '#217346'],
  'Power Query': [Filter, '#0f766e'],
  DAX: [Sigma, '#c2410c'],
  Matplotlib: [ChartLine, '#11557c'],
}

/** The technology's real logo in its brand colour (or its own symbol), on a light tile so dark logos stay visible. */
export function TechLogo({ name, size = 22 }) {
  const logo = TECH_LOGOS[name]
  if (logo) {
    return (
      <span className="pf-logo" aria-hidden="true">
        <svg viewBox="0 0 24 24" width={size} height={size} fill={logo.hex}>
          <path d={logo.path} />
        </svg>
      </span>
    )
  }
  const [Icon, color] = TECH_SYMBOL[name] || [Boxes, '#64748b']
  return (
    <span className="pf-logo" aria-hidden="true">
      <Icon size={size} color={color} strokeWidth={2.2} />
    </span>
  )
}

// every project gets its own icon that says what it does; no two projects share one
const PROJECT_ICON = {
  'crop-yield-prediction': [Sprout, '#16a34a'],
  'mental-health-score': [HeartPulse, '#0d9488'],
  'rag-chatbot': [MessagesSquare, '#7c3aed'],
  'retail-sales-insights': [Store, '#d97706'],
  'zerodha-trading-platform': [ChartCandlestick, '#16a34a'],
  'zoom-video-conferencing': [Video, '#2563eb'],
  'real-estate-price-prediction': [House, '#0284c7'],
  'neurocity-ai': [Building2, '#8b5cf6'],
  'arvixa-ecommerce': [ShoppingBag, '#c026d3'],
  'jarvis-ai-assistant': [Mic, '#0891b2'],
  'autopilot-ai-platform': [Network, '#4f46e5'],
  'airbnb-clone': [BedDouble, '#e11d48'],
  'email-spam-classifier': [MailX, '#dc2626'],
  'professional-email-checker': [MailCheck, '#059669'],
}

export function projectIcon(slug) {
  return PROJECT_ICON[slug] || [Network, '#4f46e5']
}

export function ProjectIcon({ slug, size = 20 }) {
  const [Icon, color] = projectIcon(slug)
  return (
    <span className="pf-proj-icon" style={{ '--c': color }} aria-hidden="true">
      <Icon size={size} />
    </span>
  )
}

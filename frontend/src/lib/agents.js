import {
  BarChart3,
  BrainCircuit,
  Boxes,
  Briefcase,
  Building2,
  HeartPulse,
  PenTool,
  Scale,
  Wallet,
  CalendarClock,
  Code2,
  Database,
  FileSearch,
  FlaskConical,
  FolderOpen,
  Globe,
  GraduationCap,
  Languages,
  Layout,
  Mail,
  Monitor,
  Search,
  Server,
  ShieldCheck,
  ShoppingCart,
  TrendingUp,
  Workflow,
} from 'lucide-react'
export const AGENT_ICONS = {
  general: BrainCircuit,
  coding: Code2,
  research: Search,
  browser: Globe,
  computer: Monitor,
  data: BarChart3,
  file: FolderOpen,
  email: Mail,
  scheduling: CalendarClock,
  ecommerce: ShoppingCart,
  learning: GraduationCap,
  automation: Workflow,
  security: ShieldCheck,
  rag: FileSearch,
  frontend: Layout,
  backend: Server,
  database: Database,
  devops: Boxes,
  testing: FlaskConical,
  seo: TrendingUp,
  nlp: Languages,
  career: Briefcase,
  business: Building2,
  health: HeartPulse,
  finance: Wallet,
  legal: Scale,
  content: PenTool,
}
const PALETTE = ['#22d3ee', '#a78bfa', '#60a5fa', '#fbbf24', '#34d399', '#f472b6']
const ORDER = Object.keys(AGENT_ICONS)
export function agentColor(id) {
  const i = ORDER.indexOf(id)
  return PALETTE[(i < 0 ? 0 : i) % PALETTE.length]
}
export function agentIcon(id) {
  return AGENT_ICONS[id] || BrainCircuit
}
export const RISK_COLOR = {
  read: '#34d399',
  write: '#60a5fa',
  execute: '#fbbf24',
  external: '#f472b6',
  destructive: '#f87171',
}
export function timeAgo(iso) {
  if (!iso) return ''
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return `${Math.round(s)}s ago`
  if (s < 3600) return `${Math.round(s / 60)}m ago`
  if (s < 86400) return `${Math.round(s / 3600)}h ago`
  return new Date(iso).toLocaleDateString()
}

import {
  BarChart3, BrainCircuit, CalendarClock, Code2, FolderOpen, Globe, GraduationCap, Mail, Monitor, Search,
  ShieldCheck, ShoppingCart, Workflow, type LucideIcon,
} from 'lucide-react'

export const AGENT_ICONS: Record<string, LucideIcon> = {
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
}

const PALETTE = ['#22d3ee', '#a78bfa', '#60a5fa', '#fbbf24', '#34d399', '#f472b6']
const ORDER = Object.keys(AGENT_ICONS)

export function agentColor(id: string): string {
  const i = ORDER.indexOf(id)
  return PALETTE[(i < 0 ? 0 : i) % PALETTE.length]
}

export function agentIcon(id: string): LucideIcon {
  return AGENT_ICONS[id] || BrainCircuit
}

export const RISK_COLOR: Record<string, string> = {
  read: '#34d399',
  write: '#60a5fa',
  execute: '#fbbf24',
  external: '#f472b6',
  destructive: '#f87171',
}

export function timeAgo(iso?: string | null): string {
  if (!iso) return ''
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return `${Math.round(s)}s ago`
  if (s < 3600) return `${Math.round(s / 60)}m ago`
  if (s < 86400) return `${Math.round(s / 3600)}h ago`
  return new Date(iso).toLocaleDateString()
}

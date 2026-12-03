// Multi-Agent Control Center: icons, status meta, and the API calls the pages share.
import {
  Activity,
  AudioWaveform,
  BadgeCheck,
  Bot,
  Brain,
  BrainCircuit,
  BriefcaseBusiness,
  Calculator,
  CalendarDays,
  ChartLine,
  ChartNoAxesCombined,
  ClipboardList,
  Code2,
  Database,
  FileText,
  Files,
  FolderOpen,
  Globe,
  GraduationCap,
  Headset,
  Image,
  Laptop,
  Mail,
  MousePointerClick,
  Network,
  Palette,
  Plug,
  Rocket,
  Search,
  Server,
  ShieldCheck,
  SquareTerminal,
  Terminal,
  TestTube,
  Video,
  Workflow,
  Wrench,
} from 'lucide-react'
import { api } from './api'

/** lucide icon by the name the backend catalog uses */
export const ICONS = {
  Activity,
  AudioWaveform,
  BadgeCheck,
  Bot,
  Brain,
  BrainCircuit,
  BriefcaseBusiness,
  Calculator,
  CalendarDays,
  ChartLine,
  ChartNoAxesCombined,
  ClipboardList,
  Code2,
  Database,
  FileText,
  Files,
  FolderOpen,
  Globe,
  GraduationCap,
  Headset,
  Image,
  Laptop,
  Mail,
  MousePointerClick,
  Network,
  Palette,
  Plug,
  Rocket,
  Search,
  Server,
  ShieldCheck,
  SquareTerminal,
  Terminal,
  TestTube,
  Video,
  Workflow,
  Wrench,
}
export const iconFor = (name) => ICONS[name] || Bot

/** The six agent states of the spec (+ stopped). tone = CSS colour token. */
export const STATUS = {
  working: { label: 'Working', tone: 'green', hint: 'Executing a task or a step right now' },
  idle: { label: 'Idle', tone: 'gray', hint: 'Available, nothing assigned' },
  waiting: { label: 'Waiting', tone: 'blue', hint: 'Has queued work that has not started yet' },
  awaiting_approval: { label: 'Awaiting approval', tone: 'orange', hint: 'A tool call is waiting for your decision' },
  failed: { label: 'Failed', tone: 'red', hint: 'Its last task failed (restart clears this)' },
  paused: { label: 'Paused', tone: 'purple', hint: 'Takes no new work until resumed' },
  stopped: { label: 'Stopped', tone: 'slate', hint: 'Off: new tasks are refused until it is started' },
}
export const STATUS_ORDER = ['working', 'awaiting_approval', 'waiting', 'failed', 'paused', 'stopped', 'idle']

export const TASK_STATUS = {
  queued: { label: 'Queued', tone: 'blue' },
  paused: { label: 'Paused', tone: 'purple' },
  running: { label: 'Running', tone: 'green' },
  completed: { label: 'Completed', tone: 'teal' },
  failed: { label: 'Failed', tone: 'red' },
  cancelled: { label: 'Cancelled', tone: 'slate' },
}

export const ACCESS = {
  allowed: { label: 'Allowed', tone: 'green' },
  approval: { label: 'Approval required', tone: 'orange' },
  preapproved: { label: 'Pre-approved', tone: 'blue' },
  locked: { label: 'Locked', tone: 'red' },
}
export const LEVELS = {
  standard: { label: 'Standard', hint: 'The tools of its role; locked tools still need approval' },
  restricted: { label: 'Restricted', hint: 'Every tool that changes something needs your approval' },
  read_only: { label: 'Read-only', hint: 'Only tools that read; everything else is removed' },
}

export const fleetApi = {
  overview: () => api('/api/fleet/overview'),
  agent: (id) => api(`/api/fleet/agents/${id}`),
  action: (id, action) => api(`/api/fleet/agents/${id}/action`, { method: 'POST', json: { action } }),
  configure: (id, json) => api(`/api/fleet/agents/${id}/config`, { method: 'PUT', json }),
  groupAction: (id, action) => api(`/api/fleet/groups/${id}/action`, { method: 'POST', json: { action } }),
  assign: (json) => api('/api/fleet/tasks', { method: 'POST', json }),
  tasks: (params = '') => api(`/api/fleet/tasks${params}`),
  taskAction: (id, action) => api(`/api/jobs/${id}/action`, { method: 'POST', json: { action } }),
  dispatch: (text, priority = 5) => api('/api/fleet/dispatch', { method: 'POST', json: { text, priority } }),
  preview: (text) => api('/api/fleet/preview', { method: 'POST', json: { text } }),
  runs: () => api('/api/fleet/runs'),
  permissions: () => api('/api/fleet/permissions'),
  grant: (json) => api('/api/fleet/permissions', { method: 'POST', json }),
  revoke: (id) => api(`/api/fleet/permissions/${id}`, { method: 'DELETE' }),
  approvals: (status = '') => api(`/api/fleet/approvals${status ? `?status=${status}` : ''}`),
  decide: (id, json) => api(`/api/fleet/approvals/${id}/decide`, { method: 'POST', json }),
  tools: () => api('/api/fleet/tools'),
  toolHistory: (name) => api(`/api/fleet/tools/${encodeURIComponent(name)}/history`),
  logs: (params = '') => api(`/api/fleet/logs${params}`),
  messages: (params = '') => api(`/api/fleet/messages${params}`),
  analytics: (days = 14) => api(`/api/fleet/analytics?days=${days}`),
  models: () => api('/api/fleet/models'),
  autoAssign: () => api('/api/fleet/models/auto-assign', { method: 'POST' }),
}

export const pad2 = (n) => String(n).padStart(2, '0')

export function ago(iso) {
  if (!iso) return 'never'
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 45) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)}m ago`
  if (s < 86400) return `${Math.round(s / 3600)}h ago`
  return `${Math.round(s / 86400)}d ago`
}

export const until = (iso) => {
  if (!iso) return 'no expiry'
  const s = (new Date(iso).getTime() - Date.now()) / 1000
  if (s <= 0) return 'expired'
  if (s < 3600) return `${Math.ceil(s / 60)} min left`
  if (s < 86400) return `${Math.round(s / 3600)} h left`
  return `${Math.round(s / 86400)} d left`
}

export const stamp = (iso) => (iso ? new Date(iso).toLocaleString() : '—')

/** Readable one-line summary of an audit event detail ("agent=ma-x; tool=y; ok=True") */
export function detailPairs(detail = '') {
  return detail
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const i = p.indexOf('=')
      return i > 0 ? [p.slice(0, i), p.slice(i + 1)] : ['', p]
    })
}

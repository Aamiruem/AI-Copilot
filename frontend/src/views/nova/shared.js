import { Bot, ClipboardList, Code2, FileSearch, Globe, LineChart, NotebookPen } from 'lucide-react'
import { currentUser } from '../../lib/api'

const HISTORY_LIMIT = 100
const account = () => currentUser()?.id || currentUser()?.email || 'user'
export const historyKey = () => `copilot.nova.history.${account()}`
export const preferencesKey = () => `copilot.nova.preferences.${account()}`

export const DEFAULT_PREFERENCES = {
  useKnowledge: true,
  agentic: true,
  specialist: 'auto',
  model: '',
  style: '',
  length: '',
  readAloud: false,
}

/** Who answers. `mode` is the answer mode the server already supports; Auto follows the Agentic switch. */
export const SPECIALISTS = [
  { id: 'auto', label: 'Auto', icon: Bot, hue: '#818cf8', hint: 'Nova picks the right specialists' },
  {
    id: 'document',
    mode: 'document',
    label: 'Documents',
    icon: FileSearch,
    hue: '#34d399',
    hint: 'Answers from your documents',
  },
  { id: 'research', mode: 'research', label: 'Research', icon: Globe, hue: '#38bdf8', hint: 'Web search with sources' },
  { id: 'coding', mode: 'coding', label: 'Code & SQL', icon: Code2, hue: '#f472b6', hint: 'Code, queries and fixes' },
  { id: 'data', mode: 'data', label: 'Data', icon: LineChart, hue: '#fbbf24', hint: 'Statistics, tables, charts' },
  { id: 'writer', mode: 'writer', label: 'Writing', icon: NotebookPen, hue: '#fb7185', hint: 'Polished documents' },
  {
    id: 'personal',
    mode: 'personal',
    label: 'Planning',
    icon: ClipboardList,
    hue: '#22d3ee',
    hint: 'Plans and checklists',
  },
]
/** The server's name of the agent that answered, in plain words. */
const AGENT_LABELS = { rag: 'Documents', coding: 'Code & SQL', content: 'Writing', scheduling: 'Planning' }
export const agentLabel = (name) =>
  AGENT_LABELS[name] ||
  String(name || '')
    .replace(/[_-]+/g, ' ')
    .replace(/^./, (c) => c.toUpperCase())

export const specialistById = (id) => SPECIALISTS.find((s) => s.id === id) || SPECIALISTS[0]

export function readStored(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null')
    return value ?? fallback
  } catch {
    return fallback
  }
}

export function titleFor(text) {
  const title = text.trim().replace(/\s+/g, ' ')
  return title.length > 52 ? `${title.slice(0, 49)}…` : title || 'New conversation'
}

export function formatTime(value) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/** Newest first, pinned on top, at most HISTORY_LIMIT. */
export const orderHistory = (items) =>
  [...items]
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || (a.updated_at < b.updated_at ? 1 : -1))
    .slice(0, HISTORY_LIMIT)

/** The question without the "Attached: …" note the server stores under it. */
export const questionOf = (text) => String(text || '').split('\n\n📎 Attached:')[0]

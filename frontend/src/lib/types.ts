export type ViewId =
  | 'overview' | 'workspace' | 'agents' | 'approvals' | 'tasks' | 'knowledge' | 'audit' | 'settings'

export interface Agent {
  id: string
  name: string
  description: string
  tools: string[]
  status: 'available' | 'restricted'
}

export interface ToolInfo {
  name: string
  description: string
  risk: 'read' | 'write' | 'execute' | 'external' | 'destructive'
  category: string
  requires_approval: boolean
}

export interface RunEvent {
  type: string
  run_id?: string
  data: Record<string, any>
  ts?: string
}

export interface ChatMessage {
  id?: string
  role: 'user' | 'assistant'
  content: string
  agent?: string
  run_id?: string | null
  created_at?: string
}

export interface ChatResponse {
  conversation_id: string
  run_id: string
  response: string
  agent: string
  agents: string[]
  status: string
  pending_approvals: string[]
  events: RunEvent[]
}

export interface Conversation {
  id: string
  title: string
  created_at: string
  updated_at: string
}

export interface Approval {
  id: string
  tool: string
  agent: string
  arguments: Record<string, unknown>
  reason: string
  status: 'pending' | 'approved' | 'rejected' | 'executed' | 'failed'
  result: string
  risk: string
  created_at: string
  decided_at: string | null
}

export interface Task {
  id: string
  title: string
  notes: string
  due: string
  priority: 'low' | 'normal' | 'high'
  status: 'open' | 'done'
  created_by: string
  created_at: string
}

export interface KnowledgeDoc {
  id: string
  title: string
  source: string
  chars: number
  preview: string
  created_at: string
}

export interface KnowledgeHit {
  doc_id: string
  title: string
  text: string
  score: number
}

export interface AuditEvent {
  id: string
  event: string
  actor: string
  detail: string
  created_at: string
}

export interface Metrics {
  runs_24h: number
  runs_total: number
  success_rate: number | null
  avg_duration_ms: number | null
  tool_calls_24h: number
  pending_approvals: number
  open_tasks: number
  knowledge_docs: number
  runs_series: number[]
  agent_usage: Record<string, number>
  recent_events: (RunEvent & { id: number })[]
}

export interface SystemInfo {
  name: string
  version: string
  environment: string
  provider: string
  model: string
  model_available: boolean
  auto_approve_tools: string[]
  search_provider: string
  smtp_configured: boolean
  max_plan_steps: number
  max_tool_iterations: number
}

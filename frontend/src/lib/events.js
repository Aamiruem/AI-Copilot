// The 10-step problem-solving engine, as streamed by the backend (see backend/app/agents/orchestrator.py).
export const PHASES = [
  'receive',
  'understand',
  'clarify',
  'analyze',
  'plan',
  'delegate',
  'execute',
  'verify',
  'deliver',
  'improve',
]

// Live task status shown to the user: Pending, Planning, Running, Waiting for approval, Completed, Failed.
export const STATUS_LABEL = {
  pending: 'Pending',
  planning: 'Planning',
  running: 'Running',
  approval: 'Waiting for approval',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
  needs_input: 'Needs your input',
}

/** Overall status of a run from its trace. */
export function runStatus(t) {
  if (!t.runId) return null
  if (t.done) {
    if (t.status === 'needs_clarification') return 'needs_input'
    if (t.status === 'failed' || t.status === 'cancelled') return t.status
    return t.pendingApprovals > 0 ? 'approval' : 'completed'
  }
  if (t.steps.some((s) => s.status === 'approval')) return 'approval'
  if (t.steps.some((s) => s.status === 'running')) return 'running'
  if (['receive', 'understand', 'clarify', 'analyze', 'plan'].includes(t.phase)) return 'planning'
  return t.phase ? 'running' : 'pending'
}

export function describeEvent(e) {
  const d = e.data || {}
  switch (e.type) {
    case 'run_started':
      return {
        text: `Run started · ${d.provider}${d.model && d.model !== 'none' ? ` (${d.model})` : ''}`,
        tone: 'blue',
      }
    case 'understanding':
      return { text: `Understood: ${d.domain} · ${d.urgency} urgency · ${d.complexity}`, tone: 'violet' }
    case 'model_route':
      return {
        text: `Model: ${d.model}${d.strong ? ' · strong model, extended thinking' : ' · fast model'}`,
        tone: d.strong ? 'violet' : 'blue',
      }
    case 'clarify':
      return { text: `Asked ${d.questions?.length || 0} clarifying question(s)`, tone: 'amber' }
    case 'analysis':
      return { text: `Root cause: ${d.root_cause || '—'}`, tone: 'violet' }
    case 'safety':
      return { text: 'Safety notice added (emergency / crisis information)', tone: 'red' }
    case 'plan':
      return { text: `Plan via ${d.source}: ${(d.steps || []).map((s) => s.agent).join(' → ')}`, tone: 'violet' }
    case 'step_started':
      return { text: `${d.agent_name || d.agent} started`, tone: 'cyan' }
    case 'step_completed':
      return { text: `${d.agent} completed step ${Number(d.index) + 1}`, tone: 'green' }
    case 'tool_call':
      return { text: `${d.agent} → ${d.tool}`, tone: 'blue' }
    case 'tool_result':
      return { text: `${d.tool} ${d.ok ? 'succeeded' : 'failed'} · ${d.ms} ms`, tone: d.ok ? 'green' : 'red' }
    case 'tool_denied':
      return { text: `Blocked: ${d.agent} may not use ${d.tool}`, tone: 'red' }
    case 'approval_required':
      return { text: `${d.tool} awaiting human approval`, tone: 'amber' }
    case 'agent_message':
      return { text: `${d.source} → ${d.target}: ${d.type}`, tone: d.type === 'result' ? 'green' : 'violet' }
    case 'review':
      return {
        text: `QA review: ${d.verdict}${d.issues?.length ? ` (${d.issues.length} issue(s))` : ''}`,
        tone: d.verdict === 'pass' ? 'green' : 'amber',
      }
    case 'final':
      return {
        text: `Run ${d.status}${d.duration_ms != null ? ` · ${(d.duration_ms / 1000).toFixed(1)} s` : ''}`,
        tone: d.status === 'completed' ? 'green' : d.status === 'needs_clarification' ? 'amber' : 'red',
      }
    case 'error':
      return { text: `Error: ${d.message}`, tone: 'red' }
    case 'phase':
      return { text: `Phase: ${d.phase}`, tone: 'violet' }
    default:
      return { text: e.type, tone: 'blue' }
  }
}

export const emptyTrace = () => ({ steps: [], tools: [], done: false })

export function reduceTrace(t, e) {
  const d = e.data || {}
  switch (e.type) {
    case 'run_started':
      return { ...emptyTrace(), runId: e.run_id, provider: d.provider, model: d.model, phase: 'receive' }
    case 'phase':
      return { ...t, phase: d.phase }
    case 'understanding':
      return { ...t, understanding: d }
    case 'model_route':
      return { ...t, model: d.model || t.model, strongModel: Boolean(d.strong) }
    case 'clarify':
      return { ...t, questions: d.questions || [] }
    case 'analysis':
      return { ...t, analysis: d }
    case 'safety':
      return { ...t, safety: d.kind }
    case 'plan':
      return {
        ...t,
        intent: d.intent,
        source: d.source,
        parallel: Boolean(d.parallel),
        steps: (d.steps || []).map((s, index) => ({
          index,
          id: s.id,
          agent: s.agent,
          task: s.task,
          dependsOn: s.depends_on || [],
          status: 'pending',
        })),
      }
    case 'step_started':
      return { ...t, steps: t.steps.map((s) => (s.index === d.index ? { ...s, status: 'running' } : s)) }
    case 'step_completed':
      return {
        ...t,
        steps: t.steps.map((s) =>
          s.index === d.index
            ? { ...s, status: s.waitingApproval ? 'approval' : 'completed', preview: d.preview, ms: d.ms }
            : s,
        ),
      }
    case 'tool_call':
      return {
        ...t,
        tools: [
          ...t.tools,
          { key: `${t.tools.length}`, agent: d.agent, tool: d.tool, args: d.args, status: 'running' },
        ],
      }
    case 'tool_result': {
      const tools = [...t.tools]
      for (let i = tools.length - 1; i >= 0; i--) {
        if (tools[i].tool === d.tool && tools[i].status === 'running') {
          tools[i] = { ...tools[i], status: d.ok ? 'ok' : 'failed', ms: d.ms, preview: d.preview }
          break
        }
      }
      return { ...t, tools }
    }
    case 'approval_required':
      return {
        ...t,
        steps: t.steps.map((s) =>
          s.id === d.step_id || (!d.step_id && s.agent === d.agent && s.status === 'running')
            ? { ...s, waitingApproval: true }
            : s,
        ),
        tools: [
          ...t.tools,
          {
            key: `${t.tools.length}`,
            agent: d.agent,
            tool: d.tool,
            args: d.args,
            status: 'approval',
            approvalId: d.approval_id,
          },
        ],
      }
    case 'tool_denied':
      return { ...t, tools: [...t.tools, { key: `${t.tools.length}`, agent: d.agent, tool: d.tool, status: 'denied' }] }
    case 'agent_message':
      return { ...t, messages: [...(t.messages || []), d].slice(-60) }
    case 'review':
      return { ...t, review: d }
    case 'error':
      return { ...t, error: d.message }
    case 'final':
      return {
        ...t,
        done: true,
        status: d.status,
        durationMs: d.duration_ms,
        usage: d.usage,
        pendingApprovals: d.pending_approvals?.length || 0,
        phase: d.status === 'needs_clarification' ? 'clarify' : 'improve',
        steps: t.steps.map((s) =>
          d.status === 'failed' && s.status !== 'completed'
            ? { ...s, status: 'failed' }
            : d.status === 'cancelled' && s.status !== 'completed'
              ? { ...s, status: 'cancelled' }
              : s,
        ),
      }
    default:
      return t
  }
}

export const PHASES = ['understand', 'plan', 'delegate', 'execute', 'verify']
export function describeEvent(e) {
  const d = e.data || {}
  switch (e.type) {
    case 'run_started':
      return {
        text: `Run started · ${d.provider}${d.model && d.model !== 'none' ? ` (${d.model})` : ''}`,
        tone: 'blue',
      }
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
        tone: d.status === 'completed' ? 'green' : 'red',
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
      return { ...emptyTrace(), runId: e.run_id, provider: d.provider, model: d.model, phase: 'understand' }
    case 'phase':
      return { ...t, phase: d.phase }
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
          status: 'queued',
        })),
      }
    case 'step_started':
      return { ...t, steps: t.steps.map((s) => (s.index === d.index ? { ...s, status: 'running' } : s)) }
    case 'step_completed':
      return {
        ...t,
        steps: t.steps.map((s) => (s.index === d.index ? { ...s, status: 'done', preview: d.preview } : s)),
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
    case 'final':
      return { ...t, done: true, status: d.status, durationMs: d.duration_ms, usage: d.usage, phase: 'verify' }
    default:
      return t
  }
}

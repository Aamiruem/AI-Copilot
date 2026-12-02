import { agentColor, agentIcon } from '../lib/agents'
const W = 1040
const H = 500
const CX = W / 2
const CY = H / 2
const NODE_W = 136
const NODE_H = 40

function ring(list, rx, ry, offset = 0) {
  return list.map((agent, i) => {
    const angle = -Math.PI / 2 + offset + (i / list.length) * Math.PI * 2
    return { agent, x: CX + rx * Math.cos(angle), y: CY + ry * Math.sin(angle) }
  })
}

/** Up to 14 agents sit on one ring; larger teams use an inner ring (core agents) and an outer ring. */
function layout(agents) {
  if (agents.length <= 14) return ring(agents, 400, 195)
  return [...ring(agents.slice(0, 8), 250, 125, Math.PI / 8), ...ring(agents.slice(8), 440, 215)]
}

const LINE_CHARS = 13 // what fits beside the icon in a 136px node at 12px

/** One line when the name fits, otherwise two balanced lines (never overflowing the node box). */
function NodeLabel({ name, fill }) {
  if (name.length <= LINE_CHARS)
    return (
      <text x={36} y={25} className="node-label" style={{ fill }}>
        {name}
      </text>
    )
  const words = name.split(' ')
  let best = [name, '']
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ')
    const b = words.slice(i).join(' ')
    if (Math.max(a.length, b.length) < Math.max(best[0].length, best[1].length || 99)) best = [a, b]
  }
  const clip = (s) => (s.length > LINE_CHARS + 2 ? `${s.slice(0, LINE_CHARS + 1)}…` : s)
  return (
    <text x={36} className="node-label two" style={{ fill }}>
      <tspan x={36} y={18}>
        {clip(best[0])}
      </tspan>
      <tspan x={36} y={31}>
        {clip(best[1])}
      </tspan>
    </text>
  )
}

/** Central orchestrator hub with every specialist agent wired to it. */
export function OrchestratorMap({ agents, active = new Set(), live = null, onSelect }) {
  const nodes = layout(agents)
  return (
    <svg className="orch-map" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Orchestrator and specialist agents">
      <defs>
        <radialGradient id="hubGlow">
          <stop offset="0" style={{ stopColor: 'var(--accent)', stopOpacity: 0.35 }} />
          <stop offset="1" style={{ stopColor: 'var(--accent)', stopOpacity: 0 }} />
        </radialGradient>
        <linearGradient id="hubFill" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--panel-solid)' }} />
          <stop offset="1" style={{ stopColor: 'var(--bg-2)' }} />
        </linearGradient>
      </defs>

      {nodes.map(({ agent, x, y }) => {
        const color = agentColor(agent.id)
        const on = active.has(agent.id) || live === agent.id
        const d = `M${x.toFixed(1)},${y.toFixed(1)} Q${(CX + (x - CX) * 0.45).toFixed(1)},${y.toFixed(1)} ${CX},${CY}`
        return (
          <g key={`l-${agent.id}`}>
            <path d={d} fill="none" stroke={color} strokeOpacity={on ? 0.55 : 0.13} strokeWidth={on ? 1.6 : 1} />
            {on && (
              <path
                d={d}
                fill="none"
                stroke={color}
                strokeWidth={2.2}
                className={`flow ${live === agent.id ? 'fast' : ''}`}
              />
            )}
          </g>
        )
      })}

      <circle cx={CX} cy={CY} r={120} fill="url(#hubGlow)" />
      <g className="hub-ring">
        <circle
          cx={CX}
          cy={CY}
          r={78}
          fill="none"
          style={{ stroke: 'var(--cyan)' }}
          strokeOpacity="0.5"
          strokeWidth="1.5"
          strokeDasharray="4 10"
        />
      </g>
      <g className="hub-ring reverse">
        <circle
          cx={CX}
          cy={CY}
          r={90}
          fill="none"
          style={{ stroke: 'var(--violet)' }}
          strokeOpacity="0.35"
          strokeWidth="1"
          strokeDasharray="30 14"
        />
      </g>
      <rect
        x={CX - 60}
        y={CY - 56}
        width={120}
        height={112}
        rx={20}
        fill="url(#hubFill)"
        style={{ stroke: 'var(--cyan)' }}
        strokeOpacity="0.8"
        strokeWidth="1.5"
      />
      <text x={CX} y={CY + 8} textAnchor="middle" className="hub-ai">
        AI
      </text>
      <text x={CX} y={CY + 36} textAnchor="middle" className="hub-label">
        ORCHESTRATOR
      </text>

      {nodes.map(({ agent, x, y }) => {
        const color = agentColor(agent.id)
        const Icon = agentIcon(agent.id)
        const on = active.has(agent.id) || live === agent.id
        return (
          <g
            key={agent.id}
            transform={`translate(${(x - NODE_W / 2).toFixed(1)},${(y - NODE_H / 2).toFixed(1)})`}
            className={`orch-node ${live === agent.id ? 'live' : ''} ${onSelect ? 'clickable' : ''}`}
            onClick={() => onSelect?.(agent.id)}
            role={onSelect ? 'button' : undefined}
          >
            <title>{`${agent.name} — ${agent.description}`}</title>
            <rect
              width={NODE_W}
              height={NODE_H}
              rx={10}
              style={{ fill: 'var(--panel-solid)' }}
              stroke={color}
              strokeOpacity={on ? 0.95 : 0.35}
              strokeWidth={on ? 1.6 : 1}
            />
            <Icon x={11} y={11} width={18} height={18} color={color} strokeWidth={1.8} />
            <NodeLabel name={agent.name.replace(' Agent', '')} fill={on ? 'var(--text)' : 'var(--muted)'} />
            {agent.status === 'restricted' && (
              <circle cx={NODE_W - 10} cy={10} r={3.5} style={{ fill: 'var(--amber)' }} />
            )}
            {on && agent.status !== 'restricted' && (
              <circle cx={NODE_W - 10} cy={10} r={3.5} fill={color} className="blink" />
            )}
          </g>
        )
      })}
    </svg>
  )
}

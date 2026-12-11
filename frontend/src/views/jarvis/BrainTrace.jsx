// "How JARVIS decided": the ten steps of the master brain for one answer (understand → explain), as the server
// recorded them. Collapsed to a one-line summary; open it to see every step. Nothing here is computed on the page.
import {
  AlertTriangle,
  Bot,
  Brain,
  CheckCircle2,
  ChevronDown,
  Cpu,
  Database,
  Gauge,
  Layers,
  ListOrdered,
  MessageSquare,
  Play,
  ShieldCheck,
  Target,
  XCircle,
} from 'lucide-react'
import { useState } from 'react'

const STEP_ICON = {
  understand: Target,
  context: Layers,
  memory: Database,
  complexity: Gauge,
  model: Cpu,
  strategy: ListOrdered,
  agents: Bot,
  execute: Play,
  verify: ShieldCheck,
  explain: MessageSquare,
}
const VERIFIED = {
  verified: { label: 'Verified', icon: CheckCircle2, tone: 'ok' },
  grounded: { label: 'Grounded', icon: CheckCircle2, tone: 'ok' },
  prepared: { label: 'Runs on your device', icon: AlertTriangle, tone: 'warn' },
  unchecked: { label: 'Not independently checked', icon: AlertTriangle, tone: 'warn' },
  partial: { label: 'Partly done', icon: AlertTriangle, tone: 'warn' },
  failed: { label: 'Failed', icon: XCircle, tone: 'bad' },
}

export function BrainTrace({ brain, open: startOpen = false }) {
  const [open, setOpen] = useState(startOpen)
  if (!brain?.steps?.length) return null
  const v = VERIFIED[brain.verified] || VERIFIED.unchecked
  const model = brain.tier === 'skill' ? 'instant skill' : brain.model || brain.tier
  return (
    <div className={`jv-brain ${open ? 'open' : ''}`}>
      <button type="button" className="jv-brain-sum" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <Brain size={13} />
        <span>How JARVIS decided</span>
        <em>{brain.complexity}</em>
        <em>{brain.agent_name}</em>
        <em>{model}</em>
        <em className={`v ${v.tone}`}>
          <v.icon size={11} /> {v.label}
        </em>
        <ChevronDown size={13} className="chev" />
      </button>
      {open && (
        <ol className="jv-brain-steps">
          {brain.steps.map((s, i) => {
            const Icon = STEP_ICON[s.id] || Brain
            return (
              <li key={s.id} className={s.state}>
                <span className="n" aria-hidden="true">
                  <Icon size={12} />
                </span>
                <div>
                  <b>
                    {i + 1}. {s.label}
                  </b>
                  <small>{s.value}</small>
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}

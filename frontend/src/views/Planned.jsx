import { ArrowRight, Construction } from 'lucide-react'

const MODULES = {
  builder: {
    eyebrow: 'Phase 2',
    title: 'Agent Builder',
    intro:
      'Create your own agents: name, role prompt, allowed tools (including MCP tools), model and approval rules, then test them before they join the orchestrator.',
    planned: [
      'Custom agents stored per workspace, routed by the orchestrator like built-in ones',
      'Tool picker with least-privilege defaults and per-tool approval',
      'Test console with traces before publishing',
      'Versioning and rollback of agent definitions',
    ],
    now: [
      ['Enable/disable agents and see their tools', 'agents'],
      ['Choose a model per agent', 'models'],
      ['Give agents new tools through MCP', 'mcp'],
    ],
  },
  social: {
    eyebrow: 'Phase 3',
    title: 'Social Media',
    intro:
      'A unified inbox and publishing center on the official platform APIs, with AI reply suggestions and human approval for anything sensitive.',
    planned: [
      'Instagram, Facebook and WhatsApp Business (Meta Graph API: needs a verified Meta business app)',
      'LinkedIn, YouTube, X, Telegram and TikTok (each needs its own developer app and keys)',
      'Webhook verification, platform rate limits, scheduled posts, sentiment and lead detection',
      'No scraping and no unsolicited messages: only accounts you authorize',
    ],
    now: [
      ['Draft posts and replies with the AI', 'workspace'],
      ['See which integrations are connected', 'integrations'],
    ],
  },
}

/** Honest placeholder for modules scheduled in later phases: explains what is coming, no fake controls. */
export function Planned({ module, go }) {
  const m = MODULES[module]
  return (
    <div className="page narrow">
      <header className="page-head">
        <div>
          <div className="eyebrow">{m.eyebrow} · not built yet</div>
          <h1>{m.title}</h1>
          <p className="sub">{m.intro}</p>
        </div>
      </header>
      <section className="panel">
        <div className="panel-head">
          <h3>
            <Construction size={16} /> What this module will do
          </h3>
        </div>
        <ul className="muted" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
          {m.planned.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </section>
      <section className="panel">
        <div className="panel-head">
          <h3>What you can do today</h3>
        </div>
        {m.now.map(([label, view]) => (
          <div key={view} className="list-row">
            <div className="grow">
              <b>{label}</b>
            </div>
            <button className="btn ghost sm" onClick={() => go(view)}>
              Open <ArrowRight size={14} />
            </button>
          </div>
        ))}
      </section>
    </div>
  )
}

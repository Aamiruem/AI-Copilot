import { BookOpen, ClipboardCopy, ExternalLink, Keyboard, LifeBuoy, Rocket } from 'lucide-react'
import { useEffect, useState } from 'react'
import { checkHealth, getApiBase } from '../lib/api'
import { BRAND } from '../lib/brand'
import { toast } from '../lib/toast'

const STEPS = [
  [
    'Connect a model',
    'AI Models shows what is configured. Add a provider in backend/.env to leave demo mode.',
    'models',
  ],
  [
    'Add your documents',
    'Upload PDFs, Word, Excel or text in Knowledge Base for grounded, cited answers.',
    'knowledge',
  ],
  [
    'Ask in AI Chat',
    'Describe the goal; the orchestrator plans, delegates to specialist agents and reviews the result.',
    'workspace',
  ],
  [
    'Run work in the background',
    'AI Agents › Task Manager runs many tasks at once with priorities, dependencies and retries.',
    'jobs',
  ],
  [
    'Connect tools with MCP',
    'Admins add MCP servers so agents can use external tools, always behind permissions.',
    'mcp',
  ],
]

const FAQ = [
  [
    'Why does the assistant say it is in demo mode?',
    'No language model is configured. Set LLM_PROVIDER, LLM_BASE_URL, LLM_API_KEY and LLM_MODEL in backend/.env and restart the backend. A local Ollama model works without any paid key.',
  ],
  [
    'Can an agent do something risky without asking me?',
    'No. Sending email, deleting files, running code and calling MCP tools are approval-gated: the action waits in Approvals until you approve it. Admins can relax individual MCP tools, and every call is logged.',
  ],
  [
    'Where are my files and data stored?',
    'In the backend database (SQLite locally, PostgreSQL in production) and a per-user sandbox folder. Agents cannot read or write outside that sandbox.',
  ],
  [
    'How do I search across everything?',
    'Press Ctrl+K (⌘K on Mac) or use the search bar at the top. You can type plain language such as “failed tasks from yesterday”, filter by type, or hand the question to the AI.',
  ],
  [
    'Why are Social Media and Agent Builder marked “Soon”?',
    'Those modules are planned for later phases and are not built yet. Their pages say exactly what is coming instead of showing buttons that do nothing.',
  ],
  [
    'How do I delete my data?',
    'Profile › Danger zone deletes your conversations, tasks, documents and memories. Notifications can be cleared on the Notifications page.',
  ],
]

const KEYS = [
  ['Ctrl / ⌘ + K', 'Open universal search'],
  ['/', 'Open search (when not typing)'],
  ['↑ ↓ then Enter', 'Pick a search result'],
  ['Esc', 'Close search, dialogs and menus'],
  ['Enter', 'Send a chat message (Shift+Enter for a new line)'],
]

export function Help({ go, system, user }) {
  const [health, setHealth] = useState(null)
  useEffect(() => {
    checkHealth().then(setHealth)
  }, [])

  const diagnostics = [
    `${BRAND.name} ${system?.version ?? health?.version ?? '?'} (${system?.environment ?? '?'})`,
    `Backend: ${getApiBase()} — ${health ? 'online' : 'unreachable'}`,
    `Model: ${system ? (system.model_available ? `${system.provider} / ${system.model}` : 'demo mode') : '?'}`,
    `Signed in as: ${user.role}`,
    `Browser: ${navigator.userAgent}`,
    `Time: ${new Date().toISOString()}`,
  ].join('\n')

  async function copy() {
    try {
      await navigator.clipboard.writeText(diagnostics)
      toast.ok('Diagnostics copied')
    } catch {
      toast.err('Copy failed. Select the text and copy it manually.')
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Support center</div>
          <h1>Help & Support</h1>
          <p className="sub">Get started, learn the shortcuts, and collect diagnostics when something goes wrong.</p>
        </div>
        <a className="btn ghost" href={`${getApiBase()}/docs`} target="_blank" rel="noreferrer">
          <BookOpen size={15} /> API documentation <ExternalLink size={13} />
        </a>
      </header>

      <section className="panel">
        <div className="panel-head">
          <h3>
            <Rocket size={16} /> Quick start
          </h3>
        </div>
        {STEPS.map(([title, text, view], i) => (
          <div key={title} className="list-row">
            <span className="int-ico" style={{ width: 28, height: 28 }}>
              {i + 1}
            </span>
            <div className="grow">
              <b>{title}</b>
              <small className="muted">{text}</small>
            </div>
            <button className="btn ghost sm" onClick={() => go(view)}>
              Open
            </button>
          </div>
        ))}
      </section>

      <section className="grid-2">
        <div className="panel faq">
          <div className="panel-head">
            <h3>
              <LifeBuoy size={16} /> Frequently asked
            </h3>
          </div>
          {FAQ.map(([q, a]) => (
            <details key={q}>
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </div>
        <div className="stack">
          <div className="panel">
            <div className="panel-head">
              <h3>
                <Keyboard size={16} /> Keyboard shortcuts
              </h3>
            </div>
            <dl className="kv">
              {KEYS.map(([k, v]) => (
                <div key={k} style={{ display: 'contents' }}>
                  <dt>
                    <kbd>{k}</kbd>
                  </dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="panel">
            <div className="panel-head">
              <h3>Report a problem</h3>
              <button className="btn ghost sm" onClick={() => void copy()}>
                <ClipboardCopy size={14} /> Copy
              </button>
            </div>
            <small className="muted">Include these details when you report an issue to your administrator.</small>
            <pre className="pre" style={{ marginTop: 8 }}>
              {diagnostics}
            </pre>
          </div>
        </div>
      </section>
    </div>
  )
}

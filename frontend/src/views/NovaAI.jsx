import { AlertCircle, ArrowRight, BookOpen, Bot, CheckCircle2, Database, Loader2, Sparkles } from 'lucide-react'

export function NovaAI({ go, health, onStart }) {
  const online = health === 'online'
  const checking = health === 'checking'
  return (
    <div className="nova-ai-shell">
      <div className="nova-ai-toolbar">
        <div>
          <span className="nova-ai-brand">
            <svg viewBox="-50 -50 100 100" width="18" height="18" aria-hidden="true">
              <circle r="42" fill="none" stroke="currentColor" strokeWidth="7" />
              <path
                d="M-23 23V-23L23 23V-23"
                fill="none"
                stroke="currentColor"
                strokeWidth="7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="25" cy="-25" r="7" fill="currentColor" />
            </svg>
            Nova AI
          </span>
          <small>Grounded answers, live agent routing, and document-aware chat</small>
        </div>
        <div className="nova-ai-actions">
          <span className={`nova-ai-connection ${online ? 'online' : checking ? 'checking' : 'offline'}`}>
            {online ? (
              <CheckCircle2 size={14} />
            ) : checking ? (
              <Loader2 size={14} className="spin" />
            ) : (
              <AlertCircle size={14} />
            )}
            {online ? 'AI ready' : checking ? 'Connecting' : 'Backend offline'}
          </span>
          <button className="btn" onClick={() => go('knowledge')}>
            <Database size={15} /> <BookOpen size={15} /> Knowledge Base
          </button>
        </div>
      </div>
      <section className="nova-ai-start" aria-labelledby="nova-ai-start-title">
        <div className="nova-ai-intro">
          <span className="nova-ai-kicker">
            <Sparkles size={14} /> Grounded intelligence
          </span>
          <h1 id="nova-ai-start-title">Ask with context. Get work done.</h1>
          <p>Search your uploaded knowledge or let specialist agents plan, use tools, and verify a task.</p>
        </div>
        <div className="nova-ai-start-cards">
          <button
            className="nova-ai-start-card"
            onClick={() =>
              onStart({
                text: 'Search my uploaded knowledge base for the relevant information, answer with citations to the source documents, and clearly note anything you cannot verify.',
                mode: 'research',
                useKnowledge: true,
              })
            }
          >
            <span className="nova-ai-start-icon knowledge">
              <BookOpen size={18} />
            </span>
            <span className="nova-ai-start-copy">
              <b>Ask my knowledge base</b>
              <small>Ground the answer in your uploaded documents and request citations.</small>
            </span>
            <ArrowRight size={16} aria-hidden="true" />
          </button>
          <button
            className="nova-ai-start-card"
            onClick={() =>
              onStart({
                text: 'Treat this as an objective: break it into steps, use the available tools and specialist agents, verify each result, and report what was completed. Ask me before sending, buying, or deleting anything. Goal: ',
                mode: 'agentic',
                useKnowledge: true,
              })
            }
          >
            <span className="nova-ai-start-icon agent">
              <Bot size={18} />
            </span>
            <span className="nova-ai-start-copy">
              <b>Start an agentic task</b>
              <small>Describe a goal for a multi-step plan, tool use, and verified results.</small>
            </span>
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      </section>
    </div>
  )
}

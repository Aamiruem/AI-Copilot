import { BookOpen, Database } from 'lucide-react'

export function NovaAI({ go }) {
  return (
    <div className="nova-ai-shell">
      <div className="nova-ai-toolbar">
        <div>
          <span className="nova-ai-brand">
            <svg viewBox="-50 -50 100 100" width="18" height="18" aria-hidden="true">
              <circle r="42" fill="none" stroke="currentColor" strokeWidth="7" />
              <path d="M-23 23V-23L23 23V-23" fill="none" stroke="currentColor" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="25" cy="-25" r="7" fill="currentColor" />
            </svg>
            Nova AI
          </span>
          <small>Powered by Autopilot · RAG chat · Knowledge base · Specialist agents</small>
        </div>
        <button className="btn" onClick={() => go('knowledge')}>
          <Database size={15} /> <BookOpen size={15} /> Knowledge Base
        </button>
      </div>
    </div>
  )
}

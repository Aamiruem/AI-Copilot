import { ExternalLink } from 'lucide-react'
import { useState } from 'react'

export function NovaAI() {
  const novaUrl = import.meta.env.VITE_NOVA_URL || 'http://localhost:3000'
  const [loaded, setLoaded] = useState(false)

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
          <small>RAG chat · Knowledge base · Specialist agents</small>
        </div>
        <a className="btn" href={novaUrl} target="_blank" rel="noreferrer">
          <ExternalLink size={15} /> Open full screen
        </a>
      </div>
      {!loaded && (
        <div className="nova-ai-status">
          Starting Nova AI at <code>{novaUrl}</code>
        </div>
      )}
      <iframe
        className="nova-ai-frame"
        src={novaUrl}
        title="Nova AI"
        onLoad={() => setLoaded(true)}
      />
    </div>
  )
}

import { ExternalLink, Sparkles } from 'lucide-react'
import { useState } from 'react'

export function NovaAI() {
  const novaUrl = import.meta.env.VITE_NOVA_URL || 'http://localhost:3000'
  const [loaded, setLoaded] = useState(false)

  return (
    <div className="nova-ai-shell">
      <div className="nova-ai-toolbar">
        <div>
          <span className="nova-ai-brand"><Sparkles size={16} /> Nova AI</span>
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

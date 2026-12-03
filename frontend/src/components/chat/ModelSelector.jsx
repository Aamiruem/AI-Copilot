import { Check, ChevronDown, Cpu, Sparkles } from 'lucide-react'
import { useRef, useState } from 'react'
import { MODEL_GROUPS } from '../../lib/chatModes'
import { useDismiss } from './ChatModal'

/**
 * Model selector in the chat header. Lists only the models GET /api/chat/capabilities reports (configured, fallback,
 * LLM_MODEL_CHOICES and installed Ollama models), grouped by kind. "Smart Auto" = the server default; the
 * orchestrator still routes to specialist agents. The dot shows the real model status.
 */
export function ModelSelector({ caps, model, setModel }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useDismiss(open, setOpen, ref)
  const info = caps?.model
  const models = info?.models || []
  const status = !caps ? 'checking' : info?.available ? 'online' : 'offline'
  const current = models.find((m) => m.id === model)
  const label = current ? current.id : 'Smart Auto'
  const pick = (id) => {
    setModel(id)
    setOpen(false)
  }
  return (
    <div className="ac-model" ref={ref}>
      <button
        className="ac-model-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`AI model: ${label}`}
        onClick={() => setOpen((o) => !o)}
      >
        <span className={`ac-dot ${status}`} aria-hidden="true" />
        <span className="ac-model-name">{label}</span>
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {open && (
        <div className="ac-pop ac-model-pop" role="listbox" aria-label="AI model">
          <div className="ac-pop-status">
            <span className={`ac-dot ${status}`} aria-hidden="true" />
            {status === 'online'
              ? `Connected · ${info.provider}`
              : status === 'checking'
                ? 'Checking the model…'
                : 'No language model is configured — answers run in demo mode.'}
          </div>
          <button
            role="option"
            aria-selected={!current}
            className={`ac-opt ${!current ? 'on' : ''}`}
            onClick={() => pick('')}
          >
            <span className="ac-opt-ico grad">
              <Sparkles size={16} />
            </span>
            <span className="ac-opt-text">
              <b>Smart Auto</b>
              <small>
                {info?.default ? `${info.default} · ` : ''}best specialist agent for each request
              </small>
            </span>
            {!current && <Check size={16} className="ac-opt-check" />}
          </button>
          {MODEL_GROUPS.map(([kind, title]) => {
            const list = models.filter((m) => m.kind === kind)
            if (!list.length) return null
            return (
              <div key={kind} role="group" aria-label={title}>
                <div className="ac-pop-label">{title}</div>
                {list.map((m) => (
                  <button
                    key={m.id}
                    role="option"
                    aria-selected={model === m.id}
                    className={`ac-opt ${model === m.id ? 'on' : ''}`}
                    onClick={() => pick(m.id)}
                  >
                    <span className="ac-opt-ico">
                      <Cpu size={15} />
                    </span>
                    <span className="ac-opt-text">
                      <b>{m.id}</b>
                      <small>
                        {m.source === 'default'
                          ? 'Server default'
                          : m.source === 'fallback'
                            ? 'Fallback model'
                            : m.source === 'local'
                              ? 'Installed locally (Ollama)'
                              : 'Configured on the server'}
                      </small>
                    </span>
                    {model === m.id && <Check size={16} className="ac-opt-check" />}
                  </button>
                ))}
              </div>
            )
          })}
          {info?.note && <p className="ac-pop-note">{info.note}</p>}
        </div>
      )}
    </div>
  )
}

import { Check, ChevronDown, ChevronUp } from 'lucide-react'
import { useRef, useState } from 'react'
import { MODES, modeById } from '../../lib/chatModes'
import { useDismiss } from './ChatModal'

/**
 * Answer-mode selector in the composer toolbar. The chosen mode is sent with every message (ChatRequest.mode) and
 * changes how the backend instructs the orchestrator.
 */
export function ModeSelector({ mode, setMode }) {
  const [open, setOpen] = useState(false)
  const [more, setMore] = useState(false)
  const ref = useRef(null)
  useDismiss(open, setOpen, ref)
  const current = modeById(mode)
  const Icon = current.icon
  const shown = MODES.filter((m) => m.primary || more || m.id === (mode || ''))
  return (
    <div className="ac-menu-wrap" ref={ref}>
      <button
        className={`ac-mode-btn ${current.id ? 'active' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Answer mode: ${current.label}`}
        data-tip="Answer mode"
        onClick={() => setOpen((o) => !o)}
      >
        <Icon size={15} aria-hidden="true" />
        <span className="ac-mode-label">{current.label}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div className="ac-pop ac-mode-pop" role="listbox" aria-label="Answer mode">
          <div className="ac-pop-label">Answer mode</div>
          <div className="ac-mode-grid">
            {shown.map((m) => {
              const MIcon = m.icon
              const on = (mode || '') === m.id
              return (
                <button
                  key={m.id || 'auto'}
                  role="option"
                  aria-selected={on}
                  className={`ac-opt ${on ? 'on' : ''}`}
                  onClick={() => {
                    setMode(m.id)
                    setOpen(false)
                  }}
                >
                  <span className={`ac-opt-ico ${on ? 'grad' : ''}`}>
                    <MIcon size={15} />
                  </span>
                  <span className="ac-opt-text">
                    <b>{m.label}</b>
                    <small>{m.hint}</small>
                  </span>
                  {on && <Check size={15} className="ac-opt-check" />}
                </button>
              )
            })}
          </div>
          <button className="ac-pop-more" onClick={() => setMore((v) => !v)} aria-expanded={more}>
            {more ? <ChevronUp size={14} /> : <ChevronDown size={14} />} {more ? 'Fewer modes' : 'More modes'}
          </button>
        </div>
      )}
    </div>
  )
}

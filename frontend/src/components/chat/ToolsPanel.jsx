import { Check, Database, Lock, SlidersHorizontal, Volume2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { TOOLS } from '../../lib/chatModes'
import { useDismiss } from './ChatModal'

/**
 * Tools popup. A tool is offered only when GET /api/chat/capabilities reports its backend integration available;
 * otherwise it is shown locked with the setup step. Clicking a tool calls onTool(tool, action) — which turns on its
 * answer mode, opens the file picker or opens a panel (voice, recorder, slides, quiz, flashcards).
 */
export function ToolsPanel({
  caps,
  mode,
  onTool,
  useKnowledge,
  setUseKnowledge,
  speakReplies,
  setSpeakReplies,
  ttsSupported,
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useDismiss(open, setOpen, ref)
  const status = (t) =>
    caps?.tools?.[t.cap] || {
      available: false,
      detail: caps?.error ? 'Unavailable: the server could not be reached.' : 'Checking…',
      setup: '',
    }
  const activeCount = TOOLS.filter((t) => t.mode && t.mode === mode).length // tools the user switched on
  const fire = (t, action) => {
    setOpen(false)
    onTool(t, action)
  }
  return (
    <div className="ac-menu-wrap" ref={ref}>
      <button
        className={`ac-tool-btn ${open ? 'on' : ''}`}
        aria-label="Tools"
        data-tip="Tools"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <SlidersHorizontal size={17} />
        <span className="ac-tool-label">Tools</span>
        {activeCount > 0 && <em className="ac-badge">{activeCount}</em>}
      </button>
      {open && (
        <div className="ac-pop ac-tools-pop" role="dialog" aria-label="Tools">
          <div className="ac-pop-label">Tools</div>
          <div className="ac-tools-grid">
            {TOOLS.map((t) => {
              const s = status(t)
              const Icon = t.icon
              const on = Boolean(t.mode) && t.mode === mode
              return (
                <div key={t.id} className={`ac-toolrow ${on ? 'on' : ''} ${s.available ? '' : 'locked'}`}>
                  <button
                    className="ac-toolrow-main"
                    disabled={!caps || !s.available}
                    aria-pressed={t.mode ? on : undefined}
                    onClick={() => fire(t, t.open || (t.pick ? 'pick' : 'mode'))}
                  >
                    <span className="ac-opt-ico" aria-hidden="true">
                      <Icon size={16} />
                    </span>
                    <span className="ac-opt-text">
                      <b>{t.label}</b>
                      <small>{s.available ? t.hint : s.setup || s.detail}</small>
                    </span>
                    {s.available ? (
                      on && <Check size={15} className="ac-opt-check" aria-label="On" />
                    ) : (
                      <span className="ac-lock" title={s.setup}>
                        <Lock size={12} /> Setup
                      </span>
                    )}
                  </button>
                  {s.available && t.extra && (
                    <div className="ac-toolrow-extra">
                      {t.extra.map(([id, label]) => (
                        <button key={id} className="ac-chip" onClick={() => fire(t, id)}>
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
          <div className="ac-pop-label">Sources and voice</div>
          <button
            className={`ac-switch-row ${useKnowledge ? 'on' : ''}`}
            role="switch"
            aria-checked={useKnowledge}
            onClick={() => setUseKnowledge(!useKnowledge)}
          >
            <Database size={16} aria-hidden="true" />
            <span>
              <b>Use my knowledge base</b>
              <small>Answers can cite documents you uploaded</small>
            </span>
            <i className="ac-switch" aria-hidden="true" />
          </button>
          {ttsSupported && (
            <button
              className={`ac-switch-row ${speakReplies ? 'on' : ''}`}
              role="switch"
              aria-checked={speakReplies}
              onClick={() => setSpeakReplies(!speakReplies)}
            >
              <Volume2 size={16} aria-hidden="true" />
              <span>
                <b>Read answers aloud</b>
                <small>Speaks each new answer automatically</small>
              </span>
              <i className="ac-switch" aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </div>
  )
}

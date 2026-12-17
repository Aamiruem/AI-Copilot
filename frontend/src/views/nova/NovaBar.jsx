import { Download, PanelLeft } from 'lucide-react'
import { useRef, useState } from 'react'
import { useDismiss } from '../../components/chat/ChatModal'
import { download } from '../../lib/api'
import { safeName } from '../../lib/chatHistory'
import { toast } from '../../lib/toast'
import { SPECIALISTS } from './shared'

const FORMATS = [
  ['md', 'Markdown (.md)'],
  ['txt', 'Plain text (.txt)'],
  ['json', 'Data (.json)'],
  ['pdf', 'Print or save as PDF'],
]

/** Who answers, and the export menu of the open conversation. */
export function NovaBar({ specialist, onSpecialist, conversationId, title, onHistory }) {
  const [open, setOpen] = useState(false)
  const menu = useRef(null)
  useDismiss(open, setOpen, menu)

  async function exportAs(format) {
    setOpen(false)
    if (format === 'pdf') {
      document.body.classList.add('print-nova')
      window.addEventListener('afterprint', () => document.body.classList.remove('print-nova'), { once: true })
      window.print()
      return
    }
    try {
      await download(
        `/api/conversations/${conversationId}/export?format=${format}`,
        `${safeName(title || 'nova-conversation')}.${format}`,
      )
    } catch (e) {
      toast.err(e)
    }
  }

  return (
    <div className="nv-bar-top">
      <button type="button" className="nv-btn nv-only-small" aria-label="Show conversations" onClick={onHistory}>
        <PanelLeft size={16} />
      </button>
      <div className="nv-specialists" role="radiogroup" aria-label="Specialist">
        {SPECIALISTS.map((s) => (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={specialist.id === s.id}
            title={s.hint}
            style={{ '--h': s.hue }}
            onClick={() => onSpecialist(s.id)}
          >
            <i aria-hidden="true">
              <s.icon size={14} />
            </i>
            {s.label}
          </button>
        ))}
      </div>
      {conversationId && (
        <div className="nv-export" ref={menu}>
          <button
            type="button"
            className="nv-btn"
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <Download size={15} aria-hidden="true" /> Export
          </button>
          {open && (
            <div role="menu">
              {FORMATS.map(([id, label]) => (
                <button key={id} type="button" role="menuitem" onClick={() => void exportAs(id)}>
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

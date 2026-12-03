import { X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

const stack = [] // open modals, topmost last: only the top one handles Escape / Tab
/** True while any chat modal is open (page shortcuts stand down). */
export const modalOpen = () => stack.length > 0
const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'

/**
 * Accessible modal for the AI Chat page: focus moves in and is kept inside (Tab wraps), Escape and the backdrop
 * close it, focus returns to the opener. `size`: sm | md | lg. On phones it becomes a bottom sheet (CSS).
 */
export function ChatModal({
  title,
  icon: Icon,
  onClose,
  children,
  size = 'md',
  role = 'dialog',
  footer,
  className = '',
}) {
  const card = useRef(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const openerRef = useRef(typeof document !== 'undefined' ? document.activeElement : null) // read during first render
  useEffect(() => {
    const el = card.current
    const opener = openerRef.current
    // React's autoFocus has already run (layout phase); otherwise focus the dialog itself
    if (!el?.contains(document.activeElement)) el?.focus()
    const me = {}
    stack.push(me)
    const onKey = (e) => {
      if (stack[stack.length - 1] !== me) return
      if (e.key === 'Escape') {
        e.stopPropagation()
        closeRef.current()
      } else if (e.key === 'Tab' && el) {
        const items = [...el.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null)
        if (!items.length) return
        const first = items[0]
        const last = items[items.length - 1]
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      stack.splice(stack.indexOf(me), 1)
      if (opener && typeof opener.focus === 'function') opener.focus()
    }
  }, [])
  return (
    <div className="ac-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={card}
        className={`ac-modal ac-modal-${size} ${className}`}
        role={role}
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        <header className="ac-modal-head">
          <h2>
            {Icon && (
              <span className="ac-modal-ico" aria-hidden="true">
                <Icon size={17} />
              </span>
            )}
            {title}
          </h2>
          <button className="ac-icon-btn" aria-label="Close" data-tip="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </header>
        <div className="ac-modal-body">{children}</div>
        {footer && <footer className="ac-modal-foot">{footer}</footer>}
      </div>
    </div>
  )
}

/**
 * Promise-based confirmation for destructive actions.
 *   const [dialog, confirm] = useConfirm()
 *   if (await confirm({ title, body, confirmLabel, danger: true })) …
 * Render {dialog} once.
 */
export function useConfirm() {
  const [req, setReq] = useState(null)
  const confirm = useCallback((opts) => new Promise((resolve) => setReq({ ...opts, resolve })), [])
  const done = (value) => {
    req?.resolve(value)
    setReq(null)
  }
  const dialog = req ? (
    <ChatModal
      title={req.title}
      icon={req.icon}
      size="sm"
      role="alertdialog"
      onClose={() => done(false)}
      footer={
        <>
          <button className="ac-btn ghost" onClick={() => done(false)}>
            {req.cancelLabel || 'Cancel'}
          </button>
          <button className={`ac-btn ${req.danger ? 'danger' : 'primary'}`} autoFocus onClick={() => done(true)}>
            {req.confirmLabel || 'Confirm'}
          </button>
        </>
      }
    >
      <p className="ac-confirm-text">{req.body}</p>
    </ChatModal>
  ) : null
  return [dialog, confirm]
}

/** Closes a popover on outside pointer-down or Escape. */
export function useDismiss(open, setOpen, ref) {
  useEffect(() => {
    if (!open) return undefined
    const close = (e) => {
      if (e.type === 'keydown' ? e.key === 'Escape' : !ref.current?.contains(e.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open, setOpen, ref])
}

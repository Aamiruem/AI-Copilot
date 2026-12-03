// Small building blocks shared by the control-center pages (prefix mac-).
import { AlertTriangle, Loader2, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { STATUS, iconFor, pad2 } from '../../lib/fleet'
import { toast } from '../../lib/toast'

export function StatusBadge({ status, small }) {
  const s = STATUS[status] || STATUS.idle
  return (
    <span className={`mac-status t-${s.tone} ${small ? 'sm' : ''}`} title={s.hint}>
      <i aria-hidden="true" className={status === 'working' ? 'pulse' : ''} />
      {s.label}
    </span>
  )
}

export function Tone({ tone, children, title }) {
  return (
    <span className={`mac-pill t-${tone}`} title={title}>
      {children}
    </span>
  )
}

export function AgentAvatar({ agent, size = 40 }) {
  const Icon = iconFor(agent?.icon)
  return (
    <span className={`mac-avatar g-${agent?.group || 'x'}`} style={{ width: size, height: size }} aria-hidden="true">
      <Icon size={Math.round(size * 0.5)} />
    </span>
  )
}

export const agentLabel = (a) => (a ? `${pad2(a.number)} · ${a.name}` : '')

export function Empty({ icon: Icon, title, children }) {
  return (
    <div className="mac-empty">
      {Icon && <Icon size={28} aria-hidden="true" />}
      <b>{title}</b>
      {children && <p>{children}</p>}
    </div>
  )
}

export function ErrorNote({ error, onRetry }) {
  if (!error) return null
  return (
    <div className="mac-error" role="alert">
      <AlertTriangle size={16} aria-hidden="true" />
      <span>{error.message || String(error)}</span>
      {onRetry && (
        <button className="mac-btn sm" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  )
}

export function Skeleton({ rows = 3, height = 72 }) {
  return (
    <div className="mac-skel-wrap" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="mac-skel" style={{ height }} />
      ))}
    </div>
  )
}

export function Section({ title, icon: Icon, actions, children, id, className = '' }) {
  return (
    <section className={`mac-section ${className}`} id={id} aria-label={typeof title === 'string' ? title : undefined}>
      {(title || actions) && (
        <header>
          <h3>
            {Icon && <Icon size={16} aria-hidden="true" />}
            {title}
          </h3>
          {actions && <div className="mac-section-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  )
}

/** A button that runs an async action, shows progress, and reports the real result. */
export function ActionButton({ onAction, children, ok, className = '', disabled, title, icon: Icon, ...rest }) {
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    try {
      const out = await onAction()
      if (ok) toast.ok(typeof ok === 'function' ? ok(out) : ok)
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <button
      className={`mac-btn ${className}`}
      onClick={run}
      disabled={disabled || busy}
      title={title}
      aria-busy={busy}
      {...rest}
    >
      {busy ? <Loader2 size={15} className="spin" aria-hidden="true" /> : Icon && <Icon size={15} aria-hidden="true" />}
      {children}
    </button>
  )
}

const stack = []
export function Modal({ title, onClose, children, footer, wide }) {
  const ref = useRef(null)
  useEffect(() => {
    const opener = document.activeElement
    stack.push(ref)
    const el = ref.current
    el?.querySelector('input, select, textarea, button:not(.mac-modal-x)')?.focus()
    const onKey = (e) => {
      if (stack[stack.length - 1] !== ref) return
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
      if (e.key === 'Tab' && el) {
        const items = [...el.querySelectorAll('button, [href], input, select, textarea, [tabindex="0"]')].filter(
          (n) => !n.disabled,
        )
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
      stack.splice(stack.indexOf(ref), 1)
      if (opener && opener.focus) opener.focus()
    }
  }, [onClose])
  return (
    <div className="mac-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`mac-modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header>
          <h3>{title}</h3>
          <button className="mac-icon-btn mac-modal-x" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </header>
        <div className="mac-modal-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  )
}

/** [dialog, confirm({title, body, confirm, danger}) => Promise<boolean>] */
export function useConfirm() {
  const [ask, setAsk] = useState(null)
  const confirm = useCallback((opts) => new Promise((resolve) => setAsk({ ...opts, resolve })), [])
  const close = (v) => {
    ask?.resolve(v)
    setAsk(null)
  }
  const dialog = ask && (
    <Modal
      title={ask.title}
      onClose={() => close(false)}
      footer={
        <>
          <button className="mac-btn" onClick={() => close(false)}>
            Cancel
          </button>
          <button className={`mac-btn ${ask.danger ? 'danger' : 'primary'}`} onClick={() => close(true)}>
            {ask.confirm || 'Confirm'}
          </button>
        </>
      }
    >
      <p className="mac-muted">{ask.body}</p>
    </Modal>
  )
  return [dialog, confirm]
}

/** Percent bar with its value always written out (never colour alone). */
export function Meter({ value, label, tone = 'accent', suffix = '%' }) {
  const v = Math.max(0, Math.min(100, Number(value) || 0))
  return (
    <div className="mac-meter">
      <div className="mac-meter-top">
        <span>{label}</span>
        <b>
          {value == null ? '—' : Math.round(value)}
          {value == null ? '' : suffix}
        </b>
      </div>
      <div
        className={`mac-meter-bar t-${v >= 90 ? 'red' : v >= 75 ? 'orange' : tone}`}
        role="meter"
        aria-valuenow={v}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
      >
        <i style={{ width: `${v}%` }} />
      </div>
    </div>
  )
}

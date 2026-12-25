// Small building blocks for the home page and its ask box (prefix jh-).
import { X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'

/** Load from the API; returns [data, reload, error]. Optional poll interval in seconds. */
export function useLoad(path, { every = 0, enabled = true } = {}) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const reload = useCallback(async () => {
    if (!path || !enabled) return
    try {
      setData(await api(path))
      setError(null)
    } catch (e) {
      setError(e)
    }
  }, [path, enabled])
  useEffect(() => {
    void reload()
    if (!every) return undefined
    const id = setInterval(() => document.visibilityState === 'visible' && void reload(), every * 1000)
    return () => clearInterval(id)
  }, [reload, every])
  return [data, reload, error]
}

const stack = []
/** Accessible modal: focus trap, Escape, backdrop click, focus returns to the opener. */
export function Modal({ title, icon: Icon, onClose, children, footer, size = 'md' }) {
  const ref = useRef(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const opener = document.activeElement
    const me = {}
    stack.push(me)
    const el = ref.current
    const first = el?.querySelector('[autofocus], input, select, textarea, button:not(.jh-modal-x)')
    ;(first || el)?.focus()
    const onKey = (e) => {
      if (stack[stack.length - 1] !== me) return
      if (e.key === 'Escape') {
        e.stopPropagation()
        closeRef.current()
      } else if (e.key === 'Tab' && el) {
        const items = [...el.querySelectorAll('button, [href], input, select, textarea, [tabindex="0"]')].filter(
          (n) => !n.disabled && n.offsetParent !== null,
        )
        if (!items.length) return
        if (e.shiftKey && document.activeElement === items[0]) {
          e.preventDefault()
          items[items.length - 1].focus()
        } else if (!e.shiftKey && document.activeElement === items[items.length - 1]) {
          e.preventDefault()
          items[0].focus()
        }
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      stack.splice(stack.indexOf(me), 1)
      opener?.focus?.()
    }
  }, [])
  return (
    <div className="jh-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`jh-modal ${size}`} role="dialog" aria-modal="true" aria-label={title} ref={ref} tabIndex={-1}>
        <header>
          <h2>
            {Icon && <Icon size={18} aria-hidden="true" />}
            {title}
          </h2>
          <button className="jh-icon-btn jh-modal-x" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </header>
        <div className="jh-modal-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  )
}

export const bytes = (n) =>
  n == null
    ? '—'
    : n < 1024
      ? `${n} B`
      : n < 1024 ** 2
        ? `${(n / 1024).toFixed(1)} KB`
        : n < 1024 ** 3
          ? `${(n / 1024 ** 2).toFixed(1)} MB`
          : `${(n / 1024 ** 3).toFixed(2)} GB`

export function ago(iso) {
  if (!iso) return 'never'
  const t = typeof iso === 'number' ? iso : new Date(iso).getTime()
  const s = Math.round((Date.now() - t) / 1000)
  if (s < 0) {
    const f = -s
    return f < 3600
      ? `in ${Math.ceil(f / 60)} min`
      : f < 86400
        ? `in ${Math.round(f / 3600)} h`
        : `in ${Math.round(f / 86400)} d`
  }
  if (s < 45) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86400)} d ago`
}

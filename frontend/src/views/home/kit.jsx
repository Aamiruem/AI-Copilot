// Small building blocks for the JARVIS home page (prefix jh-).
import { AlertTriangle, Loader2, X } from 'lucide-react'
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

export function Card({ id, title, icon: Icon, actions, children, className = '', sub }) {
  return (
    <section id={id} className={`jh-card ${className}`} aria-labelledby={id ? `${id}-h` : undefined}>
      {(title || actions) && (
        <header className="jh-card-head">
          <div>
            <h2 id={id ? `${id}-h` : undefined}>
              {Icon && <Icon size={17} aria-hidden="true" />}
              {title}
            </h2>
            {sub && <p className="jh-muted">{sub}</p>}
          </div>
          {actions && <div className="jh-card-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  )
}

export function Empty({ icon: Icon, title, children, action }) {
  return (
    <div className="jh-empty">
      {Icon && <Icon size={22} aria-hidden="true" />}
      <b>{title}</b>
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}

export function ErrorNote({ error, onRetry }) {
  if (!error) return null
  return (
    <div className="jh-error" role="alert">
      <AlertTriangle size={15} aria-hidden="true" />
      <span>{error.message || String(error)}</span>
      {onRetry && (
        <button className="jh-btn sm" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  )
}

export function Skeleton({ rows = 3, height = 18 }) {
  return (
    <div className="jh-skel-wrap" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <i key={i} className="jh-skel" style={{ height, width: `${92 - i * 11}%` }} />
      ))}
    </div>
  )
}

export function Spinner({ size = 15 }) {
  return <Loader2 size={size} className="jh-spin" aria-hidden="true" />
}

/** A status pill: always a word, never colour alone. tone: ok | warn | bad | info | off */
export function Pill({ tone = 'off', children, title }) {
  return (
    <span className={`jh-pill ${tone}`} title={title}>
      <i aria-hidden="true" />
      {children}
    </span>
  )
}

/** Percent bar with the number written out; amber from 75 %, red from 90 %. */
export function Meter({ label, value, detail, unavailable }) {
  const v = Math.max(0, Math.min(100, Number(value) || 0))
  return (
    <div className="jh-meter">
      <div className="jh-meter-top">
        <span>{label}</span>
        <b>{unavailable ? '—' : `${Math.round(v)}%`}</b>
      </div>
      <div
        className={`jh-meter-bar ${unavailable ? 'off' : v >= 90 ? 'bad' : v >= 75 ? 'warn' : ''}`}
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={unavailable ? undefined : v}
        aria-valuetext={unavailable ? 'Not available' : `${Math.round(v)} percent`}
      >
        <i style={{ width: unavailable ? 0 : `${v}%` }} />
      </div>
      {detail && <small className="jh-muted">{detail}</small>}
    </div>
  )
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
export const modalOpen = () => stack.length > 0

/** [dialog, confirm({ title, body, confirm, danger }) => Promise<boolean>] */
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
      icon={ask.icon}
      size="sm"
      onClose={() => close(false)}
      footer={
        <>
          <button className="jh-btn" onClick={() => close(false)}>
            Cancel
          </button>
          <button className={`jh-btn ${ask.danger ? 'danger' : 'primary'}`} onClick={() => close(true)}>
            {ask.confirm || 'Confirm'}
          </button>
        </>
      }
    >
      <div className="jh-confirm">{ask.body}</div>
    </Modal>
  )
  return [dialog, confirm]
}

/** Close a popover on an outside click or Escape. */
export function useDismiss(open, close, ref) {
  useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => !ref.current?.contains(e.target) && close()
    const onKey = (e) => e.key === 'Escape' && close()
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, close, ref])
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

/** Run an action from the static config: { view, page, section, chatMode, upload, files, missing, tab }. */
export function useOpener({ go, onChatMode, onUpload, onFiles, onMissing }) {
  return useCallback(
    (open, label = '') => {
      if (!open) return
      if (open.section) {
        document.getElementById(open.section)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        return
      }
      if (open.chatMode !== undefined) return onChatMode(open.chatMode)
      if (open.upload) return onUpload(open.upload)
      if (open.files) return onFiles()
      if (open.missing) return onMissing(label, open.missing)
      if (open.page) sessionStorage.setItem('mac.page', open.page)
      if (open.agent) {
        sessionStorage.setItem('mac.page', 'agent')
        sessionStorage.setItem('mac.agent', open.agent)
      }
      if (open.tab) sessionStorage.setItem('jarvis.tab', open.tab)
      go(open.view)
    },
    [go, onChatMode, onUpload, onFiles, onMissing],
  )
}

/** Live state of a capability from /api/chat/capabilities: 'model' or a tools key. null while loading. */
export function capState(caps, key) {
  if (!key || !caps) return null
  if (key === 'model') {
    const m = caps.model || {}
    return {
      ok: !!m.available,
      detail: m.available ? `Model ready (${m.provider})` : 'Demo mode',
      setup: m.available ? '' : m.note || 'Connect a language model in Settings to get real answers.',
    }
  }
  const t = caps.tools?.[key]
  return t ? { ok: !!t.available, detail: t.detail, setup: t.setup } : null
}

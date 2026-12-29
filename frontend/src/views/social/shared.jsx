// Shared bits for the social media studio pages.
import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../../lib/api'

export const STATUS = {
  draft: { label: 'Draft', tone: '' },
  pending_approval: { label: 'Needs approval', tone: 'amber' },
  approved: { label: 'Approved', tone: 'blue' },
  scheduled: { label: 'Scheduled', tone: 'cyan' },
  publishing: { label: 'Publishing…', tone: 'violet' },
  pending: { label: 'Processing', tone: 'violet' },
  success: { label: 'Published', tone: 'green' },
  verification_required: { label: 'Check it went live', tone: 'amber' },
  failed: { label: 'Failed', tone: 'red' },
  rejected: { label: 'Rejected', tone: '' },
  cancelled: { label: 'Cancelled', tone: '' },
}

// Brand colours used only for the small platform marks (identity, not data encoding)
export const PLATFORM_COLOR = {
  linkedin: '#0A66C2',
  x: '#111827',
  facebook: '#1877F2',
  instagram: '#E1306C',
  threads: '#3F3F46',
  pinterest: '#E60023',
  bluesky: '#1185FE',
  youtube: '#DC2626',
  telegram: '#229ED9',
  sandbox: '#7C3AED',
}
const SHORT = {
  linkedin: 'in',
  x: 'X',
  facebook: 'f',
  instagram: 'IG',
  threads: '@',
  pinterest: 'P',
  bluesky: 'B',
  youtube: 'YT',
  telegram: 'TG',
  sandbox: 'SB',
}

export function PlatformMark({ id, size = 26 }) {
  return (
    <span
      className="pf-mark"
      style={{ background: PLATFORM_COLOR[id] || '#64748b', width: size, height: size, fontSize: size * 0.42 }}
      aria-hidden="true"
    >
      {SHORT[id] || id.slice(0, 2)}
    </span>
  )
}

export function PlatformName({ id, name, size }) {
  return (
    <span className="pf-name">
      <PlatformMark id={id} size={size} />
      {name}
    </span>
  )
}

export function StatusChip({ status }) {
  const s = STATUS[status] || { label: status, tone: '' }
  return <span className={`chip tiny ${s.tone}`}>{s.label}</span>
}

let refCache = null
/** Platforms, graphic sizes, templates and categories (fetched once). */
export function useSocialRef() {
  const [ref, setRef] = useState(refCache)
  useEffect(() => {
    if (refCache) return
    api('/api/social/platforms')
      .then((r) => {
        refCache = r
        setRef(r)
      })
      .catch(() => {})
  }, [])
  return ref
}

export function platformById(ref, id) {
  return ref?.platforms.find((p) => p.id === id)
}

export function fmtDate(iso, withTime = true) {
  if (!iso) return '—'
  const d = new Date(iso)
  return d.toLocaleString(undefined, {
    dateStyle: 'medium',
    ...(withTime ? { timeStyle: 'short' } : {}),
  })
}

/** <input type="datetime-local"> value for a Date, in the viewer's local time. */
export function toLocalInput(date) {
  const d = new Date(date)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export const METRIC_LABEL = {
  impressions: 'Impressions',
  views: 'Views',
  reach: 'Reach',
  likes: 'Likes',
  comments: 'Comments',
  shares: 'Shares',
  reposts: 'Reposts',
  saves: 'Saves',
  quotes: 'Quotes',
  clicks: 'Clicks',
  link_clicks: 'Link clicks',
}

export function Metrics({ metrics, at }) {
  const entries = Object.entries(metrics || {}).filter(([, v]) => v != null)
  if (!entries.length) return <p className="muted small">No metrics reported yet.</p>
  return (
    <div className="metric-row">
      {entries.map(([k, v]) => (
        <span key={k} className="metric">
          <b>{Number(v).toLocaleString()}</b>
          <small>{METRIC_LABEL[k] || k}</small>
        </span>
      ))}
      {at && <small className="muted">as reported {fmtDate(at)}</small>}
    </div>
  )
}

const openModals = [] // Escape closes only the window on top, not the one behind it

export function Modal({ title, onClose, children, footer, wide }) {
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const me = {}
    openModals.push(me)
    const onKey = (e) => e.key === 'Escape' && openModals.at(-1) === me && close.current()
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      openModals.splice(openModals.indexOf(me), 1)
    }
  }, [])
  return createPortal(
    <div className="modal-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

/** Comma/newline separated text <-> list. */
export const toList = (text) =>
  String(text || '')
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean)

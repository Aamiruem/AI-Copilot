// Shared bits for the CRM pages (view `crm`, CSS prefix crm-).
export function Chip({ tone = '', children, title }) {
  return (
    <span className={`chip tiny ${tone}`} title={title}>
      {children}
    </span>
  )
}

export const STAGE_TONE = {
  new: 'violet',
  contacted: 'violet',
  qualified: 'blue',
  requirements: 'blue',
  proposal: 'cyan',
  negotiation: 'amber',
  won: 'green',
  lost: 'red',
}
export const TEMP_TONE = { hot: 'red', warm: 'amber', cold: 'blue' }
export const PRIORITY_TONE = { critical: 'red', high: 'amber', medium: 'blue', low: '' }
export const SLA_LABEL = {
  on_track: 'On track',
  at_risk: 'At risk',
  breached: 'SLA breached',
  met: 'SLA met',
  none: 'No SLA',
}
export const SLA_TONE = { on_track: 'green', at_risk: 'amber', breached: 'red', met: 'green', none: '' }
export const MSG_STATUS = {
  received: 'Received',
  draft: 'Draft (not sent)',
  sending: 'Sending…',
  sent: 'Sent',
  delivered: 'Delivered',
  read: 'Read',
  failed: 'Failed',
  sandbox: 'Sandbox (not sent)',
  queued: 'Queued by an automation',
  discarded: 'Discarded',
  note: 'Internal note',
}

export function money(v, currency = 'INR') {
  if (v === null || v === undefined) return '—'
  if (currency === 'INR') {
    if (v >= 1e7) return `₹${+(v / 1e7).toFixed(2)} Cr`
    if (v >= 1e5) return `₹${+(v / 1e5).toFixed(2)} L`
    return `₹${Math.round(v).toLocaleString('en-IN')}`
  }
  return `${currency} ${Math.round(v).toLocaleString()}`
}

export function when(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  return d.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export function slaLeft(minutes) {
  if (minutes === null || minutes === undefined) return ''
  const m = Math.abs(minutes)
  const text = m >= 1440 ? `${Math.round(m / 1440)}d` : m >= 60 ? `${Math.round(m / 60)}h` : `${m}m`
  return minutes < 0 ? `${text} over` : `${text} left`
}

/** A metric that may be null (not enough data): shown as an em dash with an explanation, never estimated. */
export function Metric({ label, value, hint }) {
  const empty = value === null || value === undefined
  return (
    <div className="crm-metric" title={empty ? 'Not enough data yet' : hint}>
      <span className="crm-metric-value">{empty ? '—' : value}</span>
      <span className="crm-metric-label">{label}</span>
    </div>
  )
}

/** Labels for anything the server returns as snake_case. */
export const label = (s) => (s ? s.replace(/_/g, ' ') : '')

/** Local date-time input value (yyyy-mm-ddThh:mm) for a Date. */
export function localInput(d) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function Empty({ children }) {
  return <p className="crm-empty">{children}</p>
}

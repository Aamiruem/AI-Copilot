// Shared bits for the customer-support pages.
export const PRIORITY_TONE = { critical: 'red', high: 'amber', medium: 'blue', low: '' }
export const STATUS_LABEL = {
  new: 'New',
  investigating: 'Investigating',
  contacting: 'Contacting customer',
  awaiting_customer: 'Awaiting customer',
  resolved: 'Resolved',
  escalated: 'With a human',
  closed: 'Closed',
  reopened: 'Reopened',
  dismissed: 'Dismissed',
}
export const STATUS_TONE = {
  new: 'violet',
  investigating: 'cyan',
  contacting: 'cyan',
  awaiting_customer: 'amber',
  resolved: 'green',
  escalated: 'amber',
  closed: '',
  reopened: 'violet',
  dismissed: '',
}
export const CALL_LABEL = {
  waiting: 'Waiting',
  scheduled: 'Scheduled',
  initiating: 'Initiating',
  ringing: 'Ringing',
  connected: 'Connected',
  in_conversation: 'In conversation',
  on_hold: 'On hold',
  transferred: 'Transferred',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
}
export const CALL_TONE = {
  waiting: 'blue',
  scheduled: 'blue',
  initiating: 'cyan',
  ringing: 'cyan',
  connected: 'green',
  in_conversation: 'green',
  on_hold: 'amber',
  transferred: 'violet',
  completed: '',
  failed: 'red',
  cancelled: '',
}

export function Chip({ tone = '', children, title }) {
  return (
    <span className={`chip tiny ${tone}`} title={title}>
      {children}
    </span>
  )
}

export function duration(seconds) {
  if (seconds == null) return '—'
  const m = Math.floor(seconds / 60)
  return `${m}:${String(seconds % 60).padStart(2, '0')}`
}

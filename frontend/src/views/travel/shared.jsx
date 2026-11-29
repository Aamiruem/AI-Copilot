// Shared bits for the travel & bookings pages.
import {
  BusFront,
  CarTaxiFront,
  Hotel,
  Package,
  Plane,
  ShoppingBag,
  TrainFront,
  TramFront,
  UtensilsCrossed,
} from 'lucide-react'

export { Modal, fmtDate } from '../social/shared'

export const CATEGORY = {
  flight: { label: 'Flights', icon: Plane },
  hotel: { label: 'Hotels', icon: Hotel },
  rail: { label: 'Trains', icon: TrainFront },
  cab: { label: 'Cabs', icon: CarTaxiFront },
  transit: { label: 'Metro & bus', icon: TramFront },
  food: { label: 'Food', icon: UtensilsCrossed },
  restaurant: { label: 'Restaurants', icon: UtensilsCrossed },
  shopping: { label: 'Shopping', icon: ShoppingBag },
  other: { label: 'Other', icon: Package },
}
export const BusIcon = BusFront

export const STATUS_TONE = {
  confirmed: 'green',
  pending: 'violet',
  processing: 'violet',
  failed: 'red',
  cancelled: '',
  refund_pending: 'amber',
  refunded: 'cyan',
  verification_required: 'amber',
  awaiting_approval: 'amber',
  draft: '',
}
export const STATUS_LABEL = {
  confirmed: 'CONFIRMED',
  pending: 'PENDING',
  failed: 'FAILED',
  cancelled: 'CANCELLED',
  refund_pending: 'REFUND PENDING',
  refunded: 'REFUNDED',
  verification_required: 'VERIFICATION REQUIRED',
  draft: 'Draft',
  awaiting_approval: 'Awaiting your approval',
  processing: 'Processing…',
}

export function BookingStatus({ status }) {
  return <span className={`chip tiny ${STATUS_TONE[status] || ''}`}>{STATUS_LABEL[status] || status}</span>
}

export function money(amount, currency = 'INR') {
  if (amount == null || Number.isNaN(Number(amount))) return '—'
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount)
  } catch {
    return `${currency} ${Number(amount).toFixed(2)}`
  }
}

export function minutes(m) {
  if (!m && m !== 0) return '—'
  const h = Math.floor(m / 60)
  return h ? `${h} h ${m % 60} min` : `${m} min`
}

export function CategoryIcon({ id, size = 16 }) {
  const Icon = CATEGORY[id]?.icon || Package
  return <Icon size={size} aria-hidden="true" />
}

/** Cheapest / best value / premium (and fastest) badges for an option id. */
export function RankBadges({ ranking, id }) {
  if (!ranking) return null
  const tags = [
    ['cheapest', 'Cheapest', 'green'],
    ['best_value', 'Best value', 'cyan'],
    ['premium', 'Premium', 'violet'],
    ['fastest', 'Fastest', 'blue'],
  ].filter(([k]) => ranking[k]?.id === id)
  return tags.map(([k, label, tone]) => (
    <span key={k} className={`chip tiny ${tone}`} title={ranking[k].reason}>
      {label}
    </span>
  ))
}

export function OfficialLinks({ links }) {
  if (!links?.length) return null
  return (
    <div className="official-links">
      {links.map((l) => (
        <a key={l.url} className="btn sm ghost" href={l.url} target="_blank" rel="noreferrer" title={l.note}>
          Open {l.name} ↗
        </a>
      ))}
    </div>
  )
}

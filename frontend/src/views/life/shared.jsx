// Shared pieces for My Life: data loading, money, progress ring, a single-series bar chart with hover + table view.
import { useCallback, useEffect, useId, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'

export const AREAS = ['personal', 'work', 'career', 'learning', 'health', 'finance', 'home']
export const TASK_CATEGORIES = ['personal', 'work', 'learning', 'career', 'health', 'finance', 'home', 'errand']
export const EXPENSE_CATEGORIES = [
  'food',
  'groceries',
  'transport',
  'fuel',
  'rent',
  'bills',
  'shopping',
  'health',
  'education',
  'entertainment',
  'travel',
  'subscriptions',
  'family',
  'gifts',
  'emi',
  'other',
]
export const INCOME_CATEGORIES = ['salary', 'freelance', 'business', 'interest', 'refund', 'gift', 'other']
export const JOB_STATUSES = ['wishlist', 'applied', 'interview', 'offer', 'rejected', 'withdrawn']

/** GET `path` and reload whenever `version` changes (after a voice command or an edit). */
export function useLife(path, version) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(
    () =>
      api(path)
        .then((d) => {
          setData(d)
          setError('')
        })
        .catch((e) => setError(e.message)),
    [path],
  )
  useEffect(() => {
    void load()
  }, [load, version])
  return { data, error, reload: load }
}

/** Create / update / delete a record, toast on failure, then call `done`. Returns the result or null. */
export async function save(kind, body, { id, method, done, ok } = {}) {
  try {
    const r = await api(id ? `/api/life/${kind}/${id}` : `/api/life/${kind}`, {
      method: method || (id ? 'PATCH' : 'POST'),
      json: method === 'DELETE' ? undefined : body,
    })
    if (ok) toast.ok(ok)
    done?.()
    return r ?? true
  } catch (e) {
    toast.err(e.message)
    return null
  }
}

export function money(v, currency = 'INR') {
  const n = Number(v || 0)
  const s = Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: Math.abs(n % 1) > 0.004 ? 2 : 0 })
  const sign = n < 0 ? '−' : ''
  return currency === 'INR' ? `${sign}₹${s}` : `${sign}${currency} ${s}`
}

export const label = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ') : '')

export function shortDay(day) {
  if (!day) return ''
  const d = new Date(`${day}T12:00:00`)
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}

/** Progress ring for a stat tile: the number is the label; the ring only shows how far along it is. */
export function Ring({ pct, size = 64, stroke = 7, children, label: aria }) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const p = Math.max(0, Math.min(100, Number(pct) || 0))
  return (
    <div className="lf-ring" style={{ width: size, height: size }} role="img" aria-label={aria}>
      <svg width={size} height={size} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} className="lf-ring-track" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          className="lf-ring-val"
          strokeWidth={stroke}
          strokeDasharray={`${(c * p) / 100} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <span className="lf-ring-in">{children}</span>
    </div>
  )
}

export function Bar({ pct, state }) {
  return (
    <div className={`lf-bar ${state || ''}`} aria-hidden="true">
      <span style={{ width: `${Math.max(0, Math.min(100, pct || 0))}%` }} />
    </div>
  )
}

/**
 * One series of values over days (e.g. money spent per day). Bars rise from a shared baseline, hovering or
 * focusing a bar shows its exact value, and "Table" switches to the same numbers as a table.
 */
export function DayBars({ title, rows, valueKey, format = (v) => v, height = 120, empty = 'No data yet.' }) {
  const [table, setTable] = useState(false)
  const [hover, setHover] = useState(null)
  const id = useId()
  const max = Math.max(1, ...rows.map((r) => Number(r[valueKey]) || 0))
  const total = rows.reduce((s, r) => s + (Number(r[valueKey]) || 0), 0)
  return (
    <figure className="lf-chart" aria-labelledby={id}>
      <figcaption className="lf-chart-head">
        <strong id={id}>{title}</strong>
        <button className="btn sm ghost" onClick={() => setTable((t) => !t)} aria-pressed={table}>
          {table ? 'Chart' : 'Table'}
        </button>
      </figcaption>
      {!total ? (
        <p className="lf-empty">{empty}</p>
      ) : table ? (
        <table className="lf-table">
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">{title}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.day}>
                <td>{shortDay(r.day)}</td>
                <td>{format(r[valueKey])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="lf-bars" style={{ height }} onMouseLeave={() => setHover(null)}>
          {rows.map((r, i) => {
            const v = Number(r[valueKey]) || 0
            return (
              <button
                key={r.day}
                className={`lf-bars-col${hover === i ? ' on' : ''}`}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                aria-label={`${shortDay(r.day)}: ${format(v)}`}
              >
                <span className="lf-bars-fill" style={{ height: v ? `${Math.max(3, (v / max) * 100)}%` : 0 }} />
              </button>
            )
          })}
          {hover !== null && rows[hover] && (
            <div
              className="lf-tip"
              style={{ left: `${((hover + 0.5) / rows.length) * 100}%` }}
              role="status"
              aria-live="polite"
            >
              <b>{format(rows[hover][valueKey])}</b>
              <span>{shortDay(rows[hover].day)}</span>
            </div>
          )}
        </div>
      )}
      {!table && total > 0 && (
        <div className="lf-axis" aria-hidden="true">
          <span>{shortDay(rows[0]?.day)}</span>
          <span>{shortDay(rows[rows.length - 1]?.day)}</span>
        </div>
      )}
    </figure>
  )
}

export function Empty({ children }) {
  return <p className="lf-empty">{children}</p>
}

export function Section({ title, icon: Icon, action, children, className = '' }) {
  return (
    <section className={`lf-card ${className}`} aria-label={typeof title === 'string' ? title : undefined}>
      <header className="lf-card-head">
        <h3>
          {Icon && <Icon size={16} aria-hidden="true" />} {title}
        </h3>
        {action}
      </header>
      {children}
    </section>
  )
}

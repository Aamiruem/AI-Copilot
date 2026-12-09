// Content calendar: the slots your cadence plans (from setup) against what is really scheduled or published from
// Creator packages (GET /api/creator/calendar). Ready packages that are not scheduled yet are listed beside it.
import { CalendarClock, CalendarPlus, ExternalLink, OctagonX, Radar } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { StageChip } from './shared'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function Calendar({ refreshKey, onTab, go }) {
  const [c, setC] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    api('/api/creator/calendar?days=28')
      .then((r) => alive && setC(r))
      .catch((e) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [refreshKey])
  if (error) return <div className="alert">{error}</div>
  if (!c) return <p className="cs-dim">Loading calendar…</p>

  const today = c.days[0]?.date
  const fmt = (iso, opts) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, opts)
  return (
    <div className="cs-col">
      {c.paused && (
        <div className="cs-card cs-banner warn" role="status">
          <OctagonX size={16} aria-hidden="true" /> All publishing is stopped: scheduled posts below are held.{' '}
          <button className="cs-textbtn" onClick={() => onTab('publishing')}>
            Publishing settings
          </button>
        </div>
      )}
      <section className="cs-card cs-cal-head" aria-label="This week">
        <div>
          <p className="cs-eyebrow">Content calendar</p>
          <h2>
            {c.week.filled} of {c.week.planned} slots filled in the next 7 days
          </h2>
          <p className="cs-dim">
            {c.cadence} a week, on{' '}
            {c.slot_weekdays
              .map((d) => WEEKDAYS[d])
              .filter((d, i, a) => a.indexOf(d) === i)
              .join(', ')}
            . Change the cadence in setup.
          </p>
        </div>
        <div className="cs-row">
          {c.week.gap > 0 && (
            <button className="btn primary sm" onClick={() => onTab('opps')}>
              <Radar size={14} aria-hidden="true" /> Fill {c.week.gap} open slot{c.week.gap === 1 ? '' : 's'}
            </button>
          )}
          <button className="btn ghost sm" onClick={() => go?.('social-calendar')}>
            <CalendarClock size={14} aria-hidden="true" /> Social calendar
          </button>
        </div>
      </section>

      <section className="cs-card" aria-label="Next four weeks">
        <ol className="cs-cal">
          {c.days.map((d) => {
            const open = Math.max(0, d.planned - d.items.length)
            return (
              <li key={d.date} className={`cs-cal-day${d.date === today ? ' today' : ''}`}>
                <div className="cs-cal-date">
                  <b>{fmt(d.date, { weekday: 'short' })}</b>
                  <span>{fmt(d.date, { day: 'numeric', month: 'short' })}</span>
                </div>
                {d.items.map((it) => (
                  <a
                    key={it.post_id}
                    className={`cs-cal-item ${it.status}`}
                    href={it.url || undefined}
                    target={it.url ? '_blank' : undefined}
                    rel="noreferrer"
                    onClick={(e) => {
                      if (!it.url) {
                        e.preventDefault()
                        onTab('approvals', it.package_id)
                      }
                    }}
                  >
                    <small>
                      {it.time} · {it.platform_name}
                    </small>
                    <span>{it.title}</span>
                    <em>{it.status.replace(/_/g, ' ')}</em>
                  </a>
                ))}
                {Array.from({ length: open }, (_, i) => (
                  <span key={i} className="cs-cal-open">
                    Open slot
                  </span>
                ))}
              </li>
            )
          })}
        </ol>
      </section>

      <div className="cs-ov-grid">
        <section className="cs-card" aria-label="Ready, not scheduled">
          <h3>Ready, not scheduled yet</h3>
          {c.ready.length ? (
            <ul className="cs-cal-list">
              {c.ready.map((p) => (
                <li key={p.id}>
                  <button className="cs-textbtn" onClick={() => onTab('approvals', p.id)}>
                    {p.title || p.topic}
                  </button>
                  <StageChip stage={p.stage} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="cs-dim">Nothing waiting. Approved packages appear here until they are scheduled.</p>
          )}
          <button className="btn ghost sm" onClick={() => go?.('social-posts')}>
            <CalendarPlus size={14} aria-hidden="true" /> Schedule drafts in Social
          </button>
        </section>
        <section className="cs-card" aria-label="In production">
          <h3>In production</h3>
          {c.producing.length ? (
            <ul className="cs-cal-list">
              {c.producing.map((p) => (
                <li key={p.id}>
                  <button className="cs-textbtn" onClick={() => onTab('pipeline', p.id)}>
                    {p.title || p.topic}
                  </button>
                  <StageChip stage={p.stage} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="cs-dim">No agents working right now.</p>
          )}
          <p className="cs-dim">
            <ExternalLink size={12} aria-hidden="true" /> Times are in your Social time zone.
          </p>
        </section>
      </div>
    </div>
  )
}

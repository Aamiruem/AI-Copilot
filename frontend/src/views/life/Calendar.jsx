// Calendar: everything dated in your Life OS on one month grid, with the selected day's to-do list.
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Banner } from './hub'
import { Empty, Section, save, useLife } from './shared'

const KINDS = {
  task: ['Tasks', '#3b82f6'],
  bill: ['Bills', '#f97316'],
  career: ['Career', '#8b5cf6'],
  goal: ['Goals', '#f59e0b'],
  project: ['Projects', '#14b8a6'],
  date: ['Important dates', '#ec4899'],
  study: ['Study', '#22c55e'],
}
const WEEK = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']

function shiftMonth(month, n) {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + n, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

export function Calendar({ version, refresh, go }) {
  const [month, setMonth] = useState('')
  const { data, error, reload } = useLife(`/api/life/calendar${month ? `?month=${month}` : ''}`, version)
  const [sel, setSel] = useState('')
  const [title, setTitle] = useState('')
  const [time, setTime] = useState('')
  const cur = data?.month || month
  const day = sel && sel.startsWith(cur) ? sel : data?.today?.startsWith(cur) ? data.today : data?.first

  const cells = useMemo(() => {
    if (!data) return []
    const first = new Date(`${data.first}T12:00:00`)
    const n = Number(data.last.slice(8))
    const out = Array.from({ length: first.getDay() }, () => null)
    for (let i = 1; i <= n; i += 1) out.push(`${cur}-${String(i).padStart(2, '0')}`)
    while (out.length % 7) out.push(null)
    return out
  }, [data, cur])

  const add = async (e) => {
    e.preventDefault()
    if (!title.trim() || !day) return
    const r = await save(
      'tasks',
      { title: title.trim(), due: time ? `${day}T${time}` : day, category: 'personal' },
      { ok: 'Added to your calendar.' },
    )
    if (r) {
      setTitle('')
      setTime('')
      reload()
      refresh()
    }
  }
  const toggle = async (ev) => {
    await save('tasks', { status: ev.done ? 'open' : 'done' }, { id: ev.id, done: reload })
  }

  if (error) return <p className="lf-note warn">{error}</p>
  const events = (data?.days || {})[day] || []
  const label = data
    ? new Date(`${data.first}T12:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
    : ''
  return (
    <div className="lfx-page">
      <Banner
        src="/images/life-calendar"
        alt="A scheduled-task calendar with coloured event bars next to a to-do list and progress rings"
        eyebrow="Calendar"
        title="Scheduled tasks & to-do list"
        position="left center"
      >
        <p>Tasks, bills, interviews, goal deadlines, projects, important dates and study sessions in one place.</p>
      </Banner>
      <div className="lfx-cal-wrap">
        <section className="lfx-cal" aria-label={`Calendar for ${label}`}>
          <header className="lfx-cal-head">
            <button className="btn icon sm" onClick={() => setMonth(shiftMonth(cur, -1))} aria-label="Previous month">
              <ChevronLeft size={16} />
            </button>
            <h3>{label}</h3>
            <button className="btn icon sm" onClick={() => setMonth(shiftMonth(cur, 1))} aria-label="Next month">
              <ChevronRight size={16} />
            </button>
            <button
              className="btn sm ghost"
              onClick={() => {
                setMonth('')
                setSel('')
              }}
            >
              Today
            </button>
          </header>
          <div className="lfx-cal-grid" role="grid">
            {WEEK.map((w) => (
              <span key={w} className="lfx-cal-wd" role="columnheader">
                {w}
              </span>
            ))}
            {cells.map((d, i) =>
              d ? (
                <button
                  key={d}
                  role="gridcell"
                  className={`lfx-cal-day${d === day ? ' sel' : ''}${d === data.today ? ' today' : ''}`}
                  onClick={() => setSel(d)}
                  aria-label={`${d}: ${(data.days[d] || []).length} items`}
                  aria-selected={d === day}
                >
                  <span className="n">{Number(d.slice(8))}</span>
                  <span className="lfx-cal-dots">
                    {(data.days[d] || []).slice(0, 4).map((ev) => (
                      <i key={`${ev.kind}-${ev.id}`} style={{ background: KINDS[ev.kind]?.[1] }} title={ev.title} />
                    ))}
                  </span>
                  {(data.days[d] || []).length > 0 && <span className="lfx-cal-first">{data.days[d][0].title}</span>}
                </button>
              ) : (
                <span key={`e${i}`} className="lfx-cal-day empty" aria-hidden="true" />
              ),
            )}
          </div>
          <ul className="lfx-legend" aria-label="Legend">
            {Object.entries(KINDS).map(([k, [l, c]]) => (
              <li key={k}>
                <i style={{ background: c }} /> {l} {data?.counts?.[k] ? `(${data.counts[k]})` : ''}
              </li>
            ))}
          </ul>
        </section>

        <Section
          title={
            day
              ? new Date(`${day}T12:00:00`).toLocaleDateString('en-IN', {
                  weekday: 'long',
                  day: 'numeric',
                  month: 'short',
                })
              : 'Day'
          }
          icon={CalendarDays}
          className="lfx-todo"
        >
          {events.length === 0 ? (
            <Empty>Nothing on this day.</Empty>
          ) : (
            <ul className="lfx-events">
              {events.map((ev) => (
                <li key={`${ev.kind}-${ev.id}`} style={{ '--c': KINDS[ev.kind]?.[1] }}>
                  {ev.kind === 'task' ? (
                    <label>
                      <input type="checkbox" checked={Boolean(ev.done)} onChange={() => void toggle(ev)} />
                      <span className={ev.done ? 'done' : ''}>{ev.title}</span>
                    </label>
                  ) : (
                    <button className="lfx-ev-link" onClick={() => go(ev.view)}>
                      {ev.title}
                    </button>
                  )}
                  <small>{ev.time || KINDS[ev.kind]?.[0]}</small>
                </li>
              ))}
            </ul>
          )}
          <form className="lfx-add" onSubmit={add}>
            <label className="sr-only" htmlFor="lfx-cal-title">
              New task for this day
            </label>
            <input
              id="lfx-cal-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Add a task for this day"
              maxLength={300}
            />
            <label className="sr-only" htmlFor="lfx-cal-time">
              Time
            </label>
            <input id="lfx-cal-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            <button className="btn primary sm" disabled={!title.trim()}>
              <Plus size={14} aria-hidden="true" /> Add
            </button>
          </form>
        </Section>
      </div>
    </div>
  )
}

import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { api } from '../../lib/api'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import { PostDetail } from './PostDetail'
import { PlatformMark, STATUS } from './shared'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function monthGrid(year, month) {
  const first = new Date(year, month, 1)
  const offset = (first.getDay() + 6) % 7 // Monday first
  const start = new Date(year, month, 1 - offset)
  return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i))
}
const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`

/** Month calendar of scheduled and published posts, in your local time. */
export function SocialCalendar({ go }) {
  const now = new Date()
  const [cursor, setCursor] = useState({ y: now.getFullYear(), m: now.getMonth() })
  const [posts, setPosts] = useState([])
  const [open, setOpen] = useState(null)
  const [over, setOver] = useState('') // the day a dragged post is held over
  const days = useMemo(() => monthGrid(cursor.y, cursor.m), [cursor])
  const load = useCallback(() => {
    const start = days[0]
    const end = new Date(days[41].getFullYear(), days[41].getMonth(), days[41].getDate() + 1)
    api(`/api/social/calendar?start=${start.toISOString()}&end=${end.toISOString()}`)
      .then(setPosts)
      .catch((e) => toast.err(e))
  }, [days])
  useEffect(() => {
    load()
    return live.on('social', load)
  }, [load])

  const byDay = useMemo(() => {
    const map = {}
    for (const p of posts) {
      const when = new Date(p.published_at || p.scheduled_at)
      ;(map[dayKey(when)] ||= []).push({ ...p, when })
    }
    Object.values(map).forEach((list) => list.sort((a, b) => a.when - b.when))
    return map
  }, [posts])
  const move = async (id, day) => {
    setOver('')
    const post = posts.find((p) => p.id === id)
    if (!post) return
    const was = new Date(post.scheduled_at)
    const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), was.getHours(), was.getMinutes())
    if (dayKey(at) === dayKey(was)) return
    if (at <= new Date()) return toast.err('That time has already passed. Open the post to pick another time.')
    try {
      await api(`/api/social/posts/${id}/schedule`, { method: 'POST', json: { at: at.toISOString() } })
      toast.ok(`Moved to ${at.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`)
    } catch (e) {
      toast.err(e)
    }
    load()
  }
  const label = new Date(cursor.y, cursor.m, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  const shift = (n) =>
    setCursor(({ y, m }) => ({ y: m + n < 0 ? y - 1 : m + n > 11 ? y + 1 : y, m: (m + n + 12) % 12 }))
  const counts = posts.reduce((acc, p) => ({ ...acc, [p.status]: (acc[p.status] || 0) + 1 }), {})

  return (
    <div className="page social-page">
      <PageHeader id="social-calendar" cards={false} />
      <section className="panel stack">
        <div className="panel-head">
          <div className="row" style={{ gap: 6 }}>
            <button className="icon-btn" aria-label="Previous month" onClick={() => shift(-1)}>
              <ChevronLeft size={18} />
            </button>
            <h3 style={{ minWidth: 170, textAlign: 'center' }}>{label}</h3>
            <button className="icon-btn" aria-label="Next month" onClick={() => shift(1)}>
              <ChevronRight size={18} />
            </button>
            <button className="btn ghost sm" onClick={() => setCursor({ y: now.getFullYear(), m: now.getMonth() })}>
              Today
            </button>
          </div>
          <div className="row wrap" style={{ gap: 6 }}>
            {Object.entries(counts).map(([s, n]) => (
              <span key={s} className={`chip tiny ${STATUS[s]?.tone || ''}`}>
                {STATUS[s]?.label || s}: {n}
              </span>
            ))}
          </div>
        </div>
        <div className="cal-scroll">
          <div className="cal-grid" role="grid" aria-label={`Posts in ${label}`}>
            {WEEKDAYS.map((d) => (
              <div key={d} className="cal-head" role="columnheader">
                {d}
              </div>
            ))}
            {days.map((d) => {
              const list = byDay[dayKey(d)] || []
              const outside = d.getMonth() !== cursor.m
              const today = dayKey(d) === dayKey(now)
              const past = !today && d < now
              return (
                <div
                  key={d.toISOString()}
                  role="gridcell"
                  className={`cal-cell${outside ? ' outside' : ''}${today ? ' today' : ''}${over === dayKey(d) ? ' over' : ''}`}
                  onDragOver={(e) => {
                    if (past) return
                    e.preventDefault()
                    setOver(dayKey(d))
                  }}
                  onDragLeave={() => setOver('')}
                  onDrop={(e) => {
                    e.preventDefault()
                    move(e.dataTransfer.getData('text/plain'), d)
                  }}
                >
                  <span className="cal-top">
                    <span className="cal-day">{d.getDate()}</span>
                    {!past && (
                      <button
                        className="cal-add"
                        aria-label={`Create a post for ${d.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}`}
                        title="Create a post for this day"
                        onClick={() => go('social-create', { day: d.toISOString() })}
                      >
                        <Plus size={14} />
                      </button>
                    )}
                  </span>
                  {list.slice(0, 4).map((p) => (
                    <button
                      key={p.id}
                      className={`cal-post tone-${STATUS[p.status]?.tone || 'none'}`}
                      draggable={p.status === 'scheduled'}
                      onDragStart={(e) => e.dataTransfer.setData('text/plain', p.id)}
                      onDragEnd={() => setOver('')}
                      onClick={() => setOpen(p.id)}
                      title={`${p.platform_name} · ${STATUS[p.status]?.label || p.status} · ${p.title}`}
                    >
                      <PlatformMark id={p.platform} size={16} />
                      <span>
                        {p.when.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })} {p.title}
                      </span>
                    </button>
                  ))}
                  {list.length > 4 && <small className="muted">+{list.length - 4} more</small>}
                </div>
              )
            })}
          </div>
        </div>
        <p className="muted small">
          Drag a scheduled post to another day to move it. Press + on a day to create a post for it. Open a post to
          change its time or publish it now.
        </p>
      </section>
      {open && <PostDetail postId={open} onClose={() => setOpen(null)} onChanged={load} />}
    </div>
  )
}

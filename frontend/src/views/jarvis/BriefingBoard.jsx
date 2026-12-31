// The Briefing page: the month, the to-do list, alarms, mail, alerts, goals and progress on one board. Every number is
// counted from the user's own records; every button runs a command from briefingDesk.js, the same list the voice uses.
import {
  AlarmClock,
  Bell,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Cog,
  ExternalLink,
  Loader2,
  Mail,
  PieChart,
  Plus,
  RefreshCw,
  Target,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, currentUser } from '../../lib/api'
import { toast } from '../../lib/toast'
import { agenda } from './briefingDesk'
import { addDays, asDate, dayWords, daysBetween, iso, parseWhen, timeWords } from './when'
import './briefing.css'

const PHOTO = '/images/new-year-2027'
const PHOTO_DAYS = ['2026-12-15', '2027-01-31'] // a New Year picture belongs to the New Year weeks
const TONES = ['orange', 'sky', 'teal', 'purple']
const SPAN_TONES = ['purple', 'teal', 'orange']
const LANES = 2
const cap = (s) => s[0].toUpperCase() + s.slice(1)
const monthName = (m) => asDate(`${m}-15`).toLocaleDateString('en', { month: 'long', year: 'numeric' })

/** The weeks of a month (Sunday first), each with its entries laid out in lanes. */
export function weeksOf(board) {
  const first = `${board.month}-01`
  const end = asDate(first)
  end.setMonth(end.getMonth() + 1, 0)
  const last = iso(end)
  const weeks = []
  for (let from = addDays(first, -asDate(first).getDay()); from <= last; from = addDays(from, 7)) {
    const days = Array.from({ length: 7 }, (_, i) => addDays(from, i))
    const more = Array(7).fill(0)
    const lanes = Array.from({ length: LANES }, () => Array(7).fill(false))
    const items = []
    const place = (a, b, item) => {
      const lane = lanes.findIndex((l) => !l.slice(a, b + 1).some(Boolean))
      if (lane < 0) {
        for (let i = a; i <= b; i++) more[i]++
        return
      }
      lanes[lane].fill(true, a, b + 1)
      items.push({ ...item, lane, a, b })
    }
    board.spans.forEach((s, n) => {
      const [a, b] = [Math.max(0, daysBetween(from, s.from)), Math.min(6, daysBetween(from, s.day))]
      if (a <= b) place(a, b, { key: s.id, title: s.title, done: s.done, tone: SPAN_TONES[n % 3], task: s, span: true })
    })
    days.forEach((d, i) =>
      (board.days[d] || []).forEach((e) =>
        place(i, i, { key: `${e.kind}${e.id}`, title: e.title, time: e.time, done: e.done, tone: e.kind, day: d }),
      ),
    )
    weeks.push({ days, items, more })
  }
  return weeks
}

function Calendar({ board, day, press, addOn, edit }) {
  const [drag, setDrag] = useState(null)
  const dragRef = useRef(null)
  const dragged = useRef(false)
  const move = (d) => {
    dragRef.current = d
    setDrag(d)
  }
  useEffect(() => {
    const up = () => {
      const d = dragRef.current
      if (!d) return
      move(null)
      if (d.a === d.b) return
      dragged.current = true // the click that follows belongs to this drag
      setTimeout(() => (dragged.current = false), 0)
      addOn(...[d.a, d.b].sort())
    }
    const drop = () => move(null)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', drop)
    return () => {
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', drop)
    }
  }, [addOn])
  const [lo, hi] = drag ? [drag.a, drag.b].sort() : ['', '']
  return (
    <div className="jb-cal">
      <header className="jb-bar">
        <button type="button" aria-label="Previous month" onClick={() => press({ do: 'month', value: -1 })}>
          <ChevronLeft size={20} />
        </button>
        <h3>
          Scheduled tasks <span>{monthName(board.month)}</span>
        </h3>
        <button type="button" aria-label="Next month" onClick={() => press({ do: 'month', value: 1 })}>
          <ChevronRight size={20} />
        </button>
      </header>
      <div className="jb-month">
        <div className="jb-week head" aria-hidden="true">
          {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => (
            <b key={d}>{d}</b>
          ))}
        </div>
        {weeksOf(board).map(({ days, items, more }) => (
          <div key={days[0]} className="jb-week">
            {days.map((d, i) => {
              if (d.slice(0, 7) !== board.month)
                return <span key={d} className="jb-day out" style={{ gridColumn: i + 1 }} />
              const n = agenda(board, d).length
              return (
                <button
                  key={d}
                  type="button"
                  style={{ gridColumn: i + 1 }}
                  className={`jb-day ${d === board.today ? 'today' : ''} ${d === day ? 'on' : ''} ${drag && lo !== hi && d >= lo && d <= hi ? 'drag' : ''}`}
                  aria-label={`${cap(dayWords(d, board.today))}, ${n ? `${n} planned` : 'nothing planned'}`}
                  aria-current={d === board.today ? 'date' : undefined}
                  onPointerDown={(e) => e.pointerType === 'mouse' && e.button === 0 && move({ a: d, b: d })}
                  onPointerEnter={() => dragRef.current && move({ ...dragRef.current, b: d })}
                  onClick={() => dragged.current || press({ do: 'day', value: d })}
                >
                  <span>{Number(d.slice(8))}</span>
                  {more[i] > 0 && <small>+{more[i]}</small>}
                </button>
              )
            })}
            {items.map((e) => (
              <button
                key={e.key}
                type="button"
                className={`jb-ev t-${e.tone} ${e.span ? 'span' : ''} ${e.done ? 'done' : ''}`}
                style={{ gridColumn: `${e.a + 1} / ${e.b + 2}`, gridRow: e.lane + 2 }}
                title={e.time ? `${timeWords(e.time)} ${e.title}` : e.title}
                onClick={() => (e.span ? edit(e.task) : press({ do: 'day', value: e.day }))}
              >
                {e.title}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

function dueText(t, today) {
  if (!t.day) return t.priority === 'high' ? 'High priority' : 'No date'
  const when = t.from ? `${cap(dayWords(t.from, today))} to ${dayWords(t.day, today)}` : cap(dayWords(t.day, today))
  return `${when}${t.time ? `, ${timeWords(t.time)}` : ''}${t.priority === 'high' ? ' · High priority' : ''}`
}

function Todo({ board, press, edit, clock }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const add = async (e) => {
    e.preventDefault()
    if (!text.trim() || busy) return
    setBusy(true)
    if (await press({ do: 'add', value: parseWhen(text, clock()) }, { tell: true })) setText('')
    setBusy(false)
  }
  return (
    <div className="jb-todo">
      <header className="jb-bar">
        <h3>To do list</h3>
      </header>
      <ul>
        {board.todo.map((t, i) => (
          <li key={t.id} className={`t-${TONES[i % 4]} ${t.done ? 'done' : ''}`}>
            <button
              type="button"
              className="tick"
              aria-label={`Finish ${t.title}`}
              disabled={t.done}
              onClick={() => press({ do: 'tick', value: { task: t, done: true } })}
            >
              <Check size={18} strokeWidth={3.4} />
            </button>
            <button type="button" className="what" onClick={() => edit(t)} title="Change this task">
              <b>{t.title}</b>
              <small className={t.late ? 'late' : ''}>
                {t.late ? 'Overdue: ' : ''}
                {dueText(t, board.today)}
              </small>
            </button>
          </li>
        ))}
        {!board.todo.length && <li className="none">Nothing to do. Add your first task below.</li>}
      </ul>
      <form onSubmit={add}>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={300}
          placeholder="Call Ravi tomorrow at 5 pm"
          aria-label="Add a task"
        />
        <button type="submit" aria-label="Add" disabled={busy || !text.trim()}>
          {busy ? <Loader2 size={18} className="spin" /> : <Plus size={18} />}
        </button>
      </form>
    </div>
  )
}

const RING = 2 * Math.PI * 32
function Ring({ r, tone, onClick }) {
  const empty = r.pct === null
  const of = r.done === null ? '' : `${r.done} of ${r.total}`
  return (
    <button
      type="button"
      className={`jb-ring t-${tone}`}
      onClick={onClick}
      aria-label={`${r.label}: ${empty ? 'nothing to count yet' : `${r.pct} percent${of && `, ${of}`}`}`}
    >
      <svg viewBox="0 0 80 80" aria-hidden="true">
        <circle cx="40" cy="40" r="32" className="track" />
        {!empty && r.pct > 0 && (
          <circle
            cx="40"
            cy="40"
            r="32"
            className="arc"
            strokeDasharray={`${(RING * r.pct) / 100} ${RING}`}
            transform="rotate(-90 40 40)"
          />
        )}
        <text x="40" y="45">
          {empty ? '–' : `${r.pct}%`}
        </text>
      </svg>
      <span>{r.label}</span>
    </button>
  )
}

function Tile({ label, on, count, tone, onClick, children }) {
  return (
    <button
      type="button"
      className={`jb-tile ${on ? 'on' : ''}`}
      onClick={onClick}
      aria-pressed={on}
      aria-label={count ? `${label}, ${count} new` : label}
    >
      {children}
      <span>{label}</span>
      {count > 0 && <i className={`t-${tone}`}>{count > 99 ? '99+' : count}</i>}
    </button>
  )
}

const ROUND = [
  ['progress', 'Progress', PieChart, 215, 0.56],
  ['day', 'Agenda', CalendarDays, -110, 0.42],
  ['plan', "Today's plan", ClipboardList, 120, 0.84],
  ['finished', 'Finished', CheckCircle2, -40, 0.6],
  ['settings', 'Settings', Cog, 70, 0.8],
]
const BIG = 2 * Math.PI * 54

export function BriefingBoard({ desk, jv, go, pending, confirmPending, cancelPending }) {
  const { board, view, day, shown, run, load, loadNews, loadMail, clock, ringing, mail, news, failed } = desk
  const [form, setForm] = useState(null) // the task being changed, or the days of a new one
  const [photo, setPhoto] = useState(false)
  const [error, setError] = useState('')
  const panel = useRef(null)

  const getNews = (fresh) => {
    setError('')
    return loadNews(fresh).catch((e) => setError(e.message))
  }
  useEffect(() => {
    // the board, the briefing and the mail load side by side: none waits for the others
    const read = () => document.hidden || load().catch(() => {})
    void read()
    void getNews()
    void loadMail()
    const id = setInterval(read, 60000)
    document.addEventListener('visibilitychange', read)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', read)
    }
  }, [load]) // eslint-disable-line react-hooks/exhaustive-deps

  const seen = useRef(shown)
  useEffect(() => {
    if (shown === seen.current) return
    seen.current = shown
    setForm(null)
    panel.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
  }, [shown])

  /** Runs a command; true when it worked. tell: show the result in words. say: also read it aloud. */
  const press = async (cmd, { tell = false, say = false } = {}) => {
    try {
      const text = await run(cmd)
      if (tell) toast.ok(text)
      if (say) void jv.speak(text)
      return true
    } catch (e) {
      toast.err(e)
      return false
    }
  }
  const openForm = (f) => {
    setForm(f)
    setTimeout(() => panel.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' }), 0)
  }
  const edit = (t) => openForm({ task: t })
  const addOn = useRef((from, to) => openForm({ from, day: to })).current

  if (!board)
    return (
      <section className="jb">
        <div className="jb-wait">
          {failed ? (
            <>
              <p>The board did not load: {failed}</p>
              <button type="button" className="jb-go" onClick={() => load().catch(() => {})}>
                <RefreshCw size={16} /> Try again
              </button>
            </>
          ) : (
            <p>
              <Loader2 size={18} className="spin" /> Opening your day
            </p>
          )}
        </div>
      </section>
    )

  const now = clock()
  const hour = now.getHours()
  const name = (currentUser()?.name || '').split(' ')[0]
  const due = board.todo.filter((t) => t.day && t.day <= board.today && !t.done).length
  const next = board.alarms[0]
  const views = { board, desk, press, go, edit, clock }
  return (
    <section className="jb">
      <header className="jb-top">
        <div>
          <h2>
            Good {hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}
            {name && `, ${name}`}
          </h2>
          <p>
            {asDate(board.today).toLocaleDateString('en', {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            })}
            . {due ? `${due} ${due === 1 ? 'task is' : 'tasks are'} due.` : 'Nothing is due today.'}
            {next && ` Next alarm: ${next.title}, ${dayWords(next.day, board.today)} at ${timeWords(next.time)}.`}
          </p>
          <div className="jb-acts">
            <button
              type="button"
              className="jb-go"
              onClick={() => (jv.speaking ? jv.stop() : press({ do: 'read' }, { say: true }))}
            >
              {jv.speaking ? <VolumeX size={17} /> : <Volume2 size={17} />}
              {jv.speaking ? 'Stop' : 'Read my briefing'}
            </button>
            <button type="button" onClick={() => press({ do: 'fresh' }, { tell: true })}>
              <RefreshCw size={16} /> Refresh
            </button>
          </div>
        </div>
        {board.today >= PHOTO_DAYS[0] && board.today <= PHOTO_DAYS[1] && (
          <button
            type="button"
            className="jb-photo"
            onClick={() => setPhoto(true)}
            aria-label="Open the New Year picture"
          >
            <img src={`${PHOTO}-640.webp`} width="640" height="512" alt="Happy New Year 2027 from the JARVIS desk" />
          </button>
        )}
      </header>

      {ringing && (
        <div className="jb-alarm" role="alert">
          <AlarmClock size={26} />
          <b>
            {timeWords(ringing.time)}: {ringing.title}
          </b>
          <button type="button" className="jb-go" onClick={() => press({ do: 'rung-done' })}>
            Done
          </button>
          <button type="button" onClick={() => press({ do: 'snooze', value: 10 }, { tell: true })}>
            10 more minutes
          </button>
          <button type="button" onClick={() => press({ do: 'quiet' })}>
            Stop
          </button>
        </div>
      )}
      {pending && (
        <div className="jb-alarm ask" role="alert">
          <b>{pending.label}?</b>
          <button type="button" className="jb-go" onClick={() => void confirmPending()}>
            Yes
          </button>
          <button type="button" onClick={cancelPending}>
            No
          </button>
        </div>
      )}

      <div className="jb-board">
        <nav className="jb-tiles" aria-label="Briefing">
          <Tile
            label="Briefing"
            on={!form && view === 'briefing'}
            onClick={() => press({ do: 'view', value: 'briefing' })}
          >
            <svg viewBox="0 0 48 48" className="jb-chip" aria-hidden="true">
              <path d="M14 3v6M19 3v6M24 3v6M29 3v6M34 3v6M14 39v6M19 39v6M24 39v6M29 39v6M34 39v6M3 14h6M3 19h6M3 24h6M3 29h6M3 34h6M39 14h6M39 19h6M39 24h6M39 29h6M39 34h6" />
              <rect x="8" y="8" width="32" height="32" rx="5" />
              <text x="24" y="30.5">
                AI
              </text>
            </svg>
          </Tile>
          <Tile label="Goals" on={!form && view === 'goals'} onClick={() => press({ do: 'view', value: 'goals' })}>
            <Target />
          </Tile>
          <Tile label="Alarms" on={!form && view === 'alarms'} onClick={() => press({ do: 'view', value: 'alarms' })}>
            <AlarmClock />
          </Tile>
          <Tile
            label="Mail"
            count={mail?.total || 0}
            tone="orange"
            on={!form && view === 'mail'}
            onClick={() => press({ do: 'view', value: 'mail' })}
          >
            <Mail />
          </Tile>
          <Tile
            label="Alerts"
            count={board.unread}
            tone="purple"
            on={!form && view === 'alerts'}
            onClick={() => press({ do: 'view', value: 'alerts' })}
          >
            <Bell />
          </Tile>
        </nav>
        <Calendar board={board} day={view === 'day' ? day : ''} press={press} addOn={addOn} edit={edit} />
        <Todo board={board} press={press} edit={edit} clock={clock} />
        <div className="jb-rings">
          {board.rings.map((r, i) => (
            <Ring
              key={r.key}
              r={r}
              tone={TONES[i]}
              onClick={() =>
                press({
                  do: 'view',
                  value: { today: 'plan', month: 'progress', goals: 'goals', habits: 'goals' }[r.key],
                })
              }
            />
          ))}
        </div>
        <div className="jb-rounds">
          {ROUND.map(([key, label, Icon, turn, part]) => (
            <button
              key={key}
              type="button"
              className={!form && view === key ? 'on' : ''}
              aria-pressed={!form && view === key}
              onClick={() => press({ do: 'view', value: key })}
            >
              <span>
                <svg viewBox="0 0 120 120" aria-hidden="true">
                  <circle cx="60" cy="60" r="58" />
                  <circle cx="60" cy="60" r="48" />
                  <circle
                    cx="60"
                    cy="60"
                    r="54"
                    className="arc"
                    strokeDasharray={`${BIG * part} ${BIG}`}
                    transform={`rotate(${turn} 60 60)`}
                  />
                </svg>
                <Icon />
              </span>
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="jb-bars"
          onClick={() => press({ do: 'view', value: 'progress' })}
          aria-label={`Finished this month. ${board.bars.map((b) => `${b.label}: ${b.pct === null ? 'no tasks' : `${b.pct} percent`}`).join(', ')}`}
        >
          {board.bars.map((b) => (
            <span key={b.key} className={b.key}>
              <small>{b.label}</small>
              <i style={{ width: `${Math.max(24, b.pct || 0)}%` }} className={b.pct ? '' : 'zero'}>
                <em>{b.pct === null ? '–' : `${b.pct}%`}</em>
              </i>
            </span>
          ))}
        </button>
      </div>

      <div className="jb-panel" ref={panel}>
        {form ? (
          <TaskForm
            key={form.task?.id || `${form.from}${form.day}`}
            {...form}
            today={board.today}
            press={press}
            onClose={() => setForm(null)}
          />
        ) : (
          <>
            {view === 'briefing' && <News news={news} error={error} again={() => getNews(true)} />}
            {view === 'goals' && <Goals {...views} />}
            {view === 'alarms' && <Alarms {...views} />}
            {view === 'mail' && <MailList mail={mail} go={go} again={loadMail} />}
            {view === 'alerts' && <Alerts {...views} />}
            {view === 'progress' && <Progress board={board} />}
            {view === 'day' && <Agenda {...views} day={day || board.today} add={(d) => openForm({ day: d })} />}
            {view === 'plan' && <Plan board={board} />}
            {view === 'finished' && <Finished {...views} />}
            {view === 'settings' && <Options />}
          </>
        )}
      </div>
      {photo && <Photo onClose={() => setPhoto(false)} />}
    </section>
  )
}

function Photo({ onClose }) {
  const ref = useRef(null)
  useEffect(() => {
    const back = document.activeElement
    ref.current?.focus()
    const key = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('keydown', key)
      back?.focus?.()
    }
  }, [onClose])
  return (
    <div className="jv-viewer" role="dialog" aria-modal="true" aria-label="New Year picture" onClick={onClose}>
      <figure onClick={(e) => e.stopPropagation()}>
        <img src={`${PHOTO}.webp`} alt="Happy New Year 2027 from the JARVIS desk" />
        <figcaption>
          <button ref={ref} type="button" className="jv-btn sm" onClick={onClose}>
            <X size={14} /> Close
          </button>
        </figcaption>
      </figure>
    </div>
  )
}

// ------------------------------------------------------------------ what a button opens, below the board
function useGet(path) {
  const [state, setState] = useState({ data: null, error: '' })
  const load = () =>
    api(path).then(
      (data) => setState({ data, error: '' }),
      (e) => setState((s) => ({ ...s, error: e.message })),
    )
  useEffect(() => {
    void load()
  }, [path]) // eslint-disable-line react-hooks/exhaustive-deps
  return [state.data, load, state.error]
}
const Wait = ({ error, again, text = 'Loading' }) =>
  error ? (
    <p className="jb-none">
      {error}{' '}
      <button type="button" onClick={again}>
        <RefreshCw size={15} /> Try again
      </button>
    </p>
  ) : (
    <p className="jb-none">
      <Loader2 size={16} className="spin" /> {text}
    </p>
  )

function News({ news, error, again }) {
  if (!news) return <Wait error={error} again={again} text="Getting the weather and the news" />
  return (
    <>
      <h3>Your briefing</h3>
      <div className="jb-news">
        {news.sections
          .filter((s) => s.title !== 'Today') // the date stands at the top of the page
          .map((s) => (
            <article key={s.title} className={s.sources?.length ? 'wide' : ''}>
              <h4>{s.title}</h4>
              {s.sources?.length ? (
                <ul>
                  {s.sources.map((x) => (
                    <li key={x.url}>
                      <a href={x.url} target="_blank" rel="noreferrer">
                        {x.title} <ExternalLink size={13} aria-hidden="true" />
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{s.text}</p>
              )}
            </article>
          ))}
      </div>
    </>
  )
}

function OneLine({ label, placeholder, onAdd }) {
  const [text, setText] = useState('')
  return (
    <form
      className="jb-one"
      onSubmit={async (e) => {
        e.preventDefault()
        if (text.trim() && (await onAdd(text.trim()))) setText('')
      }}
    >
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={200}
        placeholder={placeholder}
        aria-label={label}
      />
      <button type="submit" disabled={!text.trim()}>
        <Plus size={16} /> Add
      </button>
    </form>
  )
}

function Goals({ board, press }) {
  return (
    <div className="jb-two">
      <div>
        <h3>Goals</h3>
        <ul className="jb-list">
          {board.goals.map((g) => (
            <Goal key={`${g.id}${g.progress}`} g={g} press={press} />
          ))}
          {!board.goals.length && <li className="jb-none">No goals yet. What do you want to reach?</li>}
        </ul>
        <OneLine
          label="New goal"
          placeholder="Run 5 km without a break"
          onAdd={(v) => press({ do: 'add-goal', value: v })}
        />
      </div>
      <div>
        <h3>Habits today</h3>
        <ul className="jb-list">
          {board.habits.map((h) => (
            <li key={h.id}>
              <label className="jb-check">
                <input
                  type="checkbox"
                  checked={h.done}
                  onChange={(e) => press({ do: 'habit', value: { ...h, done: e.target.checked } })}
                />
                <b>{h.title}</b>
              </label>
              <small>{h.streak ? `${h.streak} ${h.streak === 1 ? 'day' : 'days'} in a row` : 'Starts today'}</small>
            </li>
          ))}
          {!board.habits.length && <li className="jb-none">No habits yet. Small and daily works best.</li>}
        </ul>
        <OneLine label="New habit" placeholder="Read ten pages" onAdd={(v) => press({ do: 'add-habit', value: v })} />
      </div>
    </div>
  )
}
function Goal({ g, press }) {
  const [n, setN] = useState(g.progress)
  const save = () => n !== g.progress && press({ do: 'goal', value: { id: g.id, title: g.title, progress: n } })
  return (
    <li>
      <b>{g.title}</b>
      <input
        type="range"
        min="0"
        max="100"
        step="5"
        value={n}
        aria-label={`Progress of ${g.title}`}
        onChange={(e) => setN(Number(e.target.value))}
        onPointerUp={save}
        onKeyUp={save}
        onBlur={save}
      />
      <small>{g.status === 'done' ? 'Reached' : `${n}%`}</small>
    </li>
  )
}

function Alarms({ board, press, edit, clock }) {
  const [time, setTime] = useState('')
  const [title, setTitle] = useState('')
  const [on, setOn] = useState('')
  const add = async (e) => {
    e.preventDefault()
    const hm = clock().toTimeString().slice(0, 5)
    const day = on || (time > hm ? board.today : addDays(board.today, 1))
    if (await press({ do: 'add', value: { title: title.trim() || 'Alarm', day, time } }, { tell: true })) {
      setTime('')
      setTitle('')
      setOn('')
    }
  }
  return (
    <>
      <h3>Alarms</h3>
      <ul className="jb-list">
        {board.alarms.map((t) => (
          <li key={t.id}>
            <strong>{timeWords(t.time)}</strong>
            <b>{t.title}</b>
            <small>{cap(dayWords(t.day, board.today))}</small>
            <button type="button" onClick={() => edit(t)}>
              Change
            </button>
          </li>
        ))}
        {!board.alarms.length && <li className="jb-none">No alarm is set.</li>}
      </ul>
      <form className="jb-form" onSubmit={add}>
        <label>
          Time
          <input type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
        <label>
          Day
          <input type="date" min={board.today} value={on} onChange={(e) => setOn(e.target.value)} />
        </label>
        <label className="wide">
          What for
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="Take a walk" />
        </label>
        <button type="submit" className="jb-go" disabled={!time}>
          <AlarmClock size={16} /> Set alarm
        </button>
      </form>
      <p className="jb-note">
        It rings on this page to the second. When JARVIS is closed you get a notification within about a minute, as long
        as the server is running.
      </p>
    </>
  )
}

function MailList({ mail, go, again }) {
  if (!mail || (mail.error && !mail.items)) return <Wait error={mail?.error} again={again} text="Reading your mail" />
  if (mail.off)
    return (
      <>
        <h3>Mail</h3>
        <p className="jb-none">Your mailbox is not connected yet, so there is nothing to count.</p>
        <button type="button" className="jb-go" onClick={() => go('altron')}>
          <Mail size={16} /> Connect my mail
        </button>
      </>
    )
  return (
    <>
      <h3>
        {mail.total ? `${mail.total} unread` : 'No unread mail'}
        {mail.needs_reply > 0 && <small>{mail.needs_reply} may need an answer</small>}
      </h3>
      <ul className="jb-list">
        {mail.items.map((m) => (
          <li key={m.uid}>
            <b>{m.subject || 'No subject'}</b>
            <small>{m.from_name || m.from || m.sender}</small>
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => go('altron')}>
        <ExternalLink size={16} /> Open my mail
      </button>
    </>
  )
}

function Alerts({ press, go, desk }) {
  const [list, load, error] = useGet('/api/notifications')
  if (!list) return <Wait error={error} again={load} />
  const unread = list.filter((n) => !n.read)
  const open = async (n) => {
    if (!n.read) {
      await api(`/api/notifications/${n.id}/read`, { method: 'POST' }).catch(toast.err)
      void load()
      desk.load().catch(() => {})
    }
    const page = /^\/app\/([\w-]+)$/.exec(n.link || '')?.[1]
    if (page && page !== 'jarvis') go(page)
  }
  return (
    <>
      <h3>
        Alerts
        {unread.length > 0 && (
          <button type="button" onClick={async () => (await press({ do: 'read-all' })) && load()}>
            <Check size={15} /> Mark all as read
          </button>
        )}
      </h3>
      <ul className="jb-list">
        {list.slice(0, 20).map((n) => (
          <li key={n.id} className={n.read ? 'old' : ''}>
            <button type="button" className="text" onClick={() => void open(n)}>
              <b>{n.title}</b>
              <small>{n.body}</small>
            </button>
          </li>
        ))}
        {!list.length && <li className="jb-none">No alerts.</li>}
      </ul>
    </>
  )
}

function Progress({ board }) {
  const top = Math.max(1, ...board.week.map((d) => d.done))
  const total = board.week.reduce((a, d) => a + d.done, 0)
  return (
    <div className="jb-two">
      <div>
        <h3>Finished in the last 7 days: {total}</h3>
        <ol className="jb-days">
          {board.week.map((d) => (
            <li key={d.day}>
              <b>{d.done}</b>
              <i style={{ height: `${(d.done / top) * 110}px` }} />
              <span>{asDate(d.day).toLocaleDateString('en', { weekday: 'short' })}</span>
            </li>
          ))}
        </ol>
      </div>
      <div>
        <h3>What is counted</h3>
        <ul className="jb-list">
          {[...board.rings, ...board.bars].map((r) => (
            <li key={r.key}>
              <b>{r.label}</b>
              <small>
                {r.pct === null
                  ? 'Nothing to count yet'
                  : r.done === null
                    ? `${r.pct}% on average, ${r.total} active`
                    : `${r.done} of ${r.total} done, ${r.pct}%`}
              </small>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

function Agenda({ board, day, press, edit, add, go }) {
  const list = agenda(board, day)
  const tasks = [...board.todo, ...board.finished, ...board.spans]
  return (
    <>
      <h3>
        {cap(dayWords(day, board.today))}
        <button type="button" onClick={() => add(day)}>
          <Plus size={16} /> Add to this day
        </button>
      </h3>
      <ul className="jb-list">
        {list.map((e) => {
          const t = e.kind === 'task' && tasks.find((x) => x.id === e.id)
          return (
            <li key={`${e.kind}${e.id}`} className={e.done ? 'old' : ''}>
              <strong>{e.time ? timeWords(e.time) : 'All day'}</strong>
              <b>{e.title}</b>
              {t && (
                <>
                  <button type="button" onClick={() => press({ do: 'tick', value: { task: t, done: !e.done } })}>
                    {e.done ? 'Open again' : 'Done'}
                  </button>
                  <button type="button" onClick={() => edit(t)}>
                    Change
                  </button>
                </>
              )}
              {!t && e.view && (
                <button type="button" onClick={() => go(e.view)}>
                  Open
                </button>
              )}
            </li>
          )
        })}
        {!list.length && <li className="jb-none">Nothing is planned.</li>}
      </ul>
      <p className="jb-note">To plan work over several days, drag across the days in the calendar.</p>
    </>
  )
}

function Plan({ board }) {
  const [plan, load, error] = useGet('/api/life/plan')
  const stamp = board.todo.map((t) => t.id + t.day + t.time + t.done).join()
  const first = useRef(stamp)
  useEffect(() => {
    if (first.current === stamp) return
    first.current = stamp
    void load()
  }, [stamp]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!plan) return <Wait error={error} again={load} text="Planning your day" />
  return (
    <>
      <h3>Today&apos;s plan</h3>
      {plan.conflicts.map((c) => (
        <p key={c} className="jb-clash">
          {c}
        </p>
      ))}
      <ul className="jb-list">
        {plan.blocks.map((b) => (
          <li key={`${b.start}${b.title}`} className={b.kind === 'break' ? 'old' : ''}>
            <strong>
              {timeWords(b.start)} to {timeWords(b.end)}
            </strong>
            <b>{b.title}</b>
            {b.why?.length > 0 && <small>{b.why.join(', ')}</small>}
          </li>
        ))}
        {!plan.blocks.length && <li className="jb-none">There is nothing left to plan for today.</li>}
      </ul>
      {plan.unscheduled.length > 0 && (
        <p className="jb-note">No room today for: {plan.unscheduled.map((u) => u.title).join(', ')}.</p>
      )}
    </>
  )
}

function Finished({ board, press }) {
  return (
    <>
      <h3>Finished</h3>
      <ul className="jb-list">
        {board.finished.map((t) => (
          <li key={t.id}>
            <b>{t.title}</b>
            <small>{cap(dayWords(t.done_on, board.today))}</small>
            <button type="button" onClick={() => press({ do: 'tick', value: { task: t, done: false } })}>
              Open again
            </button>
          </li>
        ))}
        {!board.finished.length && <li className="jb-none">Nothing finished yet. Tick a task and it lands here.</li>}
      </ul>
    </>
  )
}

function Options() {
  const [s, load, error] = useGet('/api/jarvis/settings')
  const [v, setV] = useState({})
  const [busy, setBusy] = useState(false)
  if (!s) return <Wait error={error} again={load} />
  const val = (k) => v[k] ?? s[k] ?? ''
  const save = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      await api('/api/jarvis/settings', { method: 'PUT', json: v })
      toast.ok('Saved')
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <h3>Briefing settings</h3>
      <form className="jb-form" onSubmit={save}>
        <label>
          City for the weather
          <input
            value={val('location')}
            onChange={(e) => setV({ ...v, location: e.target.value })}
            maxLength={80}
            placeholder="Jaipur"
          />
        </label>
        <label>
          News about
          <input
            value={val('news_topic')}
            onChange={(e) => setV({ ...v, news_topic: e.target.value })}
            maxLength={80}
            placeholder="technology"
          />
        </label>
        <label>
          Every day at
          <input
            type="time"
            value={val('digest_time')}
            disabled={!val('digest_enabled')}
            onChange={(e) => e.target.value && setV({ ...v, digest_time: e.target.value })}
          />
        </label>
        <label className="jb-check">
          <input
            type="checkbox"
            checked={Boolean(val('digest_enabled'))}
            onChange={(e) => setV({ ...v, digest_enabled: e.target.checked })}
          />
          Send me the daily briefing
        </label>
        <button type="submit" className="jb-go" disabled={busy || !Object.keys(v).length}>
          {busy ? <Loader2 size={16} className="spin" /> : <Check size={16} />} Save
        </button>
      </form>
    </>
  )
}

function TaskForm({ task, from = '', day = '', today, press, onClose }) {
  const [v, setV] = useState({
    title: task?.title || '',
    notes: task?.notes || '',
    from: task ? task.from : from,
    day: task ? task.day : day,
    time: task?.time || '',
    priority: task?.priority || 'normal',
  })
  const [busy, setBusy] = useState(false)
  const box = useRef(null)
  useEffect(() => box.current?.focus({ preventScroll: true }), [])
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value })
  const wrong = v.from && v.day && v.from > v.day ? 'The first day is after the last day.' : ''
  const save = async (e) => {
    e.preventDefault()
    if (wrong || !v.title.trim()) return
    setBusy(true)
    const long = v.from && v.day && v.from < v.day
    // a time without a day means today; a first day alone is the day itself
    const last = v.day || v.from || (v.time ? today : '')
    const ok = task
      ? await press(
          {
            do: 'save',
            value: {
              id: task.id,
              title: v.title.trim(),
              notes: v.notes,
              due: last && v.time ? `${last}T${v.time}` : last,
              start_day: long ? v.from : '',
              priority: v.priority,
            },
          },
          { tell: true },
        )
      : await press(
          { do: 'add', value: { ...v, title: v.title.trim(), from: long ? v.from : '', day: last } },
          { tell: true },
        )
    setBusy(false)
    if (ok) onClose()
  }
  return (
    <>
      <h3>
        {task
          ? 'Change this task'
          : `New task${day ? `: ${from && from !== day ? `${dayWords(from, today)} to ` : ''}${dayWords(day, today)}` : ''}`}
        <button type="button" onClick={onClose}>
          <X size={16} /> Close
        </button>
      </h3>
      <form className="jb-form" onSubmit={save}>
        <label className="wide">
          Task
          <input ref={box} value={v.title} onChange={set('title')} maxLength={300} required />
        </label>
        <label>
          First day
          <input type="date" value={v.from} onChange={set('from')} />
        </label>
        <label>
          Last day
          <input type="date" value={v.day} onChange={set('day')} />
        </label>
        <label>
          Alarm at
          <input type="time" value={v.time} onChange={set('time')} />
        </label>
        <label>
          Priority
          <select value={v.priority} onChange={set('priority')}>
            <option value="high">High</option>
            <option value="normal">Normal</option>
            <option value="low">Low</option>
          </select>
        </label>
        <label className="wide">
          Notes
          <input value={v.notes} onChange={set('notes')} maxLength={2000} />
        </label>
        {wrong && <p className="jb-clash">{wrong}</p>}
        <div className="jb-acts">
          <button type="submit" className="jb-go" disabled={busy || Boolean(wrong) || !v.title.trim()}>
            {busy ? <Loader2 size={16} className="spin" /> : <Check size={16} />} Save
          </button>
          {task && (
            <button
              type="button"
              className="bad"
              onClick={async () => (await press({ do: 'delete', value: task })) && onClose()}
            >
              <Trash2 size={16} /> Delete
            </button>
          )}
        </div>
      </form>
    </>
  )
}

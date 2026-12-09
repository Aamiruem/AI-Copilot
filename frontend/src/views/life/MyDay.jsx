// My Day: progress at a glance, the one thing to do now, a time-blocked plan, today's tasks, habits, water,
// money and deadlines. All of it from your own records.
import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  Circle,
  Droplets,
  Flame,
  Lightbulb,
  ListTodo,
  Plus,
  ShoppingCart,
  Trash2,
  Wallet,
  Zap,
} from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Bar, Empty, Ring, Section, TASK_CATEGORIES, label, money, save, useLife } from './shared'

function AddTask({ onDone }) {
  const [f, setF] = useState({ title: '', when: 'today', time: '', priority: 'normal', category: 'personal' })
  const submit = async (e) => {
    e.preventDefault()
    if (!f.title.trim()) return
    const base = new Date()
    if (f.when === 'tomorrow') base.setDate(base.getDate() + 1)
    const day = base.toLocaleDateString('en-CA')
    const due = f.when === 'anytime' ? '' : f.time ? `${day}T${f.time}` : day
    const r = await save('tasks', { title: f.title.trim(), due, priority: f.priority, category: f.category })
    if (r) {
      setF({ ...f, title: '', time: '' })
      onDone()
    }
  }
  return (
    <form className="lf-add" onSubmit={(e) => void submit(e)} aria-label="Add a task">
      <label className="sr-only" htmlFor="lf-task">
        New task
      </label>
      <input
        id="lf-task"
        value={f.title}
        onChange={(e) => setF({ ...f, title: e.target.value })}
        placeholder="Add a task…"
        maxLength={300}
      />
      <select aria-label="When" value={f.when} onChange={(e) => setF({ ...f, when: e.target.value })}>
        <option value="today">Today</option>
        <option value="tomorrow">Tomorrow</option>
        <option value="anytime">Anytime</option>
      </select>
      <input
        type="time"
        aria-label="Time (optional)"
        value={f.time}
        onChange={(e) => setF({ ...f, time: e.target.value })}
        disabled={f.when === 'anytime'}
      />
      <select aria-label="Priority" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>
        {['low', 'normal', 'high', 'urgent'].map((p) => (
          <option key={p} value={p}>
            {label(p)}
          </option>
        ))}
      </select>
      <select aria-label="Category" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
        {TASK_CATEGORIES.map((c) => (
          <option key={c} value={c}>
            {label(c)}
          </option>
        ))}
      </select>
      <button className="btn primary sm" disabled={!f.title.trim()}>
        <Plus size={14} aria-hidden="true" /> Add
      </button>
    </form>
  )
}

function TaskRow({ t, refresh }) {
  const done = t.status === 'done'
  return (
    <li className={`lf-task${done ? ' done' : ''}${t.overdue ? ' overdue' : ''}`}>
      <button
        className="lf-check"
        onClick={() =>
          void save('tasks', { status: done ? 'open' : 'done' }, { id: t.id, done: refresh, ok: done ? '' : 'Done!' })
        }
        aria-label={done ? `Mark ${t.title} not done` : `Mark ${t.title} done`}
        aria-pressed={done}
      >
        {done ? <CheckCircle2 size={18} /> : <Circle size={18} />}
      </button>
      <div className="lf-task-body">
        <span className="lf-task-title">{t.title}</span>
        <span className="lf-sub">
          {t.overdue && <b className="lf-red">Overdue · </b>}
          {t.due_day ? `${t.due_day}${t.due_time ? ` ${t.due_time}` : ''}` : 'Anytime'} · {label(t.category)}
          {t.estimate_min ? ` · ${t.estimate_min} min` : ''}
        </span>
      </div>
      {t.priority !== 'normal' && <span className={`lf-chip p-${t.priority}`}>{t.priority}</span>}
      <button
        className="btn sm ghost icon"
        onClick={() => void save('tasks', null, { id: t.id, method: 'DELETE', done: refresh })}
        aria-label={`Delete ${t.title}`}
      >
        <Trash2 size={14} />
      </button>
    </li>
  )
}

const KIND_ICON = { task: ListTodo, study: Lightbulb, break: Circle, appointment: CalendarClock }

export function MyDay({ version, refresh, ask }) {
  const { data: d, error } = useLife('/api/life/today', version)
  if (error) return <p className="lf-note warn">{error}</p>
  if (!d) return <p className="lf-empty">Loading your day…</p>
  const c = d.counts
  const totalToday = c.due_today + c.overdue + c.done_today
  const water = d.health.find((h) => h.kind === 'water')
  const habitsDone = d.plan.habits.filter((h) => h.done).length
  const monthBudget = d.money.budgets.reduce((s, b) => s + b.limit, 0)
  const open = [...d.tasks.overdue, ...d.tasks.due, ...d.tasks.anytime]
  const addWater = async () => {
    try {
      await api('/api/life/logs', { method: 'POST', json: { kind: 'water', amount: 1 } })
      refresh()
    } catch (e) {
      toast.err(e.message)
    }
  }
  return (
    <div className="lf-page">
      <div className="lf-stats">
        <div className="lf-stat">
          <Ring pct={totalToday ? (100 * c.done_today) / totalToday : 0} label="Tasks done today">
            <b>{c.done_today}</b>
          </Ring>
          <div>
            <strong>Tasks today</strong>
            <span className="lf-sub">
              {c.done_today} done · {c.due_today + c.overdue} left{c.overdue ? ` (${c.overdue} overdue)` : ''}
            </span>
          </div>
        </div>
        <div className="lf-stat">
          <Ring pct={d.plan.habits.length ? (100 * habitsDone) / d.plan.habits.length : 0} label="Habits done today">
            <b>{habitsDone}</b>
          </Ring>
          <div>
            <strong>Habits</strong>
            <span className="lf-sub">
              {d.plan.habits.length ? `${habitsDone} of ${d.plan.habits.length} done` : 'None yet'}
            </span>
          </div>
        </div>
        <div className="lf-stat">
          <Ring pct={water?.pct} label="Water today">
            <b>{water?.value ?? 0}</b>
          </Ring>
          <div>
            <strong>Water</strong>
            <span className="lf-sub">of {water?.target} glasses</span>
            <button className="btn sm" onClick={() => void addWater()}>
              <Droplets size={13} aria-hidden="true" /> +1 glass
            </button>
          </div>
        </div>
        <div className="lf-stat">
          <Ring pct={monthBudget ? (100 * d.money.expense) / monthBudget : 0} label="Budget used this month">
            <Wallet size={18} aria-hidden="true" />
          </Ring>
          <div>
            <strong>{money(d.today_spent)} today</strong>
            <span className="lf-sub">
              {money(d.money.expense)} this month{monthBudget ? ` of ${money(monthBudget)} budget` : ''}
            </span>
          </div>
        </div>
        <div className="lf-stat">
          <Ring pct={c.created_week ? Math.min(100, (100 * c.done_week) / c.created_week) : 0} label="Weekly focus">
            <Flame size={18} aria-hidden="true" />
          </Ring>
          <div>
            <strong>{c.done_week} done this week</strong>
            <span className="lf-sub">{c.created_week} added in 7 days</span>
          </div>
        </div>
      </div>

      <div className="lf-now">
        <Zap size={20} aria-hidden="true" />
        <div>
          <span className="lf-eyebrow">Do this now</span>
          <p>{d.next.task ? d.next.task.title : d.next.reply}</p>
          {d.next.reasons?.length > 0 && <span className="lf-sub">{d.next.reasons.join(' · ')}</span>}
        </div>
        {d.next.task && (
          <button
            className="btn sm primary"
            onClick={() => void save('tasks', { status: 'done' }, { id: d.next.task.id, done: refresh, ok: 'Done!' })}
          >
            <Check size={14} aria-hidden="true" /> Done
          </button>
        )}
      </div>

      <div className="lf-grid">
        <Section title="Today's plan" icon={CalendarClock} className="lf-span2">
          {d.plan.conflicts.map((x) => (
            <p key={x} className="lf-note warn">
              <AlertTriangle size={14} aria-hidden="true" /> Conflict: {x}
            </p>
          ))}
          {d.plan.blocks.length === 0 && d.plan.all_day.length === 0 ? (
            <Empty>Nothing planned yet. Add a task or say “start my day”.</Empty>
          ) : (
            <ol className="lf-timeline">
              {d.plan.all_day.map((e) => (
                <li key={e.ref} className="k-career">
                  <time>All day</time>
                  <span>{e.title}</span>
                </li>
              ))}
              {d.plan.blocks.map((b) => {
                const Icon = KIND_ICON[b.kind] || ListTodo
                return (
                  <li key={`${b.start}-${b.title}`} className={`k-${b.kind}`}>
                    <time>
                      {b.start}–{b.end}
                    </time>
                    <span>
                      <Icon size={14} aria-hidden="true" /> {b.title}
                    </span>
                    {b.why?.length > 0 && <em>{b.why[0]}</em>}
                  </li>
                )
              })}
            </ol>
          )}
          {d.plan.unscheduled.length > 0 && (
            <p className="lf-sub">Didn't fit today: {d.plan.unscheduled.map((u) => u.title).join(', ')}</p>
          )}
          <p className="lf-sub">{d.plan.note}</p>
        </Section>

        <Section
          title={`Tasks (${open.length} open)`}
          icon={ListTodo}
          className="lf-span2"
          action={
            open.length > 0 && (
              <button className="btn sm ghost" onClick={() => void ask('Move my unfinished tasks to tomorrow')}>
                Move unfinished to tomorrow
              </button>
            )
          }
        >
          <AddTask onDone={refresh} />
          {open.length === 0 && d.tasks.done.length === 0 && <Empty>No tasks yet.</Empty>}
          <ul className="lf-tasks">
            {open.map((t) => (
              <TaskRow key={t.id} t={t} refresh={refresh} />
            ))}
            {d.tasks.done.map((t) => (
              <TaskRow key={t.id} t={t} refresh={refresh} />
            ))}
          </ul>
        </Section>

        <Section title="Deadlines & suggestions" icon={Lightbulb}>
          {d.deadlines.length === 0 && d.suggestions.length === 0 && <Empty>Nothing coming up in 3 days.</Empty>}
          <ul className="lf-list">
            {d.deadlines.map((x) => (
              <li key={x}>
                <CalendarClock size={14} aria-hidden="true" /> {x}
              </li>
            ))}
            {d.suggestions.map((x) => (
              <li key={x} className="lf-tip-row">
                <Lightbulb size={14} aria-hidden="true" /> {x}
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Habits today" icon={Flame}>
          {d.plan.habits.length === 0 ? (
            <Empty>Add habits under Goals & habits.</Empty>
          ) : (
            <ul className="lf-habits">
              {d.plan.habits.map((h) => (
                <li key={h.id}>
                  <button
                    className={`lf-habit${h.done ? ' done' : ''}`}
                    aria-pressed={h.done}
                    onClick={async () => {
                      try {
                        await api(`/api/life/habits/${h.id}/check?done=${!h.done}`, { method: 'POST' })
                        refresh()
                      } catch (e) {
                        toast.err(e.message)
                      }
                    }}
                  >
                    {h.done ? <CheckCircle2 size={16} /> : <Circle size={16} />} {h.title}
                  </button>
                  <span className="lf-streak" title="Streak">
                    <Flame size={12} aria-hidden="true" /> {h.streak}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Budgets this month" icon={Wallet}>
          {d.money.budgets.length === 0 ? (
            <Empty>Set budgets under Money.</Empty>
          ) : (
            d.money.budgets.map((b) => (
              <div key={b.id} className="lf-budget">
                <span>
                  {label(b.category)}
                  <b>
                    {money(b.spent)} / {money(b.limit)}
                  </b>
                </span>
                <Bar pct={b.pct} state={b.state} />
              </div>
            ))
          )}
        </Section>

        <Section title="Shopping list" icon={ShoppingCart}>
          {d.shopping.length === 0 ? (
            <Empty>Empty. Say “add milk to my shopping list”.</Empty>
          ) : (
            <ul className="lf-list">
              {d.shopping.map((i) => (
                <li key={i.id}>
                  <button
                    className="lf-check"
                    onClick={() => void save('items', { done: true }, { id: i.id, done: refresh })}
                    aria-label={`Bought ${i.title}`}
                  >
                    <Circle size={15} />
                  </button>
                  {i.title}
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </div>
  )
}

// Goals & habits: goals with progress, habits with streaks, personal notes, important dates and the shopping list.
import {
  CalendarHeart,
  CheckCircle2,
  Circle,
  Flame,
  NotebookPen,
  Plus,
  ShoppingCart,
  Target,
  Trash2,
} from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { AREAS, Empty, Section, label, save, shortDay, useLife } from './shared'

function GoalForm({ onDone }) {
  const [f, setF] = useState({ title: '', area: 'personal', target_date: '', why: '' })
  return (
    <form
      className="lf-add"
      aria-label="Add a goal"
      onSubmit={async (e) => {
        e.preventDefault()
        if (await save('goals', f, { ok: 'Goal added.' })) {
          setF({ title: '', area: f.area, target_date: '', why: '' })
          onDone()
        }
      }}
    >
      <input
        aria-label="Goal"
        placeholder="A goal, e.g. Get a data analyst job"
        value={f.title}
        maxLength={200}
        onChange={(e) => setF({ ...f, title: e.target.value })}
      />
      <select aria-label="Area" value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })}>
        {AREAS.map((a) => (
          <option key={a} value={a}>
            {label(a)}
          </option>
        ))}
      </select>
      <input
        type="date"
        aria-label="Target date"
        value={f.target_date}
        onChange={(e) => setF({ ...f, target_date: e.target.value })}
      />
      <button className="btn sm primary" disabled={!f.title.trim()}>
        <Plus size={14} aria-hidden="true" /> Add goal
      </button>
    </form>
  )
}

function Goal({ g, refresh }) {
  const [p, setP] = useState(g.progress)
  return (
    <li className="lf-goal">
      <div className="lf-row lf-between">
        <strong>{g.title}</strong>
        <span className="lf-row">
          <span className={`lf-chip a-${g.area}`}>{g.area}</span>
          {g.target_date && <span className="lf-sub">by {shortDay(g.target_date)}</span>}
        </span>
      </div>
      <div className="lf-row">
        <label className="sr-only" htmlFor={`gp-${g.id}`}>
          Progress for {g.title}
        </label>
        <input
          id={`gp-${g.id}`}
          type="range"
          min="0"
          max="100"
          step="5"
          value={p}
          onChange={(e) => setP(Number(e.target.value))}
          onPointerUp={() => void save('goals', { progress: p }, { id: g.id, done: refresh })}
          onKeyUp={() => void save('goals', { progress: p }, { id: g.id, done: refresh })}
        />
        <b className="lf-num">{p}%</b>
        {g.status === 'active' ? (
          <button
            className="btn sm"
            onClick={() => void save('goals', { status: 'done', progress: 100 }, { id: g.id, done: refresh })}
          >
            Achieved
          </button>
        ) : (
          <span className="lf-chip ok">{g.status}</span>
        )}
        <button
          className="btn sm ghost icon"
          aria-label={`Delete goal ${g.title}`}
          onClick={() =>
            window.confirm(`Delete the goal “${g.title}”?`) &&
            void save('goals', null, { id: g.id, method: 'DELETE', done: refresh })
          }
        >
          <Trash2 size={14} />
        </button>
      </div>
    </li>
  )
}

function Items({ kind, version, refresh }) {
  const { data, reload } = useLife(`/api/life/items?item_kind=${kind}`, version)
  const [f, setF] = useState({ title: '', date: '', yearly: true })
  const rows = data || []
  const done = () => {
    void reload()
    refresh()
  }
  return (
    <>
      <form
        className="lf-add"
        aria-label={`Add ${kind}`}
        onSubmit={async (e) => {
          e.preventDefault()
          const body = { kind, title: f.title, ...(kind === 'date' ? { date: f.date, yearly: f.yearly } : {}) }
          if (kind === 'note') body.body = f.title
          if (await save('items', body)) {
            setF({ ...f, title: '', date: '' })
            done()
          }
        }}
      >
        <input
          aria-label={kind === 'date' ? 'What is it' : kind === 'note' ? 'Note' : 'Item'}
          placeholder={kind === 'date' ? "e.g. Mom's birthday" : kind === 'note' ? 'Write a note…' : 'e.g. Milk'}
          value={f.title}
          maxLength={300}
          onChange={(e) => setF({ ...f, title: e.target.value })}
        />
        {kind === 'date' && (
          <>
            <input
              type="date"
              aria-label="Date"
              required
              value={f.date}
              onChange={(e) => setF({ ...f, date: e.target.value })}
            />
            <label className="lf-inline">
              <input type="checkbox" checked={f.yearly} onChange={(e) => setF({ ...f, yearly: e.target.checked })} />{' '}
              Every year
            </label>
          </>
        )}
        <button className="btn sm" disabled={!f.title.trim() || (kind === 'date' && !f.date)}>
          <Plus size={14} aria-hidden="true" /> Add
        </button>
      </form>
      {rows.length === 0 ? (
        <Empty>Nothing here yet.</Empty>
      ) : (
        <ul className="lf-list">
          {rows.map((i) => (
            <li key={i.id} className={i.done ? 'done' : ''}>
              {kind === 'shopping' && (
                <button
                  className="lf-check"
                  aria-pressed={i.done}
                  aria-label={i.done ? `Not bought: ${i.title}` : `Bought ${i.title}`}
                  onClick={() => void save('items', { done: !i.done }, { id: i.id, done })}
                >
                  {i.done ? <CheckCircle2 size={15} /> : <Circle size={15} />}
                </button>
              )}
              <span className="lf-grow">
                {i.title}
                {kind === 'date' && (
                  <span className="lf-sub">
                    {' '}
                    · {shortDay(i.date)}
                    {i.yearly ? ' · yearly' : ''}
                  </span>
                )}
                {kind === 'note' && i.body && i.body !== i.title && <span className="lf-sub"> · {i.body}</span>}
              </span>
              <button
                className="btn sm ghost icon"
                aria-label={`Delete ${i.title}`}
                onClick={() => void save('items', null, { id: i.id, method: 'DELETE', done })}
              >
                <Trash2 size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

export function Goals({ version, refresh }) {
  const goals = useLife('/api/life/goals', version)
  const habits = useLife('/api/life/habits', version)
  const today = useLife('/api/life/plan', version)
  const [habit, setHabit] = useState({ title: '', cadence: 'daily', area: 'health' })
  const streaks = Object.fromEntries((today.data?.habits || []).map((h) => [h.id, h]))
  const all = () => {
    void goals.reload()
    void habits.reload()
    void today.reload()
    refresh()
  }
  const active = (goals.data || []).filter((g) => g.status !== 'done')
  const achieved = (goals.data || []).filter((g) => g.status === 'done')
  return (
    <div className="lf-page">
      <div className="lf-grid">
        <Section title="Goals" icon={Target} className="lf-span2">
          <GoalForm onDone={all} />
          {active.length === 0 && <Empty>No goals yet. What do you want to achieve this year?</Empty>}
          <ul className="lf-goals">
            {active.map((g) => (
              <Goal key={`${g.id}-${g.progress}`} g={g} refresh={all} />
            ))}
          </ul>
          {achieved.length > 0 && <p className="lf-sub">Achieved: {achieved.map((g) => g.title).join(' · ')}</p>}
        </Section>

        <Section title="Habits" icon={Flame}>
          <form
            className="lf-add"
            aria-label="Add a habit"
            onSubmit={async (e) => {
              e.preventDefault()
              if (await save('habits', habit, { ok: 'Habit added.' })) {
                setHabit({ ...habit, title: '' })
                all()
              }
            }}
          >
            <input
              aria-label="Habit"
              placeholder="e.g. Read 10 pages"
              value={habit.title}
              maxLength={160}
              onChange={(e) => setHabit({ ...habit, title: e.target.value })}
            />
            <select
              aria-label="How often"
              value={habit.cadence}
              onChange={(e) => setHabit({ ...habit, cadence: e.target.value })}
            >
              <option value="daily">Daily</option>
              <option value="weekdays">Weekdays</option>
              <option value="weekly">Weekly</option>
            </select>
            <button className="btn sm" disabled={!habit.title.trim()}>
              <Plus size={14} aria-hidden="true" /> Add
            </button>
          </form>
          {(habits.data || []).length === 0 ? (
            <Empty>No habits yet.</Empty>
          ) : (
            <ul className="lf-habits">
              {habits.data.map((h) => {
                const s = streaks[h.id]
                return (
                  <li key={h.id}>
                    {s ? (
                      <button
                        className={`lf-habit${s.done ? ' done' : ''}`}
                        aria-pressed={s.done}
                        onClick={async () => {
                          try {
                            await api(`/api/life/habits/${h.id}/check?done=${!s.done}`, { method: 'POST' })
                            all()
                          } catch (e) {
                            toast.err(e.message)
                          }
                        }}
                      >
                        {s.done ? <CheckCircle2 size={16} /> : <Circle size={16} />} {h.title}
                      </button>
                    ) : (
                      <span className="lf-habit off">{h.title} (not today)</span>
                    )}
                    <span className="lf-streak" title="Streak">
                      <Flame size={12} aria-hidden="true" /> {s?.streak ?? 0}
                    </span>
                    <button
                      className="btn sm ghost icon"
                      aria-label={`Delete habit ${h.title}`}
                      onClick={() =>
                        window.confirm(`Delete the habit “${h.title}” and its history?`) &&
                        void save('habits', null, { id: h.id, method: 'DELETE', done: all })
                      }
                    >
                      <Trash2 size={13} />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </Section>

        <Section title="Important dates" icon={CalendarHeart}>
          <Items kind="date" version={version} refresh={refresh} />
        </Section>
        <Section title="Notes" icon={NotebookPen}>
          <Items kind="note" version={version} refresh={refresh} />
        </Section>
        <Section title="Shopping list" icon={ShoppingCart}>
          <Items kind="shopping" version={version} refresh={refresh} />
        </Section>
      </div>
    </div>
  )
}

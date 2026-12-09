// Health & lifestyle: today's water, movement and sleep against simple targets, a 7-day view, and routine
// reminders. Organisation aids only, never medical advice.
import { BellRing, Droplets, Footprints, HeartPulse, Moon, Plus, Trash2, Wand2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { DayBars, Empty, Ring, Section, label, save, useLife } from './shared'

const QUICK = {
  water: [1, 'glass', Droplets],
  exercise: [15, 'min', HeartPulse],
  walk: [15, 'min', Footprints],
  sleep: [1, 'hour', Moon],
  steps: [1000, 'steps', Footprints],
}

export function Health({ version, refresh }) {
  const { data, error, reload } = useLife('/api/life/health', version)
  const [r, setR] = useState({ kind: 'custom', title: '', every_min: 60, start: '09:00', end: '21:00' })
  if (error) return <p className="lf-note warn">{error}</p>
  if (!data) return <p className="lf-empty">Loading…</p>
  const done = () => {
    void reload()
    refresh()
  }
  const log = async (kind, amount) => {
    try {
      await api('/api/life/logs', { method: 'POST', json: { kind, amount } })
      done()
    } catch (e) {
      toast.err(e.message)
    }
  }
  return (
    <div className="lf-page">
      <div className="lf-stats">
        {data.today.map((t) => {
          const [step, unit, Icon] = QUICK[t.kind]
          return (
            <div key={t.kind} className="lf-stat">
              <Ring pct={t.pct} label={`${label(t.kind)}: ${t.value} of ${t.target} ${t.unit}`}>
                <Icon size={18} aria-hidden="true" />
              </Ring>
              <div>
                <strong>
                  {t.value.toLocaleString('en-IN')} <span className="lf-sub">/ {t.target.toLocaleString('en-IN')}</span>
                </strong>
                <span className="lf-sub">
                  {label(t.kind)} ({t.unit})
                </span>
                <button className="btn sm" onClick={() => void log(t.kind, step)}>
                  <Plus size={13} aria-hidden="true" /> {step.toLocaleString('en-IN')} {unit}
                </button>
              </div>
            </div>
          )
        })}
      </div>
      <div className="lf-grid">
        <Section title="Last 7 days" icon={HeartPulse} className="lf-span2">
          <div className="lf-charts3">
            <DayBars title="Water (glasses)" rows={data.week} valueKey="water" height={90} />
            <DayBars title="Exercise + walk (min)" rows={data.week} valueKey="exercise" height={90} />
            <DayBars title="Sleep (hours)" rows={data.week} valueKey="sleep" height={90} />
          </div>
        </Section>
        <Section
          title="Routine reminders"
          icon={BellRing}
          className="lf-span2"
          action={
            <button
              className="btn sm ghost"
              onClick={async () => {
                try {
                  const x = await api('/api/life/routines/defaults', { method: 'POST' })
                  toast.ok(x.added ? `Added ${x.added} suggested routines.` : 'You already have them all.')
                  done()
                } catch (e) {
                  toast.err(e.message)
                }
              }}
            >
              <Wand2 size={13} aria-hidden="true" /> Suggested
            </button>
          }
        >
          {data.routines.length === 0 ? (
            <Empty>No reminders yet. Add the suggested ones: water, breaks, exercise and sleep.</Empty>
          ) : (
            <ul className="lf-list">
              {data.routines.map((x) => (
                <li key={x.id}>
                  <label className="lf-switch">
                    <input
                      type="checkbox"
                      checked={x.enabled}
                      onChange={(e) => void save('routines', { enabled: e.target.checked }, { id: x.id, done })}
                    />
                    <span className="sr-only">Enable {x.title}</span>
                  </label>
                  <span className="lf-grow">
                    {x.title}
                    <span className="lf-sub">
                      {' '}
                      · {x.every_min ? `every ${x.every_min} min, ${x.start}–${x.end}` : `daily at ${x.start}`}
                    </span>
                  </span>
                  <button
                    className="btn sm ghost icon"
                    aria-label={`Delete ${x.title}`}
                    onClick={() => void save('routines', null, { id: x.id, method: 'DELETE', done })}
                  >
                    <Trash2 size={13} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form
            className="lf-add"
            aria-label="Add a reminder"
            onSubmit={async (e) => {
              e.preventDefault()
              if (await save('routines', r, { ok: 'Reminder added.' })) {
                setR({ ...r, title: '' })
                done()
              }
            }}
          >
            <input
              aria-label="Reminder"
              placeholder="e.g. Eye break"
              value={r.title}
              maxLength={160}
              onChange={(e) => setR({ ...r, title: e.target.value })}
            />
            <select
              aria-label="How often"
              value={r.every_min}
              onChange={(e) => setR({ ...r, every_min: Number(e.target.value) })}
            >
              {[30, 45, 60, 90, 120, 0].map((m) => (
                <option key={m} value={m}>
                  {m ? `Every ${m} min` : 'Once a day'}
                </option>
              ))}
            </select>
            <input
              type="time"
              aria-label="From"
              value={r.start}
              onChange={(e) => setR({ ...r, start: e.target.value })}
            />
            <input type="time" aria-label="Until" value={r.end} onChange={(e) => setR({ ...r, end: e.target.value })} />
            <button className="btn sm" disabled={!r.title.trim()}>
              <Plus size={14} aria-hidden="true" /> Add
            </button>
          </form>
          <p className="lf-sub">Reminders arrive in your notifications (bell icon) inside the hours you set.</p>
        </Section>
      </div>
      <p className="lf-note">{data.disclaimer}</p>
    </div>
  )
}

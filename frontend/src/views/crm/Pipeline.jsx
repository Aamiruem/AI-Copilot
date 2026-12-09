// Deals pipeline (Kanban): drag a card to another column, or focus it and use the arrow keys (← / →) to move it
// a stage. Moving to Lost asks why. Totals and the weighted forecast are plain arithmetic over entered values.
import { Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Chip, money, STAGE_TONE } from './shared'

const BLANK = { title: '', value: '', stage: 'new', expected_close: '', probability: '' }

export function Pipeline() {
  const [board, setBoard] = useState(null)
  const [dragging, setDragging] = useState(null)
  const [over, setOver] = useState(null)
  const [form, setForm] = useState(null)
  const [announce, setAnnounce] = useState('')

  const load = useCallback(
    () =>
      api('/api/crm/deals')
        .then(setBoard)
        .catch((e) => toast.err(e.message)),
    [],
  )
  useEffect(() => {
    void load()
  }, [load])

  const move = async (deal, stage, position = 0) => {
    if (stage === deal.stage && position === deal.position) return
    let lost_reason = ''
    if (stage === 'lost') {
      lost_reason = window.prompt(`Why was "${deal.title}" lost?`) || ''
      if (!lost_reason.trim()) return
    }
    try {
      await api(`/api/crm/deals/${deal.id}/move`, { method: 'POST', json: { stage, position, lost_reason } })
      setAnnounce(`${deal.title} moved to ${stage}.`)
      void load()
    } catch (e) {
      toast.err(e.message)
    }
  }
  const remove = async (deal) => {
    if (!window.confirm(`Delete the deal "${deal.title}"?`)) return
    try {
      await api(`/api/crm/deals/${deal.id}`, { method: 'DELETE' })
      void load()
    } catch (e) {
      toast.err(e.message)
    }
  }
  const create = async (e) => {
    e.preventDefault()
    try {
      await api('/api/crm/deals', {
        method: 'POST',
        json: {
          title: form.title,
          value: Number(form.value) || 0,
          stage: form.stage,
          expected_close: form.expected_close,
          probability: form.probability === '' ? null : Number(form.probability),
        },
      })
      setForm(null)
      void load()
    } catch (err) {
      toast.err(err.message)
    }
  }

  if (!board) return <p className="crm-empty">Loading pipeline…</p>
  const ids = board.stages.map((s) => s.id)
  return (
    <div className="crm-stack">
      <div className="crm-toolbar">
        <div className="crm-forecast">
          {board.forecast.currencies.map((c) => (
            <span key={c.currency}>
              Open {money(c.open_pipeline, c.currency)} · weighted <strong>{money(c.weighted, c.currency)}</strong> ·
              won this month {money(c.won_this_month, c.currency)}
            </span>
          ))}
          <span className="crm-sub">{board.forecast.method}</span>
        </div>
        <button className="btn sm primary" onClick={() => setForm(form ? null : BLANK)}>
          <Plus size={14} aria-hidden="true" /> New deal
        </button>
      </div>
      {form && (
        <form className="crm-card crm-form" onSubmit={(e) => void create(e)} aria-label="New deal">
          <label>
            Title
            <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </label>
          <label>
            Value (₹)
            <input
              inputMode="decimal"
              value={form.value}
              onChange={(e) => setForm({ ...form, value: e.target.value })}
            />
          </label>
          <label>
            Stage
            <select value={form.stage} onChange={(e) => setForm({ ...form, stage: e.target.value })}>
              {board.stages
                .filter((s) => s.id !== 'lost')
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Expected close
            <input
              type="date"
              value={form.expected_close}
              onChange={(e) => setForm({ ...form, expected_close: e.target.value })}
            />
          </label>
          <label>
            Probability override (%)
            <input
              inputMode="numeric"
              placeholder="stage default"
              value={form.probability}
              onChange={(e) => setForm({ ...form, probability: e.target.value })}
            />
          </label>
          <div className="crm-row">
            <button className="btn sm primary" disabled={!form.title.trim()}>
              Create deal
            </button>
            <button type="button" className="btn sm ghost" onClick={() => setForm(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
      <div className="crm-board">
        {board.stages.map((col) => (
          <section
            key={col.id}
            className={`crm-col${over === col.id ? ' over' : ''}`}
            aria-label={`${col.label}: ${col.count} deals`}
            onDragOver={(e) => {
              e.preventDefault()
              setOver(col.id)
            }}
            onDragLeave={() => setOver(null)}
            onDrop={(e) => {
              e.preventDefault()
              setOver(null)
              if (dragging) void move(dragging, col.id, col.deals.length)
              setDragging(null)
            }}
          >
            <header>
              <Chip tone={STAGE_TONE[col.id]}>{col.label}</Chip>
              <span className="crm-sub">
                {col.count} · {money(col.total)} · {col.probability}%
              </span>
            </header>
            {col.deals.map((d) => (
              <article
                key={d.id}
                className="crm-dealcard"
                draggable
                tabIndex={0}
                aria-label={`${d.title}, ${money(d.value, d.currency)}, ${col.label}. Use left and right arrows to move.`}
                onDragStart={() => setDragging(d)}
                onDragEnd={() => setDragging(null)}
                onKeyDown={(e) => {
                  const i = ids.indexOf(d.stage)
                  if (e.key === 'ArrowRight' && i < ids.length - 1) void move(d, ids[i + 1], 0)
                  if (e.key === 'ArrowLeft' && i > 0) void move(d, ids[i - 1], 0)
                }}
              >
                <strong>{d.title}</strong>
                <span>{money(d.value, d.currency)}</span>
                <span className="crm-sub">
                  {d.probability}% ({d.probability_source}) · weighted {money(d.weighted, d.currency)}
                </span>
                {d.customer && <span className="crm-sub">{d.customer.name}</span>}
                {d.expected_close && <span className="crm-sub">Close by {d.expected_close}</span>}
                {d.lost_reason && <span className="crm-sub">Lost: {d.lost_reason}</span>}
                <button className="icon-btn" aria-label={`Delete deal ${d.title}`} onClick={() => void remove(d)}>
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              </article>
            ))}
          </section>
        ))}
      </div>
    </div>
  )
}

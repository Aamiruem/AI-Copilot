// Reviews: generate and replay morning briefings, tomorrow plans, night reviews and weekly / monthly reviews, and
// download all your My Life data.
import { BookOpenCheck, CalendarCheck2, CalendarRange, Download, Loader2, Moon, Sunrise, Volume2 } from 'lucide-react'
import { useState } from 'react'
import { api, download } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Empty, Section, label, useLife } from './shared'

const KINDS = [
  ['morning', 'Morning briefing', Sunrise],
  ['tomorrow', 'Tomorrow plan', CalendarCheck2],
  ['night', 'Night review', Moon],
  ['weekly', 'Weekly review', CalendarRange],
  ['monthly', 'Monthly review', BookOpenCheck],
]

export function Reviews({ version, refresh, speak }) {
  const [kind, setKind] = useState('')
  const { data, reload } = useLife(`/api/life/reviews${kind ? `?kind=${kind}` : ''}`, version)
  const [busy, setBusy] = useState('')
  const make = async (k) => {
    setBusy(k)
    try {
      const r = await api(`/api/life/briefing/${k}`, { method: 'POST' })
      speak(r.text)
      void reload()
      refresh()
    } catch (e) {
      toast.err(e.message)
    } finally {
      setBusy('')
    }
  }
  return (
    <div className="lf-page">
      <div className="lf-row lf-wrap">
        {KINDS.map(([k, l, Icon]) => (
          <button key={k} className="btn" onClick={() => void make(k)} disabled={Boolean(busy)}>
            {busy === k ? <Loader2 size={15} className="lf-spin" /> : <Icon size={15} aria-hidden="true" />} {l}
          </button>
        ))}
        <button
          className="btn ghost"
          onClick={() => download('/api/life/export', 'my-life.json').catch((e) => toast.err(e.message))}
        >
          <Download size={15} aria-hidden="true" /> Export my data
        </button>
      </div>
      <Section
        title="Saved briefings & reviews"
        icon={BookOpenCheck}
        action={
          <select aria-label="Show" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">All</option>
            {KINDS.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        }
      >
        {(data || []).length === 0 ? (
          <Empty>Nothing yet. Start with “Start my day” at the top.</Empty>
        ) : (
          <ul className="lf-reviews">
            {data.map((r) => (
              <li key={r.id}>
                <div className="lf-row lf-between">
                  <strong>
                    {label(r.kind)} · {r.period}
                  </strong>
                  <button className="btn sm ghost" onClick={() => speak(r.text)}>
                    <Volume2 size={13} aria-hidden="true" /> Listen
                  </button>
                </div>
                <p>{r.text}</p>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  )
}

// Ready-made automations with a switch each. They are the server's recommended workflows (/api/workflow-templates,
// starter: true); switching one on saves it to your account, and from then on it runs by itself at its time.
import { Loader2, Play, Workflow, Zap } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'

const pic = (name) => `${import.meta.env.BASE_URL}images/home-${name}.webp`
const PICTURE = {
  'daily-briefing': 'tasks',
  'tech-news': 'workspace',
  'evening-wrap': 'sky-900',
  'weekly-review': 'jobs',
}
const clock = (hm) => {
  const [h, m] = hm.split(':').map(Number)
  return new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}
const every = (w) =>
  w.trigger === 'daily'
    ? `Every day at ${clock(w.daily_time)}`
    : w.interval_minutes === 10080
      ? 'Once a week'
      : `Every ${Math.round(w.interval_minutes / 60)} hours`
const offset = () => -new Date().getTimezoneOffset()

export function AutomationsPanel({ go }) {
  const [templates, setTemplates] = useState(null)
  const [mine, setMine] = useState([])
  const [busy, setBusy] = useState('')
  const [failed, setFailed] = useState(false)
  const load = useCallback(
    () =>
      Promise.all([api('/api/workflow-templates'), api('/api/workflows')])
        .then(([t, w]) => {
          setTemplates(t.filter((x) => x.starter))
          setMine(w)
          setFailed(false)
        })
        .catch(() => setFailed(true)),
    [],
  )
  useEffect(() => {
    void load()
  }, [load])

  const change = async (id, job, done) => {
    setBusy(id)
    try {
      await job()
      toast.ok(done)
    } catch (e) {
      toast.err(e.message)
    } finally {
      await load()
      setBusy('')
    }
  }
  const put = (w, enabled) =>
    api(`/api/workflows/${w.id}`, { method: 'PUT', json: { ...w, enabled, utc_offset_minutes: offset() } })
  const create = (t) =>
    api('/api/workflows', {
      method: 'POST',
      json: {
        name: t.name,
        description: t.description,
        trigger: t.trigger,
        interval_minutes: t.interval_minutes ?? 1440,
        daily_time: t.daily_time ?? '09:00',
        utc_offset_minutes: offset(),
        steps: t.steps,
      },
    })
  const cards = (templates || []).map((t) => ({ t, w: mine.find((x) => x.name === t.name) }))
  const off = cards.filter(({ w }) => !w?.enabled)
  const switchOne = ({ t, w }) => (w ? put(w, !w.enabled) : create(t))

  return (
    <section className="jx-panel" aria-label="Automations">
      <div className="jx-panel-head">
        <h2>
          <Workflow size={18} aria-hidden="true" /> Automations
        </h2>
        <div className="jx-row">
          {off.length > 0 && (
            <button
              type="button"
              className="jx-btn on"
              disabled={Boolean(busy)}
              onClick={() =>
                change(
                  'all',
                  async () => {
                    for (const c of off) await switchOne(c)
                  },
                  'All automations are on. They now run by themselves.',
                )
              }
            >
              {busy === 'all' ? <Loader2 size={16} className="jx-spin" /> : <Zap size={16} />} Turn all on
            </button>
          )}
          <button type="button" className="jx-btn" onClick={() => go('jobs')}>
            Make my own
          </button>
        </div>
      </div>
      {!templates && !failed && <p className="jx-muted">Loading…</p>}
      {failed && !templates && <p className="jx-muted">The automations could not be loaded. Refresh the page.</p>}
      <div className="jx-autos">
        {cards.map(({ t, w }) => {
          const on = Boolean(w?.enabled)
          return (
            <article key={t.id} className={`jx-auto ${on ? 'on' : ''}`}>
              <img src={pic(PICTURE[t.id] || 'jobs')} width={480} height={240} alt="" loading="lazy" />
              <div>
                <h3>{t.name}</h3>
                <p>{t.description}</p>
                <span className="jx-auto-row">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={on}
                    aria-label={t.name}
                    className="jx-switch"
                    disabled={Boolean(busy)}
                    onClick={() =>
                      change(t.id, () => switchOne({ t, w }), on ? `${t.name} is off.` : `${t.name} is on.`)
                    }
                  >
                    <i />
                  </button>
                  <small>{busy === t.id ? 'Saving…' : on ? every(w) : 'Off'}</small>
                  {w && (
                    <button
                      type="button"
                      className="jx-btn"
                      disabled={Boolean(busy)}
                      onClick={() =>
                        change(
                          `run-${t.id}`,
                          () => api(`/api/workflows/${w.id}/run`, { method: 'POST' }),
                          `${t.name} is running. The result appears under Tasks.`,
                        )
                      }
                    >
                      <Play size={14} /> Run now
                    </button>
                  )}
                </span>
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}

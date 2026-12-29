import { Download, LineChart, Lightbulb, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { api, download } from '../../lib/api'
import { toast } from '../../lib/toast'
import { PostDetail } from './PostDetail'
import { METRIC_LABEL, PlatformName, platformById, useSocialRef } from './shared'

/** Weekly bars for one measure (one series, one axis). Hover or focus a bar for its exact value. */
function WeekBars({ weeks, field, label, unit }) {
  const [hover, setHover] = useState(null)
  const max = Math.max(1, ...weeks.map((w) => w[field]))
  return (
    <figure className="sbars-fig">
      <figcaption>{label}</figcaption>
      <div className="sbars" role="img" aria-label={`${label} per week`}>
        {weeks.map((w, i) => {
          const value = w[field]
          const date = new Date(w.week).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
          return (
            <div
              key={w.week}
              className="sbar-col"
              tabIndex={0}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
            >
              {hover === i && (
                <span className="sbar-tip" role="tooltip">
                  Week of {date}: <b>{value.toLocaleString()}</b> {unit}
                </span>
              )}
              <i style={{ height: `${(value / max) * 100}%` }} className={value ? '' : 'zero'} />
              <small>{date}</small>
            </div>
          )
        })}
      </div>
      <table className="sr-only">
        <caption>{label}</caption>
        <tbody>
          {weeks.map((w) => (
            <tr key={w.week}>
              <th>{w.week}</th>
              <td>{w[field]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}

function Breakdown({ rows, nameOf }) {
  const max = Math.max(1, ...rows.map((r) => r.avg_engagement || 0))
  if (!rows.length) return <p className="muted small">No published posts in this period.</p>
  return (
    <table className="table compact">
      <thead>
        <tr>
          <th>Name</th>
          <th>Posts</th>
          <th>Measured</th>
          <th>Total engagement</th>
          <th>Average per post</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td>{nameOf(r.key)}</td>
            <td>{r.posts}</td>
            <td>{r.measured}</td>
            <td>{r.engagement.toLocaleString()}</td>
            <td>
              {r.avg_engagement == null ? (
                <span className="muted">no data</span>
              ) : (
                <span className="inline-bar">
                  <span style={{ width: `${(r.avg_engagement / max) * 100}%` }} />
                  {r.avg_engagement}
                </span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** Performance from the numbers the platforms report — nothing estimated, sparse data said so. */
export function SocialAnalytics({ go }) {
  const ref = useSocialRef()
  const [days, setDays] = useState(30)
  const [data, setData] = useState(null)
  const [report, setReport] = useState(null)
  const [period, setPeriod] = useState('week')
  const [open, setOpen] = useState(null)
  const load = useCallback(() => {
    api(`/api/social/analytics?days=${days}`)
      .then(setData)
      .catch((e) => toast.err(e))
  }, [days])
  useEffect(() => {
    load()
  }, [load])
  useEffect(() => {
    api(`/api/social/report?period=${period}`)
      .then(setReport)
      .catch(() => {})
  }, [period])

  const name = (id) => platformById(ref, id)?.name || id
  const tiles = data
    ? [
        ['Published posts', data.published],
        ['With metrics', data.measured],
        ['Engagements', data.engagement.toLocaleString()],
        ['Reach / impressions', data.reach != null ? data.reach.toLocaleString() : '—'],
        ['Engagement rate', data.engagement_rate != null ? `${data.engagement_rate}%` : '—'],
        ['Leads from social', data.leads],
        ['Failed posts', data.failed],
      ]
    : []
  const delta = (n) => (n > 0 ? `+${n}` : String(n))
  return (
    <div className="page social-page">
      <PageHeader id="social-analytics" cards={false} />
      <div className="row wrap toolbar" style={{ gap: 8 }}>
        <div className="seg" role="group" aria-label="Period">
          {[7, 30, 90].map((d) => (
            <button key={d} className={days === d ? 'on' : ''} aria-pressed={days === d} onClick={() => setDays(d)}>
              {d} days
            </button>
          ))}
        </div>
        <button className="btn ghost" onClick={load}>
          <RefreshCw size={15} /> Refresh
        </button>
        <button
          className="btn ghost"
          onClick={() => download(`/api/social/report.csv?days=${days}`, `social-${days}d.csv`)}
        >
          <Download size={15} /> Download CSV
        </button>
      </div>
      {!data ? (
        <div className="skeleton" style={{ height: 160 }} />
      ) : !data.published && !data.failed && !data.leads ? (
        <div className="vid-empty">
          <LineChart size={28} />
          <b>Nothing published in the last {days} days</b>
          <p className="muted small">
            When a post goes out, its views, likes and comments are read from the platform and shown here, with your
            best posting times. Sandbox test posts are not counted.
          </p>
          <div className="row wrap" style={{ gap: 8, justifyContent: 'center' }}>
            <button className="btn primary" onClick={() => go('social-create')}>
              Create a post
            </button>
            <button className="btn" onClick={() => go('social-video')}>
              Make a video
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="kpi-grid">
            {tiles.map(([label, value]) => (
              <div key={label} className="kpi-tile">
                <small>{label}</small>
                <b>{value}</b>
              </div>
            ))}
          </div>
          {data.insights.length > 0 && (
            <section className="panel stack">
              <h3>
                <Lightbulb size={15} /> What the data says
              </h3>
              <ul className="plain stack" style={{ gap: 6 }}>
                {data.insights.map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
            </section>
          )}
          <div className="grid-2">
            <section className="panel">
              <WeekBars weeks={data.weeks} field="posts" label="Posts published" unit="posts" />
            </section>
            <section className="panel">
              <WeekBars weeks={data.weeks} field="engagement" label="Engagements" unit="engagements" />
            </section>
          </div>
          <div className="grid-2">
            <section className="panel stack">
              <h3>By platform</h3>
              <div className="table-wrap">
                <Breakdown rows={data.by_platform} nameOf={(k) => <PlatformName id={k} name={name(k)} size={18} />} />
              </div>
            </section>
            <section className="panel stack">
              <h3>By content type</h3>
              <div className="table-wrap">
                <Breakdown rows={data.by_category} nameOf={(k) => k} />
              </div>
            </section>
          </div>
          <div className="grid-2">
            <section className="panel stack">
              <h3>Best-performing posts</h3>
              {data.top_posts.length === 0 ? (
                <p className="muted small">No measured posts yet.</p>
              ) : (
                <ol className="rank-list">
                  {data.top_posts.map((p) => (
                    <li key={p.id}>
                      <button className="linkish" onClick={() => setOpen(p.id)}>
                        <PlatformName id={p.platform} name={p.title} size={18} />
                      </button>
                      <small className="muted">
                        {Object.entries(p.metrics)
                          .map(([k, v]) => `${v.toLocaleString()} ${(METRIC_LABEL[k] || k).toLowerCase()}`)
                          .join(' · ')}
                      </small>
                    </li>
                  ))}
                </ol>
              )}
              {data.weak_posts.length > 0 && (
                <>
                  <h4>Weakest posts (learn from these)</h4>
                  <ul className="plain small">
                    {data.weak_posts.map((p) => (
                      <li key={p.id}>
                        <button className="linkish" onClick={() => setOpen(p.id)}>
                          {p.title}
                        </button>{' '}
                        <span className="muted">({name(p.platform)})</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
            <section className="panel stack">
              <h3>Best posting times</h3>
              {data.best_times.length ? (
                <table className="table compact">
                  <thead>
                    <tr>
                      <th>Slot (your time zone setting)</th>
                      <th>Posts</th>
                      <th>Average engagement</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.best_times.map((t) => (
                      <tr key={t.slot}>
                        <td>{t.slot}</td>
                        <td>{t.posts}</td>
                        <td>{t.avg_engagement}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="muted small">{data.best_times_note}</p>
              )}
              <h4>Leads by platform</h4>
              {Object.keys(data.leads_by_platform).length ? (
                <ul className="plain small">
                  {Object.entries(data.leads_by_platform).map(([k, n]) => (
                    <li key={k}>
                      {name(k)}: <b>{n}</b>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted small">No leads recorded in this period.</p>
              )}
            </section>
          </div>
          {report && (
            <section className="panel stack">
              <div className="panel-head">
                <h3>{period === 'week' ? 'Weekly' : 'Monthly'} report</h3>
                <div className="seg" role="group" aria-label="Report period">
                  {['week', 'month'].map((p) => (
                    <button
                      key={p}
                      className={period === p ? 'on' : ''}
                      aria-pressed={period === p}
                      onClick={() => setPeriod(p)}
                    >
                      {p === 'week' ? 'Last 7 days' : 'Last 30 days'}
                    </button>
                  ))}
                </div>
              </div>
              <div className="kpi-grid">
                <div className="kpi-tile">
                  <small>Published</small>
                  <b>{report.current.published}</b>
                  <small className="muted">{delta(report.change.published)} vs previous period</small>
                </div>
                <div className="kpi-tile">
                  <small>Engagements</small>
                  <b>{report.current.engagement.toLocaleString()}</b>
                  <small className="muted">{delta(report.change.engagement)} vs previous period</small>
                </div>
                <div className="kpi-tile">
                  <small>Leads</small>
                  <b>{report.current.leads}</b>
                </div>
                <div className="kpi-tile">
                  <small>Failed</small>
                  <b>{report.current.failed}</b>
                </div>
              </div>
              <p className="muted small">
                Generated {new Date(report.generated_at).toLocaleString()}. Sandbox test posts are excluded from every
                number on this page.
              </p>
            </section>
          )}
        </>
      )}
      {open && <PostDetail postId={open} onClose={() => setOpen(null)} onChanged={load} />}
    </div>
  )
}

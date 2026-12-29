import {
  AlertTriangle,
  Bot,
  CalendarDays,
  CheckCircle2,
  Circle,
  Clapperboard,
  Eye,
  History,
  ImagePlus,
  Loader2,
  PauseCircle,
  Upload,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { api } from '../../lib/api'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import { makeDailyVideo, modeText, savePlan } from './DailyVideo'
import { PostDetail, mediaUrl } from './PostDetail'
import { PlatformMark, StatusChip, fmtDate } from './shared'
import { VideoCard, useVideos } from './videoShared'

/** Studio home: make something, see today's video, approve what waits. Empty or zero panels stay hidden. */
export function SocialOverview({ go }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(null)
  const [busy, setBusy] = useState('')
  const [log, setLog] = useState(null)
  const { videos, load: loadVideos } = useVideos()
  const load = useCallback(() => {
    api('/api/social/overview')
      .then((d) => {
        setData(d)
        setError('')
      })
      .catch((e) => setError(e.message))
  }, [])
  useEffect(() => {
    load()
    // a video being made sends many progress events; they do not change anything on this page but the video list
    return live.on('social', (e) => e?.data?.event !== 'video.progress' && load())
  }, [load])

  const run = async (name, work) => {
    setBusy(name)
    try {
      await work()
      load()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const runAutopilot = () =>
    run('autopilot', async () => {
      const r = await api('/api/social/autopilot/run', { method: 'POST', json: {} })
      toast.ok(`${r.posts} posts written: ${r.scheduled} scheduled, ${r.awaiting_approval} need your approval`)
    })
  const togglePlan = (enabled) =>
    run('plan', async () => {
      await savePlan({ enabled })
      toast.ok(enabled ? 'Daily video is on' : 'Daily video is off')
    })
  const decide = (post, action) =>
    run(post.id, async () => {
      const done = await api(`/api/social/posts/${post.id}/${action}`, { method: 'POST', json: {} })
      if (action === 'approve' && done.status === 'scheduled') {
        toast.ok(`Approved, goes out ${fmtDate(done.scheduled_at)}`) // it already had a time: keep it
      } else if (action === 'approve') {
        try {
          const p = await api(`/api/social/posts/${post.id}/schedule`, { method: 'POST', json: {} })
          toast.ok(`Approved, goes out ${fmtDate(p.scheduled_at)}`)
        } catch (e) {
          toast.err(`Approved, but not scheduled yet: ${e.message}`)
        }
      } else toast.ok('Rejected')
    })

  const b = data?.by_status || {}
  const plan = data?.video_plan
  const stats = [
    ['Scheduled', b.scheduled, 'scheduled', ''],
    ['Published', b.success, 'success', 'green'],
    ['Publishing', (b.pending || 0) + (b.publishing || 0), 'pending,publishing', ''],
    ['Check these', b.verification_required, 'verification_required', 'amber'],
    ['Failed', b.failed, 'failed', 'red'],
    ['Drafts', b.draft, 'draft', ''],
  ].filter(([, n]) => n > 0)
  const steps = data
    ? [
        [data.accounts.length > 0, 'Connect a social account', 'social-accounts', 'Connect'],
        [data.llm_available, 'Connect an AI model to write for you', 'models', 'Connect'],
        [videos?.length > 0, 'Make your first video', 'social-video', 'Make'],
        [plan.enabled || data.autopilot_enabled, 'Turn on daily posting', 'social-settings', 'Set up'],
      ]
    : []
  const setup = steps.some(([done]) => !done)

  return (
    <div className="page social-page">
      <PageHeader id="social" cards={false} />
      {error && <div className="alert">{error}</div>}
      {data?.publishing_paused && (
        <div className="banner static">
          <PauseCircle size={15} />
          <span>All publishing is stopped. Nothing goes out until you resume it.</span>
          <button
            className="btn sm"
            disabled={busy === 'resume'}
            onClick={() =>
              run('resume', () => api('/api/social/publishing', { method: 'POST', json: { paused: false } }))
            }
          >
            Resume publishing
          </button>
        </div>
      )}
      <div className="start-grid">
        <button className="start-card main" onClick={() => go('social-video')}>
          <Clapperboard size={24} />
          <b>Make a video</b>
          <span>Give a topic. AI writes, speaks and captions it.</span>
        </button>
        <button className="start-card" onClick={() => go('social-video', { mode: 'upload' })}>
          <Upload size={24} />
          <b>Upload and edit</b>
          <span>Trim, reshape and add text to your own clip.</span>
        </button>
        <button className="start-card" onClick={() => go('social-create')}>
          <ImagePlus size={24} />
          <b>Create a post</b>
          <span>A caption for each platform and a graphic.</span>
        </button>
      </div>

      {!data ? (
        <div className="skeleton" style={{ height: 220 }} />
      ) : (
        <>
          {setup && (
            <section className="panel stack">
              <h3>Finish setting up</h3>
              <ul className="setup-list">
                {steps.map(([done, label, view, action]) => (
                  <li key={label} className={done ? 'done' : ''}>
                    {done ? <CheckCircle2 size={17} /> : <Circle size={17} />}
                    <span>{label}</span>
                    {!done && (
                      <button className="btn sm" onClick={() => go(view)}>
                        {action}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {stats.length > 0 && (
            <div className="stat-row">
              {stats.map(([label, n, status, tone]) => (
                <button key={label} className={`stat-pill ${tone}`} onClick={() => go('social-posts', status)}>
                  <b>{n}</b> {label}
                </button>
              ))}
            </div>
          )}

          <div className="home-cols">
            <div className="stack">
              {data.waiting.length > 0 && (
                <section className="panel stack">
                  <div className="panel-head">
                    <h3>Waiting for your OK ({b.pending_approval})</h3>
                    <button className="btn ghost sm" onClick={() => go('social-posts', 'pending_approval')}>
                      See all
                    </button>
                  </div>
                  <ul className="ok-list">
                    {data.waiting.map((p) => (
                      <li key={p.id}>
                        <button className="ok-open" onClick={() => setOpen(p.id)}>
                          {p.media?.slides?.[0] ? (
                            <img src={mediaUrl(p.media.slides[0])} alt="" loading="lazy" />
                          ) : (
                            <PlatformMark id={p.platform} size={44} />
                          )}
                          <span>
                            <b>{p.title || 'Untitled'}</b>
                            <small className="muted">{p.caption.slice(0, 120)}</small>
                            <small>
                              {p.platform_name}
                              {p.media?.video && ' · video'}
                              {p.risk_flags.length > 0 && <span className="warn-text">Read before approving</span>}
                            </small>
                          </span>
                        </button>
                        <div className="row" style={{ gap: 6 }}>
                          {p.risk_flags.length || !p.account_id || !p.can_publish ? (
                            <button className="btn sm" onClick={() => setOpen(p.id)}>
                              <Eye size={14} /> Review
                            </button>
                          ) : (
                            <button
                              className="btn sm primary"
                              disabled={!!busy}
                              onClick={() => decide(p, 'approve')}
                              aria-label={`Approve ${p.title}`}
                            >
                              {busy === p.id ? <Loader2 size={14} className="spin" /> : <CheckCircle2 size={14} />}{' '}
                              Approve
                            </button>
                          )}
                          <button
                            className="icon-btn"
                            disabled={!!busy}
                            onClick={() => decide(p, 'reject')}
                            aria-label={`Reject ${p.title}`}
                            title="Reject"
                          >
                            <XCircle size={15} />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {videos?.length > 0 && (
                <section className="panel stack">
                  <div className="panel-head">
                    <h3>Latest videos</h3>
                    <button className="btn ghost sm" onClick={() => go('social-video')}>
                      All videos
                    </button>
                  </div>
                  <div className="vid-grid compact">
                    {videos.slice(0, 4).map((v) => (
                      <VideoCard key={v.id} video={v} onOpen={(id) => go('social-video', { video: id })} />
                    ))}
                  </div>
                </section>
              )}
              {data.waiting.length === 0 && !videos?.length && (
                <section className="vid-empty panel">
                  <CheckCircle2 size={26} />
                  <b>Nothing is waiting for you</b>
                  <p className="muted small">Make a video or a post and it will show up here.</p>
                </section>
              )}
            </div>

            <div className="stack">
              <section className="panel stack">
                <div className="panel-head">
                  <h3>
                    <Clapperboard size={15} /> Daily video
                  </h3>
                  <label className="switch big">
                    <input
                      type="checkbox"
                      role="switch"
                      aria-label="Daily video"
                      checked={plan.enabled}
                      disabled={busy === 'plan'}
                      onChange={(e) => togglePlan(e.target.checked)}
                    />
                    {plan.enabled ? 'On' : 'Off'}
                  </label>
                </div>
                <p className="small">
                  {plan.enabled ? (
                    <>
                      Every day at <b>{plan.time}</b>.{' '}
                      {plan.topics.length > 0 ? `Next topic: ${plan.topics[0]}.` : 'The AI picks the topic.'}{' '}
                      {modeText(data.mode)}
                    </>
                  ) : (
                    'Turn it on and a new video is made for you every day.'
                  )}
                </p>
                <div className="row wrap" style={{ gap: 8 }}>
                  <button
                    className="btn sm"
                    disabled={!!busy || !data.llm_available}
                    onClick={() =>
                      run('daily', async () => {
                        await makeDailyVideo()
                        loadVideos()
                      })
                    }
                  >
                    {busy === 'daily' && <Loader2 size={14} className="spin" />} Make today’s now
                  </button>
                  <button className="btn sm ghost" onClick={() => go('social-settings')}>
                    Settings
                  </button>
                </div>
              </section>

              {data.accounts.length > 0 && (
                <section className="panel stack">
                  <div className="panel-head">
                    <h3>Accounts</h3>
                    <button className="btn ghost sm" onClick={() => go('social-accounts')}>
                      Manage
                    </button>
                  </div>
                  <div className="acc-row">
                    {data.accounts.map((a) => (
                      <span
                        key={a.id}
                        className={a.status === 'connected' ? 'ok' : 'bad'}
                        title={`${a.platform_name}: ${a.status}`}
                      >
                        <PlatformMark id={a.platform} size={26} />
                        <small>{a.handle || a.label}</small>
                        {a.status !== 'connected' && <AlertTriangle size={13} aria-label={a.status} />}
                      </span>
                    ))}
                  </div>
                </section>
              )}

              {data.upcoming.length > 0 && (
                <section className="panel stack">
                  <div className="panel-head">
                    <h3>
                      <CalendarDays size={15} /> Coming up
                    </h3>
                    <button className="btn ghost sm" onClick={() => go('social-calendar')}>
                      Calendar
                    </button>
                  </div>
                  <ul className="case-list">
                    {data.upcoming.map((p) => (
                      <li key={p.id}>
                        <button onClick={() => setOpen(p.id)}>
                          <PlatformMark id={p.platform} size={22} />
                          <span>
                            <b>{p.title}</b>
                            <small className="muted">{fmtDate(p.scheduled_at)}</small>
                          </span>
                          <StatusChip status={p.status} />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <div className="row wrap" style={{ gap: 8 }}>
                {data.accounts.length > 0 && (
                  <button className="btn sm ghost" disabled={!!busy || !data.llm_available} onClick={runAutopilot}>
                    {busy === 'autopilot' ? <Loader2 size={14} className="spin" /> : <Bot size={14} />} Write today’s
                    posts now
                  </button>
                )}
                {data.activity.length > 0 && (
                  <button
                    className="btn sm ghost"
                    aria-expanded={!!log}
                    onClick={() =>
                      log
                        ? setLog(null)
                        : api('/api/social/activity?limit=100')
                            .then(setLog)
                            .catch((e) => toast.err(e))
                    }
                  >
                    <History size={14} /> {log ? 'Hide history' : 'History'}
                  </button>
                )}
              </div>
            </div>
          </div>

          {log && (
            <section className="panel stack">
              <h3>History</h3>
              <ul className="timeline">
                {log.map((a) => (
                  <li key={a.id} className={a.level}>
                    {a.post_id ? (
                      <button className="linkish" onClick={() => setOpen(a.post_id)}>
                        <b>{a.event}</b>
                      </button>
                    ) : (
                      <b>{a.event}</b>
                    )}{' '}
                    {a.detail}
                    <small>{fmtDate(a.created_at)}</small>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      {open && <PostDetail postId={open} onClose={() => setOpen(null)} onChanged={load} />}
    </div>
  )
}

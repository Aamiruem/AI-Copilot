import { Bot, CalendarDays, Link2, Loader2, PenSquare, Sparkles } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { PageHero } from '../../components/Media'
import { api } from '../../lib/api'
import { IMAGES } from '../../lib/images'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import { PostDetail } from './PostDetail'
import { PlatformName, StatusChip, fmtDate } from './shared'

const MODE_LABEL = {
  approval: 'Approval mode — you approve every post',
  semi: 'Semi-automatic — safe categories go out on their own',
  autopilot: 'Autopilot — routine posts go out on their own',
}

/** Social media command center: status of every post, accounts, weekly targets and the activity log. */
export function SocialOverview({ go }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(null)
  const [running, setRunning] = useState(false)
  const [log, setLog] = useState(null)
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
    return live.on('social', load)
  }, [load])

  const runAutopilot = async () => {
    setRunning(true)
    try {
      const r = await api('/api/social/autopilot/run', { method: 'POST', json: {} })
      toast.ok(`Autopilot: ${r.posts} posts — ${r.scheduled} scheduled, ${r.awaiting_approval} need your approval`)
      load()
    } catch (e) {
      toast.err(e)
    } finally {
      setRunning(false)
    }
  }
  const b = data?.by_status || {}
  const kpis = [
    ['Needs approval', b.pending_approval, 'amber', 'pending_approval'],
    ['Scheduled', b.scheduled, 'cyan', 'scheduled'],
    ['Published (verified)', b.success, 'green', 'success'],
    ['Pending verification', (b.pending || 0) + (b.publishing || 0), 'violet', 'pending,publishing'],
    ['Verification required', b.verification_required, 'amber', 'verification_required'],
    ['Failed', b.failed, 'red', 'failed'],
    ['Drafts', b.draft, '', 'draft'],
    ['New leads', data?.leads.new, 'blue', null],
  ]
  return (
    <div className="page">
      <PageHero
        id="social"
        image={IMAGES.socialStudio}
        eyebrow="Create → review → publish → verify → analyse"
        title="Social media studio"
        sub="Research topics, write a separate post for every platform, design branded graphics, get approval, publish through official APIs — and only call a post published after it has been read back from the platform."
      >
        <button className="btn primary" onClick={() => go('social-create')}>
          <PenSquare size={15} /> Create content
        </button>
        <button className="btn" onClick={runAutopilot} disabled={running || !data?.llm_available}>
          {running ? <Loader2 size={15} className="spin" /> : <Bot size={15} />} Run autopilot now
        </button>
        <button className="btn ghost" onClick={() => go('social-accounts')}>
          <Link2 size={15} /> Accounts
        </button>
      </PageHero>
      {error && <div className="alert">{error}</div>}
      {data && !data.llm_available && (
        <div className="banner static">
          <Sparkles size={15} />
          <span>
            No language model is configured: you can still write, design, schedule, publish and verify posts. AI writing
            and autopilot need a model (AI Models page).
          </span>
        </div>
      )}
      {data && data.accounts.length === 0 && (
        <div className="banner static">
          <Link2 size={15} />
          <span>
            No accounts connected yet. Connect LinkedIn, X, Facebook, Instagram, Threads, Pinterest or Bluesky with
            tokens from their developer portals — or add a Sandbox account to try the whole workflow safely.
          </span>
          <button className="btn sm" onClick={() => go('social-accounts')}>
            Connect
          </button>
        </div>
      )}
      {!data ? (
        <div className="skeleton" style={{ height: 120 }} />
      ) : (
        <div className="kpi-grid">
          {kpis.map(([label, value, tone, status]) => (
            <button
              key={label}
              className={`kpi-tile kpi-btn tone-${tone || 'none'}`}
              onClick={() => (status ? go('social-posts', status) : go('social-leads'))}
            >
              <small>{label}</small>
              <b>{value ?? 0}</b>
            </button>
          ))}
        </div>
      )}
      {data && (
        <div className="grid-2">
          <section className="panel stack">
            <div className="panel-head">
              <h3>Automation</h3>
              <button className="btn ghost sm" onClick={() => go('social-settings')}>
                Change
              </button>
            </div>
            <p>
              <b>{MODE_LABEL[data.mode]}</b>
            </p>
            <p className="muted small">
              Daily autopilot is {data.autopilot_enabled ? 'on' : 'off'}. Posts with prices, promises, claims, politics,
              personal data or news always wait for your approval, in every mode.
            </p>
            <h4>This week vs. your targets</h4>
            {data.week_progress.length === 0 ? (
              <p className="muted small">No weekly targets set.</p>
            ) : (
              <ul className="progress-list">
                {data.week_progress.map((w) => (
                  <li key={w.platform}>
                    <PlatformName id={w.platform} name={w.name} size={20} />
                    <div
                      className="progress"
                      role="img"
                      aria-label={`${w.published} published and ${w.scheduled} scheduled of ${w.target}`}
                    >
                      <span className="done" style={{ width: `${Math.min(100, (w.published / w.target) * 100)}%` }} />
                      <span
                        className="planned"
                        style={{
                          width: `${Math.min(100 - Math.min(100, (w.published / w.target) * 100), (w.scheduled / w.target) * 100)}%`,
                        }}
                      />
                    </div>
                    <small>
                      {w.published} + {w.scheduled} / {w.target}
                    </small>
                  </li>
                ))}
              </ul>
            )}
            <p className="muted small">Targets are a guide, not a quota: quality first.</p>
          </section>
          <section className="panel stack">
            <div className="panel-head">
              <h3>Connected accounts</h3>
              <button className="btn ghost sm" onClick={() => go('social-accounts')}>
                Manage
              </button>
            </div>
            {data.accounts.length === 0 ? (
              <p className="muted">None yet.</p>
            ) : (
              <ul className="plain stack" style={{ gap: 8 }}>
                {data.accounts.map((a) => (
                  <li key={a.id} className="row" style={{ gap: 10, justifyContent: 'space-between' }}>
                    <PlatformName id={a.platform} name={`${a.platform_name} · ${a.handle || a.label}`} size={22} />
                    <span
                      className={`chip tiny ${a.status === 'connected' ? 'green' : a.status === 'expired' ? 'red' : 'amber'}`}
                    >
                      {a.status}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <div className="panel-head">
              <h3>
                <CalendarDays size={15} /> Coming up
              </h3>
              <button className="btn ghost sm" onClick={() => go('social-calendar')}>
                Calendar
              </button>
            </div>
            {data.upcoming.length === 0 ? (
              <p className="muted small">Nothing scheduled.</p>
            ) : (
              <ul className="case-list">
                {data.upcoming.map((p) => (
                  <li key={p.id}>
                    <button onClick={() => setOpen(p.id)}>
                      <PlatformName id={p.platform} name="" size={22} />
                      <span>
                        <b>{p.title}</b>
                        <small className="muted">{fmtDate(p.scheduled_at)}</small>
                      </span>
                      <StatusChip status={p.status} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
      {data && (
        <section className="panel stack">
          <div className="panel-head">
            <h3>Activity log</h3>
            <button
              className="btn ghost sm"
              onClick={() =>
                log
                  ? setLog(null)
                  : api('/api/social/activity?limit=200')
                      .then(setLog)
                      .catch((e) => toast.err(e))
              }
            >
              {log ? 'Show recent' : 'Show all'}
            </button>
          </div>
          {(log || data.activity).length === 0 ? (
            <p className="muted">
              Nothing yet. Everything the studio does — generation, approvals, publishing, verification, errors — is
              recorded here.
            </p>
          ) : (
            <ul className="timeline">
              {(log || data.activity).map((a) => (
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
          )}
        </section>
      )}
      {open && <PostDetail postId={open} onClose={() => setOpen(null)} onChanged={load} />}
    </div>
  )
}

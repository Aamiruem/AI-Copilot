// Publishing and security: the "Stop all publishing" switch, the publishing policy (you approve every upload, or
// automatic approval within limits you confirm) and the rules no policy can override. Stopping takes one click;
// resuming and enabling a policy always need an explicit confirmation.
import { CheckCircle2, Loader2, OctagonX, Play, Save, ShieldAlert, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { timeAgo } from '../../lib/agents'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'

export function Publishing({ go, onChanged }) {
  const [d, setD] = useState(null)
  const [f, setF] = useState(null)
  const [busy, setBusy] = useState('')
  const [confirmResume, setConfirmResume] = useState(false)
  const [error, setError] = useState('')

  const load = () =>
    api('/api/creator/policy')
      .then((r) => {
        setD(r)
        setF({ ...r.policy, confirm: false })
      })
      .catch((e) => setError(e.message))
  useEffect(() => {
    load()
    const onStop = () => load()
    window.addEventListener('publishing-changed', onStop)
    return () => window.removeEventListener('publishing-changed', onStop)
  }, [])

  if (error) return <div className="alert">{error}</div>
  if (!d || !f) return <p className="cs-dim">Loading publishing settings…</p>
  const paused = d.publishing.publishing_paused

  const setPaused = async (value) => {
    setBusy('switch')
    try {
      await api('/api/social/publishing', { method: 'POST', json: { paused: value } })
      toast.ok(value ? 'All publishing stopped.' : 'Publishing resumed.')
      setConfirmResume(false)
      await load()
      onChanged?.()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const stopEverything = async () => {
    setBusy('all')
    try {
      const r = await api('/api/creator/emergency-stop', { method: 'POST' })
      toast.ok(r.summary)
      await load()
      onChanged?.()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const savePolicy = async (e) => {
    e.preventDefault()
    setBusy('policy')
    try {
      const r = await api('/api/creator/policy', {
        method: 'PUT',
        json: {
          mode: f.mode,
          platforms: f.platforms,
          max_per_day: Number(f.max_per_day),
          min_quality: Number(f.min_quality),
          confirm: f.confirm,
        },
      })
      toast.ok(r.active ? 'Policy confirmed: clean packages are approved within your limits.' : 'Saved.')
      await load()
      onChanged?.()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy('')
    }
  }
  const toggle = (k) =>
    setF({ ...f, platforms: f.platforms.includes(k) ? f.platforms.filter((x) => x !== k) : [...f.platforms, k] })

  return (
    <div className="cs-col">
      <section className={`cs-card cs-switch ${paused ? 'stopped' : 'live'}`} aria-label="Publishing switch">
        <div className="cs-switch-state">
          {paused ? <OctagonX size={26} aria-hidden="true" /> : <CheckCircle2 size={26} aria-hidden="true" />}
          <div>
            <p className="cs-eyebrow">Publishing</p>
            <h2>{paused ? 'All publishing is stopped' : 'Publishing is on'}</h2>
            <p className="cs-dim">
              {paused
                ? `Stopped by ${d.publishing.paused_by || 'you'} ${timeAgo(d.publishing.paused_at)}. Nothing is sent to any platform; scheduled posts keep their place.`
                : 'Approved, scheduled posts go out to your connected accounts when due. Stopping takes effect at once.'}
            </p>
          </div>
        </div>
        {paused ? (
          confirmResume ? (
            <div className="cs-row">
              <span className="cs-dim">Scheduled posts that are already due will go out at the next check.</span>
              <button className="btn primary" disabled={busy === 'switch'} onClick={() => setPaused(false)}>
                <Play size={15} aria-hidden="true" /> Yes, resume publishing
              </button>
              <button className="btn ghost" onClick={() => setConfirmResume(false)}>
                Keep stopped
              </button>
            </div>
          ) : (
            <button className="btn" onClick={() => setConfirmResume(true)}>
              <Play size={15} aria-hidden="true" /> Resume publishing…
            </button>
          )
        ) : (
          <div className="cs-row">
            <button
              className="btn ghost danger"
              disabled={busy === 'all'}
              onClick={stopEverything}
              title="Also turns off the daily Social autopilot and pauses packages being prepared"
            >
              Stop all automations
            </button>
            <button className="btn danger" disabled={busy === 'switch'} onClick={() => setPaused(true)}>
              {busy === 'switch' ? (
                <Loader2 size={15} className="cs-spin" aria-hidden="true" />
              ) : (
                <OctagonX size={15} aria-hidden="true" />
              )}{' '}
              Stop all publishing
            </button>
          </div>
        )}
      </section>

      <form className="cs-card cs-policy" onSubmit={savePolicy} aria-label="Publishing policy">
        <h3>Publishing permission</h3>
        <div className="cs-options" role="radiogroup" aria-label="Publishing permission">
          {[
            ['approve_each', 'Ask me before every upload', 'Every package waits in the Approval Center.'],
            [
              'policy',
              'Automatic within a policy I authorise',
              'Clean packages inside your limits are approved without asking.',
            ],
          ].map(([k, label, sub]) => (
            <button
              type="button"
              key={k}
              role="radio"
              aria-checked={f.mode === k}
              className={`cs-option${f.mode === k ? ' on' : ''}`}
              onClick={() => setF({ ...f, mode: k, confirm: false })}
            >
              <span className="cs-option-mark" aria-hidden="true">
                {f.mode === k && <CheckCircle2 size={13} />}
              </span>
              <span>
                <b>{label}</b>
                {k === 'approve_each' && <em className="cs-rec">Recommended</em>}
                <small>{sub}</small>
              </span>
            </button>
          ))}
        </div>

        {f.mode === 'policy' && (
          <>
            <div className="cs-grid">
              <fieldset className="cs-platforms">
                <legend>May approve drafts for</legend>
                {[
                  ['instagram', 'Instagram'],
                  ['youtube', 'YouTube (draft only: upload stays manual)'],
                ].map(([k, l]) => (
                  <label key={k} className="cs-check">
                    <input type="checkbox" checked={f.platforms.includes(k)} onChange={() => toggle(k)} /> {l}
                  </label>
                ))}
              </fieldset>
              <label className="cs-field">
                <span>At most, per day</span>
                <select
                  className="cs-input"
                  value={f.max_per_day}
                  onChange={(e) => setF({ ...f, max_per_day: e.target.value })}
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n} package{n === 1 ? '' : 's'}
                    </option>
                  ))}
                </select>
              </label>
              <label className="cs-field">
                <span>
                  Minimum QA score <small>{f.min_quality}/100</small>
                </span>
                <input
                  type="range"
                  min={70}
                  max={100}
                  step={5}
                  value={f.min_quality}
                  onChange={(e) => setF({ ...f, min_quality: e.target.value })}
                />
              </label>
            </div>
            <label className="cs-check cs-confirm">
              <input type="checkbox" checked={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.checked })} />I
              authorise automatic approval of packages that pass QA at this score, on these platforms, up to this many a
              day. Everything else still waits for me.
            </label>
          </>
        )}
        <div className="cs-row">
          <button
            className="btn primary"
            disabled={busy === 'policy' || (f.mode === 'policy' && (!f.confirm || !f.platforms.length))}
          >
            <Save size={15} aria-hidden="true" /> Save
          </button>
          <span className="cs-dim" role="status">
            {d.policy.active
              ? `Policy active since ${timeAgo(d.policy.confirmed_at)} (confirmed by ${d.policy.confirmed_by}).`
              : 'You approve every upload.'}
          </span>
        </div>
      </form>

      <section className="cs-card" aria-label="Rules no policy can override">
        <h3>
          <ShieldCheck size={13} aria-hidden="true" /> Always asks you, whatever the policy
        </h3>
        <ul className="cs-rules">
          <li>The first publication: a policy never acts before you have approved one package yourself.</li>
          <li>
            Sensitive content: {d.sensitive.map((s) => s.label.toLowerCase()).join(', ')}. Detected in the topic,
            script, description, tags and captions.
          </li>
          <li>Posts with risk flags in Social (prices, guarantees, claims, news, personal data) or failing checks.</li>
          <li>Packages below the QA score, over the daily limit, or with critical QA findings.</li>
          <li>Anything while publishing is stopped.</li>
          <li>Edited content: changing an approved version withdraws its approval.</li>
        </ul>
        <p className="cs-dim">
          <ShieldAlert size={13} aria-hidden="true" /> Account tokens are stored encrypted and never shown. Every
          approval, policy change and stop is in the{' '}
          <button type="button" className="cs-textbtn" onClick={() => go?.('audit')}>
            activity log
          </button>
          .
        </p>
      </section>
    </div>
  )
}

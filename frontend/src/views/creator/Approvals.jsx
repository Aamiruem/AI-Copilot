// Approval Center: the only place content moves towards publishing. Approving one version creates Social drafts
// for the chosen platforms (nothing is uploaded); every decision is recorded against that exact version, and any
// later edit withdraws it so the new version must be approved again.
import {
  BadgeCheck,
  CalendarClock,
  CheckCircle2,
  Film,
  History,
  Loader2,
  PenLine,
  Send,
  ShieldAlert,
  ThumbsDown,
  Wand2,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { timeAgo } from '../../lib/agents'
import { api, getApiBase } from '../../lib/api'
import { toast } from '../../lib/toast'
import { DECIDE, LANG_NAME, mmss, QualityReport, StageChip, usePackage } from './shared'

const QUEUE = [
  ['Needs your decision', (p) => DECIDE.has(p.stage)],
  ['Approved', (p) => p.stage === 'approved' || p.stage === 'published'],
  ['Rejected', (p) => p.stage === 'rejected'],
]

export function Approvals({ packages, selected, setSelected, reload, onTab, go }) {
  const reviewable = packages.filter((p) => QUEUE.some(([, f]) => f(p)))
  const pick =
    selected && packages.some((p) => p.id === selected)
      ? selected
      : (reviewable.find((p) => DECIDE.has(p.stage)) || reviewable[0])?.id
  // keep the package on screen after a decision moves it to another group
  useEffect(() => {
    if (pick && pick !== selected) setSelected(pick)
  }, [pick, selected, setSelected])
  const groups = QUEUE.map(([label, f]) => [label, packages.filter(f)]).filter(([, list]) => list.length)
  if (!groups.length)
    return (
      <p className="cs-dim">
        Nothing to review yet. When the QA agent finishes a package it appears here, waiting for your decision.
      </p>
    )
  return (
    <div className="cs-pk">
      <div className="cs-pk-list" aria-label="Approval queue">
        {groups.map(([label, list]) => (
          <section key={label}>
            <h3>
              {label} ({list.length})
            </h3>
            <ul>
              {list.map((p) => (
                <li key={p.id}>
                  <button className={p.id === pick ? 'on' : ''} onClick={() => setSelected(p.id)}>
                    <b>{p.title || p.topic}</b>
                    <span className="cs-pk-meta">
                      <StageChip stage={p.stage} />
                      <small>
                        v{p.version}
                        {p.quality_score != null ? ` · QA ${p.quality_score}` : ''}
                      </small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {pick ? (
        <Review key={pick} id={pick} reload={reload} onTab={onTab} go={go} />
      ) : (
        <p className="cs-dim">Pick a package on the left to see its decision history.</p>
      )}
    </div>
  )
}

function Review({ id, reload, onTab, go }) {
  const { p, setP, live, error } = usePackage(id, () => reload())
  const [platforms, setPlatforms] = useState({ youtube: true, instagram: true })
  const [reason, setReason] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState('')
  const [history, setHistory] = useState([])
  const loadHistory = () =>
    api(`/api/creator/packages/${id}/approvals`)
      .then((r) => setHistory(r.approvals))
      .catch(() => {})
  useEffect(() => {
    loadHistory()
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (error && !p) return <div className="alert">{error}</div>
  if (!p) return <p className="cs-dim">Loading…</p>
  const c = p.content || {}
  const q = p.quality || {}
  const act = async (label, path, json, done) => {
    setBusy(label)
    try {
      const d = await api(`/api/creator/packages/${p.id}/${path}`, { method: 'POST', json })
      setP((old) => ({ ...old, ...d }))
      done?.(d)
      reload()
      loadHistory()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const chosen = Object.keys(platforms).filter((k) => platforms[k])
  const canApprove = p.stage === 'waiting_for_approval' && q.status !== 'fail' && chosen.length > 0 && !live
  const published = (p.posts || []).filter((x) => x.url)

  return (
    <article className="cs-pv" aria-label={`Review: ${p.topic}`}>
      <header className="cs-card cs-pv-head">
        <div>
          <p className="cs-eyebrow">
            Version {p.version} · {LANG_NAME[p.language] || p.language} · {p.topic}
          </p>
          <h2>{c.title || p.topic}</h2>
          <p className="cs-dim">
            {c.est_seconds ? `~${mmss(p.voice_seconds ?? c.est_seconds)} · ` : ''}
            {p.has_voice ? 'voiceover' : 'no voiceover'} · {p.thumbnail ? 'thumbnail' : 'no thumbnail'} ·{' '}
            {p.videos.length ? `${p.videos.join(' + ')} video` : 'no video'}
          </p>
        </div>
        <StageChip stage={p.stage} />
      </header>

      <div className="cs-two">
        <section className="cs-card cs-preview" aria-label="Preview">
          <h3>What will be drafted</h3>
          {p.thumbnail && (
            <img
              className="cs-thumb"
              src={`${getApiBase()}${p.thumbnail.slides[0]}`}
              alt={p.thumbnail.alt_text || 'Thumbnail'}
              width={p.thumbnail.width}
              height={p.thumbnail.height}
              loading="lazy"
            />
          )}
          <p className="cs-pre cs-clip">{c.description}</p>
          <p className="cs-dim">{(c.tags || []).slice(0, 12).join(', ')}</p>
          <h4>Instagram caption</h4>
          <p className="cs-pre cs-clip">{c.reel?.caption || '—'}</p>
          {p.videos.length > 0 && (
            <p className="cs-dim">
              <Film size={13} aria-hidden="true" /> Videos are verified by FFmpeg; preview them in the Pipeline tab.
            </p>
          )}
        </section>
        <section className="cs-card" aria-label="Quality">
          <h3>QA agent</h3>
          <QualityReport q={p.quality} compact />
        </section>
      </div>

      <section className="cs-card cs-decide" aria-label="Decision">
        {p.sensitive?.length > 0 && (
          <p className="cs-sensitive" role="note">
            <ShieldAlert size={15} aria-hidden="true" />
            <span>
              <b>Sensitive: needs your fresh approval.</b>{' '}
              {p.sensitive.map((s) => `${s.label} (“${s.match}”)`).join(', ')}. A publishing policy never approves this
              on its own.
            </span>
          </p>
        )}
        {p.stage === 'approved' || p.stage === 'published' ? (
          <>
            <p>
              <CheckCircle2 size={15} aria-hidden="true" /> Version {p.version} approved. Drafts are in Social
              {p.posts?.length
                ? ` (${p.posts.map((x) => `${x.platform}: ${x.status.replace(/_/g, ' ')}`).join(', ')})`
                : ''}
              . Nothing is published until you publish it there.
            </p>
            {published.map((x) => (
              <a key={x.id} href={x.url} target="_blank" rel="noreferrer" className="btn ghost sm">
                Live on {x.platform}
              </a>
            ))}
            <div className="cs-row">
              <button className="btn primary sm" onClick={() => go?.('social-posts')}>
                <Send size={14} aria-hidden="true" /> Open drafts
              </button>
              <button className="btn sm" onClick={() => go?.('social-calendar')}>
                <CalendarClock size={14} aria-hidden="true" /> Schedule in calendar
              </button>
              <button className="btn ghost sm" onClick={() => onTab('pipeline', p.id)}>
                <PenLine size={14} aria-hidden="true" /> Edit (withdraws approval)
              </button>
            </div>
          </>
        ) : p.stage === 'rejected' ? (
          <p className="cs-dim">Rejected. Regenerate it with notes below, or edit it in the Pipeline tab.</p>
        ) : (
          <>
            <fieldset className="cs-row cs-platforms">
              <legend>Create drafts for</legend>
              {[
                ['youtube', 'YouTube (title, description, chapters, tags, thumbnail)'],
                ['instagram', 'Instagram (Reel caption and hashtags)'],
              ].map(([k, l]) => (
                <label key={k} className="cs-check">
                  <input
                    type="checkbox"
                    checked={platforms[k]}
                    onChange={(e) => setPlatforms({ ...platforms, [k]: e.target.checked })}
                  />{' '}
                  {l}
                </label>
              ))}
            </fieldset>
            <div className="cs-row">
              <button
                className="btn primary"
                disabled={!canApprove || Boolean(busy)}
                onClick={() =>
                  act('approve', 'approve', { platforms: chosen }, (d) =>
                    toast.ok(
                      `Version ${d.version} approved: ${d.drafts.length} draft(s) in Social. Nothing published.`,
                    ),
                  )
                }
              >
                {busy === 'approve' ? <Loader2 size={15} className="cs-spin" /> : <BadgeCheck size={15} />}
                Approve version {p.version}
              </button>
              <button className="btn ghost sm" onClick={() => onTab('pipeline', p.id)}>
                <PenLine size={14} aria-hidden="true" /> Edit
              </button>
            </div>
            {q.status === 'fail' && (
              <p className="cs-dim">The QA agent found critical problems: edit or regenerate before approving.</p>
            )}
            <form
              className="cs-row"
              onSubmit={(e) => {
                e.preventDefault()
                act('reject', 'reject', { reason }, () => setReason(''))
              }}
            >
              <input
                className="cs-input cs-grow"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={1000}
                placeholder="Reason for rejecting (optional)"
                aria-label="Reason for rejecting"
              />
              <button className="btn ghost danger sm" disabled={Boolean(busy)}>
                <ThumbsDown size={14} aria-hidden="true" /> Reject
              </button>
            </form>
          </>
        )}
        {p.stage !== 'published' && !live && (
          <form
            className="cs-row"
            onSubmit={(e) => {
              e.preventDefault()
              if (p.stage === 'approved' && !window.confirm('Regenerating withdraws the current approval. Continue?'))
                return
              act('regen', 'regenerate', { instructions: notes }, () => {
                setNotes('')
                onTab('pipeline', p.id)
              })
            }}
          >
            <input
              className="cs-input cs-grow"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={2000}
              placeholder="Regenerate with notes, e.g. simpler words, add a real example"
              aria-label="Notes for regenerating"
            />
            <button className="btn sm" disabled={Boolean(busy)}>
              <Wand2 size={14} aria-hidden="true" /> Regenerate
            </button>
          </form>
        )}
      </section>

      <section className="cs-card" aria-label="Approval history">
        <h3>
          <History size={13} aria-hidden="true" /> Decision history
        </h3>
        {history.length ? (
          <ol className="cs-history">
            {history.map((h) => (
              <li key={h.id} className={h.decision}>
                <b>
                  v{h.version} {h.decision}
                </b>
                <span>
                  {h.platforms.length ? h.platforms.join(' + ') + ' · ' : ''}
                  {h.actor} · {timeAgo(h.at)}
                  {h.reason ? ` · ${h.reason}` : ''}
                  {h.decision === 'approved' && !h.matches_current ? ' · content changed since' : ''}
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="cs-dim">No decisions yet.</p>
        )}
      </section>
    </article>
  )
}

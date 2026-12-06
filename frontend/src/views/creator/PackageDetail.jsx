// One content package: the script and platform copy (editable as a new version), its media (voiceover, subtitles,
// thumbnail, rendered videos) and the QA agent's report. Editing approved content withdraws the approval first.
import { AudioLines, Download, Film, Image as ImageIcon, Loader2, Play, Save } from 'lucide-react'
import { useState } from 'react'
import { api, download, getApiBase } from '../../lib/api'
import { toast } from '../../lib/toast'
import { mb, mmss, QualityReport, useBlobUrl } from './shared'

const EDITABLE = new Set(['waiting_for_approval', 'needs_revision', 'rejected', 'failed', 'cancelled', 'paused'])

function toDraft(c) {
  return {
    title: c.title || '',
    description: c.description || '',
    tags: (c.tags || []).join(', '),
    hook: c.hook || '',
    sections: (c.sections || []).map((s) => ({ ...s })),
    cta: c.cta || '',
    short: { title: c.short?.title || '', script: c.short?.script || '' },
    reel: { script: c.reel?.script || '', caption: c.reel?.caption || '' },
    pinned_comment: c.pinned_comment || '',
  }
}

export function PackageDetail({ p, setP, live, reload }) {
  const c = p.content || {}
  const [draft, setDraft] = useState(() => toDraft(c))
  // While the agents work, follow every change; afterwards only a new version replaces the draft (keeps your edits)
  const sync = live ? `live:${p.updated_at}` : `v${p.version}:${Boolean(c.title)}`
  const [base, setBase] = useState(sync)
  const [busy, setBusy] = useState('')
  if (base !== sync) {
    setBase(sync)
    setDraft(toDraft(c))
  }
  const approved = p.stage === 'approved'
  const editable = !live && (EDITABLE.has(p.stage) || approved)
  const mediaOk = !live && !approved && p.stage !== 'published'
  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(c))

  const run = async (label, fn) => {
    setBusy(label)
    try {
      const d = await fn()
      if (d) setP((old) => ({ ...old, ...d }))
      reload()
      return d
    } catch (e) {
      toast.err(e)
      return null
    } finally {
      setBusy('')
    }
  }
  const save = () => {
    if (
      approved &&
      !window.confirm(
        'This version is approved. Saving withdraws the approval and removes its unpublished drafts. Continue?',
      )
    )
      return
    run('save', async () => {
      const d = await api(`/api/creator/packages/${p.id}${approved ? '?withdraw_approval=true' : ''}`, {
        method: 'PATCH',
        json: {
          ...draft,
          tags: draft.tags
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
        },
      })
      toast.ok(`Saved as version ${d.version}${approved ? ': approve it again when ready' : ''}`)
      return d
    })
  }

  if (!c.title)
    return (
      <p className="cs-dim">
        {live
          ? 'The agents are still writing. The script appears here when the Script agent finishes.'
          : 'No script was written.'}
      </p>
    )
  const set = (k) => (e) => setDraft({ ...draft, [k]: e.target.value })
  const ta = (label, value, onChange, rows = 3, extra = null) => (
    <label className="cs-field">
      <span>
        {label} {extra}
      </span>
      <textarea rows={rows} value={value} disabled={!editable} onChange={onChange} />
    </label>
  )

  return (
    <div className="cs-detail">
      <section className="cs-card">
        <div className="cs-sec-head">
          <h3>Quality report</h3>
        </div>
        <QualityReport q={p.quality} />
      </section>

      <section className="cs-card">
        <div className="cs-sec-head">
          <h3>Title</h3>
          <span className="cs-dim">
            ~{mmss(c.est_seconds)} · {c.word_count} words · written by {p.model || 'the model'}
          </span>
        </div>
        {c.titles?.length > 1 && (
          <div className="cs-titles" role="radiogroup" aria-label="Title options">
            {c.titles.map((t) => (
              <label key={t} className={draft.title === t ? 'on' : ''}>
                <input
                  type="radio"
                  name={`title-${p.id}`}
                  checked={draft.title === t}
                  disabled={!editable}
                  onChange={() => setDraft({ ...draft, title: t })}
                />
                {t} <small>({t.length})</small>
              </label>
            ))}
          </div>
        )}
        <input
          className="cs-input"
          aria-label="Title"
          value={draft.title}
          disabled={!editable}
          maxLength={200}
          onChange={set('title')}
        />
      </section>

      <section className="cs-card">
        <h3>Script</h3>
        {ta('Hook', draft.hook, set('hook'), 3, <small>0:00</small>)}
        {draft.sections.map((s, i) =>
          ta(
            s.heading,
            s.text,
            (e) =>
              setDraft({
                ...draft,
                sections: draft.sections.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)),
              }),
            5,
            <small key="t">{c.chapters?.find((ch) => ch.title === s.heading)?.time}</small>,
          ),
        )}
        {ta('Call to action', draft.cta, set('cta'), 2)}
      </section>

      <section className="cs-two">
        <div className="cs-card">
          <h3>YouTube description</h3>
          <textarea
            className="cs-input"
            rows={7}
            aria-label="Description"
            value={draft.description}
            disabled={!editable}
            onChange={set('description')}
          />
          <h3>Tags</h3>
          <input
            className="cs-input"
            aria-label="Tags, comma separated"
            value={draft.tags}
            disabled={!editable}
            onChange={set('tags')}
          />
          <p className="cs-dim">Hashtags: {(c.hashtags || []).map((h) => `#${h}`).join(' ') || '—'}</p>
          <label className="cs-field">
            <span>Pinned comment</span>
            <input value={draft.pinned_comment} disabled={!editable} maxLength={500} onChange={set('pinned_comment')} />
          </label>
        </div>
        <div className="cs-card">
          <h3>Chapters</h3>
          <ol className="cs-chapters">
            {(c.chapters || []).map((ch) => (
              <li key={ch.seconds}>
                <code>{ch.time}</code> {ch.title}
              </li>
            ))}
          </ol>
          <p className="cs-dim">
            {p.has_voice ? 'Times are measured from the voiceover.' : 'Times are estimated at 150 words per minute.'}
          </p>
        </div>
      </section>

      <section className="cs-two">
        <div className="cs-card">
          <h3>YouTube Short</h3>
          <input
            className="cs-input"
            aria-label="Short title"
            value={draft.short.title}
            disabled={!editable}
            onChange={(e) => setDraft({ ...draft, short: { ...draft.short, title: e.target.value } })}
          />
          <textarea
            className="cs-input"
            rows={5}
            aria-label="Short script"
            value={draft.short.script}
            disabled={!editable}
            onChange={(e) => setDraft({ ...draft, short: { ...draft.short, script: e.target.value } })}
          />
        </div>
        <div className="cs-card">
          <h3>Instagram Reel</h3>
          <textarea
            className="cs-input"
            rows={4}
            aria-label="Reel script"
            value={draft.reel.script}
            disabled={!editable}
            onChange={(e) => setDraft({ ...draft, reel: { ...draft.reel, script: e.target.value } })}
          />
          <textarea
            className="cs-input"
            rows={3}
            aria-label="Reel caption"
            value={draft.reel.caption}
            disabled={!editable}
            onChange={(e) => setDraft({ ...draft, reel: { ...draft.reel, caption: e.target.value } })}
          />
          <p className="cs-dim">{(c.reel?.hashtags || []).map((h) => `#${h}`).join(' ')}</p>
        </div>
      </section>

      {editable && (
        <div className="cs-savebar">
          <span className="cs-dim">
            {dirty
              ? `Unsaved edits. Saving creates version ${p.version + 1}${approved ? ' and withdraws the approval' : ''}; changed parts drop their stale media.`
              : 'Edit any field above; saving re-runs the QA rule checks.'}
          </span>
          <button className="btn primary" onClick={save} disabled={Boolean(busy) || !dirty}>
            {busy === 'save' ? <Loader2 size={15} className="cs-spin" /> : <Save size={15} aria-hidden="true" />}
            {busy === 'save' ? 'Saving…' : 'Save as new version'}
          </button>
        </div>
      )}

      <section className="cs-card">
        <h3>Media</h3>
        {!mediaOk && !live && (
          <p className="cs-dim">This version is approved: media is locked. Edit the package to change it.</p>
        )}
        <div className="cs-media">
          <Voice p={p} busy={busy} mediaOk={mediaOk} run={run} />
          <Thumb p={p} c={c} busy={busy} mediaOk={mediaOk} run={run} />
          <Video p={p} kind="long" busy={busy} mediaOk={mediaOk} run={run} />
          <Video p={p} kind="short" busy={busy} mediaOk={mediaOk} run={run} />
        </div>
      </section>

      <section className="cs-card">
        <h3>Sources ({p.sources.length})</h3>
        {p.sources.length ? (
          <ul className="cs-sources-list">
            {p.sources.map((s) => (
              <li key={s.url}>
                <a href={s.url} target="_blank" rel="noreferrer">
                  {s.title || s.url}
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="cs-dim">No web sources were used: verify every fact yourself.</p>
        )}
        {c.publishing_notes && <p className="cs-pre cs-dim">{c.publishing_notes}</p>}
      </section>
    </div>
  )
}

function Voice({ p, busy, mediaOk, run }) {
  const { url } = useBlobUrl(
    p.has_voice ? `/api/creator/packages/${p.id}/voiceover.mp3?d=${p.voice_seconds}` : '',
    p.has_voice,
  )
  return (
    <div className="cs-media-item">
      <h4>
        <AudioLines size={14} aria-hidden="true" /> Voiceover & subtitles
      </h4>
      {p.has_voice ? (
        <>
          {url ? (
            <audio controls src={url} className="cs-audio" aria-label="Voiceover" />
          ) : (
            <p className="cs-dim">Loading audio…</p>
          )}
          <p className="cs-dim">{mmss(p.voice_seconds)} of narration, measured from the audio.</p>
          <div className="cs-row">
            <button
              className="btn ghost sm"
              onClick={() =>
                download(`/api/creator/packages/${p.id}/voiceover.mp3`, `voiceover-${p.id.slice(0, 8)}.mp3`)
              }
            >
              <Download size={14} aria-hidden="true" /> MP3
            </button>
            <button
              className="btn ghost sm"
              onClick={() =>
                download(`/api/creator/packages/${p.id}/subtitles.srt`, `subtitles-${p.id.slice(0, 8)}.srt`)
              }
            >
              <Download size={14} aria-hidden="true" /> SRT
            </button>
          </div>
        </>
      ) : (
        <p className="cs-dim">Neural voice reads the script; subtitles are timed from the real audio.</p>
      )}
      {mediaOk && (
        <button
          className="btn sm"
          disabled={Boolean(busy)}
          onClick={() =>
            run('voice', () => api(`/api/creator/packages/${p.id}/voiceover`, { method: 'POST', json: {} }))
          }
        >
          {busy === 'voice' ? <Loader2 size={14} className="cs-spin" /> : <AudioLines size={14} />}
          {busy === 'voice' ? 'Recording…' : p.has_voice ? 'Record again' : 'Create voiceover'}
        </button>
      )}
    </div>
  )
}

function Thumb({ p, c, busy, mediaOk, run }) {
  return (
    <div className="cs-media-item">
      <h4>
        <ImageIcon size={14} aria-hidden="true" /> Thumbnail
      </h4>
      {p.thumbnail ? (
        <img
          className="cs-thumb"
          src={`${getApiBase()}${p.thumbnail.slides[0]}`}
          alt={p.thumbnail.alt_text || `Thumbnail for ${c.title}`}
          width={p.thumbnail.width}
          height={p.thumbnail.height}
          loading="lazy"
        />
      ) : (
        <p className="cs-dim">
          Idea: “{c.thumbnail?.headline}” {c.thumbnail?.subline && `— ${c.thumbnail.subline}`}
        </p>
      )}
      {mediaOk && (
        <button
          className="btn sm"
          disabled={Boolean(busy)}
          onClick={() =>
            run('thumb', () => api(`/api/creator/packages/${p.id}/thumbnail`, { method: 'POST', json: {} }))
          }
        >
          {busy === 'thumb' ? <Loader2 size={14} className="cs-spin" /> : <ImageIcon size={14} />}
          {p.thumbnail ? 'Make another' : 'Make thumbnail (1280 × 720)'}
        </button>
      )}
    </div>
  )
}

function Video({ p, kind, busy, mediaOk, run }) {
  const meta = p.video_meta?.[kind]
  const [show, setShow] = useState(false)
  const { url, error } = useBlobUrl(
    meta ? `/api/creator/packages/${p.id}/video/${kind}.mp4?r=${encodeURIComponent(meta.rendered_at)}` : '',
    Boolean(meta) && show,
  )
  const label = kind === 'long' ? 'YouTube video (16:9)' : 'Short / Reel (9:16)'
  const needs = kind === 'long' && !p.has_voice
  return (
    <div className="cs-media-item">
      <h4>
        <Film size={14} aria-hidden="true" /> {label}
      </h4>
      {meta ? (
        <>
          {show && url ? (
            <video controls src={url} className={`cs-video ${kind}`} aria-label={label} />
          ) : (
            <button className="cs-video-poster" onClick={() => setShow(true)} aria-label={`Preview the ${label}`}>
              {show && !error ? <Loader2 size={20} className="cs-spin" /> : <Play size={20} />}
              <span>{show && !error ? 'Loading…' : error || 'Preview'}</span>
            </button>
          )}
          <p className="cs-dim">
            {mmss(meta.seconds)} · {meta.width}×{meta.height} · {mb(meta.bytes)} · subtitles {meta.subtitles} · checked
            by FFmpeg
          </p>
          <button
            className="btn ghost sm"
            onClick={() =>
              download(`/api/creator/packages/${p.id}/video/${kind}.mp4`, `${kind}-${p.id.slice(0, 8)}.mp4`)
            }
          >
            <Download size={14} aria-hidden="true" /> MP4
          </button>
        </>
      ) : (
        <p className="cs-dim">
          {needs ? 'Create the voiceover first: the video is timed to it.' : 'Not rendered yet.'}
        </p>
      )}
      {mediaOk && (
        <button
          className="btn sm"
          disabled={Boolean(busy) || needs}
          onClick={() =>
            run(`video-${kind}`, async () => {
              setShow(false)
              const d = await api(`/api/creator/packages/${p.id}/video`, {
                method: 'POST',
                json: { kind },
                timeout: 300000,
              })
              toast.ok(`${label} rendered and verified`)
              return d
            })
          }
        >
          {busy === `video-${kind}` ? <Loader2 size={14} className="cs-spin" /> : <Film size={14} />}
          {busy === `video-${kind}` ? 'Rendering…' : meta ? 'Render again' : 'Render video'}
        </button>
      )}
    </div>
  )
}

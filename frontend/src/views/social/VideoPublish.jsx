import { AlertTriangle, CalendarClock, CheckCircle2, Link2, Loader2, Send, Sparkles, XCircle } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { PlatformMark, StatusChip, platformById, toLocalInput, useSocialRef } from './shared'
import { fmtSeconds } from './videoShared'

const spoken = (video) => (video.scenes || []).map((s) => [s.headline, s.say].filter(Boolean).join('. ')).join('\n')
const act = (id, action, json = {}) => api(`/api/social/posts/${id}/${action}`, { method: 'POST', json })

/** Pick platforms, write a caption for each and post now, schedule, or keep for approval. */
export function VideoPublish({ video, llm, go, onDone }) {
  const ref = useSocialRef()
  const [accounts, setAccounts] = useState(null)
  const [picked, setPicked] = useState(null) // null until the accounts are known
  const [texts, setTexts] = useState({}) // platform -> {caption, hashtags, extra}
  const [tab, setTab] = useState('')
  const [when, setWhen] = useState('')
  const [busy, setBusy] = useState('')
  const [results, setResults] = useState(null)

  useEffect(() => {
    api('/api/social/accounts')
      .then((list) => {
        const ok = list.filter((a) => a.status === 'connected')
        setAccounts(ok)
        setPicked([...new Set(ok.map((a) => a.platform))])
      })
      .catch((e) => toast.err(e))
  }, [])

  const connected = useMemo(() => new Set((accounts || []).map((a) => a.platform)), [accounts])
  const platforms = (ref?.platforms || []).filter((p) => p.video && connected.has(p.id))
  const chosen = platforms.filter((p) => picked?.includes(p.id))
  const current = chosen.find((p) => p.id === tab) || chosen[0]
  const textOf = (id) => texts[id] || { caption: video.title, hashtags: '', extra: {} }
  const setText = (id, patch) => setTexts((t) => ({ ...t, [id]: { ...textOf(id), ...patch } }))

  const writeCaptions = async () => {
    setBusy('ai')
    try {
      const r = await api('/api/social/generate', {
        method: 'POST',
        json: {
          topic: (video.topic || video.title).slice(0, 400),
          platforms: chosen.map((p) => p.id),
          notes: `This is the caption for a finished video. What the video says:\n${spoken(video)}`.slice(0, 2000),
        },
      })
      setTexts((t) => ({
        ...t,
        ...Object.fromEntries(
          r.variants.map((v) => [
            v.platform,
            { caption: v.caption, hashtags: (v.hashtags || []).join(' '), extra: v.extra || {}, link: v.link || '' },
          ]),
        ),
      }))
      toast.ok('Captions written: read them before you post')
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }

  /** mode: 'now' | 'slot' | 'time' | 'approval'. Choosing one of the first three is the person's approval, except for
   *  posts with risk flags: those stay in "Needs approval" so the flagged text is seen first. */
  const send = async (mode) => {
    setBusy(mode)
    setResults(null)
    try {
      const posts = await api('/api/social/posts', {
        method: 'POST',
        json: {
          title: video.title,
          media_id: video.id,
          submit: true,
          variants: chosen.map((p) => {
            const t = textOf(p.id)
            const extra = { ...t.extra }
            if (p.id === 'youtube') extra.video_title ||= video.title.slice(0, 100)
            if (p.id === 'pinterest') extra.pin_title ||= video.title.slice(0, 100)
            return {
              platform: p.id,
              caption: t.caption,
              hashtags: t.hashtags.split(/[\s,]+/).filter(Boolean),
              link: t.link || '',
              extra,
            }
          }),
        },
      })
      const out = []
      for (const post of posts) {
        let p = post
        let error = ''
        try {
          if (mode !== 'approval') {
            if (p.status === 'pending_approval' && !p.risk_flags.length) p = { ...p, ...(await act(p.id, 'approve')) }
            if (p.status === 'pending_approval') error = 'Has sensitive wording: read and approve it in Posts.'
            else if (mode === 'now') p = { ...p, ...(await act(p.id, 'publish')) }
            else
              p = {
                ...p,
                ...(await act(p.id, 'schedule', mode === 'time' ? { at: new Date(when).toISOString() } : {})),
              }
          }
        } catch (e) {
          error = e.message
        }
        out.push({ id: p.id, platform: p.platform, status: p.status, url: p.post_url, error: error || p.error })
      }
      setResults(out)
      onDone?.()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }

  if (!accounts || !ref) return <div className="skeleton" style={{ height: 160 }} />
  if (!platforms.length)
    return (
      <div className="vid-empty">
        <Link2 size={26} />
        <b>Connect an account to post this video</b>
        <p className="muted small">
          YouTube, Instagram, Facebook, LinkedIn, X, Threads, Telegram, Bluesky and Pinterest take video. The Sandbox
          account lets you try everything without posting anywhere.
        </p>
        <button className="btn primary" onClick={() => go('social-accounts')}>
          Connect an account
        </button>
      </div>
    )
  if (results)
    return (
      <div className="stack">
        <ul className="plain stack vid-results">
          {results.map((r) => (
            <li key={r.id}>
              <PlatformMark id={r.platform} size={24} />
              <span>
                <b>{platformById(ref, r.platform)?.name}</b>
                {r.error && <small className="err-text">{r.error}</small>}
                {r.status === 'publishing' && <small className="muted">Uploading. You can close this window.</small>}
              </span>
              <StatusChip status={r.status} />
              {r.url && (
                <a className="btn sm ghost" href={r.url} target="_blank" rel="noreferrer">
                  Open
                </a>
              )}
            </li>
          ))}
        </ul>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn" onClick={() => go('social-posts', '')}>
            Open posts
          </button>
          <button className="btn ghost" onClick={() => setResults(null)}>
            Post again
          </button>
        </div>
      </div>
    )

  const t = current && textOf(current.id)
  const tooLong = chosen.filter((p) => p.video_seconds && video.seconds > p.video_seconds)
  const off = !chosen.length || !!busy || tooLong.length > 0
  const spin = (name, Icon) => (busy === name ? <Loader2 size={15} className="spin" /> : <Icon size={15} />)
  return (
    <div className="stack">
      <div className="pf-picker" role="group" aria-label="Platforms">
        {platforms.map((p) => {
          const on = picked.includes(p.id)
          return (
            <button
              key={p.id}
              className={`pf-toggle${on ? ' on' : ''}`}
              aria-pressed={on}
              onClick={() => setPicked(on ? picked.filter((x) => x !== p.id) : [...picked, p.id])}
            >
              <PlatformMark id={p.id} size={20} /> {p.name}
              {on && <CheckCircle2 size={14} className="ok-ico" />}
            </button>
          )
        })}
      </div>
      {tooLong.map((p) => (
        <p key={p.id} className="check err">
          <XCircle size={14} /> {p.name} takes videos up to {fmtSeconds(p.video_seconds)}; this one is{' '}
          {fmtSeconds(video.seconds)}. Trim it or leave {p.name} out.
        </p>
      ))}
      {current && (
        <>
          <div className="row wrap" style={{ gap: 8, justifyContent: 'space-between' }}>
            <div className="tabbar" role="tablist" aria-label="Caption for">
              {chosen.map((p) => (
                <button
                  key={p.id}
                  role="tab"
                  aria-selected={p.id === current.id}
                  className={p.id === current.id ? 'on' : ''}
                  onClick={() => setTab(p.id)}
                >
                  {p.name}
                </button>
              ))}
            </div>
            {llm && (
              <button className="btn sm" disabled={!!busy} onClick={writeCaptions}>
                {spin('ai', Sparkles)} Write captions with AI
              </button>
            )}
          </div>
          {current.id === 'youtube' && (
            <>
              <label className="field">
                Video title
                <input
                  maxLength={100}
                  value={t.extra.video_title ?? video.title.slice(0, 100)}
                  onChange={(e) => setText('youtube', { extra: { ...t.extra, video_title: e.target.value } })}
                />
              </label>
              <label className="field">
                Who can see it
                <select
                  value={t.extra.privacy || 'public'}
                  onChange={(e) => setText('youtube', { extra: { ...t.extra, privacy: e.target.value } })}
                >
                  <option value="public">Everyone</option>
                  <option value="unlisted">Anyone with the link</option>
                  <option value="private">Only me</option>
                </select>
              </label>
            </>
          )}
          <label className="field">
            Caption for {current.name}
            <textarea rows={5} value={t.caption} onChange={(e) => setText(current.id, { caption: e.target.value })} />
          </label>
          <small className={t.caption.length > current.max_chars ? 'err-text' : 'muted'}>
            {t.caption.length} / {current.max_chars} characters
          </small>
          <label className="field">
            Hashtags
            <input
              value={t.hashtags}
              placeholder="python ai automation"
              onChange={(e) => setText(current.id, { hashtags: e.target.value })}
            />
          </label>
        </>
      )}
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn primary" disabled={off} onClick={() => send('now')}>
          {spin('now', Send)} Post now
        </button>
        <button className="btn" disabled={off} onClick={() => send('slot')}>
          {spin('slot', CalendarClock)} Next free slot
        </button>
        <button className="btn ghost" disabled={off} onClick={() => send('approval')}>
          {spin('approval', CheckCircle2)} Save for approval
        </button>
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <input
          type="datetime-local"
          aria-label="Post at"
          value={when}
          min={toLocalInput(new Date())}
          onChange={(e) => setWhen(e.target.value)}
        />
        <button className="btn sm" disabled={off || !when} onClick={() => send('time')}>
          {busy === 'time' && <Loader2 size={14} className="spin" />} Schedule for this time
        </button>
      </div>
      <p className="small muted">
        <AlertTriangle size={13} /> Prices, promises, personal data and news always stop for your review first.
      </p>
    </div>
  )
}

import {
  AlertTriangle,
  CheckCircle2,
  ImagePlus,
  Images,
  Loader2,
  PenLine,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { PostPreview, mediaUrl } from './PostDetail'
import { Modal, PlatformMark, platformById, toList, useSocialRef } from './shared'

const blankVariant = (platform, link) => ({
  platform,
  caption: '',
  hashtags: [],
  link: link || '',
  extra: {},
  account_id: null,
})

/** Research -> write (AI or by hand) -> design -> check -> save for approval. */
/** A picked calendar day as a value for the time field: 10:00, or the next full hour when that has passed. */
function dayAt(day) {
  if (!day) return ''
  const at = new Date(day)
  at.setHours(10, 0, 0, 0)
  if (at <= new Date()) at.setHours(new Date().getHours() + 1)
  const two = (n) => String(n).padStart(2, '0')
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:00`
}

export function SocialCreate({ go, target }) {
  const ref = useSocialRef()
  const [brand, setBrand] = useState(null)
  const [accounts, setAccounts] = useState([])
  const [topic, setTopic] = useState('')
  const [category, setCategory] = useState('educational')
  const [platforms, setPlatforms] = useState([])
  const [notes, setNotes] = useState('')
  const [link, setLink] = useState('')
  const [research, setResearch] = useState(null)
  const [sources, setSources] = useState([])
  const [busy, setBusy] = useState('')
  const [draft, setDraft] = useState(null) // {title, variants, alt_text, generated_by, notes, claims}
  const [tab, setTab] = useState(null)
  const [graphic, setGraphic] = useState({
    template: 'headline',
    size: 'square',
    headline: '',
    subline: '',
    points: '',
    label: '',
  })
  const [media, setMedia] = useState(null)
  const [library, setLibrary] = useState([])
  const [picking, setPicking] = useState(false)
  const [plan, setPlan] = useState(() => dayAt(target?.day)) // empty = no fixed time

  const loadLibrary = useCallback(
    () =>
      api('/api/social/media')
        .then(setLibrary)
        .catch(() => {}),
    [],
  )
  useEffect(() => {
    api('/api/social/brand')
      .then((b) => {
        setBrand(b)
        setLink((l) => l || b.website || '')
      })
      .catch(() => {})
    api('/api/social/accounts')
      .then((list) => {
        setAccounts(list)
        const connected = [...new Set(list.filter((a) => a.status === 'connected').map((a) => a.platform))]
        setPlatforms((p) => (p.length ? p : connected.length ? connected : ['linkedin', 'x', 'instagram']))
      })
      .catch(() => {})
    loadLibrary()
  }, [loadLibrary])

  const doResearch = async () => {
    setBusy('research')
    try {
      setResearch(await api('/api/social/research', { method: 'POST', json: { topic } }))
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const chooseIdea = (idea) => {
    setTopic(idea.angle ? `${idea.topic} — ${idea.angle}` : idea.topic)
    setCategory(idea.category || 'educational')
    const picked = (research?.results || []).filter((r) => idea.source_urls?.includes(r.url))
    setSources(picked.map((r) => ({ title: r.title, url: r.url })))
    toast.ok('Idea selected — now write the posts')
  }
  const suggestSize = (list) =>
    list.includes('instagram') ? 'portrait' : list.includes('pinterest') ? 'pinterest' : 'square'

  const generate = async (design) => {
    setBusy(design ? 'all' : 'generate')
    try {
      const p = await api('/api/social/generate', {
        method: 'POST',
        json: { topic, platforms, category, notes, link, sources },
      })
      setDraft({ ...p, variants: p.variants.map((v) => ({ ...v, account_id: pickAccount(v.platform) })) })
      setTab(p.variants[0]?.platform)
      const g = {
        template: p.graphic.template,
        size: suggestSize(platforms),
        headline: p.graphic.headline || p.title,
        subline: p.graphic.subline,
        points: (p.graphic.points || []).join('\n'),
        label: p.graphic.label,
        alt_text: p.alt_text,
      }
      setGraphic(g)
      if (design && g.headline) await makeGraphic(g, p.title)
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const writeByHand = () => {
    setDraft({
      title: topic || 'Untitled',
      variants: platforms.map((p) => ({
        ...blankVariant(p, p === 'instagram' ? '' : link),
        account_id: pickAccount(p),
      })),
      alt_text: '',
      generated_by: 'manual',
      notes: [],
      claims: [],
    })
    setTab(platforms[0])
    setGraphic((g) => ({ ...g, headline: g.headline || topic, size: suggestSize(platforms) }))
  }
  function pickAccount(platform) {
    return accounts.find((a) => a.platform === platform && a.status === 'connected')?.id || null
  }
  const setVariant = (platform, patch) =>
    setDraft((d) => ({ ...d, variants: d.variants.map((v) => (v.platform === platform ? { ...v, ...patch } : v)) }))

  const makeGraphic = async (g = graphic, title = draft?.title) => {
    setBusy((b) => (b === 'all' ? b : 'graphic'))
    try {
      const m = await api('/api/social/media', {
        method: 'POST',
        json: {
          size: g.size,
          template: g.template,
          headline: g.headline,
          subline: g.subline,
          points: g.points
            .split('\n')
            .map((x) => x.trim())
            .filter(Boolean),
          label: g.label,
          title: title || topic,
          alt_text: g.alt_text || '',
        },
      })
      setMedia(m)
      loadLibrary()
      toast.ok(m.slides.length > 1 ? `Carousel ready: ${m.slides.length} slides + PDF` : 'Graphic ready')
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }

  const save = async (submit) => {
    setBusy(submit ? 'submit' : 'save')
    try {
      const created = await api('/api/social/posts', {
        method: 'POST',
        json: {
          title: draft.title || topic || 'Untitled',
          category,
          media_id: media?.id || null,
          sources,
          submit,
          planned_at: plan ? new Date(plan).toISOString() : null,
          origin: draft.generated_by === 'ai' ? 'ai' : 'manual',
          variants: draft.variants.map((v) => ({
            platform: v.platform,
            caption: v.caption,
            hashtags: v.hashtags,
            link: v.link,
            extra: v.extra,
            account_id: v.account_id,
            alt_text: media ? media.alt_text || draft.alt_text || '' : '',
          })),
        },
      })
      const counts = created.reduce((acc, p) => ({ ...acc, [p.status]: (acc[p.status] || 0) + 1 }), {})
      toast.ok(
        `Saved ${created.length} post(s): ` +
          Object.entries(counts)
            .map(([k, n]) => `${n} ${k.replace('_', ' ')}`)
            .join(', '),
      )
      setDraft(null)
      setMedia(null)
      go('social-posts', submit ? 'pending_approval,approved' : 'draft')
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }

  const sizes = ref?.sizes || []
  const allPlatforms = ref?.platforms || []
  return (
    <div className="page social-page">
      <PageHeader id="social-create" cards={false} />

      <div className="grid-2 create-top">
        <section className="panel stack">
          <h3>
            <Search size={15} /> 1. Topic and research
          </h3>
          <label className="field">
            Topic or idea
            <input
              value={topic}
              placeholder={brand?.pillars?.[0] ? `e.g. ${brand.pillars[0]}` : 'What should the post be about?'}
              onChange={(e) => setTopic(e.target.value)}
            />
          </label>
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn" onClick={doResearch} disabled={busy === 'research'}>
              {busy === 'research' ? <Loader2 size={15} className="spin" /> : <Search size={15} />}{' '}
              {topic ? 'Research this topic' : 'Suggest ideas from my pillars'}
            </button>
          </div>
          {research && (
            <div className="stack" style={{ gap: 8 }}>
              {research.notes.map((n) => (
                <p key={n} className="small muted">
                  <AlertTriangle size={13} /> {n}
                </p>
              ))}
              <ul className="idea-list">
                {research.ideas.map((idea) => (
                  <li key={idea.topic + idea.angle}>
                    <div>
                      <b>{idea.topic}</b>
                      {idea.angle && <span className="muted"> — {idea.angle}</span>}
                      <small className="muted">
                        {idea.category} · {idea.why}
                        {idea.source_urls?.length ? ` · ${idea.source_urls.length} source(s)` : ''}
                      </small>
                    </div>
                    <button className="btn sm" onClick={() => chooseIdea(idea)}>
                      Use
                    </button>
                  </li>
                ))}
              </ul>
              {research.results.length > 0 && (
                <details>
                  <summary className="small">{research.results.length} search results</summary>
                  <ul className="plain small">
                    {research.results.map((r) => (
                      <li key={r.url}>
                        <a href={r.url} target="_blank" rel="noreferrer">
                          {r.title}
                        </a>
                        <span className="muted"> — {r.snippet?.slice(0, 120)}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
          {sources.length > 0 && (
            <p className="small">
              Sources attached: {sources.map((s) => s.title || s.url).join('; ')}{' '}
              <button className="linkish" onClick={() => setSources([])}>
                remove
              </button>
            </p>
          )}
        </section>

        <section className="panel stack">
          <h3>
            <PenLine size={15} /> 2. Platforms and brief
          </h3>
          <div className="pf-picker" role="group" aria-label="Platforms">
            {allPlatforms.map((p) => {
              const on = platforms.includes(p.id)
              const hasAccount = accounts.some((a) => a.platform === p.id && a.status === 'connected')
              return (
                <button
                  key={p.id}
                  className={`pf-toggle${on ? ' on' : ''}`}
                  aria-pressed={on}
                  title={!p.publish ? p.note : hasAccount ? 'Connected' : 'No account connected yet'}
                  onClick={() => setPlatforms((list) => (on ? list.filter((x) => x !== p.id) : [...list, p.id]))}
                >
                  <PlatformMark id={p.id} size={20} /> {p.name}
                  {hasAccount && <CheckCircle2 size={13} className="ok-ico" />}
                </button>
              )
            })}
          </div>
          <div className="form-grid">
            <label className="field">
              Category
              <select value={category} onChange={(e) => setCategory(e.target.value)}>
                {(ref?.categories || []).map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label className="field">
              Link (optional)
              <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://" />
            </label>
            <label className="field full">
              Notes for the writer (facts, angle, what to avoid)
              <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </label>
          </div>
          <div className="row wrap" style={{ gap: 8 }}>
            <button
              className="btn primary"
              disabled={!topic || !platforms.length || !!busy}
              onClick={() => generate(true)}
            >
              {busy === 'all' ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />} Write and design
            </button>
            <button className="btn" disabled={!topic || !platforms.length || !!busy} onClick={() => generate(false)}>
              {busy === 'generate' ? <Loader2 size={15} className="spin" /> : <PenLine size={15} />} Only write
            </button>
            <button className="btn ghost" disabled={!platforms.length} onClick={writeByHand}>
              <PenLine size={15} /> Write by hand
            </button>
          </div>
          <p className="muted small">
            The AI writes only from your brand facts and the sources above — never invented clients, awards or numbers.
            Every post is checked against each platform's rules.
          </p>
        </section>
      </div>

      {draft && (
        <>
          {draft.notes?.map((n) => (
            <div key={n} className="banner static">
              <AlertTriangle size={15} /> <span>{n}</span>
            </div>
          ))}
          {draft.claims?.length > 0 && (
            <div className="banner static">
              <ShieldCheck size={15} />
              <span>Check these claims before approving: {draft.claims.join(' · ')}</span>
            </div>
          )}
          <section className="panel stack">
            <div className="panel-head">
              <h3>3. Posts ({draft.variants.length})</h3>
              <label className="field inline">
                Title
                <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
              </label>
            </div>
            <div className="tabbar" role="tablist">
              {draft.variants.map((v) => (
                <button
                  key={v.platform}
                  role="tab"
                  aria-selected={tab === v.platform}
                  className={tab === v.platform ? 'on' : ''}
                  onClick={() => setTab(v.platform)}
                >
                  <PlatformMark id={v.platform} size={18} /> {platformById(ref, v.platform)?.name || v.platform}
                </button>
              ))}
            </div>
            {draft.variants
              .filter((v) => v.platform === tab)
              .map((v) => (
                <VariantEditor
                  key={v.platform}
                  v={v}
                  platform={platformById(ref, v.platform)}
                  accounts={accounts.filter((a) => a.platform === v.platform && a.status !== 'disconnected')}
                  media={media}
                  altText={media?.alt_text || ''}
                  onChange={(patch) => setVariant(v.platform, patch)}
                  go={go}
                />
              ))}
          </section>

          <section className="panel stack">
            <div className="panel-head">
              <h3>
                <ImagePlus size={15} /> 4. Graphic
              </h3>
              <button className="btn ghost sm" onClick={() => setPicking(true)}>
                <Images size={15} /> Choose from library
              </button>
            </div>
            <div className="graphic-editor">
              <div className="form-grid">
                <label className="field">
                  Layout
                  <select
                    value={graphic.template}
                    onChange={(e) => setGraphic({ ...graphic, template: e.target.value })}
                  >
                    <option value="headline">Headline</option>
                    <option value="tips">Numbered tips</option>
                    <option value="quote">Quote</option>
                    <option value="announcement">Announcement</option>
                  </select>
                </label>
                <label className="field">
                  Size
                  <select value={graphic.size} onChange={(e) => setGraphic({ ...graphic, size: e.target.value })}>
                    {sizes.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label} ({s.width}×{s.height})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field full">
                  Headline
                  <input
                    value={graphic.headline}
                    maxLength={160}
                    onChange={(e) => setGraphic({ ...graphic, headline: e.target.value })}
                  />
                </label>
                <label className="field">
                  Sub-line
                  <input
                    value={graphic.subline}
                    maxLength={240}
                    onChange={(e) => setGraphic({ ...graphic, subline: e.target.value })}
                  />
                </label>
                <label className="field">
                  Label (1–3 words)
                  <input
                    value={graphic.label}
                    maxLength={28}
                    onChange={(e) => setGraphic({ ...graphic, label: e.target.value })}
                  />
                </label>
                <label className="field full">
                  Points — one per line (tips and carousels; "Title: detail")
                  <textarea
                    rows={4}
                    value={graphic.points}
                    onChange={(e) => setGraphic({ ...graphic, points: e.target.value })}
                  />
                </label>
                <label className="field full">
                  Alt text (describe the image for screen readers)
                  <textarea
                    rows={2}
                    value={graphic.alt_text || ''}
                    onChange={(e) => setGraphic({ ...graphic, alt_text: e.target.value })}
                  />
                </label>
              </div>
              <div className="stack">
                <button
                  className="btn primary"
                  disabled={!graphic.headline || busy === 'graphic'}
                  onClick={() => makeGraphic()}
                >
                  {busy === 'graphic' ? <Loader2 size={15} className="spin" /> : <ImagePlus size={15} />} Create graphic
                </button>
                {media ? (
                  <div className="graphic-result">
                    <div className="slides">
                      {media.slides.map((src) => (
                        <img key={src} src={mediaUrl(src)} alt={media.alt_text} />
                      ))}
                    </div>
                    <p className="small muted">
                      {media.width}×{media.height} · {media.slides.length} image(s)
                      {media.pdf ? ' + PDF for LinkedIn' : ''}
                    </p>
                    <button className="btn ghost sm" onClick={() => setMedia(null)}>
                      Remove from these posts
                    </button>
                  </div>
                ) : (
                  <p className="muted small">No graphic attached. Instagram and Pinterest need one.</p>
                )}
              </div>
            </div>
          </section>

          <div className="row wrap sticky-actions" style={{ gap: 8 }}>
            <label className="field inline">
              Post at
              <input type="datetime-local" value={plan} onChange={(e) => setPlan(e.target.value)} />
            </label>
            <button className="btn primary" disabled={!!busy} onClick={() => save(true)}>
              {busy === 'submit' ? <Loader2 size={15} className="spin" /> : <Send size={15} />} Save and send for
              approval
            </button>
            <button className="btn" disabled={!!busy} onClick={() => save(false)}>
              {busy === 'save' && <Loader2 size={15} className="spin" />} Save as drafts
            </button>
            <button className="btn ghost" onClick={() => setDraft(null)}>
              Discard
            </button>
            <span className="muted small">
              {plan ? 'Approved posts go out at this time.' : 'Leave the time empty to schedule later.'} Your automation
              mode decides which posts need your approval.
            </span>
          </div>
        </>
      )}

      <MediaLibrary items={library} reload={loadLibrary} onPick={draft ? (m) => setMedia(m) : null} />
      {picking && (
        <Modal title="Choose a graphic" onClose={() => setPicking(false)} wide>
          <div className="media-grid">
            {library.map((m) => (
              <button
                key={m.id}
                className="media-card pick"
                onClick={() => {
                  setMedia(m)
                  setPicking(false)
                }}
              >
                <img src={mediaUrl(m.slides[0])} alt={m.alt_text} />
                <span>{m.title}</span>
              </button>
            ))}
            {library.length === 0 && <p className="muted">The library is empty.</p>}
          </div>
        </Modal>
      )}
    </div>
  )
}

function VariantEditor({ v, platform, accounts, media, altText, onChange, go }) {
  const [check, setCheck] = useState(null)
  const timer = useRef(null)
  const hashtagsText = useMemo(() => v.hashtags.join(' '), [v.hashtags])
  const [tagInput, setTagInput] = useState(hashtagsText)
  useEffect(() => setTagInput(hashtagsText), [hashtagsText])
  useEffect(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      api('/api/social/check', {
        method: 'POST',
        json: {
          platform: v.platform,
          caption: v.caption,
          hashtags: v.hashtags,
          link: v.link,
          alt_text: altText,
          media_count: media ? media.slides.length : 0,
          extra: v.extra,
        },
      })
        .then(setCheck)
        .catch(() => {})
    }, 350)
    return () => clearTimeout(timer.current)
  }, [v.platform, v.caption, v.hashtags, v.link, v.extra, media, altText])
  if (!platform) return null
  const pct = check ? Math.min(100, (check.length / check.limit) * 100) : 0
  return (
    <div className="variant-editor">
      <div className="stack">
        <label className="field">
          Caption
          <textarea rows={9} value={v.caption} onChange={(e) => onChange({ caption: e.target.value })} />
        </label>
        <div className={`char-meter${check && !check.ok ? ' over' : ''}`} aria-live="polite">
          <span style={{ width: `${pct}%` }} />
          <small>
            {check ? `${check.length} / ${check.limit}` : '…'} characters (with hashtags and link)
            {v.platform === 'x' && ' · links count as 23'}
          </small>
        </div>
        <div className="form-grid">
          <label className="field">
            Hashtags (best {platform.best_hashtags[0]}–{platform.best_hashtags[1]}, max {platform.max_hashtags})
            <input
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              onBlur={() =>
                onChange({
                  hashtags: tagInput
                    .split(/[\s,]+/)
                    .map((t) => t.replace(/^#/, ''))
                    .filter(Boolean),
                })
              }
            />
          </label>
          <label className="field">
            Link {v.platform === 'instagram' && '(not clickable on Instagram)'}
            <input value={v.link} onChange={(e) => onChange({ link: e.target.value })} />
          </label>
          <label className="field">
            Account
            <select value={v.account_id || ''} onChange={(e) => onChange({ account_id: e.target.value || null })}>
              <option value="">{accounts.length ? '— choose —' : 'none connected'}</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.handle || a.label} ({a.status})
                </option>
              ))}
            </select>
          </label>
          {!accounts.length && platform.publish && (
            <p className="small muted" style={{ alignSelf: 'end' }}>
              <button className="linkish" onClick={() => go('social-accounts')}>
                Connect a {platform.name} account
              </button>{' '}
              to publish this.
            </p>
          )}
          {v.platform === 'pinterest' && (
            <label className="field">
              Pin title
              <input
                maxLength={100}
                value={v.extra.pin_title || ''}
                onChange={(e) => onChange({ extra: { ...v.extra, pin_title: e.target.value } })}
              />
            </label>
          )}
          {v.platform === 'youtube' && (
            <>
              <label className="field">
                Video title
                <input
                  maxLength={100}
                  value={v.extra.video_title || ''}
                  onChange={(e) => onChange({ extra: { ...v.extra, video_title: e.target.value } })}
                />
              </label>
              <label className="field full">
                Tags
                <input
                  value={(v.extra.tags || []).join(', ')}
                  onChange={(e) => onChange({ extra: { ...v.extra, tags: toList(e.target.value) } })}
                />
              </label>
            </>
          )}
        </div>
        {platform.note && <p className="small muted">{platform.note}</p>}
      </div>
      <div className="stack">
        <PostPreview
          post={{
            platform: v.platform,
            platform_name: platform.name,
            account: accounts.find((a) => a.id === v.account_id),
            caption: v.caption,
            media,
            alt_text: altText,
          }}
          text={check?.text}
        />
        {check && (
          <div className="checks">
            {check.errors.map((e) => (
              <p key={e} className="check err">
                <XCircle size={14} /> {e}
              </p>
            ))}
            {check.warnings.map((w) => (
              <p key={w} className="check warn">
                <AlertTriangle size={14} /> {w}
              </p>
            ))}
            {check.risk_flags.map((f) => (
              <p key={f.code + f.match} className="check warn">
                <ShieldCheck size={14} /> Needs your approval: {f.message}
              </p>
            ))}
            {check.ok && !check.warnings.length && !check.risk_flags.length && (
              <p className="check ok">
                <CheckCircle2 size={14} /> Ready for {platform.name}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function MediaLibrary({ items, reload, onPick }) {
  const fileRef = useRef(null)
  const [busy, setBusy] = useState(false)
  const upload = async (file) => {
    if (!file) return
    setBusy(true)
    try {
      const form = new FormData()
      form.append('file', file)
      await api('/api/social/media/upload', { method: 'POST', form })
      toast.ok('Image added to the library')
      reload()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }
  const remove = async (m) => {
    try {
      await api(`/api/social/media/${m.id}`, { method: 'DELETE' })
      reload()
    } catch (e) {
      toast.err(e)
    }
  }
  const saveAlt = async (m, alt) => {
    try {
      await api(`/api/social/media/${m.id}`, { method: 'PATCH', json: { alt_text: alt } })
      toast.ok('Alt text saved')
      reload()
    } catch (e) {
      toast.err(e)
    }
  }
  return (
    <section className="panel stack">
      <div className="panel-head">
        <h3>
          <Images size={15} /> Graphic library ({items.length})
        </h3>
        <button className="btn ghost sm" disabled={busy} onClick={() => fileRef.current?.click()}>
          {busy ? <Loader2 size={15} className="spin" /> : <Upload size={15} />} Upload image
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          onChange={(e) => upload(e.target.files?.[0])}
        />
      </div>
      {items.length === 0 ? (
        <p className="muted">Graphics you create or upload appear here and can be reused in any post.</p>
      ) : (
        <div className="media-grid">
          {items.map((m) => (
            <figure key={m.id} className="media-card">
              <a href={mediaUrl(m.slides[0])} target="_blank" rel="noreferrer">
                <img src={mediaUrl(m.slides[0])} alt={m.alt_text} loading="lazy" />
              </a>
              <figcaption>
                <b>{m.title}</b>
                <small className="muted">
                  {m.kind === 'carousel' ? `Carousel · ${m.slides.length} slides` : `${m.width}×${m.height}`}
                  {m.pdf && (
                    <>
                      {' · '}
                      <a href={mediaUrl(m.pdf)} target="_blank" rel="noreferrer">
                        PDF
                      </a>
                    </>
                  )}
                </small>
                <textarea
                  rows={2}
                  aria-label="Alt text"
                  defaultValue={m.alt_text}
                  placeholder="Alt text"
                  onBlur={(e) => e.target.value !== m.alt_text && saveAlt(m, e.target.value)}
                />
                <div className="row" style={{ gap: 6 }}>
                  {onPick && (
                    <button className="btn sm" onClick={() => onPick(m)}>
                      Use in these posts
                    </button>
                  )}
                  <button className="icon-btn" aria-label={`Delete ${m.title}`} onClick={() => remove(m)}>
                    <Trash2 size={15} />
                  </button>
                </div>
              </figcaption>
            </figure>
          ))}
        </div>
      )}
    </section>
  )
}

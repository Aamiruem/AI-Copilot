// Creator Studio (view `creator`): content opportunities scored from real public signals, then complete content
// packages (script, voiceover + subtitles, thumbnail) that become Social drafts on approval. Nothing is published
// from here, and every score says which parts were measured and which were estimated.
import {
  AudioLines,
  CheckCircle2,
  Clapperboard,
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Loader2,
  Radar,
  Save,
  Send,
  Settings2,
  Sparkles,
  Trash2,
  Volume2,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { timeAgo } from '../../lib/agents'
import { api, download, getApiBase, getBlob } from '../../lib/api'
import { toast } from '../../lib/toast'
import './creator.css'

const CRITERIA = [
  ['audience_demand', 'Audience demand'],
  ['search_interest', 'Search interest'],
  ['competition', 'Competition (low is good)'],
  ['growth_potential', 'Growth potential'],
  ['audience_relevance', 'Audience relevance'],
  ['channel_relevance', 'Channel relevance'],
  ['originality', 'Originality'],
  ['production_difficulty', 'Ease of production'],
]
const BASIS = { measured: 'Measured', estimate: 'Estimate', unknown: 'No data' }
const VOICES = [
  ['professional', 'Professional (British)'],
  ['deep', 'Deep'],
  ['natural', 'Natural (Indian English)'],
  ['command', 'Command'],
  ['calm', 'Calm'],
]
const TABS = [
  ['opps', 'Opportunities', Radar],
  ['packages', 'Content packages', Clapperboard],
  ['settings', 'Channel settings', Settings2],
]
const mmss = (s) => (s == null ? '—' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`)
const pct = (g) => (g == null ? '—' : `${g > 0 ? '+' : ''}${Math.round(g * 100)}%`)

export function CreatorStudio({ go }) {
  const [tab, setTab] = useState('opps')
  const [status, setStatus] = useState(null)
  const [profile, setProfile] = useState(null)
  const [report, setReport] = useState(null)
  const [packages, setPackages] = useState([])
  const [openId, setOpenId] = useState(null)
  const [scanning, setScanning] = useState(false)
  const [creating, setCreating] = useState('')
  const [error, setError] = useState('')

  const loadPackages = useCallback(
    () =>
      api('/api/creator/packages')
        .then((r) => setPackages(r.packages))
        .catch(() => {}),
    [],
  )
  useEffect(() => {
    Promise.all([api('/api/creator/status'), api('/api/creator/profile'), api('/api/creator/reports/latest')])
      .then(([s, p, r]) => {
        setStatus(s)
        setProfile(p)
        setReport(r.report)
        if (!p.configured) setTab('settings')
      })
      .catch((e) => setError(e.message))
    loadPackages()
  }, [loadPackages])

  const scan = async (niche) => {
    setScanning(true)
    try {
      setReport(await api('/api/creator/scan', { method: 'POST', json: { niche } }))
      setTab('opps')
    } catch (e) {
      toast.err(e)
    } finally {
      setScanning(false)
    }
  }
  const createPackage = async (topic) => {
    setCreating(topic)
    try {
      const p = await api('/api/creator/packages', { method: 'POST', json: { topic, report_id: report?.id } })
      await loadPackages()
      setOpenId(p.id)
      setTab('packages')
      toast.ok('Content package ready for review')
    } catch (e) {
      toast.err(e)
    } finally {
      setCreating('')
    }
  }

  if (error)
    return (
      <div className="cs">
        <PageHeader id="creator" cards={false} />
        <div className="alert">{error}</div>
      </div>
    )
  if (!status || !profile)
    return (
      <div className="cs">
        <PageHeader id="creator" cards={false} />
        <p className="cs-dim">Loading Creator Studio…</p>
      </div>
    )

  return (
    <div className="cs">
      <PageHeader id="creator" cards={false} />
      <Sources status={status} />
      <div className="cs-tabs" role="tablist" aria-label="Creator Studio sections">
        {TABS.map(([id, label, Icon]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'on' : ''}
            onClick={() => setTab(id)}
          >
            <Icon size={15} aria-hidden="true" /> {label}
            {id === 'packages' && packages.length > 0 && <span className="cs-count">{packages.length}</span>}
          </button>
        ))}
      </div>
      {tab === 'opps' && (
        <Opportunities
          profile={profile}
          status={status}
          report={report}
          scanning={scanning}
          creating={creating}
          onScan={scan}
          onPackage={createPackage}
        />
      )}
      {tab === 'packages' && (
        <Packages
          packages={packages}
          openId={openId}
          setOpenId={setOpenId}
          reload={loadPackages}
          go={go}
          llm={status.llm.available}
        />
      )}
      {tab === 'settings' && (
        <ChannelSettings
          profile={profile}
          onSaved={(p, thenScan) => {
            setProfile(p)
            if (thenScan) scan(p.niche)
          }}
        />
      )}
    </div>
  )
}

function Sources({ status }) {
  const items = [
    ...status.sources.map((s) => ({ label: s.label, ok: s.connected, detail: s.setup || s.measures })),
    {
      label: 'Language model',
      ok: status.llm.available,
      detail: status.llm.available ? status.llm.model : 'not configured — scripts need one (LLM_PROVIDER)',
    },
    { label: 'Neural voice', ok: status.voice, detail: 'voiceover MP3 + SRT subtitles' },
    { label: 'Video rendering', ok: false, detail: 'not built in: edit the video in your own editor' },
  ]
  return (
    <section className="cs-sources" aria-label="Data sources and capabilities">
      {items.map((i) => (
        <div key={i.label} className={`cs-src ${i.ok ? 'ok' : 'off'}`} title={i.detail}>
          {i.ok ? <CheckCircle2 size={14} aria-hidden="true" /> : <XCircle size={14} aria-hidden="true" />}
          <span>
            <b>{i.label}</b>
            <small>
              {i.ok ? 'Connected' : 'Not connected'} · {i.detail}
            </small>
          </span>
        </div>
      ))}
      <p className="cs-dim cs-publish">Publishing: {status.publishing}.</p>
    </section>
  )
}

function Opportunities({ profile, status, report, scanning, creating, onScan, onPackage }) {
  const [niche, setNiche] = useState(profile.niche)
  const opps = report?.opportunities || []
  const speak = () => {
    if (!window.speechSynthesis || !report) return
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(report.text))
  }
  return (
    <div className="cs-col">
      <form
        className="cs-scan cs-card"
        onSubmit={(e) => {
          e.preventDefault()
          onScan(niche)
        }}
      >
        <label htmlFor="cs-niche">Niche or topic to scan</label>
        <div className="cs-row">
          <input
            id="cs-niche"
            value={niche}
            onChange={(e) => setNiche(e.target.value)}
            placeholder="e.g. python programming, home workouts, personal finance India"
            maxLength={200}
          />
          <button className="btn primary" disabled={scanning || !niche.trim()}>
            {scanning ? <Loader2 size={15} className="cs-spin" aria-hidden="true" /> : <Radar size={15} />}
            {scanning ? 'Scanning…' : 'Find opportunities'}
          </button>
        </div>
        <p className="cs-dim">
          Topics come from YouTube&apos;s own search suggestions; demand and growth from Wikipedia page views
          {status.sources.find((s) => s.id === 'youtube_api')?.connected
            ? '; competition from the YouTube Data API.'
            : '. Competition needs a YouTube Data API key.'}{' '}
          {profile.daily && profile.niche ? 'A fresh report arrives every day in your notifications.' : ''}
        </p>
      </form>

      {!report && !scanning && <p className="cs-dim">No scan yet. Enter your niche and press Find opportunities.</p>}
      {report && (
        <section className="cs-card cs-report" aria-label="Opportunity report">
          <div className="cs-report-head">
            <h2>
              <Sparkles size={16} aria-hidden="true" /> Report · {report.niche}
            </h2>
            <span className="cs-dim">
              {report.origin === 'daily' ? 'Daily scan' : 'Scan'} {timeAgo(report.created_at)}
            </span>
            {'speechSynthesis' in window && (
              <button className="btn ghost sm" onClick={speak}>
                <Volume2 size={14} aria-hidden="true" /> Read aloud
              </button>
            )}
          </div>
          <p className="cs-report-text">{report.text.split('\n')[0]}</p>
          {report.notes?.length > 0 && (
            <ul className="cs-notes">
              {report.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </section>
      )}
      <ol className="cs-opps">
        {opps.map((o, i) => (
          <li key={o.topic} className="cs-card cs-opp">
            <div className="cs-opp-head">
              <span className="cs-rank">{i + 1}</span>
              <div className="cs-opp-title">
                <h3>{o.topic}</h3>
                <p className="cs-dim">{o.format}</p>
              </div>
              <div className="cs-score" aria-label={`Score ${o.score} out of 100`}>
                <b>{o.score}</b>
                <small>/100</small>
                <em className={`cs-conf ${o.confidence_label}`}>{o.confidence_label} confidence</em>
              </div>
            </div>
            <Facts s={o.signals} />
            <Criteria criteria={o.criteria} />
            <div className="cs-row cs-opp-actions">
              <button
                className="btn primary"
                disabled={Boolean(creating) || !status.llm.available}
                title={status.llm.available ? '' : 'Needs a language model (LLM_PROVIDER)'}
                onClick={() => onPackage(o.topic)}
              >
                {creating === o.topic ? <Loader2 size={15} className="cs-spin" /> : <FileText size={15} />}
                {creating === o.topic ? 'Writing the package…' : 'Create content package'}
              </button>
              {o.sources.map((s) => (
                <a key={s.url} className="btn ghost" href={s.url} target="_blank" rel="noreferrer">
                  <ExternalLink size={14} aria-hidden="true" /> {s.title}
                </a>
              ))}
            </div>
          </li>
        ))}
      </ol>
      {opps.length > 0 && (
        <p className="cs-dim">
          Scores rank these ideas against each other. They are built from public signals and are not a promise of views.
        </p>
      )}
    </div>
  )
}

function Facts({ s }) {
  const facts = [
    s.views_per_day != null && [
      'Wikipedia views/day',
      s.views_per_day.toLocaleString(),
      s.wiki_article && `“${s.wiki_article}”`,
    ],
    s.growth != null && ['30-day change', pct(s.growth)],
    s.suggestions != null && ['Longer searches', s.suggestions],
    s.recent_uploads != null && ['Uploads, last 30 days', s.recent_uploads.toLocaleString()],
  ].filter(Boolean)
  if (!facts.length) return null
  return (
    <dl className="cs-facts">
      {facts.map(([k, v, hint]) => (
        <div key={k} title={hint || undefined}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  )
}

function Criteria({ criteria }) {
  return (
    <table className="cs-crit">
      <caption className="sr-only">Score breakdown</caption>
      <tbody>
        {CRITERIA.map(([k, label]) => {
          const c = criteria[k]
          if (!c) return null
          return (
            <tr key={k} className={c.basis}>
              <th scope="row">{label}</th>
              <td className="cs-bar-cell">
                <span className="cs-bar" aria-hidden="true">
                  <i style={{ width: `${c.score ?? 0}%` }} />
                </span>
              </td>
              <td className="num">{c.score ?? '—'}</td>
              <td>
                <span className={`cs-basis ${c.basis}`}>{BASIS[c.basis]}</span>
              </td>
              <td className="cs-note">{c.note}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function Packages({ packages, openId, setOpenId, reload, go, llm }) {
  if (!packages.length)
    return (
      <p className="cs-dim">
        No content packages yet. {llm ? 'Pick an opportunity and press Create content package.' : ''}
        {!llm && 'Writing scripts needs a language model: set LLM_PROVIDER on the server.'}
      </p>
    )
  const current = openId || packages[0].id
  return (
    <div className="cs-pk">
      <ul className="cs-pk-list" aria-label="Content packages">
        {packages.map((p) => (
          <li key={p.id}>
            <button className={p.id === current ? 'on' : ''} onClick={() => setOpenId(p.id)}>
              <b>{p.title || p.topic}</b>
              <small>
                {p.status === 'approved' ? 'Approved → drafts' : 'Draft'} · {mmss(p.est_seconds)}
                {p.has_voice ? ' · voice' : ''}
                {p.has_thumbnail ? ' · thumbnail' : ''}
              </small>
            </button>
          </li>
        ))}
      </ul>
      <PackageDetail key={current} id={current} reload={reload} go={go} onDeleted={() => setOpenId(null)} />
    </div>
  )
}

function PackageDetail({ id, reload, go, onDeleted }) {
  const [p, setP] = useState(null)
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState('')
  const [audio, setAudio] = useState('')
  const audioRef = useRef('')

  const apply = (d) => {
    setP(d)
    const c = d.content
    setDraft({
      title: c.title,
      description: c.description,
      tags: c.tags.join(', '),
      hook: c.hook,
      sections: c.sections.map((s) => ({ ...s })),
      cta: c.cta,
    })
  }
  useEffect(() => {
    api(`/api/creator/packages/${id}`)
      .then(apply)
      .catch((e) => toast.err(e))
    return () => audioRef.current && URL.revokeObjectURL(audioRef.current)
  }, [id])
  useEffect(() => {
    if (!p?.has_voice) return
    getBlob(`/api/creator/packages/${p.id}/voiceover.mp3`)
      .then((b) => {
        if (audioRef.current) URL.revokeObjectURL(audioRef.current)
        audioRef.current = URL.createObjectURL(b)
        setAudio(audioRef.current)
      })
      .catch(() => setAudio(''))
  }, [p?.id, p?.has_voice, p?.voice_seconds])

  const run = async (label, fn) => {
    setBusy(label)
    try {
      const d = await fn()
      if (d) apply(d)
      reload()
      return d
    } catch (e) {
      toast.err(e)
      return null
    } finally {
      setBusy('')
    }
  }
  if (!p || !draft) return <p className="cs-dim">Loading package…</p>
  const c = p.content
  const locked = p.status !== 'draft'
  const save = () =>
    run('save', () =>
      api(`/api/creator/packages/${p.id}`, {
        method: 'PATCH',
        json: {
          ...draft,
          tags: draft.tags
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
        },
      }),
    )

  return (
    <article className="cs-card cs-detail" aria-label={`Package: ${p.topic}`}>
      <header className="cs-detail-head">
        <div>
          <p className="cs-eyebrow">{p.topic}</p>
          <h2>{c.title}</h2>
          <p className="cs-dim">
            ~{mmss(c.est_seconds)} at 150 words/min · {c.word_count} words · written by {p.model || 'the model'}
          </p>
        </div>
        <span className={`cs-state ${p.status}`}>{p.status === 'approved' ? 'Approved → drafts' : 'Draft'}</span>
      </header>

      <Checks checks={p.checks} />

      <section>
        <h3>Title</h3>
        <div className="cs-titles" role="radiogroup" aria-label="Title options">
          {c.titles.map((t) => (
            <label key={t} className={draft.title === t ? 'on' : ''}>
              <input
                type="radio"
                name={`title-${p.id}`}
                checked={draft.title === t}
                disabled={locked}
                onChange={() => setDraft({ ...draft, title: t })}
              />
              {t} <small>({t.length})</small>
            </label>
          ))}
        </div>
        <input
          className="cs-input"
          aria-label="Title"
          value={draft.title}
          disabled={locked}
          maxLength={200}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
        />
      </section>

      <section>
        <h3>Script</h3>
        <label className="cs-field">
          <span>
            Hook <small>0:00</small>
          </span>
          <textarea
            rows={3}
            value={draft.hook}
            disabled={locked}
            onChange={(e) => setDraft({ ...draft, hook: e.target.value })}
          />
        </label>
        {draft.sections.map((s, i) => (
          <label className="cs-field" key={i}>
            <span>
              {s.heading} <small>{c.chapters.find((ch) => ch.title === s.heading)?.time}</small>
            </span>
            <textarea
              rows={5}
              value={s.text}
              disabled={locked}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  sections: draft.sections.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)),
                })
              }
            />
          </label>
        ))}
        <label className="cs-field">
          <span>Call to action</span>
          <textarea
            rows={2}
            value={draft.cta}
            disabled={locked}
            onChange={(e) => setDraft({ ...draft, cta: e.target.value })}
          />
        </label>
      </section>

      <section className="cs-two">
        <div>
          <h3>Description</h3>
          <textarea
            className="cs-input"
            rows={6}
            aria-label="Description"
            value={draft.description}
            disabled={locked}
            onChange={(e) => setDraft({ ...draft, description: e.target.value })}
          />
          <h3>Tags</h3>
          <input
            className="cs-input"
            aria-label="Tags, comma separated"
            value={draft.tags}
            disabled={locked}
            onChange={(e) => setDraft({ ...draft, tags: e.target.value })}
          />
          <p className="cs-dim">Hashtags: {c.hashtags.map((h) => `#${h}`).join(' ') || '—'}</p>
        </div>
        <div>
          <h3>Chapters</h3>
          <ol className="cs-chapters">
            {c.chapters.map((ch) => (
              <li key={ch.seconds}>
                <code>{ch.time}</code> {ch.title}
              </li>
            ))}
          </ol>
          <p className="cs-dim">Times are estimated from the script at 150 words per minute.</p>
        </div>
      </section>
      {!locked && (
        <div className="cs-row">
          <button className="btn" onClick={save} disabled={Boolean(busy)}>
            <Save size={15} aria-hidden="true" /> {busy === 'save' ? 'Saving…' : 'Save edits'}
          </button>
        </div>
      )}

      <section className="cs-two">
        <div>
          <h3>Voiceover & subtitles</h3>
          {p.has_voice ? (
            <>
              {audio && <audio controls src={audio} className="cs-audio" aria-label="Voiceover" />}
              <p className="cs-dim">{mmss(p.voice_seconds)} of narration (measured from the voice).</p>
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
                  <Download size={14} aria-hidden="true" /> Subtitles (.srt)
                </button>
              </div>
            </>
          ) : (
            <p className="cs-dim">Neural voice reads the whole script; subtitles are timed from the real audio.</p>
          )}
          <button
            className="btn"
            disabled={Boolean(busy)}
            onClick={() =>
              run('voice', () => api(`/api/creator/packages/${p.id}/voiceover`, { method: 'POST', json: {} }))
            }
          >
            {busy === 'voice' ? <Loader2 size={15} className="cs-spin" /> : <AudioLines size={15} />}
            {busy === 'voice' ? 'Recording…' : p.has_voice ? 'Record again' : 'Create voiceover'}
          </button>
        </div>
        <div>
          <h3>Thumbnail</h3>
          {p.thumbnail ? (
            <img
              className="cs-thumb"
              src={`${getApiBase()}${p.thumbnail.slides[0]}`}
              alt={p.thumbnail.alt_text || `Thumbnail for ${c.title}`}
              width={p.thumbnail.width}
              height={p.thumbnail.height}
            />
          ) : (
            <p className="cs-dim">
              Idea: “{c.thumbnail.headline}” {c.thumbnail.subline && `— ${c.thumbnail.subline}`}
            </p>
          )}
          <button
            className="btn"
            disabled={Boolean(busy)}
            onClick={() =>
              run('thumb', () => api(`/api/creator/packages/${p.id}/thumbnail`, { method: 'POST', json: {} }))
            }
          >
            {busy === 'thumb' ? <Loader2 size={15} className="cs-spin" /> : <ImageIcon size={15} />}
            {p.thumbnail ? 'Make another' : 'Make thumbnail (1280 × 720)'}
          </button>
        </div>
      </section>

      <section className="cs-two">
        <div>
          <h3>YouTube Short</h3>
          <p>
            <b>{c.short.title}</b>
          </p>
          <p className="cs-pre">{c.short.script || '—'}</p>
        </div>
        <div>
          <h3>Instagram Reel</h3>
          <p className="cs-pre">{c.reel.script || '—'}</p>
          <p className="cs-pre cs-dim">{c.reel.caption}</p>
          <p className="cs-dim">{c.reel.hashtags.map((h) => `#${h}`).join(' ')}</p>
        </div>
      </section>
      {(c.pinned_comment || c.publishing_notes) && (
        <section>
          <h3>Publishing notes</h3>
          {c.pinned_comment && <p>Pinned comment: {c.pinned_comment}</p>}
          {c.publishing_notes && <p className="cs-pre">{c.publishing_notes}</p>}
        </section>
      )}
      <section>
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
      </section>

      <footer className="cs-approve">
        {locked ? (
          <>
            <p>
              <CheckCircle2 size={15} aria-hidden="true" /> Approved: a YouTube draft and an Instagram draft are waiting
              in Social for your review. Nothing has been published.
            </p>
            <button className="btn primary" onClick={() => go?.('social-posts')}>
              Open Posts & approvals
            </button>
          </>
        ) : (
          <>
            <p className="cs-dim">
              Approving creates a YouTube draft (title, description with chapters, tags, thumbnail) and an Instagram
              draft in Social. Nothing is uploaded or published.
            </p>
            <button
              className="btn primary"
              disabled={Boolean(busy) || !p.checks.ok}
              onClick={() =>
                run('approve', async () => {
                  const r = await api(`/api/creator/packages/${p.id}/approve`, { method: 'POST' })
                  toast.ok(`${r.drafts.length} drafts created in Social`)
                  return r
                })
              }
            >
              <Send size={15} aria-hidden="true" /> {busy === 'approve' ? 'Creating drafts…' : 'Approve → drafts'}
            </button>
          </>
        )}
        <button
          className="btn ghost danger"
          disabled={Boolean(busy)}
          onClick={async () => {
            if (!window.confirm('Delete this package? Drafts already created in Social stay.')) return
            try {
              await api(`/api/creator/packages/${p.id}`, { method: 'DELETE' })
              onDeleted()
              reload()
            } catch (e) {
              toast.err(e)
            }
          }}
        >
          <Trash2 size={15} aria-hidden="true" /> Delete
        </button>
      </footer>
    </article>
  )
}

function Checks({ checks }) {
  if (!checks) return null
  return (
    <ul className="cs-checks" aria-label="Checks">
      {checks.errors.map((e) => (
        <li key={e} className="err">
          <XCircle size={14} aria-hidden="true" /> <b>Fix:</b> {e}
        </li>
      ))}
      {checks.warnings.map((w) => (
        <li key={w} className="warn">
          <b>Note:</b> {w}
        </li>
      ))}
    </ul>
  )
}

function ChannelSettings({ profile, onSaved }) {
  const [f, setF] = useState({ ...profile, pillars: profile.pillars.join(', ') })
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const submit = async (thenScan) => {
    setBusy(true)
    try {
      const p = await api('/api/creator/profile', {
        method: 'PUT',
        json: {
          niche: f.niche,
          audience: f.audience,
          pillars: f.pillars
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          channel_url: f.channel_url,
          language: f.language,
          region: f.region,
          tone: f.tone,
          address_as: f.address_as,
          voice: f.voice,
          daily: f.daily,
        },
      })
      toast.ok('Channel settings saved')
      onSaved(p, thenScan)
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="cs-card cs-settings"
      onSubmit={(e) => {
        e.preventDefault()
        submit(!profile.configured)
      }}
    >
      {!profile.configured && (
        <p className="cs-intro">
          Tell me what your channel is about. I&apos;ll find topics people are searching for, score them, and write
          complete content packages for the ones you pick.
        </p>
      )}
      <div className="cs-grid">
        <label className="cs-field">
          <span>Niche *</span>
          <input required value={f.niche} onChange={set('niche')} maxLength={200} placeholder="python programming" />
        </label>
        <label className="cs-field">
          <span>Audience</span>
          <input
            value={f.audience}
            onChange={set('audience')}
            maxLength={500}
            placeholder="college students learning to code"
          />
        </label>
        <label className="cs-field">
          <span>Content pillars (comma separated)</span>
          <input value={f.pillars} onChange={set('pillars')} placeholder="tutorials, projects, career tips" />
        </label>
        <label className="cs-field">
          <span>Channel URL</span>
          <input
            type="url"
            value={f.channel_url}
            onChange={set('channel_url')}
            placeholder="https://www.youtube.com/@yourchannel"
          />
        </label>
        <label className="cs-field">
          <span>Tone</span>
          <input value={f.tone} onChange={set('tone')} maxLength={200} placeholder="friendly, practical, no hype" />
        </label>
        <label className="cs-field">
          <span>Language</span>
          <select value={f.language} onChange={set('language')}>
            <option value="en">English</option>
            <option value="hi">Hindi</option>
          </select>
        </label>
        <label className="cs-field">
          <span>Search region (2 letters)</span>
          <input value={f.region} onChange={set('region')} maxLength={2} pattern="[A-Za-z]{2}" />
        </label>
        <label className="cs-field">
          <span>Voiceover voice</span>
          <select value={f.voice} onChange={set('voice')}>
            {VOICES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="cs-field">
          <span>Address me as</span>
          <input value={f.address_as} onChange={set('address_as')} maxLength={40} />
        </label>
      </div>
      <label className="cs-check">
        <input type="checkbox" checked={f.daily} onChange={set('daily')} /> Send me a daily opportunity report
      </label>
      <div className="cs-row">
        <button className="btn primary" disabled={busy || !f.niche.trim()}>
          <Save size={15} aria-hidden="true" />{' '}
          {busy ? 'Saving…' : profile.configured ? 'Save' : 'Save and find opportunities'}
        </button>
      </div>
    </form>
  )
}

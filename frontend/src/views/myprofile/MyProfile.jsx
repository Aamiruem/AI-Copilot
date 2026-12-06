// My public profile: everything about the user from their own portfolio site, GitHub and LeetCode, refreshed
// once a day by the server. LinkedIn, Instagram and the rest are links only (they need a sign-in to read).
import {
  ArrowUpRight,
  Briefcase,
  Code2,
  Facebook,
  Github,
  Globe,
  GraduationCap,
  History,
  IdCard,
  Instagram,
  Languages,
  Linkedin,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  PlayCircle,
  RefreshCw,
  Settings2,
  Sparkles,
  Twitter,
  Youtube,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { timeAgo } from '../../lib/agents'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import './myprofile.css'

const ICONS = {
  github: Github,
  linkedin: Linkedin,
  instagram: Instagram,
  leetcode: Code2,
  x: Twitter,
  facebook: Facebook,
  youtube: Youtube,
  whatsapp: MessageCircle,
}
const SOURCES = [
  ['site', 'Portfolio site'],
  ['github', 'GitHub'],
  ['leetcode', 'LeetCode'],
]

const until = (iso) => {
  if (!iso) return ''
  const ms = new Date(iso) - Date.now()
  if (ms <= 0) return 'due now'
  const h = Math.floor(ms / 3600000)
  const m = Math.round((ms % 3600000) / 60000)
  return h ? `in ${h} h ${m} min` : `in ${m} min`
}
const day = (iso) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : ''

export function MyProfile() {
  const [p, setP] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)

  const load = useCallback(
    () =>
      api('/api/me/profile')
        .then((r) => {
          setP(r)
          setError('')
          if (!r.configured) setEditing(true)
        })
        .catch((e) => setError(e.message)),
    [],
  )
  useEffect(() => {
    void load()
  }, [load])

  const refresh = async () => {
    setBusy(true)
    try {
      const r = await api('/api/me/profile/refresh', { method: 'POST' })
      setP(r)
      const n = r.result?.changes?.length || 0
      toast.ok(n ? `Refreshed: ${n} change${n === 1 ? '' : 's'} found` : 'Refreshed: nothing new since last time')
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }

  if (!p) {
    return (
      <div className="page mp">
        <PageHeader id="my-profile" cards={false} />
        {error ? <div className="alert">{error}</div> : <p className="mp-muted">Loading your profile…</p>}
      </div>
    )
  }

  const d = p.data || {}
  const site = d.site || {}
  const gh = d.github || {}
  const lc = d.leetcode || {}
  const hasData = !!(site.name || gh.user || lc.user)

  return (
    <div className="page mp">
      <PageHeader id="my-profile" cards={false}>
        {p.configured && (
          <div className="mp-head-actions">
            <button className="btn ghost" onClick={() => setEditing((v) => !v)} aria-expanded={editing}>
              <Settings2 size={15} aria-hidden="true" /> Sources
            </button>
            <button className="btn primary" onClick={refresh} disabled={busy}>
              <RefreshCw size={15} className={busy ? 'mp-spin' : ''} aria-hidden="true" />
              {busy ? 'Refreshing…' : 'Refresh now'}
            </button>
          </div>
        )}
      </PageHeader>
      {error && <div className="alert">{error}</div>}

      {editing && (
        <Setup
          p={p}
          onSaved={(r) => {
            setP(r)
            setEditing(false)
          }}
          onCancel={p.configured ? () => setEditing(false) : null}
        />
      )}

      {p.configured && (
        <>
          <section className="mp-status" aria-label="Refresh status">
            <div>
              <b>{p.last_synced ? `Updated ${timeAgo(p.last_synced)}` : 'Not read yet'}</b>
              <span>
                {p.daily
                  ? p.next_refresh
                    ? `Next automatic refresh ${until(p.next_refresh)}`
                    : 'Refreshes automatically once a day'
                  : 'Daily refresh is off'}
              </span>
            </div>
            <ul>
              {SOURCES.map(([key, label]) => {
                const st = p.status?.[key]
                const tone = st === 'ok' ? 'ok' : !st || st === 'not set' ? 'off' : 'warn'
                return (
                  <li key={key} className={tone} title={st || ''}>
                    <i aria-hidden="true" />
                    {label}
                    <small>{st === 'ok' ? 'read' : st || 'not set'}</small>
                  </li>
                )
              })}
            </ul>
          </section>

          {!hasData && (
            <div className="mp-card mp-empty">
              <b>Nothing could be read yet.</b>
              <p>Check the sources above, then press Refresh now.</p>
            </div>
          )}

          {hasData && (
            <>
              <Identity site={site} gh={gh} />
              <Socials list={d.socials || []} />
              <div className="mp-grid">
                <Changes changes={p.changes} since={p.last_synced} />
                <JarvisMemory p={p} onChange={setP} />
              </div>
              {gh.user && <GitHubPanel gh={gh} />}
              {lc.user && <LeetCodePanel lc={lc} />}
              <SiteContent site={site} />
            </>
          )}
        </>
      )}
    </div>
  )
}

function Setup({ p, onSaved, onCancel }) {
  const [f, setF] = useState({
    site_url: p.site_url || '',
    github_user: p.github_user || '',
    leetcode_user: p.leetcode_user || '',
    daily: p.daily ?? true,
    share_with_jarvis: p.share_with_jarvis ?? true,
  })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const detected = p.data?.detected || {}
  const save = async (e) => {
    e.preventDefault()
    setBusy(true)
    setErr('')
    try {
      const r = await api('/api/me/profile', { method: 'PUT', json: f })
      toast.ok('Profile read and saved')
      onSaved(r)
    } catch (e2) {
      setErr(e2.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="mp-card mp-setup" onSubmit={save}>
      <h2>
        <IdCard size={18} aria-hidden="true" /> {p.configured ? 'Profile sources' : 'Bring your public profile in'}
      </h2>
      <p className="mp-muted">
        Paste your portfolio link. Your GitHub and LeetCode usernames are found from the links on it. Everything is read
        once now and then once a day.
      </p>
      <label className="mp-field">
        <span>Portfolio website</span>
        <input
          value={f.site_url}
          onChange={set('site_url')}
          placeholder="https://your-portfolio.vercel.app/"
          inputMode="url"
          autoFocus={!p.configured}
        />
      </label>
      <div className="mp-two">
        <label className="mp-field">
          <span>GitHub username (optional)</span>
          <input
            value={f.github_user}
            onChange={set('github_user')}
            placeholder={detected.github ? `Found: ${detected.github}` : 'Found from your site'}
          />
        </label>
        <label className="mp-field">
          <span>LeetCode username (optional)</span>
          <input
            value={f.leetcode_user}
            onChange={set('leetcode_user')}
            placeholder={detected.leetcode ? `Found: ${detected.leetcode}` : 'Found from your site'}
          />
        </label>
      </div>
      <label className="mp-check">
        <input type="checkbox" checked={f.daily} onChange={set('daily')} />
        <span>
          Refresh automatically every day
          <small>You get a notification when something changes</small>
        </span>
      </label>
      <label className="mp-check">
        <input type="checkbox" checked={f.share_with_jarvis} onChange={set('share_with_jarvis')} />
        <span>
          Let JARVIS and the agents know this
          <small>Saved as one memory, replaced on every refresh, removed when you turn this off</small>
        </span>
      </label>
      <p className="mp-note">
        LinkedIn and Instagram are shown as links only: they cannot be read without signing in, and Autopilot never asks
        for those passwords.
      </p>
      {err && <div className="alert">{err}</div>}
      <div className="mp-actions">
        {onCancel && (
          <button type="button" className="btn ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button className="btn primary" disabled={busy || !(f.site_url || f.github_user || f.leetcode_user)}>
          <RefreshCw size={15} className={busy ? 'mp-spin' : ''} aria-hidden="true" />
          {busy ? 'Reading your profile…' : p.configured ? 'Save and refresh' : 'Read my profile'}
        </button>
      </div>
    </form>
  )
}

function Identity({ site, gh }) {
  const photo = site.image || gh.avatar
  const wa = site.phone ? `https://wa.me/${site.phone.replace(/\D/g, '')}` : ''
  const facts = [
    [Briefcase, site.works_for && `${site.works_for}${site.work_location ? ` · ${site.work_location}` : ''}`],
    [MapPin, site.location || gh.location],
    [GraduationCap, site.education],
    [Languages, site.languages?.length ? site.languages.join(', ') : ''],
  ].filter(([, v]) => v)
  return (
    <section className="mp-card mp-id" aria-label="About you">
      {photo && <img src={photo} alt={site.name || gh.name || 'Profile photo'} loading="lazy" />}
      <div className="mp-id-main">
        <h2>{site.name || gh.name || gh.user}</h2>
        {site.headline && <p className="mp-headline">{site.headline}</p>}
        {(site.summary || site.about || gh.bio) && <p className="mp-about">{site.summary || site.about || gh.bio}</p>}
        <ul className="mp-facts">
          {facts.map(([Icon, v]) => (
            <li key={v}>
              <Icon size={15} aria-hidden="true" /> {v}
            </li>
          ))}
        </ul>
        <div className="mp-contact">
          {site.email && (
            <a className="btn sm" href={`mailto:${site.email}`}>
              <Mail size={14} aria-hidden="true" /> {site.email}
            </a>
          )}
          {site.phone && (
            <a className="btn sm" href={`tel:${site.phone.replace(/[^\d+]/g, '')}`}>
              <Phone size={14} aria-hidden="true" /> {site.phone}
            </a>
          )}
          {wa && (
            <a className="btn sm" href={wa} target="_blank" rel="noreferrer">
              <MessageCircle size={14} aria-hidden="true" /> WhatsApp
            </a>
          )}
          {site.url && (
            <a className="btn sm" href={site.url} target="_blank" rel="noreferrer">
              <Globe size={14} aria-hidden="true" /> Portfolio <ArrowUpRight size={12} aria-hidden="true" />
            </a>
          )}
        </div>
      </div>
    </section>
  )
}

function Socials({ list }) {
  if (!list.length) return null
  return (
    <section aria-labelledby="mp-soc-h">
      <h2 id="mp-soc-h" className="mp-h">
        Your profiles <span className="mp-muted">{list.length}</span>
      </h2>
      <ul className="mp-socials">
        {list.map((s) => {
          const Icon = ICONS[s.network] || Globe
          return (
            <li key={s.network} className={`mp-soc n-${s.network}`}>
              <a href={s.url} target="_blank" rel="noreferrer">
                <span className="mp-soc-icon" aria-hidden="true">
                  <Icon size={20} />
                </span>
                <span className="mp-soc-text">
                  <b>{s.label}</b>
                  <span>{s.network === 'whatsapp' ? `+${s.handle}` : s.handle ? `@${s.handle}` : s.url}</span>
                  {s.stats && <small>{s.stats}</small>}
                </span>
                <em className={s.live ? 'live' : ''}>{s.live ? 'Live data' : 'Link'}</em>
                <ArrowUpRight size={15} className="mp-soc-go" aria-hidden="true" />
              </a>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Changes({ changes, since }) {
  return (
    <section className="mp-card" aria-labelledby="mp-ch-h">
      <h2 id="mp-ch-h" className="mp-h">
        <History size={17} aria-hidden="true" /> What changed
      </h2>
      {!changes?.length ? (
        <p className="mp-muted">
          No changes yet. {since ? `The first read was on ${day(since)}; ` : ''}every daily refresh is compared with the
          one before, and new repos, pushes, videos, followers or solved problems show up here.
        </p>
      ) : (
        <ol className="mp-changes">
          {changes.slice(0, 12).map((c) => (
            <li key={c.at}>
              <time dateTime={c.at}>{day(c.at)}</time>
              <ul>
                {c.items.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

function JarvisMemory({ p, onChange }) {
  const [busy, setBusy] = useState(false)
  const toggle = async () => {
    setBusy(true)
    try {
      const r = await api('/api/me/profile', {
        method: 'PUT',
        json: {
          site_url: p.site_url,
          github_user: p.github_user,
          leetcode_user: p.leetcode_user,
          daily: p.daily,
          share_with_jarvis: !p.share_with_jarvis,
        },
      })
      onChange(r)
      toast.ok(r.share_with_jarvis ? 'JARVIS now knows your profile' : 'Removed from JARVIS memory')
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="mp-card" aria-labelledby="mp-mem-h">
      <h2 id="mp-mem-h" className="mp-h">
        <Sparkles size={17} aria-hidden="true" /> What JARVIS knows about you
      </h2>
      {p.share_with_jarvis && p.memory ? (
        <blockquote className="mp-memory">{p.memory}</blockquote>
      ) : (
        <p className="mp-muted">JARVIS is not using your profile. Turn it on to get answers that know who you are.</p>
      )}
      <button className="btn sm" onClick={toggle} disabled={busy}>
        {p.share_with_jarvis ? 'Stop sharing with JARVIS' : 'Share with JARVIS'}
      </button>
    </section>
  )
}

function Bar({ label, value, max, tone, pct }) {
  const width = pct ?? (max ? Math.min(100, Math.round((value / max) * 100)) : 0)
  return (
    <div className={`mp-bar ${tone || ''}`}>
      <span>{label}</span>
      <i>
        <b style={{ width: `${width}%` }} />
      </i>
      <em>
        {value}
        {max ? <small> / {max}</small> : null}
      </em>
    </div>
  )
}

function GitHubPanel({ gh }) {
  const top = [...(gh.repos || [])].sort((a, b) => (b.pushed_at || '').localeCompare(a.pushed_at || '')).slice(0, 8)
  const langMax = gh.languages?.[0]?.[1] || 1
  return (
    <section className="mp-card" aria-labelledby="mp-gh-h">
      <header className="mp-card-head">
        <h2 id="mp-gh-h" className="mp-h">
          <Github size={17} aria-hidden="true" /> GitHub · {gh.user}
        </h2>
        <a className="btn sm ghost" href={gh.url} target="_blank" rel="noreferrer">
          Open GitHub <ArrowUpRight size={13} aria-hidden="true" />
        </a>
      </header>
      <dl className="mp-kpis">
        {[
          ['Public repos', gh.public_repos],
          ['Stars', gh.stars],
          ['Followers', gh.followers],
          ['Following', gh.following],
          ['Events this week', gh.events_7d],
        ].map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v ?? 0}</dd>
          </div>
        ))}
      </dl>
      <div className="mp-split">
        <div>
          <h3>Recently updated repositories</h3>
          <ul className="mp-list">
            {top.map((r) => (
              <li key={r.name}>
                <a href={r.url} target="_blank" rel="noreferrer">
                  {r.name}
                </a>
                <small>
                  {[r.language, r.stars ? `★ ${r.stars}` : '', r.pushed_at ? timeAgo(r.pushed_at) : '']
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3>Languages across your repos</h3>
          {(gh.languages || []).map(([name, n]) => (
            <Bar key={name} label={name} value={n} tone="lang" pct={Math.round((n / langMax) * 100)} />
          ))}
          <h3>Recent public activity</h3>
          {gh.recent?.length ? (
            <ul className="mp-list">
              {gh.recent.slice(0, 8).map((e, i) => (
                <li key={`${e.at}-${i}`}>
                  <span>
                    {e.repo.split('/')[1] || e.repo} <span className="mp-muted">· {e.detail}</span>
                  </span>
                  <small>{timeAgo(e.at)}</small>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mp-muted">No public activity in the last 90 days.</p>
          )}
        </div>
      </div>
    </section>
  )
}

function LeetCodePanel({ lc }) {
  const t = lc.totals || {}
  return (
    <section className="mp-card" aria-labelledby="mp-lc-h">
      <header className="mp-card-head">
        <h2 id="mp-lc-h" className="mp-h">
          <Code2 size={17} aria-hidden="true" /> LeetCode · {lc.user}
        </h2>
        <a className="btn sm ghost" href={lc.url} target="_blank" rel="noreferrer">
          Open LeetCode <ArrowUpRight size={13} aria-hidden="true" />
        </a>
      </header>
      <div className="mp-split">
        <div>
          <p className="mp-big">
            {lc.solved}
            <small> problems solved{lc.ranking ? ` · rank ${lc.ranking.toLocaleString()}` : ''}</small>
          </p>
          <Bar label="Easy" value={lc.easy} max={t.Easy} tone="easy" />
          <Bar label="Medium" value={lc.medium} max={t.Medium} tone="medium" />
          <Bar label="Hard" value={lc.hard} max={t.Hard} tone="hard" />
        </div>
        <div>
          <h3>Recently accepted</h3>
          {lc.recent?.length ? (
            <ul className="mp-list">
              {lc.recent.map((r) => (
                <li key={r.at + r.title}>
                  <a href={r.url} target="_blank" rel="noreferrer">
                    {r.title}
                  </a>
                  <small>{timeAgo(r.at)}</small>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mp-muted">No accepted solutions yet. Solve one and it shows here after the next refresh.</p>
          )}
        </div>
      </div>
    </section>
  )
}

function SiteContent({ site }) {
  if (!site.url) return null
  return (
    <section className="mp-card" aria-labelledby="mp-site-h">
      <header className="mp-card-head">
        <h2 id="mp-site-h" className="mp-h">
          <Globe size={17} aria-hidden="true" /> From your portfolio
        </h2>
        <span className="mp-muted">{site.site_updated ? `Site last updated ${day(site.site_updated)}` : ''}</span>
      </header>
      {site.skills?.length > 0 && (
        <>
          <h3>Skills</h3>
          <ul className="mp-tags">
            {site.skills.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </>
      )}
      <div className="mp-split">
        <div>
          <h3>Videos and lectures</h3>
          {site.videos?.length ? (
            <ul className="mp-list">
              {site.videos.map((v) => (
                <li key={v.url}>
                  <a href={v.url} target="_blank" rel="noreferrer">
                    <PlayCircle size={14} aria-hidden="true" /> {v.title}
                  </a>
                  <small>{day(v.date)}</small>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mp-muted">No videos found on the site.</p>
          )}
        </div>
        <div>
          <h3>Projects linked on the site</h3>
          {site.repos_linked?.length ? (
            <ul className="mp-list">
              {site.repos_linked.map((r) => (
                <li key={r}>
                  <a href={r} target="_blank" rel="noreferrer">
                    {r.split('/').pop()}
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mp-muted">No repositories linked.</p>
          )}
          {site.pages?.length > 0 && (
            <>
              <h3>Pages</h3>
              <ul className="mp-tags">
                {site.pages.map((u) => (
                  <li key={u}>
                    <a href={u} target="_blank" rel="noreferrer">
                      {new URL(u).pathname.replace(/\//g, ' ').trim() || 'Home'}
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </section>
  )
}

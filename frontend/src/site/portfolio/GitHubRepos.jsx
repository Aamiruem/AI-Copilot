import { AlertTriangle, ExternalLink, GitFork, Github, RefreshCw, Search, Star } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { PROFILE } from './data'

// Public GitHub REST API, no token: 60 requests/hour per visitor IP. Results are cached in sessionStorage for
// 30 minutes so moving around the site does not spend that budget.
const CACHE_KEY = `pf.gh.${PROFILE.githubUser}`
const TTL = 30 * 60 * 1000
const LANG_COLORS = {
  Python: '#3572A5',
  JavaScript: '#f1e05a',
  TypeScript: '#3178c6',
  Java: '#b07219',
  HTML: '#e34c26',
  CSS: '#563d7c',
  'Jupyter Notebook': '#DA5B0B',
  Astro: '#ff5a03',
}

export async function fetchRepos(user, fetchImpl = fetch) {
  const pages = []
  for (let page = 1; page <= 3; page += 1) {
    const r = await fetchImpl(`https://api.github.com/users/${user}/repos?per_page=100&page=${page}&sort=pushed`, {
      headers: { Accept: 'application/vnd.github+json' },
    })
    if (r.status === 403 || r.status === 429) throw new Error('GitHub rate limit reached. Try again in a few minutes.')
    if (!r.ok) throw new Error(`GitHub returned ${r.status}.`)
    const batch = await r.json()
    pages.push(...batch)
    if (batch.length < 100) break
  }
  return pages.map((r) => ({
    name: r.name,
    url: r.html_url,
    description: r.description || '',
    language: r.language || '',
    stars: r.stargazers_count,
    forks: r.forks_count,
    fork: r.fork,
    homepage: r.homepage || '',
    pushed: r.pushed_at,
  }))
}

function ago(iso) {
  const d = (Date.now() - new Date(iso).getTime()) / 86400000
  if (d < 1) return 'today'
  if (d < 2) return 'yesterday'
  if (d < 31) return `${Math.floor(d)} days ago`
  if (d < 365) return `${Math.floor(d / 30)} months ago`
  return `${Math.floor(d / 365)} years ago`
}

export function GitHubRepos() {
  const [state, setState] = useState({ status: 'loading', repos: [], error: '' })
  const [q, setQ] = useState('')
  const [lang, setLang] = useState('')
  const [sort, setSort] = useState('pushed')
  const [forks, setForks] = useState(false)
  const [limit, setLimit] = useState(9)

  const load = useCallback(async (force = false) => {
    if (!force) {
      try {
        const cached = JSON.parse(sessionStorage.getItem(CACHE_KEY) || 'null')
        if (cached && Date.now() - cached.at < TTL) {
          setState({ status: 'ready', repos: cached.repos, error: '' })
          return
        }
      } catch {
        /* ignore a broken cache */
      }
    }
    setState((s) => ({ ...s, status: 'loading', error: '' }))
    try {
      const repos = await fetchRepos(PROFILE.githubUser)
      try {
        sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), repos }))
      } catch {
        /* storage full or blocked */
      }
      setState({ status: 'ready', repos, error: '' })
    } catch (e) {
      setState({ status: 'error', repos: [], error: e.message || 'Could not reach GitHub.' })
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const languages = useMemo(
    () => [...new Set(state.repos.map((r) => r.language).filter(Boolean))].sort(),
    [state.repos],
  )
  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    const out = state.repos.filter(
      (r) =>
        (forks || !r.fork) &&
        (!lang || r.language === lang) &&
        words.every((w) => `${r.name} ${r.description} ${r.language}`.toLowerCase().includes(w)),
    )
    const by = {
      pushed: (a, b) => b.pushed.localeCompare(a.pushed),
      stars: (a, b) => b.stars - a.stars || b.pushed.localeCompare(a.pushed),
      name: (a, b) => a.name.localeCompare(b.name),
    }
    return out.sort(by[sort])
  }, [state.repos, q, lang, sort, forks])
  useEffect(() => setLimit(9), [q, lang, sort, forks])

  return (
    <div className="pf-gh">
      <div className="pf-toolbar">
        <label className="pf-field grow">
          <Search size={16} aria-hidden="true" />
          <span className="sr-only">Search repositories</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search repositories…" />
        </label>
        <label className="pf-field">
          <span className="sr-only">Language</span>
          <select value={lang} onChange={(e) => setLang(e.target.value)}>
            <option value="">All languages</option>
            {languages.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </label>
        <label className="pf-field">
          <span className="sr-only">Sort repositories</span>
          <select value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="pushed">Recently updated</option>
            <option value="stars">Most stars</option>
            <option value="name">Name</option>
          </select>
        </label>
        <label className="pf-check">
          <input type="checkbox" checked={forks} onChange={(e) => setForks(e.target.checked)} /> Include forks
        </label>
      </div>

      {state.status === 'loading' && (
        <div className="pf-repo-grid" aria-busy="true" aria-label="Loading repositories">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="pf-repo skeleton" aria-hidden="true">
              <i />
              <i />
              <i className="short" />
            </div>
          ))}
        </div>
      )}
      {state.status === 'error' && (
        <div className="pf-empty" role="alert">
          <AlertTriangle size={22} aria-hidden="true" />
          <p>{state.error}</p>
          <div className="pf-row">
            <button className="pf-btn sm primary" onClick={() => load(true)}>
              <RefreshCw size={15} /> Try again
            </button>
            <a className="pf-btn sm ghost" href={PROFILE.links.github} target="_blank" rel="noopener noreferrer">
              <Github size={15} /> Open GitHub profile
            </a>
          </div>
        </div>
      )}
      {state.status === 'ready' && (
        <>
          <p className="pf-muted small" aria-live="polite">
            {list.length} of {state.repos.length} public repositories · live from GitHub
          </p>
          {list.length === 0 ? (
            <div className="pf-empty">
              <p>No repository matches these filters.</p>
              <button
                className="pf-btn sm ghost"
                onClick={() => {
                  setQ('')
                  setLang('')
                  setForks(false)
                }}
              >
                Clear filters
              </button>
            </div>
          ) : (
            <ul className="pf-repo-grid">
              {list.slice(0, limit).map((r) => (
                <li key={r.name} className="pf-repo">
                  <h3>
                    <Github size={16} aria-hidden="true" /> {r.name}
                    {r.fork && <em>fork</em>}
                  </h3>
                  <p>{r.description || <span className="pf-muted">No description.</span>}</p>
                  <div className="pf-repo-meta">
                    {r.language && (
                      <span>
                        <i style={{ background: LANG_COLORS[r.language] || '#8b949e' }} aria-hidden="true" />
                        {r.language}
                      </span>
                    )}
                    <span title="Stars">
                      <Star size={13} aria-hidden="true" /> {r.stars}
                    </span>
                    <span title="Forks">
                      <GitFork size={13} aria-hidden="true" /> {r.forks}
                    </span>
                    <time dateTime={r.pushed}>Updated {ago(r.pushed)}</time>
                  </div>
                  <div className="pf-row">
                    <a className="pf-btn sm ghost" href={r.url} target="_blank" rel="noopener noreferrer">
                      Open repository <ExternalLink size={14} />
                    </a>
                    {/^https:\/\//.test(r.homepage) && (
                      <a className="pf-btn sm ghost" href={r.homepage} target="_blank" rel="noopener noreferrer">
                        Website <ExternalLink size={14} />
                      </a>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {list.length > limit && (
            <div className="pf-center">
              <button className="pf-btn ghost" onClick={() => setLimit((l) => l + 9)}>
                Show more repositories ({list.length - limit} more)
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}

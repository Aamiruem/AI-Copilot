import {
  ArrowRight,
  ArrowUp,
  Bookmark,
  Briefcase,
  CheckCircle2,
  Code2,
  Database,
  Download,
  FileText,
  Github,
  GraduationCap,
  LayoutGrid,
  Linkedin,
  List,
  Loader2,
  Mail,
  Menu,
  MessageCircle,
  Moon,
  Search,
  Send,
  Sparkles,
  Sun,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../../lib/api'
import { Link, navigate, usePath } from '../../lib/router'
import { useSeo } from '../../lib/seo'
import { getTheme, onThemeChange, setThemeMode } from '../../lib/theme'
import { CATEGORIES, PROFILE, PROJECTS, SECTIONS, TECH_STACK, findProjects, getProject, projectStats } from './data'
import { Thumb } from './covers'
import { GitHubRepos } from './GitHubRepos'
import { ProjectPage } from './ProjectPage'
import {
  CardSkeleton,
  CompareTray,
  Counter,
  ProjectCard,
  Reveal,
  SearchDialog,
  Toasts,
  pfToast,
  recent,
  saved,
  useList,
} from './parts'
import './portfolio.css'

const SEO_SUFFIX = `${PROFILE.name} — Projects`
const NAV = [
  ['Home', '/projects#top'],
  ['All Projects', '/projects?cat=all#explore'],
  ['AI/ML', '/projects?cat=ml#explore'],
  ['Data Science', '/projects?cat=data-science#explore'],
  ['Full-Stack', '/projects?cat=fullstack#explore'],
  ['Dashboards', '/projects?cat=dashboards#explore'],
  ['About', '/projects#about'],
  ['Contact', '/projects#contact'],
]
const PAGE = 6

/** Scroll to an in-page anchor (header height is handled by scroll-margin in CSS). */
export function scrollToId(id, instant = false) {
  const el = document.getElementById(id)
  if (!el) return
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  el.scrollIntoView({ behavior: reduce || instant ? 'auto' : 'smooth', block: 'start' })
}

/** Go to a portfolio URL such as /projects?cat=ml#explore, then scroll to its anchor. */
export function goTo(href) {
  const [pathAndQuery, hash] = href.split('#')
  const [path, query = ''] = pathAndQuery.split('?')
  const here = window.location.pathname.replace(/\/+$/, '') || '/'
  if (here === path) {
    if (query) {
      window.history.replaceState(window.history.state, '', `${path}?${query}${hash ? `#${hash}` : ''}`)
      window.dispatchEvent(new Event('pf:query'))
    } else if (hash) window.history.replaceState(window.history.state, '', `${path}${window.location.search}#${hash}`)
    if (hash) requestAnimationFrame(() => scrollToId(hash))
    return
  }
  navigate(`${path}${query ? `?${query}` : ''}${hash ? `#${hash}` : ''}`)
  if (hash) setTimeout(() => scrollToId(hash), 60)
}

function NavLink({ href, children, className = '', onClick }) {
  return (
    <a
      href={href}
      className={className}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        e.preventDefault()
        onClick?.()
        goTo(href)
      }}
    >
      {children}
    </a>
  )
}

// ======================================================================== shell
export function Portfolio() {
  const path = usePath()
  const slug = path.match(/^\/projects\/([a-z0-9-]+)$/)?.[1]
  const [menu, setMenu] = useState(false)
  const [search, setSearch] = useState(false)
  const [theme, setTheme] = useState(getTheme())
  const [showTop, setShowTop] = useState(false)
  useEffect(() => onThemeChange(setTheme), [])
  useEffect(() => setMenu(false), [path])
  useEffect(() => {
    const onScroll = () => setShowTop(window.scrollY > 900)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  useEffect(() => {
    const onKey = (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearch((o) => !o)
      } else if (e.key === '/' && !typing) {
        e.preventDefault()
        setSearch(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // arriving with #anchor (shared link, back button): scroll to it once the page rendered
  useEffect(() => {
    const id = window.location.hash.slice(1)
    if (id) setTimeout(() => scrollToId(id, true), 80)
  }, [path])

  const dark = theme.resolved === 'dark'
  const project = slug ? getProject(slug) : null
  return (
    <div className="pf" id="top">
      <a className="pf-skip" href="#pf-main">
        Skip to content
      </a>
      <header className="pf-header">
        <div className="pf-wrap pf-header-row">
          <Link to="/projects" className="pf-brand" aria-label={`${PROFILE.name} — projects home`}>
            <img src={PROFILE.avatar} alt="" width="36" height="36" />
            <span>
              <b>{PROFILE.name}</b>
              <small>{PROFILE.role}</small>
            </span>
          </Link>
          <nav className={`pf-nav ${menu ? 'open' : ''}`} aria-label="Projects site">
            {NAV.map(([label, href]) => (
              <NavLink key={label} href={href} onClick={() => setMenu(false)}>
                {label}
              </NavLink>
            ))}
            <div className="pf-nav-mobile-links">
              <a href={PROFILE.links.github} target="_blank" rel="noopener noreferrer">
                <Github size={16} /> GitHub
              </a>
              <a href={PROFILE.links.linkedin} target="_blank" rel="noopener noreferrer">
                <Linkedin size={16} /> LinkedIn
              </a>
              <a href={PROFILE.links.resume} target="_blank" rel="noopener noreferrer">
                <FileText size={16} /> Resume
              </a>
            </div>
          </nav>
          <div className="pf-actions">
            <button className="pf-search-btn" onClick={() => setSearch(true)} aria-label="Search projects (Ctrl+K)">
              <Search size={16} />
              <span>Search</span>
              <kbd>Ctrl K</kbd>
            </button>
            <button
              className="pf-icon"
              aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
              title={dark ? 'Light theme' : 'Dark theme'}
              onClick={() => setThemeMode(dark ? 'light' : 'dark')}
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <a
              className="pf-icon hide-sm"
              href={PROFILE.links.github}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="GitHub profile"
              title="GitHub"
            >
              <Github size={18} />
            </a>
            <a
              className="pf-icon hide-sm"
              href={PROFILE.links.linkedin}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="LinkedIn profile"
              title="LinkedIn"
            >
              <Linkedin size={18} />
            </a>
            <a
              className="pf-btn sm primary hide-sm"
              href={PROFILE.links.resume}
              target="_blank"
              rel="noopener noreferrer"
            >
              <FileText size={15} /> Resume
            </a>
            <button
              className="pf-icon pf-menu-btn"
              aria-label={menu ? 'Close menu' : 'Open menu'}
              aria-expanded={menu}
              onClick={() => setMenu((m) => !m)}
            >
              {menu ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>
      </header>
      {menu && <div className="pf-scrim" onClick={() => setMenu(false)} />}

      <main id="pf-main" className="pf-main">
        {slug ? project ? <ProjectPage key={slug} project={project} /> : <NotFound /> : <Home />}
      </main>

      <Footer />
      <SearchDialog open={search} onClose={() => setSearch(false)} />
      <CompareTray />
      <Toasts />
      {showTop && (
        <button className="pf-top" aria-label="Back to top" onClick={() => scrollToId('top')}>
          <ArrowUp size={18} />
        </button>
      )}
    </div>
  )
}

function NotFound() {
  useSeo({ title: 'Project not found', description: 'This project does not exist.', path: '/projects', noindex: true })
  return (
    <section className="pf-wrap pf-section pf-center">
      <h1>Project not found</h1>
      <p className="pf-muted">The link may be out of date.</p>
      <Link to="/projects" className="pf-btn primary">
        Back to projects
      </Link>
    </section>
  )
}

// ======================================================================== home
function Home() {
  const stats = projectStats()
  useSeo({
    title: 'Projects',
    suffix: SEO_SUFFIX,
    description: `${PROFILE.name}, ${PROFILE.role}: ${stats.total} projects across AI/ML, data science, generative AI, dashboards and full-stack development, with live demos and source code.`,
    path: '/projects',
    image: '/images/projects/arvixa.webp',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'ProfilePage',
      mainEntity: {
        '@type': 'Person',
        name: PROFILE.name,
        jobTitle: PROFILE.role,
        address: PROFILE.location,
        sameAs: [PROFILE.links.github, PROFILE.links.linkedin, PROFILE.links.portfolio],
        knowsAbout: TECH_STACK.flatMap(([, items]) => items),
      },
      hasPart: PROJECTS.map((p) => ({ '@type': 'CreativeWork', name: p.title, url: `/projects/${p.slug}` })),
    },
  })
  return (
    <>
      <Hero stats={stats} />
      <Featured />
      <Explore />
      <CategorySections />
      <TechStack />
      <GitHubSection />
      <Stats stats={stats} />
      <About stats={stats} />
      <Contact />
    </>
  )
}

function SectionHead({ eyebrow, title, text, id }) {
  return (
    <Reveal className="pf-head">
      {eyebrow && <span className="pf-eyebrow">{eyebrow}</span>}
      <h2 id={id}>{title}</h2>
      {text && <p>{text}</p>}
    </Reveal>
  )
}

const FLOATING = ['Python', 'React', 'FastAPI', 'TensorFlow', 'Pandas', 'LangChain', 'Power BI', 'MongoDB']

function Hero({ stats }) {
  return (
    <section className="pf-hero" aria-labelledby="pf-hero-title">
      <div className="pf-hero-bg" aria-hidden="true">
        <i className="b1" />
        <i className="b2" />
        <i className="b3" />
      </div>
      <div className="pf-wrap pf-hero-grid">
        <div className="pf-hero-copy">
          <span className="pf-eyebrow">
            <Sparkles size={14} aria-hidden="true" /> {PROFILE.role}
          </span>
          <h1 id="pf-hero-title">
            Building <span className="pf-grad">Intelligent Solutions</span> Through Technology
          </h1>
          <p className="pf-lead">
            Explore my portfolio of AI/ML applications, full-stack platforms, data-driven solutions, intelligent
            automation, and real-world software projects.
          </p>
          <p className="pf-intro">{PROFILE.intro}</p>
          <div className="pf-hero-ctas">
            <NavLink href="/projects?cat=all#explore" className="pf-btn primary lg">
              Explore All Projects <ArrowRight size={18} />
            </NavLink>
            <a className="pf-btn ghost lg" href={PROFILE.links.github} target="_blank" rel="noopener noreferrer">
              <Github size={18} /> View GitHub
            </a>
            <a className="pf-btn ghost lg" href={PROFILE.links.resume} target="_blank" rel="noopener noreferrer">
              <Download size={18} /> Download Resume
            </a>
            <NavLink href="/projects#contact" className="pf-btn ghost lg">
              <Mail size={18} /> Contact Me
            </NavLink>
          </div>
          <div className="pf-hero-stats" aria-label="Project statistics">
            <Counter value={stats.total} label="Total projects" />
            <Counter value={stats.aiml} label="AI/ML projects" />
            <Counter value={stats.fullstack} label="Full-stack apps" />
            <Counter value={stats.analytics} label="Data & analytics" />
          </div>
        </div>
        <div className="pf-hero-art" aria-hidden="true">
          <div className="pf-orbit">
            <img src={PROFILE.avatar} alt="" width="256" height="256" />
            {FLOATING.map((t, i) => (
              <span key={t} className="pf-float" style={{ '--i': i, '--n': FLOATING.length }}>
                {t}
              </span>
            ))}
          </div>
          <pre className="pf-code">
            <code>
              <span className="k">model</span> = Pipeline([<span className="s">&quot;scale&quot;</span>,{' '}
              <span className="s">&quot;rf&quot;</span>]){'\n'}
              <span className="k">score</span> = model.fit(X, y).score(X_test, y_test){'\n'}
              <span className="c"># ship it → FastAPI + React</span>
            </code>
          </pre>
        </div>
      </div>
    </section>
  )
}

function Featured() {
  const list = PROJECTS.filter((p) => p.featured)
  const [first, ...rest] = list
  return (
    <section className="pf-section pf-wrap" aria-labelledby="pf-featured">
      <SectionHead
        id="pf-featured"
        eyebrow="Featured"
        title={
          <>
            Featured <span className="pf-grad">Projects</span>
          </>
        }
        text="Hand-picked work: machine learning systems, generative AI, analytics dashboards and full-stack products."
      />
      <Reveal className="pf-spotlight">
        <Link to={`/projects/${first.slug}`} className="pf-spot-media" aria-label={`${first.title} — details`}>
          <Thumb project={first} size="lg" />
        </Link>
        <div className="pf-spot-body">
          <span className="pf-eyebrow">Spotlight · {first.status === 'live' ? 'Live' : 'Case study'}</span>
          <h3>{first.title}</h3>
          <p>{first.overview}</p>
          <ul className="pf-ticks">
            {first.features.slice(0, 3).map((f) => (
              <li key={f}>
                <CheckCircle2 size={16} aria-hidden="true" /> {f}
              </li>
            ))}
          </ul>
          <div className="pf-row">
            <Link to={`/projects/${first.slug}`} className="pf-btn primary">
              Read the case study <ArrowRight size={16} />
            </Link>
            {first.links.demo && (
              <a className="pf-btn ghost" href={first.links.demo} target="_blank" rel="noopener noreferrer">
                Live demo
              </a>
            )}
          </div>
        </div>
      </Reveal>
      <div className="pf-grid">
        {rest.map((p) => (
          <Reveal key={p.slug}>
            <ProjectCard project={p} />
          </Reveal>
        ))}
      </div>
    </section>
  )
}

function readQuery() {
  const q = new URLSearchParams(window.location.search)
  const cat = q.get('cat')
  return {
    query: q.get('q') || '',
    category: CATEGORIES.some((c) => c.id === cat) ? cat : 'all',
    sort: ['latest', 'featured', 'az', 'category'].includes(q.get('sort')) ? q.get('sort') : 'latest',
  }
}

function Explore() {
  const [filters, setFilters] = useState(readQuery)
  const [view, setView] = useState(() => localStorage.getItem('pf.view') || 'grid')
  const [onlySaved, setOnlySaved] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const [ready, setReady] = useState(false)
  const savedList = useList(saved)
  const recentList = useList(recent)
  useEffect(() => {
    const id = requestAnimationFrame(() => setReady(true)) // one frame of skeletons on first paint, no fake delay
    const sync = () => setFilters(readQuery())
    window.addEventListener('pf:query', sync)
    window.addEventListener('popstate', sync)
    return () => {
      cancelAnimationFrame(id)
      window.removeEventListener('pf:query', sync)
      window.removeEventListener('popstate', sync)
    }
  }, [])
  // keep the URL shareable: /projects?q=react&cat=fullstack&sort=az
  useEffect(() => {
    const p = new URLSearchParams()
    if (filters.query) p.set('q', filters.query)
    if (filters.category !== 'all') p.set('cat', filters.category)
    if (filters.sort !== 'latest') p.set('sort', filters.sort)
    const qs = p.toString()
    const url = `/projects${qs ? `?${qs}` : ''}${window.location.hash}`
    if (url !== `${window.location.pathname}${window.location.search}${window.location.hash}`)
      window.history.replaceState(window.history.state, '', url)
    setLimit(PAGE)
  }, [filters])
  const set = (k) => (v) => setFilters((f) => ({ ...f, [k]: v }))
  const results = useMemo(() => {
    const base = onlySaved ? PROJECTS.filter((p) => savedList.includes(p.slug)) : PROJECTS
    return findProjects(base, filters)
  }, [filters, onlySaved, savedList])
  const counts = useMemo(
    () =>
      Object.fromEntries(CATEGORIES.map((c) => [c.id, findProjects(PROJECTS, { ...filters, category: c.id }).length])),
    [filters],
  )
  const dirty = filters.query || filters.category !== 'all' || filters.sort !== 'latest' || onlySaved
  const clear = () => {
    setFilters({ query: '', category: 'all', sort: 'latest' })
    setOnlySaved(false)
  }
  const recentProjects = recentList.map(getProject).filter(Boolean)

  return (
    <section className="pf-section pf-wrap pf-anchor" id="explore" aria-labelledby="pf-explore">
      <SectionHead
        id="pf-explore"
        eyebrow="Discover"
        title="Explore My Projects"
        text="Discover practical applications, innovative experiments, and real-world technology solutions."
      />
      <div className="pf-toolbar">
        <label className="pf-field grow">
          <Search size={16} aria-hidden="true" />
          <span className="sr-only">Search projects</span>
          <input
            type="search"
            value={filters.query}
            onChange={(e) => set('query')(e.target.value)}
            placeholder="Search by name, description, technology, category or keyword…"
          />
          {filters.query && (
            <button className="pf-clear" aria-label="Clear search" onClick={() => set('query')('')}>
              <X size={14} />
            </button>
          )}
        </label>
        <label className="pf-field">
          <span className="sr-only">Sort projects</span>
          <select value={filters.sort} onChange={(e) => set('sort')(e.target.value)}>
            <option value="latest">Latest projects</option>
            <option value="featured">Featured first</option>
            <option value="az">Alphabetical</option>
            <option value="category">Category</option>
          </select>
        </label>
        <div className="pf-seg" role="group" aria-label="Layout">
          <button
            aria-pressed={view === 'grid'}
            aria-label="Grid view"
            className={view === 'grid' ? 'on' : ''}
            onClick={() => {
              setView('grid')
              localStorage.setItem('pf.view', 'grid')
            }}
          >
            <LayoutGrid size={16} />
          </button>
          <button
            aria-pressed={view === 'list'}
            aria-label="List view"
            className={view === 'list' ? 'on' : ''}
            onClick={() => {
              setView('list')
              localStorage.setItem('pf.view', 'list')
            }}
          >
            <List size={16} />
          </button>
        </div>
      </div>
      <div className="pf-filters" role="group" aria-label="Filter by category">
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            className={`pf-filter ${filters.category === c.id ? 'on' : ''}`}
            aria-pressed={filters.category === c.id}
            onClick={() => set('category')(c.id)}
          >
            {c.label} <em>{counts[c.id]}</em>
          </button>
        ))}
        <button
          className={`pf-filter saved ${onlySaved ? 'on' : ''}`}
          aria-pressed={onlySaved}
          onClick={() => setOnlySaved((v) => !v)}
          disabled={!savedList.length && !onlySaved}
          title={savedList.length ? 'Show only saved projects' : 'Save a project with the bookmark icon'}
        >
          <Bookmark size={13} aria-hidden="true" /> Saved <em>{savedList.length}</em>
        </button>
      </div>
      <div className="pf-result-bar">
        <p aria-live="polite">
          Showing <b>{Math.min(limit, results.length)}</b> of <b>{results.length}</b> project
          {results.length === 1 ? '' : 's'}
        </p>
        {dirty && (
          <button className="pf-link" onClick={clear}>
            Clear filters
          </button>
        )}
      </div>

      {recentProjects.length > 0 && !dirty && (
        <div className="pf-recent" aria-label="Recently viewed">
          <span>Recently viewed:</span>
          {recentProjects.map((p) => (
            <Link key={p.slug} to={`/projects/${p.slug}`} className="pf-recent-chip">
              {p.title}
            </Link>
          ))}
          <button className="pf-link" onClick={recent.clear}>
            Clear
          </button>
        </div>
      )}

      {!ready ? (
        <div className="pf-grid">
          {Array.from({ length: 3 }, (_, i) => (
            <CardSkeleton key={i} />
          ))}
        </div>
      ) : results.length === 0 ? (
        <div className="pf-empty">
          <Search size={26} aria-hidden="true" />
          <h3>No projects found</h3>
          <p>
            Nothing matches {filters.query ? `“${filters.query}”` : 'these filters'}
            {filters.category !== 'all' ? ` in ${CATEGORIES.find((c) => c.id === filters.category)?.label}` : ''}.
          </p>
          <button className="pf-btn primary sm" onClick={clear}>
            Clear filters
          </button>
        </div>
      ) : (
        <div className={view === 'list' ? 'pf-list' : 'pf-grid'}>
          {results.slice(0, limit).map((p) => (
            <ProjectCard key={p.slug} project={p} view={view} />
          ))}
        </div>
      )}
      {results.length > limit && (
        <div className="pf-center">
          <button className="pf-btn ghost" onClick={() => setLimit((l) => l + PAGE)}>
            Load more ({results.length - limit} more)
          </button>
        </div>
      )}
    </section>
  )
}

const SECTION_ICON = { 'ai-ml': Sparkles, data: Database, fullstack: Code2, agents: Briefcase }

function CategorySections() {
  return (
    <section className="pf-section pf-band" aria-labelledby="pf-areas">
      <div className="pf-wrap">
        <SectionHead
          id="pf-areas"
          eyebrow="Areas of work"
          title="What I Build"
          text="Four areas, each with the projects that belong to it."
        />
        <div className="pf-areas">
          {SECTIONS.map((s) => {
            const Icon = SECTION_ICON[s.id]
            const list = PROJECTS.filter((p) => s.match.some((m) => p.categories.includes(m)))
            const cat = s.match[0] === 'automation' ? 'automation' : s.match[0]
            return (
              <Reveal key={s.id} className={`pf-area t-${s.tone}`}>
                <span className="pf-area-icon">
                  <Icon size={22} aria-hidden="true" />
                </span>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
                <ul>
                  {list.slice(0, 5).map((p) => (
                    <li key={p.slug}>
                      <Link to={`/projects/${p.slug}`}>{p.title}</Link>
                    </li>
                  ))}
                </ul>
                <NavLink href={`/projects?cat=${cat}#explore`} className="pf-link strong">
                  {list.length} project{list.length === 1 ? '' : 's'} <ArrowRight size={14} />
                </NavLink>
              </Reveal>
            )
          })}
        </div>
      </div>
    </section>
  )
}

// monogram tiles: brand logos are trademarks, so each technology gets a neutral, colour-coded mark
const TECH_MARK = {
  Python: ['Py', '#3572A5'],
  JavaScript: ['JS', '#d4b106'],
  Java: ['Jv', '#b07219'],
  SQL: ['SQL', '#0ea5e9'],
  HTML: ['</>', '#e34c26'],
  CSS: ['{}', '#563d7c'],
  NumPy: ['Np', '#4d77cf'],
  Pandas: ['Pd', '#150458'],
  'Scikit-learn': ['Sk', '#f7931e'],
  TensorFlow: ['TF', '#ff6f00'],
  Keras: ['K', '#d00000'],
  PyTorch: ['PT', '#ee4c2c'],
  OpenCV: ['CV', '#5c3ee8'],
  LLMs: ['LLM', '#8b5cf6'],
  RAG: ['RAG', '#7c3aed'],
  LangChain: ['LC', '#1c3c3c'],
  'AI Agents': ['AG', '#2563eb'],
  'Vector Databases': ['VDB', '#0891b2'],
  React: ['Re', '#0ea5e9'],
  'Node.js': ['Nd', '#3c873a'],
  Express: ['Ex', '#475569'],
  MongoDB: ['Mg', '#13aa52'],
  FastAPI: ['FA', '#009688'],
  'Power BI': ['BI', '#e8b10a'],
  Excel: ['XL', '#1d6f42'],
  'Power Query': ['PQ', '#217346'],
  DAX: ['DAX', '#b45309'],
  Matplotlib: ['Mp', '#11557c'],
}

function TechStack() {
  const usedIn = (t) => PROJECTS.filter((p) => p.tech.some((x) => x.toLowerCase() === t.toLowerCase())).length
  return (
    <section className="pf-section pf-wrap" aria-labelledby="pf-tech">
      <SectionHead
        id="pf-tech"
        eyebrow="Toolbox"
        title="Technology Stack"
        text="The languages, libraries and platforms I use, with how many listed projects use each one."
      />
      <div className="pf-tech-groups">
        {TECH_STACK.map(([group, items]) => (
          <Reveal key={group} className="pf-tech-group">
            <h3>{group}</h3>
            <ul>
              {items.map((t) => {
                const [mark, color] = TECH_MARK[t] || [t.slice(0, 2), '#64748b']
                const n = usedIn(t)
                return (
                  <li key={t} className="pf-tech">
                    <span className="pf-tech-mark" style={{ '--c': color }} aria-hidden="true">
                      {mark}
                    </span>
                    <span>
                      <b>{t}</b>
                      <small>{n ? `${n} project${n === 1 ? '' : 's'}` : 'skill'}</small>
                    </span>
                  </li>
                )
              })}
            </ul>
          </Reveal>
        ))}
      </div>
    </section>
  )
}

function GitHubSection() {
  return (
    <section className="pf-section pf-band" aria-labelledby="pf-github" id="github">
      <div className="pf-wrap">
        <SectionHead
          id="pf-github"
          eyebrow="Open source"
          title="On GitHub"
          text={`Every public repository from github.com/${PROFILE.githubUser}, loaded live.`}
        />
        <div className="pf-gh-profile">
          <img src={PROFILE.avatar} alt="" width="56" height="56" />
          <div>
            <b>{PROFILE.name}</b>
            <small>@{PROFILE.githubUser}</small>
          </div>
          <a className="pf-btn sm primary" href={PROFILE.links.github} target="_blank" rel="noopener noreferrer">
            <Github size={15} /> Follow on GitHub
          </a>
        </div>
        <GitHubRepos />
      </div>
    </section>
  )
}

function Stats({ stats }) {
  return (
    <section className="pf-section pf-wrap" aria-labelledby="pf-stats">
      <SectionHead
        id="pf-stats"
        eyebrow="By the numbers"
        title="Project Statistics"
        text="Counted from the project list on this page — they update when a project is added."
      />
      <div className="pf-stats-grid">
        <Counter value={stats.total} label="Total projects" />
        <Counter value={stats.aiml} label="AI/ML applications" />
        <Counter value={stats.fullstack} label="Full-stack projects" />
        <Counter value={stats.analytics} label="Data & analytics projects" />
        <Counter value={stats.technologies} label="Technologies used" />
        <Counter value={stats.featured} label="Featured projects" />
      </div>
    </section>
  )
}

function About() {
  return (
    <section className="pf-section pf-band pf-anchor" id="about" aria-labelledby="pf-about">
      <div className="pf-wrap pf-about">
        <Reveal className="pf-about-card">
          <img src={PROFILE.avatar} alt={PROFILE.name} width="256" height="256" />
          <h3>{PROFILE.name}</h3>
          <p>{PROFILE.current}</p>
          <p className="pf-muted small">{PROFILE.location}</p>
          <div className="pf-row center">
            <a
              className="pf-icon"
              href={PROFILE.links.github}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="GitHub"
            >
              <Github size={18} />
            </a>
            <a
              className="pf-icon"
              href={PROFILE.links.linkedin}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="LinkedIn"
            >
              <Linkedin size={18} />
            </a>
            <a className="pf-icon" href={`mailto:${PROFILE.links.email}`} aria-label="Email">
              <Mail size={18} />
            </a>
          </div>
          <NavLink href="/projects#contact" className="pf-btn primary">
            Contact Me
          </NavLink>
        </Reveal>
        <div>
          <Reveal className="pf-head left">
            <span className="pf-eyebrow">About me</span>
            <h2 id="pf-about">Turning Ideas Into Intelligent Solutions</h2>
            <p>{PROFILE.about}</p>
          </Reveal>
          <div className="pf-about-grid">
            <Reveal className="pf-panel">
              <h3>
                <Briefcase size={17} aria-hidden="true" /> Experience
              </h3>
              <ol className="pf-timeline">
                {PROFILE.experience.map((e) => (
                  <li key={e.role}>
                    <b>{e.role}</b>
                    <small>{e.org}</small>
                    <p>{e.text}</p>
                  </li>
                ))}
              </ol>
            </Reveal>
            <Reveal className="pf-panel">
              <h3>
                <GraduationCap size={17} aria-hidden="true" /> Education
              </h3>
              <ol className="pf-timeline">
                {PROFILE.education.map((e) => (
                  <li key={e.title}>
                    <b>{e.title}</b>
                    <small>
                      {e.org} · {e.when}
                    </small>
                    <p>{e.note}</p>
                  </li>
                ))}
              </ol>
            </Reveal>
            <Reveal className="pf-panel">
              <h3>Development approach</h3>
              <ol className="pf-steps">
                {PROFILE.approach.map(([t, d], i) => (
                  <li key={t}>
                    <em>{String(i + 1).padStart(2, '0')}</em>
                    <b>{t}</b>
                    <small>{d}</small>
                  </li>
                ))}
              </ol>
            </Reveal>
            <Reveal className="pf-panel">
              <h3>Technical interests & skills</h3>
              <ul className="pf-chips big">
                {PROFILE.interests.map((t) => (
                  <li key={t}>{t}</li>
                ))}
                {TECH_STACK.flatMap(([, items]) => items)
                  .slice(0, 14)
                  .map((t) => (
                    <li key={t}>{t}</li>
                  ))}
              </ul>
            </Reveal>
          </div>
        </div>
      </div>
    </section>
  )
}

const PROJECT_TYPES = [
  'AI / ML model',
  'Generative AI / RAG',
  'Data analytics / dashboard',
  'Full-stack web app',
  'Automation / AI agent',
  'Job / hiring opportunity',
  'Something else',
]
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/

function Contact() {
  const blank = { name: '', email: '', subject: '', projectType: PROJECT_TYPES[0], message: '', website: '' }
  const [form, setForm] = useState(blank)
  const [touched, setTouched] = useState({})
  const [state, setState] = useState({ busy: false, done: false, error: '' })
  const errors = {
    name: form.name.trim().length < 2 ? 'Enter your full name.' : '',
    email: !EMAIL_RE.test(form.email.trim()) ? 'Enter a valid email address.' : '',
    subject: form.subject.trim().length < 3 ? 'Add a short subject.' : '',
    message: form.message.trim().length < 10 ? 'Write at least 10 characters.' : '',
  }
  const valid = !Object.values(errors).some(Boolean)
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  const blur = (k) => () => setTouched((t) => ({ ...t, [k]: true }))
  const show = (k) => touched[k] && errors[k]
  const composed = `Hello ${PROFILE.short}, I'm ${form.name.trim() || '…'}.\nSubject: ${form.subject.trim()}\nProject type: ${form.projectType}\n\n${form.message.trim()}`

  const submit = useCallback(
    async (e) => {
      e.preventDefault()
      setTouched({ name: true, email: true, subject: true, message: true })
      if (!valid) return
      setState({ busy: true, done: false, error: '' })
      try {
        await api('/api/site/contact', {
          method: 'POST',
          auth: false,
          json: {
            name: form.name.trim(),
            email: form.email.trim(),
            topic: 'portfolio',
            subject: form.subject.trim(),
            project_type: form.projectType,
            message: form.message.trim(),
            website: form.website,
          },
        })
        setState({ busy: false, done: true, error: '' })
        pfToast('Message sent — thank you!')
      } catch (err) {
        setState({
          busy: false,
          done: false,
          error: `${err.message || 'The message could not be sent.'} You can also use WhatsApp or email below.`,
        })
      }
    },
    [form, valid],
  )

  return (
    <section className="pf-section pf-wrap pf-anchor" id="contact" aria-labelledby="pf-contact">
      <div className="pf-contact">
        <Reveal className="pf-contact-copy">
          <span className="pf-eyebrow">Contact</span>
          <h2 id="pf-contact">Have an Idea or Project in Mind?</h2>
          <p>Let&apos;s collaborate and build something innovative.</p>
          <ul className="pf-contact-list">
            <li>
              <Mail size={17} aria-hidden="true" />
              <a href={`mailto:${PROFILE.links.email}`}>{PROFILE.links.email}</a>
            </li>
            <li>
              <Linkedin size={17} aria-hidden="true" />
              <a href={PROFILE.links.linkedin} target="_blank" rel="noopener noreferrer">
                LinkedIn
              </a>
            </li>
            <li>
              <Github size={17} aria-hidden="true" />
              <a href={PROFILE.links.github} target="_blank" rel="noopener noreferrer">
                github.com/{PROFILE.githubUser}
              </a>
            </li>
          </ul>
          <p className="pf-muted small">Usually replies within 24 hours.</p>
        </Reveal>
        {state.done ? (
          <div className="pf-form pf-sent" role="status">
            <CheckCircle2 size={34} aria-hidden="true" />
            <h3>Message sent</h3>
            <p>
              Thank you, {form.name.split(' ')[0]}. I&apos;ll reply to <b>{form.email}</b>.
            </p>
            <button
              className="pf-btn ghost"
              onClick={() => {
                setForm(blank)
                setTouched({})
                setState({ busy: false, done: false, error: '' })
              }}
            >
              Send another message
            </button>
          </div>
        ) : (
          <form className="pf-form" onSubmit={submit} noValidate aria-describedby="pf-form-note">
            <div className="pf-form-grid">
              <Field label="Full name" error={show('name')} id="pf-name">
                <input
                  id="pf-name"
                  value={form.name}
                  onChange={set('name')}
                  onBlur={blur('name')}
                  autoComplete="name"
                  maxLength={120}
                  required
                  aria-invalid={Boolean(show('name'))}
                />
              </Field>
              <Field label="Email address" error={show('email')} id="pf-email">
                <input
                  id="pf-email"
                  type="email"
                  value={form.email}
                  onChange={set('email')}
                  onBlur={blur('email')}
                  autoComplete="email"
                  maxLength={320}
                  required
                  aria-invalid={Boolean(show('email'))}
                />
              </Field>
              <Field label="Subject" error={show('subject')} id="pf-subject">
                <input
                  id="pf-subject"
                  value={form.subject}
                  onChange={set('subject')}
                  onBlur={blur('subject')}
                  maxLength={200}
                  required
                  aria-invalid={Boolean(show('subject'))}
                />
              </Field>
              <Field label="Project type" id="pf-type">
                <select id="pf-type" value={form.projectType} onChange={set('projectType')}>
                  {PROJECT_TYPES.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label="Message" error={show('message')} id="pf-message">
              <textarea
                id="pf-message"
                rows={6}
                value={form.message}
                onChange={set('message')}
                onBlur={blur('message')}
                maxLength={5000}
                required
                aria-invalid={Boolean(show('message'))}
              />
            </Field>
            <label className="sr-only" aria-hidden="true">
              Website
              <input tabIndex={-1} autoComplete="off" value={form.website} onChange={set('website')} />
            </label>
            {state.error && (
              <div className="pf-alert" role="alert">
                {state.error}
              </div>
            )}
            <div className="pf-row">
              <button className="pf-btn primary lg" disabled={state.busy}>
                {state.busy ? <Loader2 size={18} className="pf-spin" /> : <Send size={18} />} Send Message
              </button>
              <a
                className="pf-btn ghost lg"
                href={`https://wa.me/${PROFILE.links.whatsapp}?text=${encodeURIComponent(composed)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <MessageCircle size={18} /> WhatsApp
              </a>
              <a
                className="pf-btn ghost lg"
                href={`mailto:${PROFILE.links.email}?subject=${encodeURIComponent(form.subject || 'Project enquiry')}&body=${encodeURIComponent(composed)}`}
              >
                <Mail size={18} /> Email Me
              </a>
            </div>
            <small id="pf-form-note" className="pf-muted">
              “Send Message” delivers to my inbox here. WhatsApp and Email open your own app with the message filled in
              — you confirm the send.
            </small>
          </form>
        )}
      </div>
    </section>
  )
}

function Field({ label, error, id, children }) {
  return (
    <div className={`pf-input ${error ? 'bad' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {error && (
        <small className="pf-err" role="alert">
          {error}
        </small>
      )}
    </div>
  )
}

function Footer() {
  return (
    <footer className="pf-footer">
      <div className="pf-wrap pf-footer-grid">
        <div>
          <div className="pf-brand static">
            <img src={PROFILE.avatar} alt="" width="36" height="36" />
            <span>
              <b>{PROFILE.name}</b>
              <small>{PROFILE.role}</small>
            </span>
          </div>
          <p className="pf-muted small">{PROFILE.about}</p>
        </div>
        <div>
          <h4>Navigate</h4>
          {NAV.slice(0, 2)
            .concat([
              ['About', '/projects#about'],
              ['GitHub repositories', '/projects#github'],
              ['Contact', '/projects#contact'],
            ])
            .map(([label, href]) => (
              <NavLink key={label} href={href}>
                {label}
              </NavLink>
            ))}
        </div>
        <div>
          <h4>Project categories</h4>
          {CATEGORIES.slice(1, 7).map((c) => (
            <NavLink key={c.id} href={`/projects?cat=${c.id}#explore`}>
              {c.label}
            </NavLink>
          ))}
        </div>
        <div>
          <h4>Connect</h4>
          <a href={PROFILE.links.github} target="_blank" rel="noopener noreferrer">
            GitHub
          </a>
          <a href={PROFILE.links.linkedin} target="_blank" rel="noopener noreferrer">
            LinkedIn
          </a>
          <a href={PROFILE.links.portfolio} target="_blank" rel="noopener noreferrer">
            Portfolio
          </a>
          <a href={PROFILE.links.leetcode} target="_blank" rel="noopener noreferrer">
            LeetCode
          </a>
          <a href={`mailto:${PROFILE.links.email}`}>{PROFILE.links.email}</a>
        </div>
      </div>
      <div className="pf-wrap pf-copy">
        <span>
          © {new Date().getFullYear()} {PROFILE.name}. All rights reserved.
        </span>
        <span>{PROFILE.location}</span>
      </div>
    </footer>
  )
}

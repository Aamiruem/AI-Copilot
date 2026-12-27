// The builder and the apps: who makes Autopilot, and every project from the portfolio data (site/portfolio/data.js),
// so the homepage and /projects always show the same facts and links.
import { ArrowRight, ArrowUpRight, Code2, FileText, Github, Globe, Linkedin } from 'lucide-react'
import { useState } from 'react'
import { Link } from '../../lib/router'
import { Thumb } from '../portfolio/covers'
import { PROFILE, PROJECTS, STATUS, projectStats } from '../portfolio/data'
import { FOUNDER } from './landingData'
import { tilt } from './motion'
import { Section } from './Sections'

const stats = projectStats()
const FIRST = 8
const RANK = { live: 0, completed: 1, prototype: 2, building: 3 }
const SORTED = [...PROJECTS].sort((a, b) => RANK[a.status] - RANK[b.status] || Number(b.featured) - Number(a.featured))
const within =
  (...ids) =>
  (p) =>
    ids.some((id) => p.categories.includes(id))
const FILTERS = [
  ['all', 'All apps', () => true],
  ['live', 'Live now', (p) => p.status === 'live'],
  ['ai', 'AI & ML', within('ai', 'ml', 'genai')],
  ['web', 'Full-stack', within('fullstack', 'web')],
  ['data', 'Data & analytics', within('data-science', 'analytics', 'dashboards')],
  ['auto', 'Automation', within('automation')],
]
const TECH = [...new Set(PROJECTS.flatMap((p) => p.tech))].slice(0, 24)

const External = ({ href, className, children, ...rest }) => (
  <a href={href} className={className} target="_blank" rel="noopener noreferrer" {...rest}>
    {children}
  </a>
)

export function Founder() {
  return (
    <Section id="founder" eyebrow="Who builds it" title="Made by an engineer who wanted an AI autopilot for real work">
      <div className="lp-founder lp-card">
        <figure className="lp-founder-img" {...tilt(7)}>
          <img
            src={FOUNDER.src}
            srcSet={FOUNDER.srcSet}
            sizes="(max-width: 860px) 92vw, 560px"
            width={FOUNDER.width}
            height={FOUNDER.height}
            alt={FOUNDER.alt}
            loading="lazy"
            decoding="async"
          />
        </figure>
        <div className="lp-founder-text">
          <p className="lp-founder-role">AI/ML Engineer · Full-Stack Developer · Aivoryx Technologies</p>
          <h3>
            <span className="lp-grad">Aamir Hussain Azad</span>
          </h3>
          <blockquote>“With AI, innovation and hard work, we build a better future.”</blockquote>
          <p>
            Autopilot started as one person’s wish to hand repetitive digital work to an assistant that plans, acts and
            asks first. It is built with Python, FastAPI and React, and grows one real feature at a time.
          </p>
          <dl className="lp-founder-stats">
            <div>
              <dt>Projects built</dt>
              <dd>{stats.total}</dd>
            </div>
            <div>
              <dt>Live apps</dt>
              <dd>{stats.live}</dd>
            </div>
            <div>
              <dt>AI & ML projects</dt>
              <dd>{stats.aiml}</dd>
            </div>
            <div>
              <dt>Technologies</dt>
              <dd>{stats.technologies}</dd>
            </div>
          </dl>
          <ul className="lp-chips" aria-label="Focus areas">
            {PROFILE.interests.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          <div className="lp-row">
            <External href={PROFILE.links.portfolio} className="lp-btn primary">
              <Globe size={16} aria-hidden="true" /> My portfolio
            </External>
            <External href={PROFILE.links.resume} className="lp-btn ghost">
              <FileText size={16} aria-hidden="true" /> Résumé
            </External>
            <External href={PROFILE.links.github} className="lp-btn ghost">
              <Github size={16} aria-hidden="true" /> GitHub
            </External>
            <External href={PROFILE.links.linkedin} className="lp-btn ghost">
              <Linkedin size={16} aria-hidden="true" /> LinkedIn
            </External>
          </div>
          <Link to="/about" className="lp-text-link lp-more">
            About the project <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </Section>
  )
}

function AppCard({ project: p, index }) {
  const status = STATUS[p.status]
  return (
    <li className="lp-app-card" style={{ '--i': index % FIRST }} {...tilt(6)}>
      <article className="lp-card">
        <Link to={`/projects/${p.slug}`} className="lp-app-media" tabIndex={-1} aria-hidden="true">
          <Thumb project={p} />
        </Link>
        <span className={`lp-status ${status.tone}`}>{status.label}</span>
        <div className="lp-app-body">
          <h3>
            <Link to={`/projects/${p.slug}`}>{p.title}</Link>
          </h3>
          <p>{p.summary}</p>
          <ul className="lp-chips sm" aria-label="Built with">
            {p.tech.slice(0, 4).map((t) => (
              <li key={t}>{t}</li>
            ))}
            {p.tech.length > 4 && <li>+{p.tech.length - 4}</li>}
          </ul>
          <div className="lp-row">
            {p.links.demo && (
              <External href={p.links.demo} className="lp-btn primary sm" aria-label={`Open ${p.title}`}>
                Open app <ArrowUpRight size={14} aria-hidden="true" />
              </External>
            )}
            <Link to={`/projects/${p.slug}`} className="lp-btn ghost sm" aria-label={`Details of ${p.title}`}>
              Details
            </Link>
            {p.links.repo && (
              <External href={p.links.repo} className="lp-icon-btn sm" aria-label={`Source code of ${p.title}`}>
                <Code2 size={16} />
              </External>
            )}
          </div>
        </div>
      </article>
    </li>
  )
}

export function Work() {
  const [filter, setFilter] = useState('all')
  const [all, setAll] = useState(false)
  const list = SORTED.filter(FILTERS.find(([id]) => id === filter)[2])
  const shown = all ? list : list.slice(0, FIRST)
  return (
    <Section
      id="portfolio"
      eyebrow="My portfolio"
      title="Apps I have designed and built"
      sub="Real projects with real links. Open the live ones, read how each works, or see the code."
    >
      <div className="lp-filters" role="group" aria-label="Filter the apps">
        {FILTERS.map(([id, label, test]) => (
          <button
            key={id}
            type="button"
            className={filter === id ? 'on' : ''}
            aria-pressed={filter === id}
            onClick={() => {
              setFilter(id)
              setAll(false)
            }}
          >
            {label} <small>{PROJECTS.filter(test).length}</small>
          </button>
        ))}
      </div>
      <ul className="lp-apps" key={filter} aria-label="Apps">
        {shown.map((p, i) => (
          <AppCard key={p.slug} project={p} index={i} />
        ))}
      </ul>
      <div className="lp-row center lp-apps-more">
        {list.length > FIRST && (
          <button type="button" className="lp-btn ghost" onClick={() => setAll(!all)}>
            {all ? 'Show fewer' : `Show all ${list.length} apps`}
          </button>
        )}
        <Link to="/projects" className="lp-btn primary">
          Explore the full portfolio <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </div>
      <div className="lp-marquee" aria-hidden="true">
        <div>
          {[...TECH, ...TECH].map((t, i) => (
            <span key={i}>{t}</span>
          ))}
        </div>
      </div>
    </Section>
  )
}

import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  CheckCircle2,
  ChevronRight,
  Copy,
  ExternalLink,
  GitCompare,
  Github,
  Info,
  Lightbulb,
  Share2,
  Target,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, goBack } from '../../lib/router'
import { useSeo } from '../../lib/seo'
import { PROFILE, PROJECTS, categoryLabel } from './data'
import { Thumb } from './covers'
import { ProjectIcon } from './icons'
import {
  Lightbox,
  ProjectCard,
  StatusPill,
  compare,
  copyText,
  pfToast,
  recent,
  saved,
  shareProject,
  useList,
} from './parts'

export function ProjectPage({ project: p }) {
  const savedList = useList(saved)
  const compareList = useList(compare)
  const [lightbox, setLightbox] = useState(null)
  const isSaved = savedList.includes(p.slug)
  const inCompare = compareList.includes(p.slug)
  const url = `${window.location.origin}/projects/${p.slug}`

  useEffect(() => {
    recent.push(p.slug)
    window.scrollTo({ top: 0 })
  }, [p.slug])
  useSeo({
    title: p.title,
    suffix: `${PROFILE.name} — Projects`,
    description: p.summary,
    path: `/projects/${p.slug}`,
    image: p.thumb ? `/images/projects/${p.thumb}.webp` : undefined,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': p.links.repo ? 'SoftwareSourceCode' : 'CreativeWork',
      name: p.title,
      description: p.summary,
      author: { '@type': 'Person', name: PROFILE.name, url: PROFILE.links.portfolio },
      keywords: p.tech.join(', '),
      dateModified: p.updated,
      ...(p.links.repo ? { codeRepository: p.links.repo } : {}),
      ...(p.links.demo ? { url: p.links.demo } : {}),
    },
  })

  const index = PROJECTS.findIndex((x) => x.slug === p.slug)
  const prev = PROJECTS[(index - 1 + PROJECTS.length) % PROJECTS.length]
  const next = PROJECTS[(index + 1) % PROJECTS.length]
  const related = PROJECTS.filter((x) => x.slug !== p.slug && x.categories.some((c) => p.categories.includes(c))).slice(
    0,
    3,
  )
  const sections = [
    ['overview', 'Overview', p.overview],
    ['problem', 'Problem statement', p.problem],
    ['objectives', 'Objectives', p.objectives?.length],
    ['features', 'Key features', p.features?.length],
    ['tech', 'Technologies', true],
    ['architecture', 'Architecture', p.architecture?.length],
    ['approach', 'Development approach', p.approach],
    ['gallery', 'Screenshots', p.gallery?.length],
    ['results', 'Results & outcomes', p.results?.length],
    ['challenges', 'Challenges & solutions', p.challenges?.length],
    ['links', 'Implementation & source', p.links.more?.length || p.links.repo],
  ].filter(([, , has]) => has)

  return (
    <article className="pf-detail">
      <div className="pf-wrap pf-crumb-row">
        <button type="button" className="pf-back" onClick={() => goBack('/projects#explore')} aria-label="Go back">
          <ArrowLeft size={15} aria-hidden="true" /> Back
        </button>
        <Link to="/projects" className="pf-back">
          Projects home
        </Link>
        <Link to="/" className="pf-back">
          Autopilot home
        </Link>
        <nav className="pf-crumbs" aria-label="Breadcrumb">
          <Link to="/projects">Projects</Link>
          <ChevronRight size={13} aria-hidden="true" />
          <Link to={`/projects?cat=${p.category}`}>{categoryLabel(p.category)}</Link>
          <ChevronRight size={13} aria-hidden="true" />
          <span aria-current="page">{p.title}</span>
        </nav>
      </div>

      <header className="pf-wrap pf-detail-hero">
        <div className="pf-detail-copy">
          <div className="pf-row">
            <span className="pf-cat solid">{categoryLabel(p.category)}</span>
            <StatusPill status={p.status} />
            {p.featured && <span className="pf-feat solid">Featured</span>}
          </div>
          <div className="pf-detail-title">
            <ProjectIcon slug={p.slug} size={26} />
            <h1>{p.title}</h1>
          </div>
          {p.subtitle && <p className="pf-sub big">{p.subtitle}</p>}
          <p className="pf-lead">{p.summary}</p>
          <div className="pf-row">
            {p.links.demo && (
              <a className="pf-btn primary" href={p.links.demo} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={16} /> Live Demo
              </a>
            )}
            {p.links.repo && (
              <a className="pf-btn ghost" href={p.links.repo} target="_blank" rel="noopener noreferrer">
                <Github size={16} /> GitHub Repository
              </a>
            )}
            <Link to="/projects#explore" className="pf-btn ghost">
              <ArrowLeft size={16} /> Back to Projects
            </Link>
          </div>
          {!p.links.demo && !p.links.repo && (
            <p className="pf-note">
              <Info size={15} aria-hidden="true" /> Repository and demo are not public yet.
            </p>
          )}
          <div className="pf-row pf-detail-tools">
            <button
              className={`pf-btn sm ghost ${isSaved ? 'on' : ''}`}
              aria-pressed={isSaved}
              onClick={() => {
                saved.toggle(p.slug)
                pfToast(isSaved ? 'Removed from saved' : 'Saved')
              }}
            >
              {isSaved ? <BookmarkCheck size={15} /> : <Bookmark size={15} />} {isSaved ? 'Saved' : 'Save'}
            </button>
            <button
              className={`pf-btn sm ghost ${inCompare ? 'on' : ''}`}
              aria-pressed={inCompare}
              onClick={() => {
                if (!inCompare && compareList.length >= 3) return pfToast('You can compare up to 3 projects', 'err')
                compare.toggle(p.slug)
              }}
            >
              <GitCompare size={15} /> {inCompare ? 'In comparison' : 'Compare'}
            </button>
            <button className="pf-btn sm ghost" onClick={() => shareProject(p)}>
              <Share2 size={15} /> Share
            </button>
            <button className="pf-btn sm ghost" onClick={() => copyText(url, 'Project URL copied')}>
              <Copy size={15} /> Copy URL
            </button>
          </div>
        </div>
        <div className="pf-detail-cover">
          <Thumb project={p} size="lg" />
        </div>
      </header>

      <div className="pf-wrap pf-detail-body">
        <aside className="pf-toc" aria-label="On this page">
          <b>On this page</b>
          {sections.map(([id, label]) => (
            <a
              key={id}
              href={`#s-${id}`}
              onClick={(e) => {
                e.preventDefault()
                document.getElementById(`s-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }}
            >
              {label}
            </a>
          ))}
        </aside>
        <div className="pf-detail-main">
          {p.note && (
            <p className="pf-note">
              <Info size={15} aria-hidden="true" /> {p.note}
            </p>
          )}
          {p.overview && (
            <Block id="overview" title="Overview">
              <p>{p.overview}</p>
            </Block>
          )}
          {p.problem && (
            <Block id="problem" title="Problem statement" icon={Target}>
              <p>{p.problem}</p>
            </Block>
          )}
          {p.objectives?.length > 0 && (
            <Block id="objectives" title="Objectives">
              <ul className="pf-ticks">
                {p.objectives.map((o) => (
                  <li key={o}>
                    <CheckCircle2 size={16} aria-hidden="true" /> {o}
                  </li>
                ))}
              </ul>
            </Block>
          )}
          {p.features?.length > 0 && (
            <Block id="features" title="Key features">
              <ul className="pf-feature-grid">
                {p.features.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </Block>
          )}
          <Block id="tech" title="Technologies used">
            <ul className="pf-chips big">
              {p.tech.map((t) => (
                <li key={t}>
                  <Link to={`/projects?q=${encodeURIComponent(t)}#explore`}>{t}</Link>
                </li>
              ))}
            </ul>
          </Block>
          {p.architecture?.length > 0 && (
            <Block id="architecture" title="Architecture">
              <ol className="pf-flow" aria-label="Data flow">
                {p.architecture.map((step, i) => (
                  <li key={step}>
                    <span>{step}</span>
                    {i < p.architecture.length - 1 && <ArrowRight size={16} aria-hidden="true" />}
                  </li>
                ))}
              </ol>
            </Block>
          )}
          {p.approach && (
            <Block id="approach" title="Development approach & implementation">
              <p>{p.approach}</p>
            </Block>
          )}
          {p.gallery?.length > 0 && (
            <Block id="gallery" title="Screenshots">
              <ul className="pf-gallery">
                {p.gallery.map(([src, caption], i) => (
                  <li key={src}>
                    <button onClick={() => setLightbox(i)} aria-label={`Open screenshot: ${caption}`}>
                      <img src={src} alt={caption} loading="lazy" decoding="async" />
                    </button>
                    <small>{caption}</small>
                  </li>
                ))}
              </ul>
            </Block>
          )}
          {p.results?.length > 0 && (
            <Block id="results" title="Results & outcomes">
              <ul className="pf-ticks">
                {p.results.map((r) => (
                  <li key={r}>
                    <CheckCircle2 size={16} aria-hidden="true" /> {r}
                  </li>
                ))}
              </ul>
            </Block>
          )}
          {p.challenges?.length > 0 && (
            <Block id="challenges" title="Challenges & solutions" icon={Lightbulb}>
              <div className="pf-challenges">
                {p.challenges.map(([c, s]) => (
                  <div key={c}>
                    <b>Challenge</b>
                    <p>{c}</p>
                    <b className="sol">Solution</b>
                    <p>{s}</p>
                  </div>
                ))}
              </div>
            </Block>
          )}
          {(p.links.more?.length > 0 || p.links.repo) && (
            <Block id="links" title="Implementation & source">
              <ul className="pf-linklist">
                {p.links.repo && (
                  <li>
                    <a href={p.links.repo} target="_blank" rel="noopener noreferrer">
                      <Github size={15} /> Main repository <ExternalLink size={13} />
                    </a>
                  </li>
                )}
                {(p.links.more || []).map(([label, href]) => (
                  <li key={href}>
                    <a href={href} target="_blank" rel="noopener noreferrer">
                      <Github size={15} /> {label} <ExternalLink size={13} />
                    </a>
                  </li>
                ))}
              </ul>
            </Block>
          )}
          {p.status === 'building' && (
            <Block id="next" title="What's next">
              <p>
                The full case study — problem, architecture, results and source — will be published here when the
                project is released.
              </p>
            </Block>
          )}

          <nav className="pf-prevnext" aria-label="More projects">
            <Link to={`/projects/${prev.slug}`}>
              <small>
                <ArrowLeft size={13} /> Previous
              </small>
              <b>{prev.title}</b>
            </Link>
            <Link to={`/projects/${next.slug}`} className="right">
              <small>
                Next <ArrowRight size={13} />
              </small>
              <b>{next.title}</b>
            </Link>
          </nav>
        </div>
      </div>

      {related.length > 0 && (
        <section className="pf-wrap pf-section" aria-labelledby="pf-related">
          <h2 id="pf-related" className="pf-h2-sm">
            Related projects
          </h2>
          <div className="pf-grid">
            {related.map((r) => (
              <ProjectCard key={r.slug} project={r} />
            ))}
          </div>
        </section>
      )}
      <Lightbox images={p.gallery || []} index={lightbox} onClose={() => setLightbox(null)} onIndex={setLightbox} />
    </article>
  )
}

function Block({ id, title, icon: Icon, children }) {
  return (
    <section className="pf-block" id={`s-${id}`} aria-labelledby={`h-${id}`}>
      <h2 id={`h-${id}`}>
        {Icon && <Icon size={18} aria-hidden="true" />} {title}
      </h2>
      {children}
    </section>
  )
}

// Blog: article list with covers, topics, search and pages; article page with a reading layout and older/newer links.
import { ArrowLeft, ArrowRight, Clock, Loader2, RefreshCw, Rocket, Search, Tag, WifiOff } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Markdown } from '../components/Markdown'
import { ResponsiveImage } from '../components/Media'
import { api } from '../lib/api'
import { BRAND } from '../lib/brand'
import { IMAGES } from '../lib/images'
import { Link } from '../lib/router'
import { breadcrumbLd, useSeo } from '../lib/seo'
import { DocLayout, NotFoundPage, PageTop, crumbs } from './common'
import { Breadcrumbs } from './PublicSite'

const TOPICS = [
  ['', 'All articles'],
  ['getting-started', 'Getting started'],
  ['models', 'AI models'],
  ['voice', 'Voice'],
  ['desktop', 'Desktop agents'],
  ['knowledge', 'Knowledge base'],
  ['automation', 'Automation'],
  ['safety', 'Safety'],
  ['setup', 'Setup'],
]

const TAG_COVERS = {
  voice: 'voiceAssistant',
  automation: 'automationPlatform',
  knowledge: 'knowledgeRag',
  models: 'agentMetrics',
  safety: 'workflowCenter',
  desktop: 'orchestration',
  support: 'voiceCallCenter',
  social: 'socialStudio',
  travel: 'travelDesk',
  setup: 'controlPanel',
}

/** The article's own cover, else one that matches its topic, else a stable pick from the product images. */
export function coverFor(post) {
  if (post.cover && IMAGES[post.cover]) return IMAGES[post.cover]
  const byTag = (post.tags || []).map((t) => TAG_COVERS[t]).find(Boolean)
  if (byTag) return IMAGES[byTag]
  const keys = Object.keys(IMAGES)
  const n = [...(post.slug || '')].reduce((a, c) => a + c.charCodeAt(0), 0)
  return IMAGES[keys[n % keys.length]]
}

const dateOf = (iso) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : ''

function Meta({ post }) {
  return (
    <small className="post-meta">
      {dateOf(post.published_at)}
      <span aria-hidden="true">·</span>
      <Clock size={13} aria-hidden="true" /> {post.reading_minutes} min read
    </small>
  )
}

function LoadError({ detail, onRetry }) {
  return (
    <div className="site-error" role="alert">
      <WifiOff size={22} aria-hidden="true" />
      <div>
        <b>The articles could not be loaded</b>
        <p>The server did not answer. Check your internet connection, then try again in a moment.</p>
        {detail && <small className="muted">{detail}</small>}
      </div>
      <button type="button" className="btn primary sm" onClick={onRetry}>
        <RefreshCw size={15} /> Try again
      </button>
    </div>
  )
}

export function BlogPage() {
  const [q, setQ] = useState('')
  const [tag, setTag] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useSeo({
    title: 'Blog',
    description: `Step-by-step guides and product news from ${BRAND.name}: getting started, free Gemini keys, private models with Ollama, voice assistants, desktop agents and automation.`,
    path: '/blog',
    jsonLd: breadcrumbLd(crumbs('Blog', '/blog')),
  })
  useEffect(() => {
    const t = setTimeout(() => {
      api(`/api/site/posts?q=${encodeURIComponent(q)}&tag=${encodeURIComponent(tag)}&page=${page}`, { auth: false })
        .then((d) => {
          setData(d)
          setError('')
        })
        .catch((e) => setError(e.message || 'No answer from the server.'))
    }, 250)
    return () => clearTimeout(t)
  }, [q, tag, page, attempt])
  const showFeature = data && page === 1 && !q && !tag && data.items.length > 1
  const [feature, ...rest] = showFeature ? data.items : [null, ...(data?.items || [])]
  return (
    <>
      <PageTop
        eyebrow="Blog"
        title="Guides and updates"
        sub="Practical, step-by-step guides for getting more out of your AI workspace, plus news about what has changed. Each guide takes ten minutes or less."
        crumbs={crumbs('Blog', '/blog')}
      />
      <section className="site-wrap stack blog">
        <div className="blog-tools">
          <label className="search-row">
            <Search size={16} aria-hidden="true" />
            <input
              value={q}
              onChange={(e) => {
                setQ(e.target.value)
                setPage(1)
              }}
              placeholder="Search the guides"
              aria-label="Search articles"
            />
          </label>
          <div className="blog-topics" role="group" aria-label="Topics">
            {TOPICS.map(([value, label]) => (
              <button
                key={label}
                type="button"
                className={`topic ${tag === value ? 'on' : ''}`}
                aria-pressed={tag === value}
                onClick={() => {
                  setTag(value)
                  setPage(1)
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {error && !data && <LoadError detail={error} onRetry={() => setAttempt((n) => n + 1)} />}
        {!data && !error ? (
          <div className="site-grid-3 cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton" style={{ height: 300, borderRadius: 18 }} />
            ))}
          </div>
        ) : data && data.items.length === 0 ? (
          <div className="site-card blog-empty">
            <b>No articles match your search.</b>
            <p className="muted">Try a shorter word, or choose another topic.</p>
            <button
              type="button"
              className="btn ghost sm"
              onClick={() => {
                setQ('')
                setTag('')
              }}
            >
              Show all articles
            </button>
          </div>
        ) : data ? (
          <>
            {feature && (
              <article className="post-feature">
                <Link to={`/blog/${feature.slug}`} className="post-feature-media" tabIndex={-1} aria-hidden="true">
                  <ResponsiveImage image={coverFor(feature)} sizes="(max-width: 900px) 100vw, 55vw" eager />
                </Link>
                <div className="post-feature-text">
                  <span className="eyebrow">Start here</span>
                  <h2>
                    <Link to={`/blog/${feature.slug}`}>{feature.title}</Link>
                  </h2>
                  <p>{feature.summary}</p>
                  <Meta post={feature} />
                  <Link to={`/blog/${feature.slug}`} className="btn primary sm">
                    Read the guide <ArrowRight size={15} />
                  </Link>
                </div>
              </article>
            )}
            <div className="site-grid-3 cols-3">
              {rest.map((p) => (
                <article key={p.slug} className="site-card post-card">
                  <Link to={`/blog/${p.slug}`} className="post-cover" tabIndex={-1} aria-hidden="true">
                    <ResponsiveImage image={coverFor(p)} sizes="(max-width: 700px) 100vw, 33vw" />
                  </Link>
                  <div className="post-tags">
                    {p.tags.slice(0, 3).map((t) => (
                      <button
                        key={t}
                        type="button"
                        className="chip tiny"
                        onClick={() => {
                          setTag(t)
                          setPage(1)
                        }}
                      >
                        {t.replace(/-/g, ' ')}
                      </button>
                    ))}
                  </div>
                  <h2>
                    <Link to={`/blog/${p.slug}`}>{p.title}</Link>
                  </h2>
                  <p className="muted">{p.summary}</p>
                  <Meta post={p} />
                </article>
              ))}
            </div>
          </>
        ) : null}
        {data && data.pages > 1 && (
          <nav className="blog-pages" aria-label="Pages">
            <button className="btn ghost sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              <ArrowLeft size={15} /> Newer
            </button>
            <span className="muted small">
              Page {data.page} of {data.pages}
            </span>
            <button className="btn ghost sm" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>
              Older <ArrowRight size={15} />
            </button>
          </nav>
        )}
      </section>
    </>
  )
}

export function BlogPostPage({ slug }) {
  const [post, setPost] = useState(null)
  const [missing, setMissing] = useState(false)
  const [failed, setFailed] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [all, setAll] = useState([])
  useEffect(() => {
    setPost(null)
    setMissing(false)
    setFailed('')
    api(`/api/site/posts/${slug}`, { auth: false })
      .then(setPost)
      .catch((e) => (e.status === 404 ? setMissing(true) : setFailed(e.message || 'No answer from the server.')))
  }, [slug, attempt])
  useEffect(() => {
    api('/api/site/posts?page_size=50', { auth: false })
      .then((d) => setAll(d.items))
      .catch(() => setAll([]))
  }, [])
  useSeo({
    title: post?.title || (missing ? 'Article not found' : 'Blog'),
    description: post?.summary,
    path: `/blog/${slug}`,
    noindex: missing,
    jsonLd: post
      ? {
          '@context': 'https://schema.org',
          '@type': 'BlogPosting',
          headline: post.title,
          description: post.summary,
          datePublished: post.published_at,
          dateModified: post.updated_at,
          author: { '@type': 'Organization', name: post.author || BRAND.name },
          keywords: post.tags.join(', '),
        }
      : undefined,
  })
  const trail = [
    { name: 'Home', path: '/' },
    { name: 'Blog', path: '/blog' },
    { name: post?.title || 'Article', path: `/blog/${slug}` },
  ]
  if (missing) return <NotFoundPage />
  if (failed)
    return (
      <section className="site-wrap site-pagetop">
        <Breadcrumbs items={trail} />
        <LoadError detail={failed} onRetry={() => setAttempt((n) => n + 1)} />
      </section>
    )
  if (!post)
    return (
      <div className="site-wrap site-pagetop">
        <Loader2 className="spin" />
      </div>
    )
  const i = all.findIndex((p) => p.slug === slug)
  const newer = i > 0 ? all[i - 1] : null
  const older = i >= 0 ? all[i + 1] : null
  const related = all
    .filter((p) => p.slug !== slug)
    .sort(
      (a, b) => b.tags.filter((t) => post.tags.includes(t)).length - a.tags.filter((t) => post.tags.includes(t)).length,
    )
    .slice(0, 4)
  const cover = coverFor(post)
  return (
    <>
      <header className="site-wrap post-head">
        <Breadcrumbs items={trail} />
        <div className="post-head-grid">
          <div>
            <div className="post-tags">
              {post.tags.map((t) => (
                <span key={t} className="chip tiny">
                  {t.replace(/-/g, ' ')}
                </span>
              ))}
            </div>
            <h1>{post.title}</h1>
            <p className="lead">{post.summary}</p>
            <p className="post-meta">
              {post.author} <span aria-hidden="true">·</span> <Meta post={post} />
            </p>
          </div>
          <figure className="post-head-media">
            <ResponsiveImage image={cover} sizes="(max-width: 900px) 100vw, 45vw" eager />
          </figure>
        </div>
      </header>
      <DocLayout
        watch={post.slug}
        headings="h2, .md > h4"
        rail={
          <>
            {related.length > 0 && (
              <div className="rail-card">
                <h4>More guides</h4>
                {related.map((p) => (
                  <Link key={p.slug} to={`/blog/${p.slug}`} className="rail-link">
                    <b>{p.title}</b>
                    <small>{p.reading_minutes} min read</small>
                  </Link>
                ))}
              </div>
            )}
            <div className="rail-card accent">
              <Rocket size={20} aria-hidden="true" />
              <h4>Try it yourself</h4>
              <p>Create a free account and follow along in your own workspace.</p>
              <Link to="/register" className="btn primary sm">
                Get started free
              </Link>
            </div>
          </>
        }
      >
        <Markdown text={post.body} />
        <div className="post-tags end">
          <Tag size={14} aria-hidden="true" />
          {post.tags.map((t) => (
            <span key={t} className="chip tiny">
              {t.replace(/-/g, ' ')}
            </span>
          ))}
        </div>
        <nav className="site-pager inline" aria-label="Newer and older articles">
          {newer ? (
            <Link to={`/blog/${newer.slug}`} className="site-pager-link">
              <small>
                <ArrowLeft size={13} aria-hidden="true" /> Newer article
              </small>
              <b>{newer.title}</b>
            </Link>
          ) : (
            <Link to="/blog" className="site-pager-link">
              <small>
                <ArrowLeft size={13} aria-hidden="true" /> Back to the blog
              </small>
              <b>All articles</b>
            </Link>
          )}
          {older && (
            <Link to={`/blog/${older.slug}`} className="site-pager-link next">
              <small>
                Older article <ArrowRight size={13} aria-hidden="true" />
              </small>
              <b>{older.title}</b>
            </Link>
          )}
        </nav>
      </DocLayout>
    </>
  )
}

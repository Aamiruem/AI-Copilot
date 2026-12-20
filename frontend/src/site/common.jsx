// Shared building blocks of the public pages: page header, breadcrumbs data, the reading layout and the 404 page.
import { Mail } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from '../lib/router'
import { useSeo } from '../lib/seo'
import { Breadcrumbs } from './PublicSite'

export const crumbs = (name, path) => [
  { name: 'Home', path: '/' },
  { name, path },
]

export function slugify(text) {
  return (
    String(text)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'section'
  )
}

/** Title with its last word (last two for long titles) in the brand gradient. */
export function Accent({ text, className = 'grad' }) {
  if (typeof text !== 'string') return text
  const words = text.trim().split(/\s+/)
  if (words.length < 2) return <span className={className}>{text}</span>
  const k = words.length >= 5 ? 2 : 1
  return (
    <>
      {words.slice(0, -k).join(' ')} <span className={className}>{words.slice(-k).join(' ')}</span>
    </>
  )
}

export function PageTop({ eyebrow, title, sub, crumbs: trail, children }) {
  return (
    <section className="site-wrap site-pagetop">
      {trail && <Breadcrumbs items={trail} />}
      <div className="eyebrow">{eyebrow}</div>
      <h1>
        <Accent text={title} />
      </h1>
      {sub && <p className="lead">{sub}</p>}
      {children}
    </section>
  )
}

/** Smooth-scroll to a section and put its id in the address bar, without adding a history entry. */
export function jumpTo(id) {
  const el = document.getElementById(id)
  if (!el) return
  el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  window.history.replaceState(window.history.state, '', `#${id}`)
}

/**
 * Full-width reading layout: a sticky "On this page" menu built from the article's h2 headings, the article, and an
 * optional side rail. `headings` picks the section titles (Markdown renders `##` as h4). `watch` re-reads the headings when the content changes (e.g. after an article loads).
 */
export function DocLayout({ children, rail, watch, label = 'On this page', headings = 'h2' }) {
  const body = useRef(null)
  const [toc, setToc] = useState([])
  const [active, setActive] = useState('')
  useEffect(() => {
    const heads = [...(body.current?.querySelectorAll(headings) || [])]
    const used = new Set()
    heads.forEach((h) => {
      let id = h.id || slugify(h.textContent)
      while (used.has(id)) id += '-2'
      used.add(id)
      h.id = id
    })
    setToc(heads.map((h) => ({ id: h.id, text: h.textContent })))
    if (heads[0]) setActive(heads[0].id)
    const hash = decodeURIComponent(window.location.hash.slice(1))
    if (hash && document.getElementById(hash)) setTimeout(() => document.getElementById(hash)?.scrollIntoView(), 60)
    if (typeof IntersectionObserver === 'undefined') return undefined
    const io = new IntersectionObserver(
      (entries) => {
        const seen = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
        if (seen[0]) setActive(seen[0].target.id)
      },
      { rootMargin: '-96px 0px -62% 0px' },
    )
    heads.forEach((h) => io.observe(h))
    return () => io.disconnect()
  }, [watch, headings])
  return (
    <div className={`site-wrap doc-layout ${rail ? 'with-rail' : ''} ${toc.length > 1 ? '' : 'no-toc'}`}>
      <aside className="doc-toc">
        {toc.length > 1 && (
          <nav aria-label={label}>
            <h4>{label}</h4>
            {toc.map((t) => (
              <a
                key={t.id}
                href={`#${t.id}`}
                className={active === t.id ? 'on' : ''}
                aria-current={active === t.id ? 'location' : undefined}
                onClick={(e) => {
                  e.preventDefault()
                  setActive(t.id)
                  jumpTo(t.id)
                }}
              >
                {t.text}
              </a>
            ))}
          </nav>
        )}
      </aside>
      <article className="doc-body" ref={body}>
        {children}
      </article>
      {rail && <aside className="doc-rail">{rail}</aside>}
    </div>
  )
}

export function NotFoundPage() {
  useSeo({ title: 'Page not found', path: window.location.pathname, noindex: true })
  return (
    <section className="site-wrap site-pagetop notfound">
      <div className="eyebrow">Error 404</div>
      <h1>This page doesn&apos;t exist</h1>
      <p className="lead">The link may be out of date or mistyped. Try one of these pages instead.</p>
      <div className="row">
        <Link to="/" className="btn primary">
          Go to the home page
        </Link>
        <Link to="/docs" className="btn ghost">
          Read the documentation
        </Link>
        <Link to="/contact" className="btn ghost">
          <Mail size={16} /> Report a broken link
        </Link>
      </div>
    </section>
  )
}

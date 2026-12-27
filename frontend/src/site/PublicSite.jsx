import { ArrowLeft, ArrowRight, ChevronRight, Menu, Moon, Sun, X } from 'lucide-react'
import { Suspense, lazy, useEffect, useState } from 'react'
import { Logo } from '../components/Logo'
import { BRAND } from '../lib/brand'
import { Link, goBack, navigate, usePath } from '../lib/router'
import { getTheme, onThemeChange, setThemeMode } from '../lib/theme'
import {
  AboutPage,
  BlogPage,
  BlogPostPage,
  ContactPage,
  DocsPage,
  FeaturesPage,
  HomePage,
  NotFoundPage,
  PricingPage,
  PrivacyPage,
  SolutionsPage,
  TermsPage,
} from './pages'
import './reading.css'
import { Landing } from './landing/Landing'

// the fairness checker is a tool, not a reading page: load its code only when someone opens it
const FairnessPage = lazy(() => import('./fairness/FairnessPage'))

export const NAV = [
  ['/features', 'Features'],
  ['/solutions', 'AI solutions'],
  ['/pricing', 'Pricing'],
  ['/projects', 'Projects'],
  ['/fairness', 'Fairness checker'],
  ['/blog', 'Blog'],
  ['/docs', 'Docs'],
  ['/about', 'About'],
  ['/contact', 'Contact'],
]

/** The reading order behind the Previous / Next links at the foot of every page. */
export const PAGE_ORDER = [
  ['/', 'Home', 'What the workspace does and who it is for'],
  ['/features', 'Features', 'Every capability, from agents to approvals'],
  ['/solutions', 'AI solutions', 'Ready-made setups for your industry'],
  ['/pricing', 'Pricing', 'Free to host yourself, with optional support'],
  ['/projects', 'Projects', 'Real projects built with these tools'],
  ['/fairness', 'AI Fairness Checker', 'Test a model or dataset for bias, free'],
  ['/blog', 'Blog', 'Step-by-step guides and product news'],
  ['/docs', 'Docs', 'Install, connect a model and learn each part'],
  ['/about', 'About', 'Why we build it and how we work'],
  ['/contact', 'Contact', 'Questions, demos and support'],
  ['/privacy', 'Privacy policy', 'What we collect and how we protect it'],
  ['/terms', 'Terms and conditions', 'The rules for using the service'],
]

const ROUTES = {
  '/': HomePage,
  '/features': FeaturesPage,
  '/solutions': SolutionsPage,
  '/pricing': PricingPage,
  '/about': AboutPage,
  '/blog': BlogPage,
  '/docs': DocsPage,
  '/contact': ContactPage,
  '/privacy': PrivacyPage,
  '/terms': TermsPage,
  '/fairness': FairnessPage,
}

/** Public website: header, page, footer. Signed-in visitors get an "Open app" button instead of "Sign in". */
export function PublicSite({ user }) {
  const path = usePath()
  const [menu, setMenu] = useState(false)
  const [theme, setTheme] = useState(getTheme())
  useEffect(() => onThemeChange(setTheme), [])
  useEffect(() => setMenu(false), [path])
  const post = path.match(/^\/blog\/([a-z0-9-]+)$/)
  const Page = post ? null : ROUTES[path] || NotFoundPage
  // the homepage has its own navigation, footer and dark design
  if (path === '/') return <Landing user={user} />

  return (
    <div className="site">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="site-header">
        <div className="site-wrap site-header-row">
          <Link to="/" className="site-brand" aria-label={`${BRAND.name} home`}>
            <Logo size={36} />
          </Link>
          <nav className={`site-nav ${menu ? 'open' : ''}`} aria-label="Main">
            {NAV.map(([to, label]) => (
              <Link key={to} to={to} className={path === to || path.startsWith(`${to}/`) ? 'on' : ''}>
                {label}
              </Link>
            ))}
          </nav>
          <div className="site-actions">
            <button
              className="icon-btn"
              aria-label={theme.resolved === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              onClick={() => setThemeMode(theme.resolved === 'dark' ? 'light' : 'dark')}
            >
              {theme.resolved === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            {user ? (
              <button className="btn primary sm" onClick={() => navigate('/app')}>
                Open app <ArrowRight size={15} />
              </button>
            ) : (
              <>
                <Link to="/login" className="btn ghost sm hide-sm">
                  Sign in
                </Link>
                <Link to="/register" className="btn primary sm">
                  Get started
                </Link>
              </>
            )}
            <button
              className="icon-btn site-menu-btn"
              aria-label={menu ? 'Close menu' : 'Open menu'}
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              {menu ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>
      </header>
      <main id="main" className="site-main">
        <Suspense
          fallback={
            <div className="site-wrap muted" style={{ padding: '48px 0' }}>
              Loading…
            </div>
          }
        >
          {post ? <BlogPostPage slug={post[1]} /> : <Page user={user} />}
        </Suspense>
        {!post && <SitePager path={path} />}
      </main>
      <footer className="site-footer">
        <div className="site-wrap site-footer-grid">
          <div>
            <Logo size={34} />
            <p className="muted small">{BRAND.description}</p>
          </div>
          <div>
            <h4>Product</h4>
            <Link to="/features">Features</Link>
            <Link to="/solutions">AI solutions</Link>
            <Link to="/pricing">Pricing</Link>
            <Link to="/docs">Documentation</Link>
            <Link to="/fairness">AI Fairness Checker</Link>
          </div>
          <div>
            <h4>Company</h4>
            <Link to="/about">About</Link>
            <Link to="/projects">Projects</Link>
            <Link to="/blog">Blog</Link>
            <Link to="/contact">Contact</Link>
          </div>
          <div>
            <h4>Legal</h4>
            <Link to="/privacy">Privacy policy</Link>
            <Link to="/terms">Terms and conditions</Link>
          </div>
        </div>
        <div className="site-wrap site-copy muted small">
          © {new Date().getFullYear()} {BRAND.name}. {BRAND.fullTagline}.
        </div>
      </footer>
    </div>
  )
}

/** Back button plus the visible breadcrumb trail (its JSON-LD is added by each page's useSeo call). Back returns to
 * the page you came from, or to the parent page when this one was opened directly. */
export function Breadcrumbs({ items }) {
  const parent = items.length > 1 ? items[items.length - 2] : { path: '/', name: 'Home' }
  return (
    <div className="crumb-row">
      <button type="button" className="crumb-back" onClick={() => goBack(parent.path)} aria-label="Go back">
        <ArrowLeft size={15} aria-hidden="true" /> Back
      </button>
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <ol>
          {items.map((it, i) => (
            <li key={it.path}>
              {i < items.length - 1 ? <Link to={it.path}>{it.name}</Link> : <span aria-current="page">{it.name}</span>}
              {i < items.length - 1 && <ChevronRight size={13} aria-hidden="true" />}
            </li>
          ))}
        </ol>
      </nav>
    </div>
  )
}

/** Previous / Next page links at the foot of every public page, in the PAGE_ORDER reading order. */
export function SitePager({ path }) {
  const i = PAGE_ORDER.findIndex(([to]) => to === path)
  if (i < 0) return null
  const prev = PAGE_ORDER[i - 1]
  const next = PAGE_ORDER[i + 1]
  return (
    <nav className="site-wrap site-pager" aria-label="Previous and next page">
      {prev ? (
        <Link to={prev[0]} className="site-pager-link">
          <small>
            <ArrowLeft size={13} aria-hidden="true" /> Previous page
          </small>
          <b>{prev[1]}</b>
          <span>{prev[2]}</span>
        </Link>
      ) : (
        <span />
      )}
      {next && (
        <Link to={next[0]} className="site-pager-link next">
          <small>
            Next page <ArrowRight size={13} aria-hidden="true" />
          </small>
          <b>{next[1]}</b>
          <span>{next[2]}</span>
        </Link>
      )}
    </nav>
  )
}

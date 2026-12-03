import { ArrowRight, ChevronRight, Menu, Moon, Sun, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Logo } from '../components/Logo'
import { BRAND } from '../lib/brand'
import { Link, navigate, usePath } from '../lib/router'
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

export const NAV = [
  ['/features', 'Features'],
  ['/solutions', 'AI solutions'],
  ['/pricing', 'Pricing'],
  ['/projects', 'Projects'],
  ['/blog', 'Blog'],
  ['/docs', 'Docs'],
  ['/about', 'About'],
  ['/contact', 'Contact'],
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
        {post ? <BlogPostPage slug={post[1]} /> : <Page user={user} />}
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

/** Visible breadcrumb trail (its JSON-LD is added by each page's useSeo call). */
export function Breadcrumbs({ items }) {
  return (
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
  )
}

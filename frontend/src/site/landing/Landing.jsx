// The public homepage of Autopilot AI: its own navigation and footer, a hero with the live AI console, and the
// sections from Sections.jsx. Interactive parts run in the browser; anything that would need an account or a PC
// is labelled as a demo and offers the real app instead.
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  CircleDot,
  FileText,
  FolderOpen,
  Loader2,
  Mail,
  Menu,
  Rocket,
  ShieldCheck,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { LogoMark } from '../../components/Logo'
import { Link } from '../../lib/router'
import { useSeo } from '../../lib/seo'
import { useFacts } from '../pages'
import { CommandDemo } from './CommandDemo'
import { HERO_COMMAND, ORB } from './landingData'
import {
  DashboardPreview,
  Faq,
  Features,
  Founder,
  HowItWorks,
  Integrations,
  Pricing,
  Section,
  Security,
  Showcase,
  Testimonials,
} from './Sections'
import './landing.css'

const scrollToId = (id) => {
  const el = document.getElementById(id)
  if (!el) return
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
}

const MENU = [
  ['top', 'Home'],
  ['features', 'Features'],
  [
    'solutions',
    'Solutions',
    [
      ['#showcase', 'Automation ideas', 'Ready-made workflows to try'],
      ['/solutions', 'AI solutions', 'Setups for your industry'],
      ['/projects', 'Projects', 'Real things built with it'],
    ],
  ],
  ['integrations', 'Integrations'],
  ['how', 'How it works'],
  ['pricing', 'Pricing'],
  [
    'about',
    'About',
    [
      ['#founder', 'Who builds it', 'The engineer behind Autopilot'],
      ['/about', 'About the project', 'Why it exists and how it works'],
      ['/docs', 'Documentation', 'Install and learn each part'],
      ['/contact', 'Contact', 'Questions and demos'],
    ],
  ],
]

function NavLink({ to, children, className, onDone }) {
  if (to.startsWith('#'))
    return (
      <button
        type="button"
        className={className}
        onClick={() => {
          onDone?.()
          scrollToId(to.slice(1))
        }}
      >
        {children}
      </button>
    )
  return (
    <Link to={to} className={className} onClick={onDone}>
      {children}
    </Link>
  )
}

function Navbar({ user }) {
  const [solid, setSolid] = useState(false)
  const [open, setOpen] = useState(false)
  const [drop, setDrop] = useState(null)
  useEffect(() => {
    const on = () => setSolid(window.scrollY > 12)
    on()
    window.addEventListener('scroll', on, { passive: true })
    return () => window.removeEventListener('scroll', on)
  }, [])
  useEffect(() => {
    if (!drop) return undefined
    const close = (e) => !e.target.closest?.('.lp-drop-wrap') && setDrop(null)
    const esc = (e) => e.key === 'Escape' && setDrop(null)
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [drop])
  const done = () => {
    setOpen(false)
    setDrop(null)
  }
  const launch = user ? '/app' : '/login'
  return (
    <header className={`lp-nav${solid || open ? ' solid' : ''}`}>
      <div className="lp-wrap lp-nav-row">
        <button
          type="button"
          className="lp-brand"
          onClick={() => scrollToId('top')}
          aria-label="Autopilot AI, back to top"
        >
          <span className="lp-brand-mark">
            <LogoMark size={34} title="" />
          </span>
          <span>
            Autopilot <em>AI</em>
          </span>
        </button>
        <nav className={`lp-menu${open ? ' open' : ''}`} aria-label="Main">
          {MENU.map(([id, label, items]) =>
            items ? (
              <div key={id} className={`lp-drop-wrap${drop === id ? ' open' : ''}`}>
                <button
                  type="button"
                  className="lp-menu-link"
                  aria-expanded={drop === id}
                  aria-controls={`lp-drop-${id}`}
                  onClick={() => setDrop(drop === id ? null : id)}
                >
                  {label} <ChevronDown size={14} aria-hidden="true" />
                </button>
                <div id={`lp-drop-${id}`} className="lp-drop" hidden={drop !== id}>
                  {items.map(([to, name, hint]) => (
                    <NavLink key={to} to={to} className="lp-drop-item" onDone={done}>
                      <b>{name}</b>
                      <small>{hint}</small>
                    </NavLink>
                  ))}
                </div>
              </div>
            ) : (
              <NavLink key={id} to={`#${id}`} className="lp-menu-link" onDone={done}>
                {label}
              </NavLink>
            ),
          )}
          <div className="lp-menu-cta">
            {!user && (
              <>
                <Link to="/login" className="lp-btn ghost sm" onClick={done}>
                  Sign in
                </Link>
                <Link to="/register" className="lp-btn ghost sm" onClick={done}>
                  Get started
                </Link>
              </>
            )}
            <Link to={launch} className="lp-btn primary sm" onClick={done}>
              <Rocket size={15} aria-hidden="true" /> Launch Autopilot
            </Link>
          </div>
        </nav>
        <div className="lp-nav-cta">
          {!user && (
            <>
              <Link to="/login" className="lp-text-link">
                Sign in
              </Link>
              <Link to="/register" className="lp-btn ghost sm">
                Get started
              </Link>
            </>
          )}
          <Link to={launch} className="lp-btn primary sm">
            <Rocket size={15} aria-hidden="true" /> Launch Autopilot
          </Link>
        </div>
        <button
          type="button"
          className="lp-icon-btn lp-burger"
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? <X size={20} /> : <Menu size={20} />}
        </button>
      </div>
    </header>
  )
}

// The hero's console plays the example command on a loop: four tasks run one after another, then start again.
const HERO_TASKS = [
  [FolderOpen, 'Organize my files', '#38bdf8'],
  [CircleDot, "Prepare today's schedule", '#a78bfa'],
  [Mail, 'Summarize my emails', '#f472b6'],
  [FileText, 'Create a task report', '#34d399'],
]

function HeroConsole() {
  const [tick, setTick] = useState(0) // 0..4 tasks done, then a short pause
  useEffect(() => {
    const id = setInterval(() => setTick((t) => (t + 1) % 6), 1500)
    return () => clearInterval(id)
  }, [])
  const doneCount = Math.min(tick, 4)
  return (
    <div className="lp-hero-visual" aria-hidden="true">
      <div className="lp-orb-wrap">
        <div className="lp-orbit">
          {['Gmail', 'Gemini', 'GitHub', 'WhatsApp', 'Claude', 'OpenAI'].map((n, i) => (
            <span key={n} style={{ '--a': `${i * 60}deg` }}>
              {n}
            </span>
          ))}
        </div>
        <img className="lp-orb" src={ORB.src} srcSet={ORB.srcSet} sizes="(max-width: 860px) 60vw, 340px" alt="" />
      </div>
      <div className="lp-glass lp-hero-panel">
        <div className="lp-hero-panel-top">
          <span className="lp-live">
            <i /> Demo · running
          </span>
          <span className="lp-wave" aria-hidden="true">
            {Array.from({ length: 9 }, (_, i) => (
              <i key={i} />
            ))}
          </span>
        </div>
        <p className="lp-hero-cmd">“{HERO_COMMAND}”</p>
        <ul className="lp-hero-tasks">
          {HERO_TASKS.map(([Icon, label, color], i) => {
            const state = i < doneCount ? 'done' : i === doneCount && tick < 4 ? 'run' : 'wait'
            return (
              <li key={label} className={state} style={{ '--c': color }}>
                <span className="lp-task-ico">
                  <Icon size={14} />
                </span>
                <span>{label}</span>
                {state === 'done' ? (
                  <CheckCircle2 size={15} className="lp-ok" />
                ) : state === 'run' ? (
                  <Loader2 size={15} className="lp-spin" />
                ) : (
                  <span className="lp-dot" />
                )}
              </li>
            )
          })}
        </ul>
        <div className="lp-progress">
          <i style={{ width: `${(doneCount / 4) * 100}%` }} />
        </div>
      </div>
    </div>
  )
}

function Hero({ user }) {
  const facts = useFacts() // live counts from this server; the row stays hidden if it can't be reached
  return (
    <section id="top" className="lp-hero">
      <div className="lp-wrap lp-hero-grid">
        <div className="lp-hero-copy">
          <span className="lp-eyebrow">
            <span className="lp-pulse" /> Intelligent automation platform
          </span>
          <h1>
            Your digital world.
            <br />
            <span className="lp-grad">On Autopilot.</span>
          </h1>
          <p className="lp-lead">
            Meet your intelligent AI companion that thinks, plans, executes and automates your everyday digital work.
            One command. Multiple actions. Infinite possibilities.
          </p>
          <div className="lp-row">
            <Link to={user ? '/app' : '/login'} className="lp-btn primary lg">
              <Rocket size={18} aria-hidden="true" /> Launch Autopilot
            </Link>
            <button type="button" className="lp-btn ghost lg" onClick={() => scrollToId('features')}>
              Explore features <ArrowRight size={18} aria-hidden="true" />
            </button>
          </div>
          <p className="lp-trust">
            <ShieldCheck size={16} aria-hidden="true" /> Your AI-powered workspace for smarter productivity. Risky
            actions always wait for your approval.
          </p>
          {facts && (
            <dl className="lp-stats" aria-label="Live from this server">
              <div>
                <dt>Specialist agents</dt>
                <dd>{facts.agents}</dd>
              </div>
              <div>
                <dt>Permission-checked tools</dt>
                <dd>{facts.tools}</dd>
              </div>
              <div>
                <dt>Languages</dt>
                <dd>{(facts.languages || []).length || '—'}</dd>
              </div>
            </dl>
          )}
        </div>
        <HeroConsole />
      </div>
    </section>
  )
}

function FinalCta({ user }) {
  return (
    <section className="lp-final" aria-labelledby="lp-final-title">
      <div className="lp-particles" aria-hidden="true">
        {Array.from({ length: 18 }, (_, i) => (
          <i key={i} style={{ '--x': `${(i * 37) % 100}%`, '--d': `${(i % 6) * 1.1}s`, '--s': `${6 + (i % 5)}s` }} />
        ))}
      </div>
      <div className="lp-wrap lp-final-in">
        <h2 id="lp-final-title">Stop managing everything manually.</h2>
        <p>Let intelligent automation handle repetitive work while you focus on what matters.</p>
        <div className="lp-row center">
          <Link to={user ? '/app' : '/register'} className="lp-btn primary lg">
            <Rocket size={18} aria-hidden="true" /> {user ? 'Open Autopilot' : 'Get started'}
          </Link>
          <button type="button" className="lp-btn ghost lg" onClick={() => scrollToId('console')}>
            Explore Autopilot <ArrowRight size={18} aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  )
}

const FOOT = [
  [
    'Product',
    [
      ['/features', 'Features'],
      ['#integrations', 'Integrations'],
      ['#pricing', 'Pricing'],
      ['/projects', 'Projects'],
    ],
  ],
  [
    'Resources',
    [
      ['/docs', 'Documentation'],
      ['/blog', 'Blog'],
      ['/solutions', 'AI solutions'],
    ],
  ],
  [
    'Company',
    [
      ['/about', 'About'],
      ['/contact', 'Contact'],
      ['/privacy', 'Privacy policy'],
      ['/terms', 'Terms of service'],
    ],
  ],
]

function Footer() {
  return (
    <footer className="lp-footer">
      <div className="lp-wrap lp-foot-grid">
        <div className="lp-foot-brand">
          <span className="lp-brand">
            <span className="lp-brand-mark">
              <LogoMark size={30} title="" />
            </span>
            <span>
              Autopilot <em>AI</em>
            </span>
          </span>
          <p>Intelligence that works with you. Automation that works for you.</p>
        </div>
        {FOOT.map(([group, links]) => (
          <nav key={group} aria-label={group}>
            <h3>{group}</h3>
            {links.map(([to, label]) => (
              <NavLink key={to} to={to} className="lp-foot-link">
                {label}
              </NavLink>
            ))}
          </nav>
        ))}
      </div>
      <div className="lp-wrap lp-foot-bottom">
        <small>© {new Date().getFullYear()} Autopilot AI. All rights reserved.</small>
        <small>Demo content on this page is labelled as such.</small>
      </div>
    </footer>
  )
}

export function Landing({ user }) {
  const consoleRef = useRef(null)
  useSeo({
    title: '',
    description:
      'Autopilot AI is an intelligent automation platform: one command becomes a plan, specialist AI agents run it with your apps, and risky actions wait for your approval.',
    path: '/',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: 'Autopilot AI',
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web, Windows',
      description: 'Intelligent AI automation platform that plans, executes and automates everyday digital work.',
    },
  })
  const tryCommand = (text) => {
    scrollToId('console')
    setTimeout(() => consoleRef.current?.run(text), 350)
  }
  return (
    <div className="lp">
      <a className="lp-skip" href="#console">
        Skip to the live console
      </a>
      <Navbar user={user} />
      <main id="main">
        <Hero user={user} />
        <Section
          id="console"
          eyebrow="Live AI command"
          title="One command. Watch it become a plan."
          sub="Type or speak a request. Autopilot shows the steps and which agent takes each one."
          className="lp-console-section"
        >
          <CommandDemo ref={consoleRef} user={user} />
        </Section>
        <Features />
        <HowItWorks />
        <Integrations />
        <DashboardPreview />
        <Showcase onTry={tryCommand} />
        <Security />
        <Testimonials />
        <Pricing />
        <Founder />
        <Faq />
        <FinalCta user={user} />
      </main>
      <Footer />
    </div>
  )
}

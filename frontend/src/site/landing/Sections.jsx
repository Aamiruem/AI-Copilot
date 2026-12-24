// The homepage sections below the hero. Each is a small component that reads its words from landingData.js.
import { ArrowRight, Check, ChevronLeft, ChevronRight, Clock3, Play, Quote, Zap } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from '../../lib/router'
import {
  DASH_NAV,
  FAQ,
  FEATURES,
  FOUNDER,
  INTEGRATIONS,
  PLANS,
  SECURITY,
  SHOWCASE,
  STATUS_LABEL,
  STEPS,
  TESTIMONIALS,
} from './landingData'

/** Fades a block in the first time it scrolls into view (once; respects reduced motion through CSS). */
export function useReveal() {
  const ref = useRef(null)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || shown) return undefined
    if (typeof IntersectionObserver === 'undefined') {
      setShown(true)
      return undefined
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown(true)
          io.disconnect()
        }
      },
      { rootMargin: '0px 0px -8% 0px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [shown])
  return [ref, shown ? ' lp-in' : '']
}

export function Section({ id, eyebrow, title, sub, children, className = '' }) {
  const [ref, cls] = useReveal()
  return (
    <section id={id} ref={ref} className={`lp-section lp-reveal${cls} ${className}`} aria-labelledby={`${id}-title`}>
      <div className="lp-wrap">
        <header className="lp-head">
          {eyebrow && <span className="lp-eyebrow">{eyebrow}</span>}
          <h2 id={`${id}-title`}>{title}</h2>
          {sub && <p>{sub}</p>}
        </header>
        {children}
      </div>
    </section>
  )
}

export function Features() {
  return (
    <Section
      id="features"
      eyebrow="Features"
      title="Everything you need. One intelligent system."
      sub="Eight capabilities that work together, so one request can cover a whole job."
    >
      <div className="lp-features">
        {FEATURES.map(({ icon: Icon, title, color, points }) => (
          <article key={title} className="lp-card lp-feature" style={{ '--c': color }}>
            <span className="lp-feature-ico" aria-hidden="true">
              <Icon size={22} />
            </span>
            <h3>{title}</h3>
            <ul>
              {points.map((p) => (
                <li key={p}>
                  <Check size={14} aria-hidden="true" /> {p}
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </Section>
  )
}

export function HowItWorks() {
  return (
    <Section id="how" eyebrow="How it works" title="From one sentence to a finished job" sub="Four steps, every time.">
      <ol className="lp-timeline">
        {STEPS.map(([n, title, text, Icon]) => (
          <li key={n}>
            <span className="lp-step-ico" aria-hidden="true">
              <Icon size={22} />
            </span>
            <b className="lp-step-n">{n}</b>
            <h3>{title}</h3>
            <p>{text}</p>
          </li>
        ))}
      </ol>
    </Section>
  )
}

export function Integrations() {
  return (
    <Section
      id="integrations"
      eyebrow="Integrations"
      title="Works with the apps you already use"
      sub="Built in means it works once you add your own key or account. Nothing shows as connected until you connect it."
    >
      <div className="lp-legend" aria-label="Legend">
        {Object.entries(STATUS_LABEL).map(([k, v]) => (
          <span key={k} className={`lp-tag ${k}`}>
            {v}
          </span>
        ))}
      </div>
      <div className="lp-integrations">
        {INTEGRATIONS.map(([group, apps]) => (
          <div key={group} className="lp-card lp-int-group">
            <h3>{group}</h3>
            <ul>
              {apps.map(([name, color, status], i) => (
                <li key={name} className={status} style={{ '--c': color, '--d': `${i * 0.6}s` }}>
                  <span className="lp-app" aria-hidden="true">
                    {name
                      .split(' ')
                      .map((w) => w[0])
                      .join('')
                      .slice(0, 2)}
                  </span>
                  <span className="lp-app-name">{name}</span>
                  <span className={`lp-tag ${status}`}>{STATUS_LABEL[status]}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Section>
  )
}

const BARS = [42, 58, 51, 72, 66, 84, 78]
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const DEMO_ACTIVITY = [
  ['Daily briefing sent', '8:00'],
  ['12 files organized', '9:14'],
  ['Report drafted for approval', '11:02'],
  ['Inbox summary ready', '13:30'],
]

export function DashboardPreview() {
  const [tab, setTab] = useState('Overview')
  return (
    <Section
      id="dashboard"
      eyebrow="Dashboard"
      title="See every task, workflow and result in one place"
      sub="A preview of the workspace. The numbers below are demonstration data."
    >
      <div className="lp-dash" role="img" aria-label="Preview of the Autopilot dashboard with demonstration data">
        <aside className="lp-dash-side">
          {DASH_NAV.map((n) => (
            <button key={n} type="button" className={tab === n ? 'on' : ''} onClick={() => setTab(n)}>
              {n}
            </button>
          ))}
        </aside>
        <div className="lp-dash-main">
          <div className="lp-dash-top">
            <b>{tab}</b>
            <span className="lp-tag demo">Demo data</span>
          </div>
          <div className="lp-kpis">
            {[
              ['Total tasks', '248'],
              ['Completed', '231'],
              ['Active automations', '12'],
              ['Time saved', '18.5 h'],
            ].map(([k, v]) => (
              <div key={k} className="lp-kpi">
                <small>{k}</small>
                <b>{v}</b>
              </div>
            ))}
          </div>
          <div className="lp-dash-grid">
            <div className="lp-panel">
              <small>Tasks completed this week</small>
              <svg viewBox="0 0 280 120" className="lp-bars" aria-hidden="true">
                {BARS.map((v, i) => (
                  <g key={i}>
                    <rect x={10 + i * 38} y={100 - v} width="22" height={v} rx="5" style={{ '--i': i }} />
                    <text x={21 + i * 38} y="116">
                      {DAYS[i]}
                    </text>
                  </g>
                ))}
              </svg>
            </div>
            <div className="lp-panel">
              <small>Recent activity</small>
              <ul className="lp-activity">
                {DEMO_ACTIVITY.map(([t, at]) => (
                  <li key={t}>
                    <i aria-hidden="true" />
                    <span>{t}</span>
                    <time>{at}</time>
                  </li>
                ))}
              </ul>
            </div>
            <div className="lp-panel">
              <small>Workflow status</small>
              {[
                ['Morning briefing', 100],
                ['Inbox triage', 72],
                ['Weekly report', 38],
              ].map(([n, p]) => (
                <div key={n} className="lp-meter">
                  <span>{n}</span>
                  <em>{p}%</em>
                  <i style={{ '--p': `${p}%` }} />
                </div>
              ))}
            </div>
            <div className="lp-panel">
              <small>Scheduled next</small>
              <ul className="lp-activity">
                {[
                  ['Inbox summary', 'in 25 min'],
                  ['Backup check', '6:00 PM'],
                  ['Weekly report', 'Fri'],
                ].map(([t, at]) => (
                  <li key={t}>
                    <Clock3 size={14} aria-hidden="true" />
                    <span>{t}</span>
                    <time>{at}</time>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </Section>
  )
}

export function Showcase({ onTry }) {
  return (
    <Section
      id="showcase"
      eyebrow="Automations"
      title="Imagine it. Command it. Automate it."
      sub="Ready-made ideas. Try any of them in the live console above."
    >
      <div className="lp-showcase">
        {SHOWCASE.map(({ icon: Icon, title, text, trigger, steps, output, command }) => (
          <article key={title} className="lp-card lp-auto">
            <span className="lp-auto-ico" aria-hidden="true">
              <Icon size={20} />
            </span>
            <h3>{title}</h3>
            <p>{text}</p>
            <dl>
              <dt>
                <Zap size={13} aria-hidden="true" /> Trigger
              </dt>
              <dd>{trigger}</dd>
              <dt>Steps</dt>
              <dd>
                <ol>
                  {steps.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
              </dd>
              <dt>Output</dt>
              <dd>{output}</dd>
            </dl>
            <button type="button" className="lp-btn ghost sm" onClick={() => onTry(command)}>
              <Play size={14} aria-hidden="true" /> Try demo
            </button>
          </article>
        ))}
      </div>
    </Section>
  )
}

export function Security() {
  return (
    <Section
      id="security"
      eyebrow="Security and privacy"
      title="Powerful, and always under your control"
      sub="What is built in today. We don’t claim certifications we don’t have."
    >
      <div className="lp-security">
        {SECURITY.map(([Icon, title, text]) => (
          <div key={title} className="lp-sec">
            <span aria-hidden="true">
              <Icon size={19} />
            </span>
            <div>
              <h3>{title}</h3>
              <p>{text}</p>
            </div>
          </div>
        ))}
      </div>
    </Section>
  )
}

export function Testimonials() {
  const [i, setI] = useState(0)
  const [paused, setPaused] = useState(false)
  const n = TESTIMONIALS.length
  useEffect(() => {
    if (paused) return undefined
    const id = setInterval(() => setI((x) => (x + 1) % n), 6000)
    return () => clearInterval(id)
  }, [paused, n])
  const t = TESTIMONIALS[i]
  return (
    <Section id="voices" eyebrow="What people say" title="Built for people who have better things to do">
      <div
        className="lp-quote-wrap"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onFocus={() => setPaused(true)}
        onBlur={() => setPaused(false)}
      >
        <button type="button" className="lp-icon-btn" onClick={() => setI((i - 1 + n) % n)} aria-label="Previous">
          <ChevronLeft size={18} />
        </button>
        <figure className="lp-card lp-quote" aria-live="polite">
          <Quote size={26} aria-hidden="true" />
          <blockquote>{t.quote}</blockquote>
          <figcaption>
            <b>{t.name}</b> · {t.role}, {t.company}
          </figcaption>
          <span className="lp-tag demo">Placeholder until real customer feedback</span>
        </figure>
        <button type="button" className="lp-icon-btn" onClick={() => setI((i + 1) % n)} aria-label="Next">
          <ChevronRight size={18} />
        </button>
      </div>
      <div className="lp-dots" role="tablist" aria-label="Testimonials">
        {TESTIMONIALS.map((_, k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={k === i}
            aria-label={`Testimonial ${k + 1}`}
            className={k === i ? 'on' : ''}
            onClick={() => setI(k)}
          />
        ))}
      </div>
    </Section>
  )
}

export function Pricing() {
  return (
    <Section
      id="pricing"
      eyebrow="Pricing"
      title="Start free. Grow when you need to."
      sub="Self-hosting is free today. Paid plans are not on sale yet, so their prices are placeholders."
    >
      <div className="lp-plans">
        {PLANS.map((p) => (
          <article key={p.id} className={`lp-card lp-plan${p.featured ? ' featured' : ''}`}>
            {p.featured && <span className="lp-plan-badge">Most popular</span>}
            <h3>{p.name}</h3>
            <b className="lp-price">{p.price}</b>
            <small>{p.note}</small>
            <ul>
              {p.points.map((x) => (
                <li key={x}>
                  <Check size={15} aria-hidden="true" /> {x}
                </li>
              ))}
            </ul>
            <Link to={p.cta[1]} className={`lp-btn ${p.featured ? 'primary' : 'ghost'}`}>
              {p.cta[0]} <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </article>
        ))}
      </div>
    </Section>
  )
}

export function Faq() {
  return (
    <Section id="faq" eyebrow="FAQ" title="Questions, answered">
      <div className="lp-faq">
        {FAQ.map(([q, a]) => (
          <details key={q} className="lp-card">
            <summary>
              {q}
              <ChevronRight size={17} aria-hidden="true" />
            </summary>
            <div className="lp-faq-a">
              <p>{a}</p>
            </div>
          </details>
        ))}
      </div>
    </Section>
  )
}

export function Founder() {
  return (
    <Section id="founder" eyebrow="Who builds it" title="Made by an engineer who wanted an AI autopilot for real work">
      <div className="lp-founder">
        <figure className="lp-founder-img">
          <img
            src={FOUNDER.src}
            srcSet={FOUNDER.srcSet}
            sizes="(max-width: 860px) 92vw, 460px"
            width={FOUNDER.width}
            height={FOUNDER.height}
            alt={FOUNDER.alt}
            loading="lazy"
            decoding="async"
          />
        </figure>
        <div className="lp-founder-text">
          <h3>Aamir Hussain Azad</h3>
          <p className="lp-founder-role">AI/ML Engineer · Full-Stack Developer · Aivoryx Technologies</p>
          <blockquote>“With AI, innovation and hard work, we build a better future.”</blockquote>
          <p>
            Autopilot started as one person’s wish to hand repetitive digital work to an assistant that plans, acts and
            asks first. It is built with Python, FastAPI and React, and grows one real feature at a time.
          </p>
          <div className="lp-row">
            <Link to="/about" className="lp-btn ghost sm">
              About the project <ArrowRight size={14} aria-hidden="true" />
            </Link>
            <Link to="/projects" className="lp-btn ghost sm">
              See projects <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </Section>
  )
}

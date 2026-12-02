import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Bot,
  BrainCircuit,
  Briefcase,
  Building2,
  CheckCircle2,
  Code2,
  FileSearch,
  FlaskConical,
  GraduationCap,
  Headset,
  HeartPulse,
  Languages,
  Loader2,
  Lock,
  Mail,
  Search,
  Send,
  Server,
  ShieldCheck,
  Sparkles,
  Wallet,
  Workflow,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { Markdown } from '../components/Markdown'
import { ResponsiveImage } from '../components/Media'
import { api } from '../lib/api'
import { BRAND } from '../lib/brand'
import { IMAGES } from '../lib/images'
import { HUES } from '../lib/pages'
import { Link } from '../lib/router'
import { breadcrumbLd, useSeo } from '../lib/seo'
import { Breadcrumbs } from './PublicSite'

function useFacts() {
  const [facts, setFacts] = useState(null)
  useEffect(() => {
    api('/api/site/facts', { auth: false })
      .then(setFacts)
      .catch(() => setFacts(null))
  }, [])
  return facts
}

function PageTop({ eyebrow, title, sub, crumbs }) {
  return (
    <section className="site-wrap site-pagetop">
      {crumbs && <Breadcrumbs items={crumbs} />}
      <div className="eyebrow">{eyebrow}</div>
      <h1>{title}</h1>
      {sub && <p className="lead">{sub}</p>}
    </section>
  )
}

function Tile({ icon: Icon, hue, title, children }) {
  return (
    <article className="site-tile" style={{ '--hue': hue }}>
      <span className="highlight-icon" aria-hidden="true">
        <Icon size={22} />
      </span>
      <h3>{title}</h3>
      <p>{children}</p>
    </article>
  )
}

const crumbs = (name, path) => [
  { name: 'Home', path: '/' },
  { name, path },
]

// ----------------------------------------------------------------------------- home
export function HomePage({ user }) {
  const facts = useFacts()
  useSeo({
    title: '',
    description: BRAND.description,
    path: '/',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: BRAND.name,
      description: BRAND.description,
    },
  })
  return (
    <>
      <section className="site-wrap site-hero">
        <div>
          <div className="eyebrow">
            <span className="pulse" /> {BRAND.fullTagline}
          </div>
          <h1>
            Describe a problem. <em>Your AI team</em> solves it.
          </h1>
          <p className="lead">
            {BRAND.name} understands what you need, asks only what it must, splits the work between{' '}
            {facts?.agents ?? 'specialist'} agents, checks the result and asks before anything risky — in English or
            Hindi.
          </p>
          <div className="row">
            <Link to={user ? '/app' : '/register'} className="btn primary lg">
              <Sparkles size={18} /> {user ? 'Open the app' : 'Start free'}
            </Link>
            <Link to="/features" className="btn ghost lg">
              See how it works <ArrowRight size={18} />
            </Link>
          </div>
          <ul className="site-checks">
            <li>
              <CheckCircle2 size={16} /> Human approval for risky actions
            </li>
            <li>
              <CheckCircle2 size={16} /> Answers cite your own documents
            </li>
            <li>
              <CheckCircle2 size={16} /> Two-step verification and audit log
            </li>
          </ul>
        </div>
        <figure className="site-hero-img">
          <ResponsiveImage image={IMAGES.commandHub} eager sizes="(max-width: 1000px) 100vw, 50vw" />
        </figure>
      </section>

      <section className="site-wrap site-stats" aria-label="At a glance">
        <div>
          <b>{facts?.agents ?? '—'}</b>
          <span>specialist agents</span>
        </div>
        <div>
          <b>{facts?.tools ?? '—'}</b>
          <span>permission-checked tools</span>
        </div>
        <div>
          <b>10</b>
          <span>visible problem-solving steps</span>
        </div>
        <div>
          <b>{facts?.languages?.length ?? 2}</b>
          <span>languages: English & Hindi</span>
        </div>
      </section>

      <section className="site-wrap site-section">
        <h2>One platform for the problems people actually have</h2>
        <div className="site-grid-3">
          <Tile icon={Briefcase} hue={HUES.blue} title="Careers">
            ATS-friendly resumes, interview practice and skill-gap plans — never inventing experience.
          </Tile>
          <Tile icon={Building2} hue={HUES.violet} title="Business">
            Business plans, market and competitor research, pricing and marketing with cited sources.
          </Tile>
          <Tile icon={Code2} hue={HUES.cyan} title="Developers">
            Builds, runs and tests code in a sandbox, with security scanning and approval before execution.
          </Tile>
          <Tile icon={HeartPulse} hue={HUES.rose} title="Health information">
            Explains reports in plain language and prepares questions for your doctor. Never diagnoses.
          </Tile>
          <Tile icon={Wallet} hue={HUES.emerald} title="Money basics">
            Budgets, EMIs and investing basics with the arithmetic shown. Never executes transactions.
          </Tile>
          <Tile icon={Headset} hue={HUES.orange} title="Customer support">
            Detects customer problems, calls with consent and resolves cases with evidence.
          </Tile>
        </div>
      </section>

      <section className="site-wrap site-split">
        <figure>
          <ResponsiveImage image={IMAGES.agentMetrics} sizes="(max-width: 1000px) 100vw, 45vw" />
        </figure>
        <div>
          <div className="eyebrow">How it works</div>
          <h2>Receive → understand → clarify → analyze → plan → delegate → execute → verify → deliver → improve</h2>
          <p className="muted">
            You see every step live. Independent specialists work in parallel, a quality-assurance agent checks
            multi-agent work, and anything risky — running code, deleting files, sending email, calling a customer —
            waits for your approval.
          </p>
          <Link to="/docs" className="btn ghost">
            Read the documentation <ArrowRight size={16} />
          </Link>
        </div>
      </section>

      <section className="site-wrap site-cta">
        <h2>Ready to solve something?</h2>
        <p className="muted">Create an account in a minute. Your conversations and documents stay private to you.</p>
        <Link to={user ? '/app' : '/register'} className="btn primary lg">
          {user ? 'Open the app' : 'Create your account'} <ArrowRight size={18} />
        </Link>
      </section>
    </>
  )
}

// ----------------------------------------------------------------------------- features
export function FeaturesPage() {
  useSeo({
    title: 'Features',
    description:
      'Multi-agent orchestration, cited knowledge search, automation workflows, voice, customer support, ML studio and enterprise-grade security.',
    path: '/features',
    jsonLd: breadcrumbLd(crumbs('Features', '/features')),
  })
  const groups = [
    [
      BrainCircuit,
      HUES.violet,
      'Ten-step problem solving',
      'Understands intent and urgency, asks clarifying questions, analyses root causes, plans and verifies.',
    ],
    [Bot, HUES.blue, 'Specialist agents', 'Each agent has one job, its own guardrails and only the tools it needs.'],
    [
      FileSearch,
      HUES.emerald,
      'Knowledge you can trust',
      'Upload PDFs, Word, Excel or CSV; answers cite the exact passage.',
    ],
    [
      Workflow,
      HUES.cyan,
      'Automation workflows',
      'Schedules, parallel steps, approval checkpoints and a report at the end.',
    ],
    [
      Headset,
      HUES.rose,
      'AI voice support',
      'Consent-checked phone calls in Indian English and Hindi with human handover.',
    ],
    [FlaskConical, HUES.amber, 'ML Studio', 'Train models on real data with honest test-set metrics and explanations.'],
    [Languages, HUES.orange, 'English & Hindi', 'Interface, answers, voice input and read-aloud in both languages.'],
    [
      ShieldCheck,
      HUES.indigo,
      'Security by default',
      'Argon2 passwords, two-step verification, Google sign-in, roles, audit log.',
    ],
    [BarChart3, HUES.sky, 'Real analytics', 'Usage, costs, agent performance and answer quality from your own data.'],
  ]
  return (
    <>
      <PageTop
        eyebrow="Features"
        title="Everything needed to go from problem to verified solution"
        sub="Built for people who need real answers and businesses that need accountable automation."
        crumbs={crumbs('Features', '/features')}
      />
      <section className="site-wrap site-grid-3 cols-3">
        {groups.map(([icon, hue, title, text]) => (
          <Tile key={title} icon={icon} hue={hue} title={title}>
            {text}
          </Tile>
        ))}
      </section>
      <section className="site-wrap site-split">
        <div>
          <h2>Knowledge search with sources</h2>
          <p className="muted">
            Ask your documents anything. Turn on Web Search for live sources, Thinking to see how the answer was
            reached, or Deep Search to read more passages. Every claim is numbered back to its source.
          </p>
        </div>
        <figure>
          <ResponsiveImage image={IMAGES.knowledgeRag} sizes="(max-width: 1000px) 100vw, 45vw" />
        </figure>
      </section>
      <section className="site-wrap site-split reverse">
        <div>
          <h2>Automation with a human in the loop</h2>
          <p className="muted">
            Workflows run on a schedule or on demand. Steps can run in parallel, pause for your approval and end with a
            report. Connect CRM, ERP or email through MCP servers.
          </p>
        </div>
        <figure>
          <ResponsiveImage image={IMAGES.automationPlatform} sizes="(max-width: 1000px) 100vw, 45vw" />
        </figure>
      </section>
    </>
  )
}

// ----------------------------------------------------------------------------- solutions
export function SolutionsPage() {
  const facts = useFacts()
  useSeo({
    title: 'AI & ML solutions',
    description:
      'Generative AI agents, retrieval-augmented generation, machine learning with honest evaluation, voice AI and automation.',
    path: '/solutions',
    jsonLd: breadcrumbLd(crumbs('AI solutions', '/solutions')),
  })
  return (
    <>
      <PageTop
        eyebrow="AI & ML solutions"
        title="Practical AI that shows its work"
        sub="Every AI feature here solves a real problem, cites its sources or measures its own accuracy."
        crumbs={crumbs('AI solutions', '/solutions')}
      />
      <section className="site-wrap site-grid-2">
        <article className="site-card">
          <h2>
            <Sparkles size={20} /> Generative AI agents
          </h2>
          <p className="muted">
            An orchestrator plans each request and delegates to specialist agents with tool calling. Works with
            Anthropic Claude, OpenAI-compatible APIs or a free local model through Ollama, with automatic fallback.
          </p>
          {facts?.agent_names && (
            <p className="small">
              <b>Agents:</b> {facts.agent_names.join(', ')}.
            </p>
          )}
        </article>
        <article className="site-card">
          <h2>
            <FileSearch size={20} /> Retrieval-augmented generation
          </h2>
          <p className="muted">
            Documents are chunked, embedded and searched with hybrid keyword + vector search (reciprocal-rank fusion).
            Retrieved text is fenced as untrusted data to resist prompt injection.
          </p>
        </article>
        <article className="site-card">
          <h2>
            <FlaskConical size={20} /> Machine learning studio
          </h2>
          <p className="muted">
            Train scikit-learn models on published datasets or your own CSV. Metrics are measured on a held-out test set
            with cross-validation and compared against a naive baseline. Predictions are explained and logged, and
            inputs outside the training range are flagged.
          </p>
        </article>
        <article className="site-card">
          <h2>
            <Headset size={20} /> Voice AI for customer support
          </h2>
          <p className="muted">
            Detects problems from messages and system events, calls only with recorded consent, speaks Indian English or
            Hindi, honours “stop calling me” instantly and hands over to humans with a full summary.
          </p>
        </article>
      </section>
      <section className="site-wrap site-cta">
        <h2>See it on your own problem</h2>
        <Link to="/register" className="btn primary lg">
          Get started <ArrowRight size={18} />
        </Link>
      </section>
    </>
  )
}

// ----------------------------------------------------------------------------- pricing
export function PricingPage() {
  useSeo({
    title: 'Pricing',
    description: `${BRAND.name} pricing: free to self-host with every feature included. Pay only for the AI model, phone or email services you choose to connect.`,
    path: '/pricing',
    jsonLd: breadcrumbLd(crumbs('Pricing', '/pricing')),
  })
  return (
    <>
      <PageTop
        eyebrow="Pricing"
        title="Simple and transparent"
        sub="No hidden plans. You choose where it runs and which paid services, if any, to connect."
        crumbs={crumbs('Pricing', '/pricing')}
      />
      <section className="site-wrap site-grid-2 plans">
        <article className="site-card price featured">
          <span className="price-badge">Free</span>
          <h2>Self-hosted</h2>
          <p className="price-tag">
            No platform fee <small>run it on your own computer or server</small>
          </p>
          <ul className="site-checks">
            <li>
              <CheckCircle2 size={16} /> Every feature: agents, knowledge base, workflows, support, ML studio
            </li>
            <li>
              <CheckCircle2 size={16} /> Works with a free local model (Ollama) or your own API key
            </li>
            <li>
              <CheckCircle2 size={16} /> Windows desktop app, Docker and one-click cloud blueprint
            </li>
          </ul>
          <Link to="/docs" className="btn primary">
            Installation guide <ArrowRight size={16} />
          </Link>
        </article>
        <article className="site-card price">
          <h2>Set up for your team</h2>
          <p className="price-tag">
            Quoted per project <small>deployment, integrations and training</small>
          </p>
          <ul className="site-checks">
            <li>
              <CheckCircle2 size={16} /> Cloud deployment with your domain and HTTPS
            </li>
            <li>
              <CheckCircle2 size={16} /> CRM, telephony and business-system integrations
            </li>
            <li>
              <CheckCircle2 size={16} /> Team onboarding and support
            </li>
          </ul>
          <Link to="/contact" className="btn ghost">
            Talk to us <ArrowRight size={16} />
          </Link>
        </article>
      </section>
      <section className="site-wrap site-section">
        <h2>What you may pay to others</h2>
        <p className="muted">
          These are optional and billed by the provider, at their current prices: an AI model API (Anthropic, OpenAI,
          OpenRouter…), phone calls (Twilio), email (any SMTP provider), web search (Tavily) and hosting. A local Ollama
          model and DuckDuckGo search cost nothing.
        </p>
      </section>
    </>
  )
}

// ----------------------------------------------------------------------------- about
export function AboutPage() {
  useSeo({
    title: 'About',
    description: `Why ${BRAND.name} exists and the principles behind it: truthful answers, human approval for risky actions, privacy and AI that helps you finish real work.`,
    path: '/about',
    jsonLd: breadcrumbLd(crumbs('About', '/about')),
  })
  return (
    <>
      <PageTop
        eyebrow="About"
        title="AI that helps you finish, not just answers"
        sub={`${BRAND.name} was built to help people plan, execute and verify solutions to real problems — with the person always in control.`}
        crumbs={crumbs('About', '/about')}
      />
      <section className="site-wrap site-grid-3">
        <Tile icon={CheckCircle2} hue={HUES.emerald} title="Truthful by design">
          Agents may only say something was done if a tool result confirms it. Unknowns are stated, not invented.
        </Tile>
        <Tile icon={ShieldCheck} hue={HUES.amber} title="Humans decide">
          Running code, deleting data, sending messages and calling customers always wait for approval.
        </Tile>
        <Tile icon={Lock} hue={HUES.indigo} title="Private by default">
          Each account's data is isolated, secrets are encrypted, and you can delete your data at any time.
        </Tile>
      </section>
      <section className="site-wrap site-section">
        <h2>Built with</h2>
        <p className="muted">
          Python FastAPI, SQLAlchemy and Alembic on PostgreSQL or SQLite; React with Vite; scikit-learn for machine
          learning; the Model Context Protocol for tools; Twilio for voice; Docker, GitHub Actions and Render for
          delivery.
        </p>
      </section>
    </>
  )
}

// ----------------------------------------------------------------------------- blog
export function BlogPage() {
  const [q, setQ] = useState('')
  const [tag, setTag] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  useSeo({
    title: 'Blog',
    description: `Guides, tutorials and product updates from ${BRAND.name}: multi-agent AI, local models with Ollama, automation workflows, voice assistants and more.`,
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
        .catch((e) => setError(e.message))
    }, 250)
    return () => clearTimeout(t)
  }, [q, tag, page])
  return (
    <>
      <PageTop eyebrow="Blog" title="Guides and updates" crumbs={crumbs('Blog', '/blog')} />
      <section className="site-wrap stack">
        <div className="row">
          <label className="search-row" style={{ flex: 1, maxWidth: 420 }}>
            <Search size={16} aria-hidden="true" />
            <input
              value={q}
              onChange={(e) => {
                setQ(e.target.value)
                setPage(1)
              }}
              placeholder="Search articles"
              aria-label="Search articles"
            />
          </label>
          {tag && (
            <button className="btn ghost sm" onClick={() => setTag('')}>
              Tag: {tag} ✕
            </button>
          )}
        </div>
        {error && <div className="alert">{error}</div>}
        {!data ? (
          <div className="skeleton" style={{ height: 160 }} />
        ) : data.items.length === 0 ? (
          <p className="muted">No articles match.</p>
        ) : (
          <div className="site-grid-3">
            {data.items.map((p) => (
              <article key={p.slug} className="site-card post-card">
                <div className="row" style={{ gap: 6 }}>
                  {p.tags.map((t) => (
                    <button key={t} className="chip tiny" onClick={() => setTag(t)}>
                      {t}
                    </button>
                  ))}
                </div>
                <h2>
                  <Link to={`/blog/${p.slug}`}>{p.title}</Link>
                </h2>
                <p className="muted">{p.summary}</p>
                <small className="muted">
                  {p.published_at && new Date(p.published_at).toLocaleDateString()} · {p.reading_minutes} min read
                </small>
              </article>
            ))}
          </div>
        )}
        {data && data.pages > 1 && (
          <nav className="row" aria-label="Pages">
            <button className="btn ghost sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <span className="muted small">
              Page {data.page} of {data.pages}
            </span>
            <button className="btn ghost sm" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>
              Next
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
  useEffect(() => {
    setPost(null)
    setMissing(false)
    api(`/api/site/posts/${slug}`, { auth: false })
      .then(setPost)
      .catch(() => setMissing(true))
  }, [slug])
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
  if (missing) return <NotFoundPage />
  if (!post)
    return (
      <div className="site-wrap site-pagetop">
        <Loader2 className="spin" />
      </div>
    )
  return (
    <article className="site-wrap site-article">
      <Breadcrumbs
        items={[
          { name: 'Home', path: '/' },
          { name: 'Blog', path: '/blog' },
          { name: post.title, path: `/blog/${slug}` },
        ]}
      />
      <h1>{post.title}</h1>
      <p className="muted small">
        {post.author} · {post.published_at && new Date(post.published_at).toLocaleDateString()} · {post.reading_minutes}{' '}
        min read
      </p>
      <Markdown text={post.body} />
      <p>
        <Link to="/blog">← All articles</Link>
      </p>
    </article>
  )
}

// ----------------------------------------------------------------------------- docs
const DOCS = `## Quick start

1. Install **Python 3.11+** and **Node.js 20+**.
2. Windows: \`powershell -ExecutionPolicy Bypass -File .\\start-dev.ps1\` — macOS/Linux: \`./start-dev.sh\`.
3. Open the web app and create the first account. It becomes the **Super Admin**.

## Connect a language model

Without a model the app runs in demo mode. Set \`LLM_PROVIDER\`, \`LLM_BASE_URL\`, \`LLM_API_KEY\` and \`LLM_MODEL\` in
\`backend/.env\`. A free local model works through Ollama (\`LLM_BASE_URL=http://localhost:11434/v1\`).

## Using the agents

Describe your problem in **AI Chat**. The orchestrator may ask a few questions, then plans the work and shows every
step live in the trace panel. Pick a specific agent from the menu when you know which specialist you need.

## Approvals

Running code, deleting files, sending email and other risky actions pause in **Approvals**. Approving runs exactly
the action shown; rejecting discards it. Everything is recorded in the activity log.

## Knowledge base

Upload PDF, Word, Excel, CSV, text, Markdown or HTML. Use **Ask your knowledge base** for cited answers, with
optional Web Search, Thinking and Deep Search.

## Automation

**Automation → Workflows** runs agent steps manually, every N minutes or daily. Steps can run in parallel and pause
for your approval. Templates are included.

## Customer support

Add customers with recorded consent, check messages or receive events from your systems, and resolve cases with
evidence. Test the voice agent in your browser; connect Twilio for real calls.

## ML Studio

Train a model on a built-in published dataset or your own CSV, read its test-set metrics and baseline, make
explained predictions and keep a history of versions and predictions.

## API

The REST API is documented with OpenAPI at \`/docs\` on the API server (development mode). Every endpoint except the
public website requires a bearer token from \`POST /api/auth/login\`.

## Security

Argon2 password hashing, rotating refresh tokens, two-step verification, Google sign-in, five roles, per-user data
isolation, encrypted secrets, rate limits, SSRF protection and a full audit log.`

export function DocsPage() {
  useSeo({
    title: 'Documentation',
    description: `Install ${BRAND.name}, connect a model and learn the agents, approvals, knowledge base, automation, support and ML studio.`,
    path: '/docs',
    jsonLd: breadcrumbLd(crumbs('Documentation', '/docs')),
  })
  return (
    <>
      <PageTop eyebrow="Documentation" title="Get started and go further" crumbs={crumbs('Documentation', '/docs')} />
      <article className="site-wrap site-article">
        <Markdown text={DOCS} />
        <p className="muted small">
          <BookOpen size={14} /> The full guide is in the README of the source repository.
        </p>
      </article>
    </>
  )
}

// ----------------------------------------------------------------------------- contact
export function ContactPage() {
  const [form, setForm] = useState({ name: '', email: '', company: '', topic: 'general', message: '', website: '' })
  const [state, setState] = useState({ busy: false, done: false, error: '' })
  useSeo({
    title: 'Contact',
    description: `Contact the ${BRAND.name} team about questions, partnerships or a deployment for your business, with integrations, onboarding and support.`,
    path: '/contact',
    jsonLd: breadcrumbLd(crumbs('Contact', '/contact')),
  })
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  const emailOk = /^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(form.email)
  const valid = form.name.trim().length >= 2 && emailOk && form.message.trim().length >= 10

  async function submit(e) {
    e.preventDefault()
    if (!valid) return
    setState({ busy: true, done: false, error: '' })
    try {
      await api('/api/site/contact', { method: 'POST', json: form, auth: false })
      setState({ busy: false, done: true, error: '' })
    } catch (err) {
      setState({ busy: false, done: false, error: err.message })
    }
  }
  return (
    <>
      <PageTop
        eyebrow="Contact"
        title="Talk to us"
        sub="Tell us what you want to solve. We read every message."
        crumbs={crumbs('Contact', '/contact')}
      />
      <section className="site-wrap site-grid-2">
        {state.done ? (
          <div className="site-card">
            <h2>
              <CheckCircle2 size={22} className="green-t" /> Message sent
            </h2>
            <p className="muted">
              Thank you, {form.name.split(' ')[0]}. We will reply to {form.email}.
            </p>
          </div>
        ) : (
          <form className="site-card stack" onSubmit={submit} noValidate>
            <div className="form-grid">
              <label className="field">
                Your name
                <input
                  required
                  minLength={2}
                  maxLength={120}
                  value={form.name}
                  onChange={set('name')}
                  autoComplete="name"
                />
              </label>
              <div className="field">
                <label htmlFor="contact-email">Email</label>
                <input
                  id="contact-email"
                  type="email"
                  required
                  value={form.email}
                  onChange={set('email')}
                  autoComplete="email"
                  aria-invalid={form.email !== '' && !emailOk}
                  aria-describedby="contact-email-error"
                />
                {form.email !== '' && !emailOk && (
                  <small id="contact-email-error" className="red-t" role="alert">
                    Enter a valid email address.
                  </small>
                )}
              </div>
              <label className="field">
                Company (optional)
                <input maxLength={160} value={form.company} onChange={set('company')} autoComplete="organization" />
              </label>
              <label className="field">
                Topic
                <select value={form.topic} onChange={set('topic')}>
                  <option value="general">General question</option>
                  <option value="sales">Deployment for my team</option>
                  <option value="support">Help with the product</option>
                  <option value="partnership">Partnership</option>
                </select>
              </label>
            </div>
            <div className="field">
              <label htmlFor="contact-message">Message</label>
              <textarea
                id="contact-message"
                required
                minLength={10}
                maxLength={5000}
                rows={6}
                value={form.message}
                onChange={set('message')}
                aria-describedby="contact-message-hint"
              />
              <small id="contact-message-hint" className="muted">
                {form.message.trim().length < 10 ? 'At least 10 characters.' : `${form.message.length} / 5000`}
              </small>
            </div>
            {/* honeypot: hidden from people, filled by bots */}
            <label className="sr-only" aria-hidden="true">
              Website
              <input tabIndex={-1} autoComplete="off" value={form.website} onChange={set('website')} />
            </label>
            {state.error && <div className="alert">{state.error}</div>}
            <button className="btn primary lg" disabled={!valid || state.busy}>
              {state.busy ? <Loader2 size={18} className="spin" /> : <Send size={18} />} Send message
            </button>
          </form>
        )}
        <div className="stack">
          <Tile icon={Mail} hue={HUES.blue} title="Replies by email">
            We answer at the address you give. Your message is stored only to reply to you.
          </Tile>
          <Tile icon={Server} hue={HUES.violet} title="Deploy for your team">
            Cloud setup, your domain, integrations with your CRM, telephony and business systems.
          </Tile>
          <Tile icon={GraduationCap} hue={HUES.emerald} title="Learn first">
            The documentation covers installation and every feature.
          </Tile>
        </div>
      </section>
    </>
  )
}

// ----------------------------------------------------------------------------- legal
function Legal({ title, path, description, children }) {
  useSeo({ title, description, path, jsonLd: breadcrumbLd(crumbs(title, path)) })
  return (
    <>
      <PageTop eyebrow="Legal" title={title} crumbs={crumbs(title, path)} />
      <article className="site-wrap site-article">{children}</article>
    </>
  )
}

export function PrivacyPage() {
  return (
    <Legal
      title="Privacy policy"
      path="/privacy"
      description={`How ${BRAND.name} stores, protects and deletes your data: account details, conversations, uploaded documents, cookies and your rights.`}
    >
      <p className="muted small">Applies to this installation of {BRAND.name}.</p>
      <h2>What we store</h2>
      <p>
        Your account (name, email, optional phone, password hash), your conversations, uploaded documents, tasks,
        workflows, models and settings, and an audit log of sign-ins and actions. Contact-form messages are stored to
        reply to you. IP addresses are stored only as one-way hashes for abuse prevention.
      </p>
      <h2>How it is used</h2>
      <p>
        Only to provide the service to you. Your requests are sent to the AI model provider configured by the operator
        of this installation to generate answers. We do not sell personal data.
      </p>
      <h2>Analytics and cookies</h2>
      <p>
        Usage analytics (Google Analytics 4) load only if you accept them and only record which sections are opened —
        never chat content. You can change your choice in Settings. Sign-in uses local storage for your session.
      </p>
      <h2>Your rights</h2>
      <p>
        You can download conversations, delete your data from Profile at any time, and ask us about your data through
        the <Link to="/contact">contact page</Link>. These rights include those under India&apos;s Digital Personal Data
        Protection Act, 2023.
      </p>
      <h2>Security</h2>
      <p>
        Passwords are hashed with Argon2, secrets are encrypted at rest, two-step verification is available, and access
        is limited by role and logged.
      </p>
    </Legal>
  )
}

export function TermsPage() {
  return (
    <Legal
      title="Terms and conditions"
      path="/terms"
      description={`The terms for using ${BRAND.name}: your account, acceptable use, AI-generated answers, approvals for risky actions, liability and termination.`}
    >
      <p className="muted small">By creating an account you agree to these terms.</p>
      <h2>The service</h2>
      <p>
        {BRAND.name} provides AI-generated information and automation. AI output can be wrong; check important facts
        before acting on them.
      </p>
      <h2>Not professional advice</h2>
      <p>
        Health, finance and legal agents provide general information only, not medical, financial or legal advice. In an
        emergency, contact local emergency services.
      </p>
      <h2>Acceptable use</h2>
      <p>
        Do not use the service for unlawful activity, to harm others, to contact people without their consent, or to
        attack systems you do not own.
      </p>
      <h2>Your content</h2>
      <p>You keep ownership of what you upload and create. You are responsible for having the right to use it.</p>
      <h2>Changes and contact</h2>
      <p>
        We may update these terms and will show the new version here. Questions: <Link to="/contact">contact us</Link>.
      </p>
    </Legal>
  )
}

export function NotFoundPage() {
  useSeo({ title: 'Page not found', path: window.location.pathname, noindex: true })
  return (
    <section className="site-wrap site-pagetop notfound">
      <div className="eyebrow">Error 404</div>
      <h1>This page doesn&apos;t exist</h1>
      <p className="lead">The link may be old or mistyped.</p>
      <div className="row">
        <Link to="/" className="btn primary">
          Go home
        </Link>
        <Link to="/docs" className="btn ghost">
          Documentation
        </Link>
        <Link to="/contact" className="btn ghost">
          <Mail size={16} /> Report a broken link
        </Link>
      </div>
    </section>
  )
}

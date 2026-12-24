import {
  ArrowRight,
  BarChart3,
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
  Send,
  Server,
  ShieldCheck,
  Sparkles,
  Wallet,
  Workflow,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { ResponsiveImage } from '../components/Media'
import { api } from '../lib/api'
import { BRAND } from '../lib/brand'
import { IMAGES } from '../lib/images'
import { HUES } from '../lib/pages'
import { Link } from '../lib/router'
import { breadcrumbLd, useSeo } from '../lib/seo'
import { DocLayout, PageTop, crumbs } from './common'

export { BlogPage, BlogPostPage } from './blog'
export { NotFoundPage } from './common'
export { DocsPage } from './docs'

export function useFacts() {
  const [facts, setFacts] = useState(null)
  useEffect(() => {
    api('/api/site/facts', { auth: false })
      .then(setFacts)
      .catch(() => setFacts(null))
  }, [])
  return facts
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
      <PageTop eyebrow="Legal" title={title} sub={description} crumbs={crumbs(title, path)} />
      <DocLayout
        watch={path}
        rail={
          <div className="rail-card accent">
            <Mail size={20} aria-hidden="true" />
            <h4>Questions about this page?</h4>
            <p>Write to us and a person, not a bot, will answer within one working day.</p>
            <Link to="/contact" className="btn ghost sm">
              Contact us
            </Link>
          </div>
        }
      >
        <div className="legal">{children}</div>
      </DocLayout>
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

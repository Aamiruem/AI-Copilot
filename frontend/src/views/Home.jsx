import { ArrowRight, BrainCircuit, CheckCircle2, Expand, Layers, ShieldCheck, Sparkles, Workflow } from 'lucide-react'
import { useCallback, useState } from 'react'
import { Lightbox, ResponsiveImage } from '../components/Media'
import { GALLERY, IMAGES } from '../lib/images'
import { BRAND } from '../lib/brand'

const FEATURES = [
  {
    image: IMAGES.orchestration,
    icon: Layers,
    eyebrow: 'Orchestration',
    title: 'One orchestrator, thirteen specialists',
    text: 'Every request is understood, planned and delegated to the right agents — coding, research, data science, security, email, scheduling and more — each limited to the tools its job needs.',
    points: ['Plans multi-step work automatically', 'Least-privilege tools per agent', 'Live trace of every step'],
    cta: { label: 'Explore agents', view: 'agents' },
  },
  {
    image: IMAGES.controlPanel,
    icon: ShieldCheck,
    eyebrow: 'Safe autonomy',
    title: 'Autonomous actions, human approval',
    text: 'Agents act freely on safe tools. Running code, deleting files and sending email pause in the approval queue until you decide — and every action lands in the audit log.',
    points: ['Approval queue for risky actions', 'Exact action shown before it runs', 'Full audit trail'],
    cta: { label: 'Open approvals', view: 'approvals' },
  },
  {
    image: IMAGES.workflowCenter,
    icon: Workflow,
    eyebrow: 'Visibility',
    title: 'A command center for your AI work',
    text: 'Watch runs, tool calls, success rate and agent usage in real time, then drill into tasks, knowledge and history.',
    points: ['Live KPIs and activity feed', 'Agent registry and usage', 'Tasks, knowledge base and history'],
    cta: { label: 'Open command center', view: 'overview' },
  },
]

export function Home({ go, agentsCount }) {
  const [zoom, setZoom] = useState(null)
  const close = useCallback(() => setZoom(null), [])

  return (
    <div className="home">
      <section className="home-hero">
        <div className="home-hero-text">
          <div className="eyebrow">
            <span className="pulse" /> Multi-agent AI copilot
          </div>
          <h1>
            Your AI team, <em>orchestrated</em>.
          </h1>
          <p className="lead">
            {BRAND.name} plans your goals, delegates them to {agentsCount || 13} specialist agents and shows every step
            live — on the web and on your desktop, locally or in the cloud.
          </p>
          <div className="home-cta">
            <button className="btn primary lg" onClick={() => go('workspace')}>
              <Sparkles size={17} /> Start a task
            </button>
            <button className="btn ghost lg" onClick={() => go('overview')}>
              Command center <ArrowRight size={16} />
            </button>
          </div>
          <ul className="home-proof">
            <li>
              <CheckCircle2 size={15} /> Local models via Ollama or cloud APIs
            </li>
            <li>
              <CheckCircle2 size={15} /> Approval gates on risky actions
            </li>
            <li>
              <CheckCircle2 size={15} /> Voice input and spoken replies
            </li>
          </ul>
        </div>
        <button
          className="home-hero-media"
          onClick={() => setZoom(IMAGES.commandHub)}
          aria-label="Enlarge image: Cognition hub"
        >
          <ResponsiveImage image={IMAGES.commandHub} eager sizes="(max-width: 1100px) 100vw, 55vw" />
          <span className="zoom-hint">
            <Expand size={14} /> View
          </span>
        </button>
      </section>

      <section className="home-pipeline" aria-label="How it works">
        {['Understand', 'Plan', 'Delegate', 'Execute', 'Verify'].map((step, i) => (
          <div key={step} className="home-step">
            <span>{String(i + 1).padStart(2, '0')}</span>
            <b>{step}</b>
          </div>
        ))}
      </section>

      {FEATURES.map((f, i) => (
        <section key={f.title} className={`home-feature ${i % 2 ? 'reverse' : ''}`}>
          <button
            className="home-feature-media"
            onClick={() => setZoom(f.image)}
            aria-label={`Enlarge image: ${f.image.title}`}
          >
            <ResponsiveImage image={f.image} sizes="(max-width: 1100px) 100vw, 50vw" />
            <span className="zoom-hint">
              <Expand size={14} /> View
            </span>
          </button>
          <div className="home-feature-text">
            <div className="eyebrow">
              <f.icon size={14} /> {f.eyebrow}
            </div>
            <h2>{f.title}</h2>
            <p>{f.text}</p>
            <ul>
              {f.points.map((p) => (
                <li key={p}>
                  <CheckCircle2 size={15} /> {p}
                </li>
              ))}
            </ul>
            <button className="btn ghost" onClick={() => go(f.cta.view)}>
              {f.cta.label} <ArrowRight size={15} />
            </button>
          </div>
        </section>
      ))}

      <section className="home-gallery" aria-labelledby="gallery-title">
        <div className="home-section-head">
          <div className="eyebrow">
            <BrainCircuit size={14} /> Gallery
          </div>
          <h2 id="gallery-title">Inside the copilot</h2>
        </div>
        <div className="gallery-grid">
          {GALLERY.map((img) => (
            <figure key={img.src} className="gallery-item">
              <button onClick={() => setZoom(img)} aria-label={`Enlarge image: ${img.title}`}>
                <ResponsiveImage image={img} sizes="(max-width: 700px) 100vw, (max-width: 1200px) 50vw, 25vw" />
              </button>
              <figcaption>
                <b>{img.title}</b>
                <span>{img.caption}</span>
              </figcaption>
            </figure>
          ))}
        </div>
      </section>

      <section className="home-final panel">
        <div>
          <h2>Ready when you are.</h2>
          <p className="muted">Describe a goal in plain language — the orchestrator takes it from there.</p>
        </div>
        <button className="btn primary lg" onClick={() => go('workspace')}>
          <Sparkles size={17} /> Open AI workspace
        </button>
      </section>

      <Lightbox image={zoom} onClose={close} />
    </div>
  )
}

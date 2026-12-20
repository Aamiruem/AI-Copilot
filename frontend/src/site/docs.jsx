// Documentation: illustrated sections with a sticky "On this page" menu, a quick-start row and a help rail.
import {
  ArrowRight,
  Bot,
  BrainCircuit,
  Code2,
  FileSearch,
  FlaskConical,
  Headset,
  LifeBuoy,
  Lock,
  Mail,
  Mic,
  Monitor,
  Rocket,
  ShieldCheck,
  Smartphone,
  Workflow,
} from 'lucide-react'
import { Markdown } from '../components/Markdown'
import { ResponsiveImage } from '../components/Media'
import { BRAND } from '../lib/brand'
import { IMAGES } from '../lib/images'
import { HUES } from '../lib/pages'
import { Link } from '../lib/router'
import { breadcrumbLd, useSeo } from '../lib/seo'
import { DocLayout, PageTop, crumbs, jumpTo } from './common'

const SECTIONS = [
  {
    id: 'quick-start',
    icon: Rocket,
    title: 'Quick start',
    lead: 'Install the workspace on your own computer and sign in. It takes about ten minutes.',
    guide: 'getting-started-with-autopilot',
    body: `1. Install **Python 3.11 or newer** and **Node.js 20 or newer**.
2. Start everything with one command from the project folder:
   - Windows: \`powershell -ExecutionPolicy Bypass -File .\\start-dev.ps1\`
   - macOS or Linux: \`./start-dev.sh\`
3. Open the web app and create the first account. It becomes the **Super Admin**, who can invite people and manage models.

After that, \`python run.py\` tells you whether the workspace is already running and opens it for you.`,
  },
  {
    id: 'models',
    icon: BrainCircuit,
    title: 'Connect a language model',
    lead: 'The agents need a model to think with. A free Google Gemini key or a private local model both work.',
    image: 'agentMetrics',
    guide: 'connect-a-free-gemini-key',
    body: `Until a model is connected, the workspace runs in demo mode.

- **Google Gemini (free tier):** open **AI Models**, paste your key and save. It applies at once — no restart.
- **A private model with Ollama:** download a model with \`ollama pull qwen2.5:1.5b\` and choose Ollama on the same page.
- **Any OpenAI-compatible service:** set \`LLM_PROVIDER\`, \`LLM_BASE_URL\`, \`LLM_API_KEY\` and \`LLM_MODEL\` in \`backend/.env\`.

Keys are stored encrypted and are never sent back to the browser.`,
  },
  {
    id: 'agents',
    icon: Bot,
    title: 'Work with the agents',
    lead: 'Describe the problem in your own words; the orchestrator plans the work and hands each part to a specialist.',
    image: 'orchestration',
    body: `Open **AI Chat** and say what you need. The orchestrator may ask one or two questions first, then shows every step live in the trace panel — which agent is working, which tool it used and what it found.

When you already know the right specialist — research, coding, finance, travel and more — pick it from the agent menu. Pin the pages you use most in the sidebar, and find the rest under **All apps**.`,
  },
  {
    id: 'approvals',
    icon: ShieldCheck,
    title: 'Approvals and safety',
    lead: 'Agents can read on their own, but anything risky waits for you.',
    image: 'workflowCenter',
    guide: 'approvals-keep-you-in-control',
    body: `Running code, deleting files, sending messages or email, publishing and spending money all pause in **Approvals**. You see exactly what will happen before it runs.

- **Approve** runs exactly the action shown, nothing more.
- **Reject** discards it, and the agent is told so it can find another way.

Every sign-in, approval and tool call is recorded in the activity log.`,
  },
  {
    id: 'knowledge',
    icon: FileSearch,
    title: 'Knowledge base',
    lead: 'Turn your files into answers that cite the exact passage they came from.',
    image: 'knowledgeRag',
    guide: 'knowledge-base-cited-answers',
    body: `Upload PDF, Word, Excel, CSV, text, Markdown or HTML files, or import a web page by its address. Then use **Ask your knowledge base**: every answer lists its sources so you can check them.

Turn on **Web Search** to combine your files with the web, **Thinking** for careful reasoning, or **Deep Search** for questions that need several rounds of reading.`,
  },
  {
    id: 'automation',
    icon: Workflow,
    title: 'Automation',
    lead: 'Let recurring work run on its own, with a pause for your approval where it matters.',
    image: 'automationPlatform',
    guide: 'automate-recurring-work',
    body: `**Automation → Workflows** chains agent steps and runs them by hand, every few minutes or once a day. Steps without a dependency run in parallel, and an approval step makes the run wait for you before anything is sent or published.

Start from one of the included templates, then watch each run's results, timing and errors on the same page.`,
  },
  {
    id: 'voice',
    icon: Mic,
    title: 'Voice assistants',
    lead: 'Talk to JARVIS, ULTRON and JIWA in English, Hindi or Hinglish, and hear the answer.',
    image: 'voiceAssistant',
    guide: 'voice-assistants-in-hindi-and-english',
    body: `Press the microphone and speak, or say a wake word such as "Hey JIWA" followed by your request. You can ask for several things at once — *"Notepad kholo, phir aaj ke meetings batao"* — and each result is reported in turn.

Replies are read aloud in a natural voice; start speaking to interrupt. Push to talk keeps the microphone off between requests.`,
  },
  {
    id: 'desktop',
    icon: Monitor,
    title: 'Desktop agents',
    lead: 'Jiwa and Freefall open apps, click and type on your Windows PC — and ask before anything risky.',
    image: 'controlPanel',
    guide: 'desktop-agents-jiwa-and-freefall',
    body: `- **Jiwa** carries out short voice commands such as *"Calculator kholo"* in a fraction of a second. It starts with Windows and waits in the tray.
- **Freefall** looks at the screen and works step by step until a task is done. Try **Dry-run** first to see the plan without anything being clicked.

Both ask before sending, deleting, paying or typing a password. Press **Stop**, or Esc twice, to end a Freefall task at once.`,
  },
  {
    id: 'support',
    icon: Headset,
    title: 'Customer support',
    lead: 'Answer customers on chat and phone with cases, evidence and a voice agent.',
    image: 'voiceCallCenter',
    body: `Add customers with their recorded consent, check messages or receive events from your own systems, and resolve cases with evidence attached. Test the voice agent in your browser first; connect a Twilio number when you are ready for real calls.`,
  },
  {
    id: 'ml-studio',
    icon: FlaskConical,
    title: 'ML Studio',
    lead: 'Train and test a machine-learning model without writing code.',
    body: `Choose a built-in public dataset or upload your own CSV, train a model and read its test-set metrics next to a simple baseline. Make predictions with a short explanation of why, and keep a history of every model version and prediction.`,
  },
  {
    id: 'devices',
    icon: Smartphone,
    title: 'Any device, always ready',
    lead: 'The workspace starts with Windows, keeps itself up to date and works from your phone too.',
    image: 'travelDesk',
    guide: 'always-ready-on-any-device',
    body: `On your PC, the always-on service runs the app at \`http://127.0.0.1:5173\`, restarts anything that stops and applies updates in the background. \`python run.py --restart\` restarts it on demand.

On a phone, tablet or another computer, open the online site and sign in with the same account. When your PC is switched on, the PC bridge lets the online site use its desktop agents as well.`,
  },
  {
    id: 'api',
    icon: Code2,
    title: 'API',
    lead: 'Everything in the app is available over a documented REST API.',
    body: `The API is described with OpenAPI at \`/docs\` on the API server in development mode. Every endpoint except the public website needs a bearer token, which you get from \`POST /api/auth/login\`. Tokens expire quickly and are renewed with a rotating refresh token.`,
  },
  {
    id: 'security',
    icon: Lock,
    title: 'Security',
    lead: 'Built so that your data stays yours.',
    body: `- Passwords hashed with Argon2, rotating refresh tokens and optional two-step verification.
- Five roles with per-user data isolation; secrets encrypted at rest.
- Rate limits, protection against server-side request forgery, and a complete audit log.`,
  },
  {
    id: 'troubleshooting',
    icon: LifeBuoy,
    title: 'Troubleshooting',
    lead: 'The most common problems and how to fix them.',
    body: `- **"Cannot reach the server":** the API is not running. Run \`python run.py\` in the \`backend\` folder; it starts the API, or tells you where it is already running.
- **"Autopilot is already running":** nothing is wrong — open the link it prints. Use \`python run.py --restart\` to restart it.
- **The model says the free limit is used up:** wait a minute and try again, or connect a second model as a fallback.
- **The microphone does nothing:** allow microphone access for the site in your browser settings, then reload the page.`,
  },
]

const HUE_LIST = Object.values(HUES)

const START = [
  ['quick-start', Rocket, 'Install', 'One command sets everything up.'],
  ['models', BrainCircuit, 'Connect a model', 'Free Gemini key or a private model.'],
  ['agents', Bot, 'Run a first task', 'Describe it; the agents plan it.'],
  ['approvals', ShieldCheck, 'Stay in control', 'Risky actions wait for you.'],
]

export function DocsPage() {
  useSeo({
    title: 'Documentation',
    description: `Install ${BRAND.name}, connect a free Gemini key or a private model, and learn the agents, approvals, knowledge base, automation, voice assistants and desktop agents.`,
    path: '/docs',
    jsonLd: breadcrumbLd(crumbs('Documentation', '/docs')),
  })
  return (
    <>
      <PageTop
        eyebrow="Documentation"
        title="Get started and go further"
        sub={`Everything you need to install ${BRAND.name}, connect a model and use each part of the workspace with confidence. Start with the four steps below, then jump to any topic.`}
        crumbs={crumbs('Documentation', '/docs')}
      >
        <div className="doc-start">
          {START.map(([id, Icon, title, text], i) => (
            <a
              key={id}
              href={`#${id}`}
              className="doc-start-card"
              style={{ '--hue': HUE_LIST[i % HUE_LIST.length] }}
              onClick={(e) => {
                e.preventDefault()
                jumpTo(id)
              }}
            >
              <span className="doc-step">{i + 1}</span>
              <Icon size={20} aria-hidden="true" />
              <b>{title}</b>
              <small>{text}</small>
            </a>
          ))}
        </div>
      </PageTop>
      <DocLayout
        watch="docs"
        label="Topics"
        rail={
          <>
            <div className="rail-card">
              <ResponsiveImage image={IMAGES.commandHub} sizes="300px" />
              <h4>New here?</h4>
              <p>The getting-started guide walks through installation and your first task, step by step.</p>
              <Link to="/blog/getting-started-with-autopilot" className="btn primary sm">
                Read the guide <ArrowRight size={15} />
              </Link>
            </div>
            <div className="rail-card">
              <h4>Popular guides</h4>
              <Link to="/blog/connect-a-free-gemini-key" className="rail-link">
                <b>Connect a free Gemini key</b>
              </Link>
              <Link to="/blog/desktop-agents-jiwa-and-freefall" className="rail-link">
                <b>Let Jiwa and Freefall work on your PC</b>
              </Link>
              <Link to="/blog/automate-recurring-work" className="rail-link">
                <b>Automate recurring work</b>
              </Link>
            </div>
            <div className="rail-card accent">
              <Mail size={20} aria-hidden="true" />
              <h4>Still stuck?</h4>
              <p>Tell us what you tried and what happened. We usually reply within one working day.</p>
              <Link to="/contact" className="btn ghost sm">
                Contact support
              </Link>
            </div>
          </>
        }
      >
        {SECTIONS.map((s, i) => {
          const Icon = s.icon
          return (
            <section
              key={s.id}
              className={`doc-sec ${s.image ? 'has-media' : ''}`}
              style={{ '--hue': HUE_LIST[i % HUE_LIST.length] }}
            >
              <header>
                <span className="doc-sec-icon" aria-hidden="true">
                  <Icon size={20} />
                </span>
                <div>
                  <h2 id={s.id}>{s.title}</h2>
                  <p className="doc-sec-lead">{s.lead}</p>
                </div>
              </header>
              <div className="doc-sec-grid">
                <div className="doc-sec-text">
                  <Markdown text={s.body} />
                  {s.guide && (
                    <Link to={`/blog/${s.guide}`} className="doc-more">
                      Read the step-by-step guide <ArrowRight size={14} />
                    </Link>
                  )}
                </div>
                {s.image && (
                  <figure className="doc-sec-media">
                    <ResponsiveImage image={IMAGES[s.image]} sizes="(max-width: 1100px) 100vw, 30vw" />
                    <figcaption>{IMAGES[s.image].caption}</figcaption>
                  </figure>
                )}
              </div>
            </section>
          )
        })}
      </DocLayout>
    </>
  )
}

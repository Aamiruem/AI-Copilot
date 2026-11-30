// Product imagery served from /public/images (WebP, 1600px + 800px variants for responsive loading).
const base = `${import.meta.env.BASE_URL}images/`

function image(name, width, height, alt, title, caption) {
  return {
    src: `${base}${name}.webp`,
    srcSet: `${base}${name}-800.webp 800w, ${base}${name}.webp ${Math.min(width, 1600)}w`,
    width,
    height,
    alt,
    title,
    caption,
  }
}

export const IMAGES = {
  commandHub: image(
    'command-hub',
    1376,
    768,
    'A person directing holographic AI panels — chat, task stream, knowledge graph and analytics — wired to a central AI core',
    'Cognition hub',
    'One copilot at the centre, every specialist agent and data stream connected to it.',
  ),
  orchestration: image(
    'agentic-orchestration',
    1600,
    900,
    'Agentic AI dashboard: agent registry, multi-agent orchestration graph around an AI orchestrator chip, tool ecosystem and live task timeline',
    'Multi-agent orchestration',
    'Research, planning, reasoning, execution and validation agents coordinated by one orchestrator.',
  ),
  controlPanel: image(
    'agent-control-panel',
    1360,
    768,
    'AI agent control panel showing a reasoning engine driving actions in progress with completion status and success metrics',
    'Autonomous actions',
    'From insight to action — every step tracked, timed and measured.',
  ),
  workflowCenter: image(
    'workflow-command-center',
    1000,
    750,
    'AI workflow command center with routing map, approval queue, agent health and cost monitoring',
    'Workflow command center',
    'Routing, approvals, agent health and cost in a single view.',
  ),
  voiceAssistant: image(
    'voice-assistant',
    1600,
    1600,
    'A glowing blue voice-assistant orb with a sound wave and the words “Hi, how can I help you…”',
    'Voice assistant',
    'Talk to Autopilot hands-free: it listens, solves the problem with its agents and answers aloud — in English or Hindi.',
  ),
  agentMetrics: image(
    'agent-metrics',
    1024,
    1024,
    'AI workflow orchestration screen: a network of research, market-analysis, code-generation, writer and reviewer agents beside charts of task throughput, agent efficiency, error rate and collaborative output',
    'Multi-agent control center',
    'Specialist agents hand work to each other while throughput, efficiency, error rate and collaboration are measured live.',
  ),
  knowledgeRag: image(
    'knowledge-rag',
    1024,
    1024,
    'AI knowledge search screen: an “ask anything” box with Web Search, Thinking and Deep Search options, a list of source documents, retrieved document chunks and an AI-generated answer with numbered references',
    'Knowledge search with citations',
    'Ask your own documents: see the sources, the exact passages used and an answer with numbered references.',
  ),
  automationPlatform: image(
    'automation-platform',
    1536,
    1024,
    'AI automation platform: an AI brain connected to CRM, email campaign, ERP and analytics panels, a workflow of start, decision, data sync, task approval and send-report steps, plus notifications and reports',
    'Workflow automation',
    'Triggers, agent steps, approval checkpoints and reports — automated, scheduled and always under your control.',
  ),
  voiceCallCenter: image(
    'voice-call-center',
    1600,
    914,
    'A friendly AI support robot with a headset talking with a customer on her phone, between live voice waveforms, call controls and charts of resolutions, trends and costs',
    'AI voice support',
    'Detects customer problems, calls with permission, speaks naturally in English or Hindi and resolves cases with evidence.',
  ),
  socialStudio: image(
    'social-studio',
    1600,
    900,
    'Three branded social media graphics made by the studio — a quote card, a four-step RAG tips card and a landscape announcement — above chips for LinkedIn, Instagram, X, Facebook, Threads, Pinterest, Bluesky and YouTube',
    'Social media studio',
    'Graphics like these are rendered from your brand colours, then published and verified on each platform.',
  ),
  travelDesk: image(
    'travel-desk',
    1600,
    900,
    'Travel cards: a Delhi to Mumbai boarding pass marked confirmed after the PNR was verified, a price comparison of cheapest, best value and premium final prices, and a Rajdhani train ticket on the waiting list marked pending, above chips for flights, hotels, trains, cabs, metro, food and shopping',
    'Travel & bookings',
    'Real final prices, bookings only with your approval, and a booking is confirmed only when the provider confirms it.',
  ),
}

export const GALLERY = [
  IMAGES.voiceCallCenter,
  IMAGES.commandHub,
  IMAGES.voiceAssistant,
  IMAGES.agentMetrics,
  IMAGES.knowledgeRag,
  IMAGES.automationPlatform,
  IMAGES.orchestration,
  IMAGES.controlPanel,
  IMAGES.workflowCenter,
]

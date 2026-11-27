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
}

export const GALLERY = [IMAGES.commandHub, IMAGES.orchestration, IMAGES.controlPanel, IMAGES.workflowCenter]

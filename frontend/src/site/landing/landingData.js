// Every word on the public homepage, in one place. Claims here must stay true for the product as it ships:
// integrations say whether they are built in or planned, demo data is labelled as demo, prices are placeholders.
import {
  Activity,
  BarChart3,
  Bot,
  BrainCircuit,
  CalendarClock,
  ClipboardCheck,
  Code2,
  FileSearch,
  FileText,
  FolderSync,
  KeyRound,
  ListChecks,
  Lock,
  Mail,
  MessageSquareText,
  Mic,
  MonitorCog,
  OctagonX,
  ScrollText,
  Search,
  ShieldCheck,
  Sparkles,
  Table2,
  UserCheck,
  Workflow,
} from 'lucide-react'

const base = `${import.meta.env.BASE_URL}images/`
export const ORB = {
  src: `${base}autopilot-orb.webp`,
  srcSet: `${base}autopilot-orb-480.webp 480w, ${base}autopilot-orb.webp 1000w`,
}
export const FOUNDER = {
  src: `${base}founder-poster.webp`,
  srcSet: `${base}founder-poster-640.webp 640w, ${base}founder-poster.webp 1254w`,
  width: 1254,
  height: 1254,
  alt: 'Aamir Hussain Azad, AI/ML engineer and full-stack developer at Aivoryx Technologies, at his desk with the line Build Something Great',
}

export const HERO_COMMAND =
  "Organize my files, prepare today's schedule, summarize my emails, and create a task report."

export const SUGGESTED = [
  'Manage my daily schedule',
  'Analyze my documents',
  'Create a professional presentation',
  'Organize my computer files',
  'Research a topic',
  'Automate my workflow',
  'Generate a business report',
  'Build a website',
]

export const FEATURES = [
  {
    icon: BrainCircuit,
    title: 'AI personal assistant',
    color: '#4f7cff',
    points: [
      'Understands natural language',
      'Answers complex questions',
      'Remembers preferences you allow',
      'Runs multi-step tasks',
    ],
  },
  {
    icon: MonitorCog,
    title: 'Computer automation',
    color: '#06b6d4',
    points: [
      'Opens applications',
      'Moves through supported screens',
      'Performs actions you approve',
      'Manages files and folders',
    ],
  },
  {
    icon: Mic,
    title: 'Voice intelligence',
    color: '#a855f7',
    points: ['Natural voice conversations', 'Speech to text', 'Text to speech', 'Hands-free commands'],
  },
  {
    icon: Workflow,
    title: 'Smart workflow automation',
    color: '#f97316',
    points: ['Builds workflows', 'Schedules tasks', 'Monitors every run', 'Retries and reports failures'],
  },
  {
    icon: FileSearch,
    title: 'AI research assistant',
    color: '#22c55e',
    points: ['Researches online', 'Summarizes information', 'Analyzes documents', 'Writes reports with sources'],
  },
  {
    icon: MessageSquareText,
    title: 'Smart communication',
    color: '#ec4899',
    points: ['Email assistance', 'Message drafting', 'Meeting preparation', 'Sends only after you approve'],
  },
  {
    icon: Code2,
    title: 'AI development assistant',
    color: '#eab308',
    points: ['Generates code', 'Debugs applications', 'Explains programming concepts', 'Helps with deployment'],
  },
  {
    icon: ListChecks,
    title: 'Intelligent productivity',
    color: '#14b8a6',
    points: ['Daily planning', 'Reminders and tasks', 'Progress tracking', 'Productivity insights'],
  },
]

export const STEPS = [
  ['01', 'Give a command', 'Tell Autopilot what you want, by voice or text.', Mic],
  ['02', 'AI understands', 'It works out what you mean and builds a step-by-step plan.', BrainCircuit],
  ['03', 'AI executes', 'It performs the authorized steps with connected tools and apps.', Bot],
  ['04', 'Get results', 'Review finished tasks, generated files and the run report.', ClipboardCheck],
]

// status: 'built' works today once you add your own key or account; 'mcp' through an MCP server you add;
// 'pc' on a Windows PC through the Jiwa desktop agent; 'planned' is not available yet.
export const INTEGRATIONS = [
  [
    'Productivity',
    [
      ['Google Calendar', '#4285f4', 'planned'],
      ['Notion', '#9ca3af', 'planned'],
      ['Trello', '#0079bf', 'planned'],
      ['Slack', '#e01e5a', 'planned'],
    ],
  ],
  [
    'Communication',
    [
      ['Gmail', '#ea4335', 'built'],
      ['Microsoft Outlook', '#0078d4', 'planned'],
      ['WhatsApp Business', '#25d366', 'built'],
    ],
  ],
  [
    'Development',
    [
      ['GitHub', '#a78bfa', 'mcp'],
      ['VS Code', '#007acc', 'pc'],
      ['GitLab', '#fc6d26', 'planned'],
    ],
  ],
  [
    'Storage',
    [
      ['Google Drive', '#0f9d58', 'planned'],
      ['Dropbox', '#0061ff', 'planned'],
      ['OneDrive', '#0364b8', 'planned'],
    ],
  ],
  [
    'AI models',
    [
      ['OpenAI', '#10a37f', 'built'],
      ['Claude', '#d97757', 'built'],
      ['Gemini', '#8b5cf6', 'built'],
    ],
  ],
]
export const STATUS_LABEL = {
  built: 'Built in · add your key',
  mcp: 'Through an MCP server',
  pc: 'Opens on your PC with Jiwa',
  planned: 'Planned',
}

export const DASH_NAV = [
  'Overview',
  'AI Assistant',
  'Automations',
  'Tasks',
  'Workflows',
  'Integrations',
  'Activity History',
  'Settings',
]

export const SHOWCASE = [
  {
    icon: FolderSync,
    title: 'Organize downloaded files',
    text: 'Sorts new downloads into folders by type and project.',
    trigger: 'A new file lands in Downloads',
    steps: ['Read the file type', 'Pick the folder', 'Move and rename'],
    output: 'A tidy Downloads folder and a list of moves',
    command: 'Organize my downloaded files into folders by type',
  },
  {
    icon: BarChart3,
    title: 'Daily business report',
    text: 'Collects the day’s numbers and writes a short report.',
    trigger: 'Every weekday at 6 PM',
    steps: ['Gather the figures', 'Compare with yesterday', 'Write the summary'],
    output: 'A one-page report in your notifications',
    command: 'Generate my daily business report and compare it with yesterday',
  },
  {
    icon: Mail,
    title: 'Summarize important emails',
    text: 'Reads unread mail and tells you what matters.',
    trigger: 'Every morning at 8 AM',
    steps: ['Fetch unread mail', 'Rank by importance', 'Draft replies for review'],
    output: 'A briefing and drafts waiting for approval',
    command: 'Summarize my important emails and draft replies',
  },
  {
    icon: CalendarClock,
    title: 'Prepare meeting agendas',
    text: 'Turns a meeting invite into a clear agenda.',
    trigger: 'One hour before a meeting',
    steps: ['Read the invite', 'Pull related notes', 'Write the agenda'],
    output: 'An agenda with talking points',
    command: 'Prepare an agenda for my next meeting',
  },
  {
    icon: Table2,
    title: 'Analyze spreadsheets',
    text: 'Finds trends and outliers in your data.',
    trigger: 'When you upload a sheet',
    steps: ['Read the columns', 'Find the trends', 'Chart the results'],
    output: 'Key findings with charts',
    command: 'Analyze my sales spreadsheet and chart the trends',
  },
  {
    icon: FileText,
    title: 'Create project documentation',
    text: 'Writes clear docs from your code and notes.',
    trigger: 'On request',
    steps: ['Read the project', 'Outline the docs', 'Write each section'],
    output: 'A README and setup guide',
    command: 'Create documentation for my project',
  },
  {
    icon: Activity,
    title: 'Monitor scheduled tasks',
    text: 'Watches every run and tells you when one fails.',
    trigger: 'Always on',
    steps: ['Check each run', 'Retry a failure', 'Alert you'],
    output: 'A health summary and alerts',
    command: 'Check my scheduled tasks and report any failures',
  },
  {
    icon: Code2,
    title: 'Generate coding reports',
    text: 'Summarizes what changed in your code this week.',
    trigger: 'Every Friday',
    steps: ['Read recent changes', 'Group by feature', 'Write the report'],
    output: 'A weekly engineering summary',
    command: 'Generate a coding report of this week’s changes',
  },
]

export const SECURITY = [
  [UserCheck, 'Permission-based execution', 'Every tool checks the role and permissions of the person asking.'],
  [ShieldCheck, 'Approval for sensitive actions', 'Sending, deleting, buying and running code wait for your yes.'],
  [KeyRound, 'Secure sign-in', 'Signed tokens, one-time codes and optional two-step verification.'],
  [Lock, 'Encrypted in transit', 'The hosted app and API are served only over HTTPS.'],
  [ScrollText, 'Activity logs', 'An audit trail of sign-ins, approvals and every agent action.'],
  [
    Search,
    'Integration access control',
    'Admins decide which keys and tools are connected, and keys are never shown again.',
  ],
  [Sparkles, 'Retention you set', 'Choose how long call recordings and transcripts are kept.'],
  [OctagonX, 'Emergency stop', 'One STOP halts agents and desktop control at once.'],
]

// Placeholders until real customers send feedback. No ratings are shown, because none are verified.
export const TESTIMONIALS = [
  {
    quote: 'My mornings start with one command: the schedule, the important mail and the open tasks are ready.',
    name: 'Sample user',
    role: 'Operations lead',
    company: 'Placeholder company',
  },
  {
    quote: 'The approval step is what made us trust it. Nothing goes out until someone says yes.',
    name: 'Sample user',
    role: 'Founder',
    company: 'Placeholder startup',
  },
  {
    quote: 'Research that took an afternoon now takes a coffee break, with sources I can check.',
    name: 'Sample user',
    role: 'Analyst',
    company: 'Placeholder agency',
  },
]

// Placeholder prices: change them here when plans go on sale. Nothing here is a live subscription.
export const PLANS = [
  {
    id: 'starter',
    name: 'Starter',
    price: 'Free',
    note: 'Self-hosted today',
    points: ['Basic AI assistant', 'Limited automations', 'Text commands', 'Basic task history'],
    cta: ['Start free', '/register'],
  },
  {
    id: 'pro',
    name: 'Pro',
    price: 'To be announced',
    note: 'Not on sale yet',
    featured: true,
    points: ['Advanced AI capabilities', 'Voice commands', 'More automations', 'Workflow builder', 'Extended history'],
    cta: ['Join the waitlist', '/contact'],
  },
  {
    id: 'business',
    name: 'Business',
    price: 'Custom',
    note: 'For teams',
    points: ['Team workspace', 'Advanced workflows', 'Collaboration', 'Admin controls', 'Priority support'],
    cta: ['Talk to us', '/contact'],
  },
]

export const FAQ = [
  [
    'What is Autopilot AI?',
    'An AI workspace that turns one request into a plan, runs the steps with specialist agents and connected tools, and asks before anything risky.',
  ],
  [
    'How does the AI assistant work?',
    'It reads your request, splits it into steps, picks the right agent and tool for each one, checks the result and reports back. You can see every step.',
  ],
  [
    'Can it control my computer?',
    'Yes, on Windows, through the Jiwa desktop agent you install on your own PC. It opens apps, clicks and types, and asks first for anything that sends, buys or deletes. The website alone cannot control a computer.',
  ],
  [
    'Does it support voice commands?',
    'Yes. You can talk to it in English, Hindi or Hinglish, and it can answer out loud in supported browsers.',
  ],
  [
    'Can I connect external applications?',
    'AI models (OpenAI, Claude, Gemini or a local model), Gmail and WhatsApp Business are built in. More tools connect through MCP servers. The integrations list shows what is planned.',
  ],
  [
    'Is my information secure?',
    'Sign-in uses signed tokens with optional two-step verification, the hosted app is served over HTTPS, risky actions need approval and every action is logged.',
  ],
  [
    'Can I create custom workflows?',
    'Yes. Build one from a template or from scratch, with triggers, schedules, parallel steps and approval checkpoints.',
  ],
  [
    'Is it available on mobile?',
    'The web app works in mobile browsers and can be added to your home screen. There is no app-store app yet.',
  ],
  ['Can I stop an automation?', 'Yes. Pause or cancel any run, and the emergency STOP halts everything at once.'],
  [
    'Does it require an internet connection?',
    'It needs to reach your Autopilot server. Cloud AI models need the internet; a local model can run on your own computer.',
  ],
]

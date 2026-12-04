// Static configuration for the JARVIS home page. Every entry points at a real page, section or action.
import {
  AppWindow,
  BarChart3,
  Bot,
  BrainCircuit,
  Briefcase,
  CalendarClock,
  Code2,
  Database,
  FileText,
  FolderOpen,
  Globe,
  Image,
  LayoutGrid,
  ListChecks,
  MessageSquare,
  Mic,
  MousePointerClick,
  Network,
  Search,
  ShieldCheck,
  Sparkles,
  Video,
  Workflow,
  Wrench,
  BookOpen,
  History,
  Settings,
} from 'lucide-react'

/** Top bar items: [id, label, icon, action] — action is { view } (app page), { section } (scroll) or { fn }. */
export const NAV = [
  ['home', 'Home', LayoutGrid, { section: 'jh-top' }],
  ['chat', 'AI Chat', MessageSquare, { view: 'workspace' }],
  ['voice', 'Voice Assistant', Mic, { section: 'jh-voice' }],
  ['agents', 'Agents', Bot, { view: 'agent-control' }],
  ['automation', 'Automation', Workflow, { view: 'jobs' }],
  ['projects', 'Projects', FolderOpen, { section: 'jh-productivity' }],
  ['tools', 'Tools', Wrench, { view: 'agent-control', page: 'tools' }],
  ['knowledge', 'Knowledge Base', BookOpen, { view: 'knowledge' }],
  ['history', 'History', History, { section: 'jh-activity' }],
  ['settings', 'Settings', Settings, { view: 'settings' }],
]

/** Section index for the collapsible rail. */
export const SECTIONS = [
  ['jh-top', 'Home'],
  ['jh-chat', 'Ask JARVIS'],
  ['jh-quick', 'Quick access'],
  ['jh-monitor', 'System monitor'],
  ['jh-agents', 'AI agents'],
  ['jh-voice', 'Voice assistant'],
  ['jh-command', 'Command center'],
  ['jh-productivity', 'Productivity'],
  ['jh-activity', 'Recent activity'],
  ['jh-capabilities', 'Capabilities'],
]

export const SUGGESTIONS = [
  { label: 'Analyze my data', mode: 'data', text: 'Analyze my data and summarise the key trends: ' },
  { label: 'Build an application', mode: 'coding', text: 'Help me build an application that ' },
  { label: 'Research a topic', mode: 'research', text: 'Research this topic with sources: ' },
  { label: 'Generate code', mode: 'coding', text: 'Write code that ' },
  { label: 'Create a document', mode: 'writer', text: 'Create a document about ' },
  { label: 'Explain a concept', mode: 'learning', text: 'Explain this concept simply: ' },
  { label: 'Automate a task', mode: 'agentic', text: 'Automate this task for me: ' },
]

/**
 * Quick-access cards. `cap` names a capability from /api/chat/capabilities whose state is the card's status;
 * `need` is shown when the integration is missing. open: { view, mode, page, section, tab }.
 */
export const QUICK = [
  {
    id: 'chat',
    title: 'AI Chat',
    icon: MessageSquare,
    text: 'Chat with the orchestrator and its specialists.',
    open: { view: 'workspace' },
    cap: 'model',
  },
  {
    id: 'voice',
    title: 'Voice Assistant',
    icon: Mic,
    text: 'Talk to JARVIS with a natural male voice.',
    open: { section: 'jh-voice' },
    cap: 'neural_voice',
  },
  {
    id: 'agents',
    title: 'Multi-Agent System',
    icon: Network,
    text: '27 specialists with tools, permissions and approvals.',
    open: { view: 'agent-control' },
  },
  {
    id: 'research',
    title: 'AI Research',
    icon: Search,
    text: 'Web research with real, cited sources.',
    open: { chatMode: 'research' },
    cap: 'web_search',
  },
  {
    id: 'code',
    title: 'Code Generator',
    icon: Code2,
    text: 'Working code, tests and a sandbox to run Python.',
    open: { chatMode: 'coding' },
    cap: 'code_execution',
  },
  {
    id: 'data',
    title: 'Data Analyst',
    icon: BarChart3,
    text: 'Statistics, tables and charts from your files.',
    open: { chatMode: 'data' },
    cap: 'data_analysis',
  },
  {
    id: 'docs',
    title: 'Document Generator',
    icon: FileText,
    text: 'Reports, letters and slide decks, ready to use.',
    open: { chatMode: 'writer' },
    cap: 'document_creation',
  },
  {
    id: 'image',
    title: 'Image Generator',
    icon: Image,
    text: 'Create images from a description.',
    open: { chatMode: 'creative' },
    cap: 'image_generation',
  },
  {
    id: 'video',
    title: 'Video Assistant',
    icon: Video,
    text: 'Transcribe and summarise videos on your device.',
    open: { upload: 'video' },
    cap: 'speech_to_text',
  },
  {
    id: 'automation',
    title: 'Automation Center',
    icon: Workflow,
    text: 'Background tasks, schedules and workflows.',
    open: { view: 'jobs' },
  },
  {
    id: 'browser',
    title: 'Browser Assistant',
    icon: MousePointerClick,
    text: 'Let an agent operate web pages for you.',
    open: { missing: 'browser' },
    missing: true,
    need: 'No browser-automation integration is connected to this server. Web pages can still be read with web search and page fetching.',
  },
  {
    id: 'files',
    title: 'File Manager',
    icon: FolderOpen,
    text: 'Your workspace files and saved documents.',
    open: { files: true },
  },
]

/**
 * The 12 home agents, mapped onto the real control-center agents. `fleet` is the agent id whose live status is
 * shown; `jarvis` opens the JARVIS assistant; `missing` explains an integration that does not exist yet.
 */
export const HOME_AGENTS = [
  {
    name: 'Research Agent',
    icon: Search,
    fleet: 'ma-research',
    caps: ['Web search', 'Source citations', 'Knowledge base'],
  },
  { name: 'Coding Agent', icon: Code2, fleet: 'ma-coding', caps: ['Write & debug code', 'Run Python', 'Refactor'] },
  { name: 'Data Analyst Agent', icon: BarChart3, fleet: 'ma-data', caps: ['CSV & Excel', 'Statistics', 'Charts'] },
  { name: 'Web Search Agent', icon: Globe, fleet: 'ma-web', caps: ['Search the web', 'Read pages', 'Compare sources'] },
  {
    name: 'Browser Automation Agent',
    icon: MousePointerClick,
    missing: 'No browser-automation integration is connected, so no agent can click or type on web pages yet.',
    caps: ['Navigate pages', 'Fill forms', 'Extract data'],
  },
  { name: 'Document Agent', icon: FileText, fleet: 'ma-documents', caps: ['PDF & Word', 'Summaries', 'Key facts'] },
  {
    name: 'Image Generation Agent',
    icon: Image,
    fleet: 'ma-image',
    cap: 'image_generation',
    caps: ['Image analysis', 'Descriptions', 'Generation (needs a provider)'],
  },
  { name: 'Video Agent', icon: Video, fleet: 'ma-video', caps: ['Transcripts', 'Key frames', 'Summaries'] },
  {
    name: 'Cybersecurity Agent',
    icon: ShieldCheck,
    fleet: 'ma-security',
    caps: ['Authorized scans', 'Code review', 'Risk reports'],
  },
  {
    name: 'Business Intelligence Agent',
    icon: Briefcase,
    fleet: 'ma-business',
    caps: ['KPIs', 'Market insight', 'Recommendations'],
  },
  {
    name: 'Personal Assistant Agent',
    icon: Sparkles,
    jarvis: true,
    caps: ['Voice & chat', 'Reminders', 'Daily briefing'],
  },
  {
    name: 'Task Planning Agent',
    icon: ListChecks,
    fleet: 'ma-project',
    caps: ['Plans & milestones', 'Task breakdown', 'Status reports'],
  },
]

/** Capability catalogue (section 12). `cap` = live availability from the server; `go` opens where it works. */
export const CAPABILITIES = [
  {
    id: 'intelligence',
    title: 'Intelligence',
    icon: BrainCircuit,
    items: [
      ['Natural-language understanding', { cap: 'model', go: { view: 'workspace' } }],
      ['Context-aware conversations', { cap: 'model', go: { view: 'workspace' } }],
      ['Reasoning and planning', { cap: 'model', go: { chatMode: 'deep' } }],
      ['Memory management', { go: { view: 'memory' } }],
      ['Multi-step problem solving', { cap: 'model', go: { view: 'agent-control' } }],
    ],
  },
  {
    id: 'creation',
    title: 'Creation',
    icon: Sparkles,
    items: [
      ['Code generation', { cap: 'model', go: { chatMode: 'coding' } }],
      ['Image generation', { cap: 'image_generation', go: { chatMode: 'creative' } }],
      ['Document creation', { cap: 'document_creation', go: { chatMode: 'writer' } }],
      ['Presentation generation', { cap: 'document_creation', go: { view: 'jarvis' } }],
      ['Content writing', { cap: 'model', go: { chatMode: 'creative' } }],
    ],
  },
  {
    id: 'automation',
    title: 'Automation',
    icon: Workflow,
    items: [
      ['Browser automation', { missing: 'No browser-automation integration is connected.' }],
      ['Workflow execution', { go: { view: 'jobs' } }],
      ['File management', { go: { files: true } }],
      ['Task scheduling', { go: { view: 'jobs' } }],
      ['Application integration', { go: { view: 'integrations' } }],
    ],
  },
  {
    id: 'analysis',
    title: 'Analysis',
    icon: Database,
    items: [
      ['Data analysis', { cap: 'data_analysis', go: { chatMode: 'data' } }],
      ['Excel and CSV processing', { cap: 'file_analysis', go: { upload: 'file' } }],
      ['PDF understanding', { cap: 'file_analysis', go: { upload: 'file' } }],
      ['Chart generation', { cap: 'data_analysis', go: { chatMode: 'data' } }],
      ['Business insights', { cap: 'model', go: { chatMode: 'business' } }],
    ],
  },
]

export const SHORTCUTS = [
  ['Ctrl K', 'Search everything'],
  ['C', 'Focus the AI input'],
  ['V', 'Start or stop the voice assistant'],
  ['X', 'Focus the command input'],
  ['T', 'Add a task'],
  ['N', 'Write a note'],
  ['?', 'Show these shortcuts'],
]

export const ACTIVITY_TYPES = {
  chat: { label: 'Conversation', icon: MessageSquare },
  file: { label: 'File', icon: FolderOpen },
  agent: { label: 'Agent run', icon: Bot },
  content: { label: 'Generated', icon: Sparkles },
  automation: { label: 'Automation', icon: CalendarClock },
  system: { label: 'System', icon: AppWindow },
}

export function greeting(date = new Date()) {
  const h = date.getHours()
  return h < 5
    ? 'Good night'
    : h < 12
      ? 'Good morning'
      : h < 17
        ? 'Good afternoon'
        : h < 22
          ? 'Good evening'
          : 'Good night'
}

/** Words that make a command sensitive: JARVIS asks before sending these to the server. */
export const SENSITIVE =
  /\b(delete|remove|erase|wipe|destroy|drop|send|email|e-mail|message|text|post|publish|buy|purchase|pay|order|checkout|transfer|execute|run|shutdown|shut down|restart|reboot|format|install|uninstall|kill)\b/i

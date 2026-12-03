// AI Chat answer modes and tools. A mode id is sent with each message (ChatRequest.mode) and changes how the
// backend instructs the orchestrator (backend/app/services/chat_context.py MODES) — nothing here is cosmetic.
import {
  BarChart3,
  BookOpenCheck,
  Bot,
  Brain,
  Briefcase,
  Calculator,
  Code2,
  Eye,
  FileSearch,
  FileText,
  Globe,
  GraduationCap,
  ImagePlus,
  Languages,
  ListChecks,
  Mic,
  Network,
  NotebookPen,
  Palette,
  Search,
  Sparkles,
  SquareTerminal,
  Stethoscope,
  Target,
  Zap,
} from 'lucide-react'

/** primary = shown first in the mode selector; the rest sit under "More modes". */
export const MODES = [
  { id: '', label: 'Auto', icon: Sparkles, hint: 'Picks the best approach for each message', primary: true },
  { id: 'quick', label: 'Instant', icon: Zap, hint: 'Short, direct answers', primary: true },
  { id: 'deep', label: 'Deep reasoning', icon: Brain, hint: 'Careful, step-by-step thinking', primary: true },
  { id: 'research', label: 'Research', icon: Globe, hint: 'Web search with real sources', primary: true },
  { id: 'coding', label: 'Coding', icon: Code2, hint: 'Working code, tests and pitfalls', primary: true },
  { id: 'learning', label: 'Learning', icon: GraduationCap, hint: 'Teaches, then checks understanding', primary: true },
  { id: 'creative', label: 'Creative', icon: Palette, hint: 'Original ideas and drafts', primary: true },
  { id: 'data', label: 'Data analysis', icon: BarChart3, hint: 'Statistics, tables and charts', primary: true },
  { id: 'document', label: 'Document analysis', icon: FileSearch, hint: 'Summary, key facts, risks', primary: true },
  { id: 'vision', label: 'Vision', icon: Eye, hint: 'Understand and compare images', primary: true },
  { id: 'agentic', label: 'Agent', icon: Bot, hint: 'Plans, uses tools, reports back', primary: true },
  { id: 'deepresearch', label: 'Deep research', icon: Search, hint: 'Multi-search report with sources' },
  { id: 'math', label: 'Mathematics', icon: Calculator, hint: 'Every step, formulas, checked answer' },
  { id: 'homework', label: 'Homework helper', icon: BookOpenCheck, hint: 'Step-by-step solutions' },
  { id: 'business', label: 'Business consultant', icon: Briefcase, hint: 'Options, numbers, next actions' },
  { id: 'troubleshoot', label: 'Troubleshooting', icon: Stethoscope, hint: 'Causes, diagnostics, fix' },
  { id: 'problem', label: 'Problem-solving', icon: Target, hint: 'Root cause, options, plan, verify' },
  { id: 'personal', label: 'Personal assistant', icon: ListChecks, hint: 'Plans, checklists, drafts' },
  { id: 'writer', label: 'Document creation', icon: NotebookPen, hint: 'A complete, ready-to-use document' },
  { id: 'translate', label: 'Translation', icon: Languages, hint: 'Faithful translation, format kept' },
  { id: 'diagram', label: 'Diagram', icon: Network, hint: 'Flowcharts and mind maps (Mermaid)' },
  { id: 'run_code', label: 'Code execution', icon: SquareTerminal, hint: 'Writes and runs Python' },
]

export const modeById = (id) => MODES.find((m) => m.id === (id || '')) || MODES[0]

/**
 * Tools panel. `cap` names the entry in GET /api/chat/capabilities `tools`: a tool is offered only when the server
 * reports it available; otherwise it shows the setup step. `action` says what clicking does:
 *   { mode }            turn on an answer mode for the next messages
 *   { mode, pick }      also open the file picker (pick = accept group)
 *   { open }            open a panel (voice, record, slides, quiz, flashcards)
 */
export const TOOLS = [
  {
    id: 'web',
    label: 'Web search',
    icon: Globe,
    cap: 'web_search',
    hint: 'Current facts with sources',
    mode: 'research',
  },
  {
    id: 'deepresearch',
    label: 'Deep research',
    icon: Search,
    cap: 'deep_research',
    hint: 'Several searches, compared, as a report',
    mode: 'deepresearch',
  },
  {
    id: 'files',
    label: 'File analysis',
    icon: FileSearch,
    cap: 'file_analysis',
    hint: 'PDF, Word, Excel, PowerPoint, CSV',
    mode: 'document',
    pick: 'file',
  },
  {
    id: 'imagegen',
    label: 'Image generation',
    icon: ImagePlus,
    cap: 'image_generation',
    hint: 'Create images from a description',
  },
  {
    id: 'data',
    label: 'Data analysis',
    icon: BarChart3,
    cap: 'data_analysis',
    hint: 'Statistics, tables and charts',
    mode: 'data',
  },
  {
    id: 'code',
    label: 'Code execution',
    icon: SquareTerminal,
    cap: 'code_execution',
    hint: 'Writes Python and runs it',
    mode: 'run_code',
  },
  {
    id: 'writer',
    label: 'Document creation',
    icon: FileText,
    cap: 'document_creation',
    hint: 'Reports, letters, plans — or a slide deck',
    mode: 'writer',
    extra: [['slides', 'Slide deck']],
  },
  {
    id: 'translate',
    label: 'Translation',
    icon: Languages,
    cap: 'translation',
    hint: 'Into any of 24 languages',
    mode: 'translate',
  },
  { id: 'math', label: 'Math solver', icon: Calculator, cap: 'math', hint: 'Every step, with formulas', mode: 'math' },
  {
    id: 'voice',
    label: 'Voice tools',
    icon: Mic,
    cap: 'speech_to_text',
    hint: 'Talk, record and transcribe',
    open: 'voice',
    extra: [
      ['voice', 'Conversation'],
      ['record', 'Record'],
    ],
  },
  {
    id: 'diagram',
    label: 'Diagram generation',
    icon: Network,
    cap: 'diagrams',
    hint: 'Flowcharts, sequences, mind maps',
    mode: 'diagram',
  },
  {
    id: 'study',
    label: 'Study tools',
    icon: BookOpenCheck,
    cap: 'math',
    hint: 'Quiz and flashcards from any topic',
    open: 'quiz',
    extra: [
      ['quiz', 'Quiz'],
      ['flashcards', 'Flashcards'],
    ],
  },
]

/** Model selector groups, in order. `kind` comes from the backend (services/chat_models.kind_of). */
export const MODEL_GROUPS = [
  ['advanced', 'Advanced AI'],
  ['fast', 'Fast AI'],
  ['reasoning', 'Reasoning AI'],
  ['vision', 'Vision AI'],
  ['local', 'Local AI'],
  ['custom', 'Custom provider models'],
]

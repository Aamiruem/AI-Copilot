// ALTRON's own pages (/app/altron/<id>), and the words that open them by voice.
import {
  Activity,
  AppWindow,
  Brain,
  BrainCircuit,
  Cpu,
  Database,
  Eye,
  FolderSearch,
  Globe2,
  Mail,
  MessagesSquare,
  Mic,
  Monitor,
  Network,
  Repeat,
  ScrollText,
  Settings2,
  Share2,
  ShieldCheck,
} from 'lucide-react'

// id, name, short name in the menu, icon, other words for it
const ROWS = [
  ['ALTRON'],
  ['core', 'Intelligence Core', 'Core', Cpu, 'command|home|start page'],
  ['brain', 'Super Brain', 'Super Brain', BrainCircuit, 'super brain|brain'],
  ['chat', 'AI Conversation', 'AI Chat', MessagesSquare, 'conversations?|chats?|chat history'],
  ['voice', 'Voice Intelligence', 'Voice', Mic, 'voice(?: settings| center)?'],
  ['This PC'],
  ['pc', 'PC Intelligence', 'PC Control', Monitor, 'pc(?: control)?'],
  ['apps', 'Application Manager', 'Applications', AppWindow, 'app(?:lication)?s?(?: manager)?'],
  ['files', 'File Intelligence', 'Files', FolderSearch, 'files?'],
  ['browser', 'Browser Intelligence', 'Browser', Globe2, 'browser'],
  ['monitor', 'System Monitor', 'System Monitor', Activity, 'speed|monitor|performance'],
  ['Work'],
  ['automation', 'Automation Center', 'Automation', Repeat, 'automations?|workflows?'],
  ['agents', 'AI Agents', 'AI Agents', Network, 'agents?'],
  ['knowledge', 'Knowledge Base', 'Knowledge Base', Database, 'knowledge'],
  ['memory', 'Memory Center', 'Memory', Brain, 'memory|memories'],
  ['mail', 'Inbox', 'Inbox', Mail, 'mail|gmail inbox'],
  ['social', 'Social media', 'Social', Share2, 'social'],
  ['eyes', 'Eyes', 'Eyes', Eye, 'camera'],
  ['Control'],
  ['log', 'Activity Logs', 'Activity History', ScrollText, 'logs?|activity(?: (?:log|history))?|history'],
  ['security', 'Security Center', 'Security', ShieldCheck, 'security|permissions'],
  ['settings', 'Settings', 'Settings', Settings2, 'altron settings'],
]

/** What each page is for, and orders that fit it. Every order in `say` works as it stands. */
export const PAGES = {
  core: { say: ['What is happening on my PC', 'Volume 40'] },
  brain: { say: ['Handle my daily tasks', 'Prepare my work environment'] },
  chat: { about: 'Ask anything. Every conversation is kept and can be opened again.', say: ['New conversation'] },
  voice: { say: ['Always listen', 'Learn my voice'] },
  pc: { say: ['Volume 40', 'Take a screenshot', 'Prepare my work environment'] },
  apps: { about: 'Every program on this PC: open, switch to or close it.', say: ['Open Calculator', 'Show numbers'] },
  files: { about: 'Find, open, rename, sort and convert your files. Nothing is deleted.', say: ['Find my PDF files'] },
  browser: { about: 'Open, search, read and research the web.', say: ['Open my browser', 'Search Google for AI news'] },
  monitor: { about: 'Live readings of this PC and what slows it down.', say: ['Speed up my PC', 'Clean temp files'] },
  automation: { about: 'Work that runs by itself, on one phrase or on a schedule.', say: ['Show numbers'] },
  agents: { say: ['Press Research Agent', 'Press Coding Agent'] },
  knowledge: {
    about: 'Your documents, searched and answered with their sources.',
    say: ['Show numbers', 'Scroll down'],
  },
  memory: { about: 'What ALTRON keeps in mind about you and your work.', say: ['Remember that my office opens at 9'] },
  mail: {
    about: 'What needs a reply, with drafts you approve before they go.',
    say: ['Connect Gmail', 'Show numbers'],
  },
  social: {
    about: 'One order becomes checked posts for every channel. They wait for your OK.',
    say: ['Connect Telegram', 'Connect Instagram'],
  },
  eyes: {
    about: 'Show me an object, a screen or a photo and ask about it.',
    say: ['What do you see', 'Close your eyes'],
  },
  log: { about: 'Everything ALTRON did, and what did not work.', say: ['Press Failed', 'Press Refresh'] },
  security: { about: 'What ALTRON may use, and how to stop it at once.', say: ['Stop everything'] },
  settings: {
    about: 'The look, the way of working and the AI brain.',
    say: ['Blue theme', 'Red theme', 'Commander mode'],
  },
}

export const GROUPS = ROWS.reduce((out, [id, name, short, icon, words]) => {
  if (!name) return [...out, { name: id, items: [] }]
  out.at(-1).items.push({ id, name, short, icon, words })
  return out
}, [])
export const SECTIONS = GROUPS.flatMap((g) => g.items)
const OLD = { home: 'core', speed: 'monitor' } // names of earlier versions, still used in links and saved tabs

export const sectionId = (id) => {
  const s = OLD[id] || id
  return SECTIONS.some((x) => x.id === s) ? s : 'core'
}

/** "open the memory center", "go to voice", "show the files section" -> the section, or null.
 *  A short name needs "go to" or the word section or page, because "open files" can also mean the PC's own. */
export function sectionFrom(said) {
  const m = said
    .toLowerCase()
    .match(/^(open|show(?: me)?|go (?:back )?to|switch to) (?:the |my |your )?(.+?)( section| page| tab)?$/)
  if (!m) return null
  const free = m[3] || /^(?:go|switch)/.test(m[1])
  return (
    SECTIONS.find(
      (s) => m[2] === s.name.toLowerCase() || (free && new RegExp(`^(?:${s.words}|${s.short})$`, 'i').test(m[2])),
    ) || null
  )
}

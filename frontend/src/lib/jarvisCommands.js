// JARVIS quick-command buttons, shared by the JARVIS console and the floating JARVIS panel.
// send: text sent to JARVIS as-is · fill: puts a starter phrase in the input for you to finish ·
// special: handled by the caller (briefing, open the JARVIS page).
import { api, apiBlob } from './api'
import {
  Bot,
  Clapperboard,
  Calculator,
  CalendarDays,
  Clock,
  CloudSun,
  Coffee,
  Coins,
  Cpu,
  Dices,
  FileQuestion,
  Github,
  Globe,
  Laugh,
  Mail,
  Music,
  Newspaper,
  Presentation,
  NotebookPen,
  Search,
  Shield,
  Sunrise,
  Timer,
  Youtube,
  Activity,
  AlertTriangle,
  HardDrive,
  MonitorCog,
  Power,
} from 'lucide-react'

export const JARVIS_GROUPS = [
  {
    title: 'Info',
    items: [
      { label: 'Time', icon: Clock, send: 'What time is it?' },
      { label: 'Date', icon: CalendarDays, send: "What is today's date?" },
      { label: 'Weather', icon: CloudSun, send: 'Weather' },
      { label: 'News', icon: Newspaper, send: 'Latest news' },
      { label: 'System', icon: Cpu, send: 'System status' },
    ],
  },
  {
    title: 'My PC',
    items: [
      { label: 'Understand my PC', icon: MonitorCog, send: 'JARVIS, understand my PC' },
      { label: "What's slowing it", icon: Activity, send: 'What is slowing down my computer?' },
      { label: 'Top apps', icon: Cpu, send: 'Which application is consuming the most resources?' },
      { label: 'Storage left', icon: HardDrive, send: 'How much storage is remaining?' },
      { label: 'Startup apps', icon: Power, send: 'What applications start automatically?' },
      { label: 'Recent errors', icon: AlertTriangle, send: 'What errors have occurred recently?' },
    ],
  },
  {
    title: 'Creator',
    items: [{ label: 'Content opportunities', icon: Clapperboard, send: 'Find five YouTube topics for my channel' }],
  },
  {
    title: 'Productivity',
    items: [
      { label: 'Briefing', icon: Sunrise, special: 'briefing' },
      { label: 'Timer 5 min', icon: Timer, send: 'Set a timer for 5 minutes' },
      { label: 'Focus 25 min', icon: Coffee, send: 'Set a timer for 25 minutes' },
      { label: 'Remind me…', icon: NotebookPen, fill: 'Remind me to ' },
      { label: 'Presentation…', icon: Presentation, fill: 'Make a presentation about ' },
    ],
  },
  {
    title: 'Knowledge',
    items: [
      { label: 'Explain…', icon: Bot, fill: 'Explain ' },
      { label: 'Who is…', icon: FileQuestion, fill: 'Who is ' },
      { label: 'Define…', icon: Search, fill: 'Define ' },
      { label: 'Calculate…', icon: Calculator, fill: 'Calculate ' },
    ],
  },
  {
    title: 'Apps & web',
    items: [
      { label: 'YouTube', icon: Youtube, send: 'Open YouTube' },
      { label: 'Google', icon: Globe, send: 'Open Google' },
      { label: 'Gmail', icon: Mail, send: 'Open Gmail' },
      { label: 'GitHub', icon: Github, send: 'Open GitHub' },
      { label: 'GitHub search…', icon: Github, fill: 'Search GitHub for ' },
      { label: 'Music', icon: Music, send: 'Play lo-fi music on YouTube' },
      { label: 'Calculator app', icon: Calculator, send: 'Open calculator' },
      { label: 'Notepad', icon: NotebookPen, send: 'Open notepad' },
      { label: 'Cyber Command', icon: Shield, send: 'Open cyber' },
    ],
  },
  {
    title: 'Fun',
    items: [
      { label: 'Joke', icon: Laugh, send: 'Tell me a joke' },
      { label: 'Flip a coin', icon: Coins, send: 'Flip a coin' },
      { label: 'Roll a die', icon: Dices, send: 'Roll a dice' },
    ],
  },
]

/** The compact set shown in the floating panel. */
export const JARVIS_DOCK_BUTTONS = ['Time', 'Weather', 'News', 'Briefing', 'Timer 5 min', 'Joke', 'System', 'Explain…']
  .map((label) => JARVIS_GROUPS.flatMap((g) => g.items).find((i) => i.label === label))
  .filter(Boolean)

/**
 * Presentation maker (from JARVIS-MARK5's Powerpointer): the server writes the .pptx, the browser saves it.
 * Resolves to { name, seconds }.
 */
export async function downloadPresentation(topic) {
  const t0 = Date.now()
  const blob = await apiBlob('/api/jarvis/presentation', { json: { topic }, timeout: 180000 })
  const name = `${
    topic
      .replace(/[^A-Za-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'presentation'
  }.pptx`
  const url = URL.createObjectURL(blob)
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
  return { name, seconds: Math.max(1, Math.round((Date.now() - t0) / 1000)) }
}

/** "Stop all publishing": takes effect on the server at once. Resuming always needs a click in Creator Studio. */
export async function stopAllPublishing() {
  await api('/api/social/publishing', { method: 'POST', json: { paused: true } })
  window.dispatchEvent(new Event('publishing-changed'))
}

/** "Stop all automations": publishing off, Social autopilot off, running packages pause after their step. */
export async function emergencyStop() {
  const r = await api('/api/creator/emergency-stop', { method: 'POST' })
  window.dispatchEvent(new Event('publishing-changed'))
  return r
}

/** Hand a spoken "prepare a YouTube tutorial on …" to Creator Studio, which starts the package when it opens. */
export function queueCreatorStart(a) {
  sessionStorage.setItem('creator.start', JSON.stringify({ topic: a.topic, language: a.language, full: a.full }))
  sessionStorage.setItem('creator.tab', 'pipeline')
  window.dispatchEvent(new Event('creator-queue')) // picked up at once if Creator Studio is already open
}

/** Execute client-side actions returned by /api/jarvis/ask. Returns URLs the browser blocked (popup blocker). */
export function runJarvisActions(actions, { go, speak, toast, onTimer }) {
  const blocked = []
  for (const a of actions || []) {
    if (a.type === 'open_url') {
      const w = window.open(a.url, '_blank', 'noopener')
      if (!w) blocked.push(a.url)
    } else if (a.type === 'navigate') {
      if (a.tab) sessionStorage.setItem(`${a.view}.tab`, a.tab)
      if (a.command) sessionStorage.setItem(`${a.view}.command`, a.command)
      if (a.view === 'creator') window.dispatchEvent(new Event('creator-queue'))
      go(a.view)
    } else if (a.type === 'creator_start') {
      queueCreatorStart(a)
      go('creator')
    } else if (a.type === 'emergency_stop') {
      emergencyStop().then(
        (r) => toast.ok(r.summary),
        (e) => toast.err(`Emergency stop failed: ${e.message}`),
      )
    } else if (a.type === 'publishing_stop') {
      stopAllPublishing().then(
        () => toast.ok('All publishing stopped.'),
        (e) => toast.err(`Could not stop publishing: ${e.message}`),
      )
    } else if (a.type === 'timer') {
      onTimer?.(a)
      setTimeout(() => {
        const say = a.label === 'Timer' ? 'Your timer is done.' : `Reminder: ${a.label}.`
        toast.ok(say)
        speak?.(say)
        try {
          if ('Notification' in window && Notification.permission === 'granted')
            new Notification('JARVIS', { body: say })
        } catch {
          /* notifications unavailable */
        }
      }, a.seconds * 1000)
      try {
        if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission()
      } catch {
        /* ignore */
      }
    } else if (a.type === 'presentation') {
      downloadPresentation(a.topic).then(
        ({ name }) => toast.ok(`Presentation ready: ${name}`),
        (e) => toast.err(`Presentation failed: ${e.message}`),
      )
    } else if (a.type === 'launch_app') {
      if (window.copilotDesktop?.launchApp) {
        window.copilotDesktop.launchApp(a.app).then((r) => !r?.ok && toast.err(r?.error || 'Could not open the app'))
      } else {
        toast.err(`Opening ${a.label} works in the Autopilot desktop app (browsers cannot start programs).`)
      }
    }
  }
  return blocked
}

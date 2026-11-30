// JARVIS quick-command buttons, shared by the JARVIS console and the floating JARVIS panel.
// send: text sent to JARVIS as-is · fill: puts a starter phrase in the input for you to finish ·
// special: handled by the caller (briefing, open the JARVIS page).
import {
  Bot,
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
  NotebookPen,
  Search,
  Shield,
  Sunrise,
  Timer,
  Youtube,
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
    title: 'Productivity',
    items: [
      { label: 'Briefing', icon: Sunrise, special: 'briefing' },
      { label: 'Timer 5 min', icon: Timer, send: 'Set a timer for 5 minutes' },
      { label: 'Focus 25 min', icon: Coffee, send: 'Set a timer for 25 minutes' },
      { label: 'Remind me…', icon: NotebookPen, fill: 'Remind me to ' },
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

/** Execute client-side actions returned by /api/jarvis/ask. Returns URLs the browser blocked (popup blocker). */
export function runJarvisActions(actions, { go, speak, toast, onTimer }) {
  const blocked = []
  for (const a of actions || []) {
    if (a.type === 'open_url') {
      const w = window.open(a.url, '_blank', 'noopener')
      if (!w) blocked.push(a.url)
    } else if (a.type === 'navigate') {
      go(a.view)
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

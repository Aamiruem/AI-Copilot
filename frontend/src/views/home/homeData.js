// Static configuration for the home page: the suggestion chips under the ask box and the greeting.
import { BarChart3, CalendarClock, Code2, FileText, Search, Workflow } from 'lucide-react'

export const SUGGESTIONS = [
  {
    label: 'Plan my day',
    mode: 'agentic',
    icon: CalendarClock,
    color: '#4f7cff',
    text: 'Plan my day: look at my open tasks and reminders and give me a short schedule with priorities.',
  },
  {
    label: 'Research a topic',
    mode: 'research',
    icon: Search,
    color: '#0891b2',
    text: 'Research this topic with sources: ',
  },
  {
    label: 'Write an email',
    mode: 'writer',
    icon: FileText,
    color: '#a855f7',
    text: 'Write a short, professional email to ',
  },
  { label: 'Build an app', mode: 'coding', icon: Code2, color: '#16a34a', text: 'Help me build an application that ' },
  {
    label: 'Analyze my data',
    mode: 'data',
    icon: BarChart3,
    color: '#d97706',
    text: 'Analyze my data and summarise the key trends: ',
  },
  { label: 'Automate a task', mode: 'agentic', icon: Workflow, color: '#ef4444', text: 'Automate this task for me: ' },
]

/**
 * Quick-access cards. `cap` names a capability from /api/chat/capabilities whose state is the card's status;
 * `need` is shown when the integration is missing. open: { view, mode, page, section, tab }.
 */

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

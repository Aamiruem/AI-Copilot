// UltraCRM (view `crm`): WhatsApp AI inbox, leads, deals pipeline, customers 360, tickets with SLAs, tasks and
// follow-ups, the voice/text CRM assistant and automation settings. Built on the support module's customers,
// leads, tickets and catalog. Without WhatsApp credentials everything runs in a clearly labelled sandbox.
import {
  Bot,
  ClipboardList,
  Columns3,
  LayoutDashboard,
  ListTodo,
  MessagesSquare,
  Settings2,
  Target,
  Users,
} from 'lucide-react'
import { useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { Assistant } from './Assistant'
import { Customers } from './Customers'
import { Dashboard } from './Dashboard'
import { Inbox } from './Inbox'
import { Leads } from './Leads'
import { Pipeline } from './Pipeline'
import { Settings } from './Settings'
import { Tasks } from './Tasks'
import { Tickets } from './Tickets'
import './crm.css'

const TABS = [
  ['dashboard', 'Dashboard', LayoutDashboard],
  ['inbox', 'Inbox', MessagesSquare],
  ['leads', 'Leads', Target],
  ['pipeline', 'Pipeline', Columns3],
  ['customers', 'Customers', Users],
  ['tickets', 'Tickets', ClipboardList],
  ['tasks', 'Tasks', ListTodo],
  ['assistant', 'Assistant', Bot],
  ['settings', 'Settings', Settings2],
]
const IDS = new Set(TABS.map(([id]) => id))

function take(key) {
  try {
    const v = sessionStorage.getItem(key)
    sessionStorage.removeItem(key)
    return v
  } catch {
    return null
  }
}

export function CrmStudio() {
  const [tab, setTab] = useState(() => {
    const t = take('crm.tab')
    return IDS.has(t) ? t : 'dashboard'
  })
  const [command] = useState(() => take('crm.command') || '')
  const [focus, setFocus] = useState({}) // {conversation, customer} handed between tabs

  const open = (t, f = {}) => {
    setFocus(f)
    setTab(t)
  }

  return (
    <div className="crm">
      <PageHeader id="crm" cards={false} />
      <div className="crm-tabs" role="tablist" aria-label="CRM sections">
        {TABS.map(([id, label, Icon]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={`crm-tab${tab === id ? ' active' : ''}`}
            onClick={() => open(id)}
          >
            <Icon size={15} aria-hidden="true" /> {label}
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={TABS.find(([id]) => id === tab)[1]}>
        {tab === 'dashboard' && <Dashboard open={open} />}
        {tab === 'inbox' && (
          <Inbox initial={focus.conversation} openCustomer={(id) => open('customers', { customer: id })} />
        )}
        {tab === 'leads' && <Leads open={open} />}
        {tab === 'pipeline' && <Pipeline />}
        {tab === 'customers' && <Customers initial={focus.customer} open={open} />}
        {tab === 'tickets' && <Tickets />}
        {tab === 'tasks' && <Tasks />}
        {tab === 'assistant' && <Assistant initial={command} />}
        {tab === 'settings' && <Settings openInbox={(id) => open('inbox', { conversation: id })} />}
      </div>
    </div>
  )
}

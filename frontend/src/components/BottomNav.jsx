import { LayoutGrid, ListTodo, Menu, MessagesSquare, Orbit } from 'lucide-react'
import { useI18n } from '../lib/i18n'

const ITEMS = [
  ['overview', 'Home', LayoutGrid],
  ['workspace', 'Chat', MessagesSquare],
  ['jarvis', 'JARVIS', Orbit],
  ['jobs', 'Tasks', ListTodo],
]

/** Phone navigation (shown under 760px): the four most-used places and the full menu, JARVIS raised in the middle. */
export function BottomNav({ view, go, openMenu }) {
  const { t } = useI18n()
  return (
    <nav className="bottom-nav" aria-label={t('Main navigation')}>
      {ITEMS.map(([id, label, Icon]) => (
        <button
          key={id}
          className={`${view === id ? 'on' : ''} ${id === 'jarvis' ? 'fab' : ''}`}
          aria-current={view === id ? 'page' : undefined}
          onClick={() => go(id)}
        >
          <span className="ico">
            <Icon size={id === 'jarvis' ? 24 : 20} />
          </span>
          <span className="lbl">{t(label)}</span>
        </button>
      ))}
      <button onClick={openMenu} aria-label={t('Open menu')}>
        <span className="ico">
          <Menu size={20} />
        </span>
        <span className="lbl">{t('Menu')}</span>
      </button>
    </nav>
  )
}

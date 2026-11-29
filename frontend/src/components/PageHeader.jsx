import { ArrowRight, MessageSquarePlus } from 'lucide-react'
import { useI18n } from '../lib/i18n'
import { live } from '../lib/live'
import { PAGES } from '../lib/pages'

/** Coloured icon tile for a page (used in headers and heroes). */
export function PageIcon({ id, size = 26 }) {
  const page = PAGES[id]
  if (!page) return null
  const Icon = page.icon
  return (
    <span className="page-icon" style={{ '--hue': page.hue }} aria-hidden="true">
      <Icon size={size} />
    </span>
  )
}

function runAction(action) {
  if (!action) return
  if (action.href) window.open(action.href, '_blank', 'noopener')
  else if (action.view) live.emit({ type: 'navigate', data: { view: action.view } })
  else live.emit({ type: 'compose', data: { text: action.prompt, agent: action.agent || 'auto' } })
}

/** Page header from the registry: coloured icon, eyebrow, title, subtitle, optional actions (children). */
export function PageHeader({ id, sub, children, cards = true }) {
  const { t } = useI18n()
  const page = PAGES[id]
  if (!page) return null
  return (
    <>
      <header className="page-head fancy" style={{ '--hue': page.hue }}>
        <div className="page-head-main">
          <PageIcon id={id} />
          <div>
            <div className="eyebrow">{t(page.eyebrow)}</div>
            <h1>{t(page.title)}</h1>
            <p className="sub">{sub ?? t(page.sub)}</p>
          </div>
        </div>
        {children && <div className="page-head-actions">{children}</div>}
      </header>
      {cards && <PageHighlights id={id} />}
    </>
  )
}

/** Three "what you can do here" cards. Each one opens a page or prepares a prompt in AI Chat. */
export function PageHighlights({ id }) {
  const { t } = useI18n()
  const page = PAGES[id]
  if (!page?.cards?.length) return null
  return (
    <section className="highlights" aria-label={t('What you can do here')}>
      {page.cards.map((c) => {
        const Icon = c.icon
        const body = (
          <>
            <span className="highlight-icon" aria-hidden="true">
              <Icon size={22} />
            </span>
            <span className="highlight-text">
              <b>{t(c.title)}</b>
              <span>{t(c.text)}</span>
            </span>
            {c.action && (
              <span className="highlight-cta">
                {c.action.prompt ? <MessageSquarePlus size={15} /> : null}
                {t(c.action.label)}
                <ArrowRight size={15} />
              </span>
            )}
          </>
        )
        return c.action ? (
          <button key={c.title} className="highlight" style={{ '--hue': c.hue }} onClick={() => runAction(c.action)}>
            {body}
          </button>
        ) : (
          <div key={c.title} className="highlight static" style={{ '--hue': c.hue }}>
            {body}
          </div>
        )
      })}
    </section>
  )
}

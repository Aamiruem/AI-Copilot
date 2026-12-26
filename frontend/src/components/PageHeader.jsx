import { ArrowRight, MessageSquarePlus } from 'lucide-react'
import { useI18n } from '../lib/i18n'
import { live } from '../lib/live'
import { CATEGORY_OF, NAV_ITEM, pageHue } from '../lib/nav'
import { PAGES } from '../lib/pages'
import { AppMark } from './AppMark'

/** Coloured icon tile for a page (used in headers and heroes). */
export function PageIcon({ id, size = 26 }) {
  const page = PAGES[id]
  if (!page) return null
  const Icon = NAV_ITEM[id]?.icon || page.icon
  return (
    <span className="page-icon has-mark" style={{ '--hue': pageHue(id, page.hue) }} aria-hidden="true">
      <AppMark id={id} Icon={Icon} size={Math.round(size * 2.15)} />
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
      <header className="page-head fancy" style={{ '--hue': pageHue(id, page.hue) }}>
        <div className="page-head-left">
          <div className="page-head-main">
            <PageIcon id={id} />
            <div>
              <div className="eyebrow">{t(CATEGORY_OF[id]?.label || page.eyebrow)}</div>
              <h1>{t(page.title)}</h1>
              <p className="sub">{sub ?? t(page.sub)}</p>
            </div>
          </div>
          {children && <div className="page-head-actions">{children}</div>}
        </div>
        <HeaderArt id={id} />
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

/**
 * Illustration for every page header, in the style of the dashboard's orbit art: the page's own icon at the
 * centre, orbit rings in its colour, and three chips naming what the page is for (its highlight cards).
 */
export function HeaderArt({ id }) {
  const { t } = useI18n()
  const page = PAGES[id]
  if (!page) return null
  const Icon = NAV_ITEM[id]?.icon || page.icon
  return (
    <div className="head-art" aria-hidden="true">
      <span className="ring r1" />
      <span className="ring r2" />
      <span className="ring r3" />
      <span className="core">
        <Icon size={28} />
      </span>
      {(page.cards || []).slice(0, 3).map((c, i) => {
        const CardIcon = c.icon
        return (
          <span key={c.title} className={`sat s${i}`} style={{ '--hue': c.hue }}>
            <CardIcon size={14} />
            {t(c.title)}
          </span>
        )
      })}
    </div>
  )
}

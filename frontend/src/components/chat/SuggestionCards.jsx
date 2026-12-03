import { SUGGESTIONS } from '../../lib/chatSuggestions'
import { useI18n } from '../../lib/i18n'
import { modeById } from '../../lib/chatModes'

/** "What would you like to do?" — configurable starting points (lib/chatSuggestions.js). */
export function SuggestionCards({ onPick, items = SUGGESTIONS }) {
  const { t } = useI18n()
  return (
    <section className="ac-suggest" aria-labelledby="ac-suggest-h">
      <div className="ac-suggest-head">
        <h2 id="ac-suggest-h">{t('What would you like to do?')}</h2>
        <p>{t('Choose a starting point or write your own prompt.')}</p>
      </div>
      <div className="ac-suggest-grid">
        {items.map((s) => {
          const Icon = s.icon
          const mode = s.mode ? modeById(s.mode) : null
          return (
            <button key={s.id} className={`ac-card tone-${s.tone}`} onClick={() => onPick(s)}>
              <span className="ac-card-ico" aria-hidden="true">
                <Icon size={18} />
              </span>
              <span className="ac-card-text">
                <b>{t(s.title)}</b>
                <small>{t(s.text)}</small>
              </span>
              {mode && mode.id && <span className="ac-card-mode">{t(mode.label)}</span>}
            </button>
          )
        })}
      </div>
    </section>
  )
}

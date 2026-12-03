import { ArrowRight, Clock } from 'lucide-react'
import { timeAgo } from '../../lib/agents'
import { FEATURES } from '../../lib/chatSuggestions'
import { useI18n } from '../../lib/i18n'
import { AiOrb } from './AiOrb'
import { SuggestionCards } from './SuggestionCards'

const greeting = () => {
  const h = new Date().getHours()
  return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

/**
 * New-chat screen: animated AI orb, heading, the four feature cards, "pick up where you left off" (the user's real
 * recent chats) and the starting-point suggestions. Every card calls onStart(item) which fills the composer, turns on
 * the card's answer mode and, for file cards, opens the file picker.
 */
export function WelcomeScreen({ name, onStart, recent = [], onOpenConversation, showSuggestions = true }) {
  const { t } = useI18n()
  return (
    <div className="ac-welcome">
      <div className="ac-hero">
        <AiOrb size={112} hero />
        <div className="ac-eyebrow">{t('Your intelligent AI assistant')}</div>
        <h1 className="ac-h1">
          {name ? (
            <>
              <span className="ac-grad-text">
                {t(greeting())}, {name}.
              </span>{' '}
            </>
          ) : (
            <span className="ac-grad-text">{t('Hello!')} </span>
          )}
          {t('How can I help you today?')}
        </h1>
        <p className="ac-sub">
          {t(
            'Ask anything, explore ideas, solve complex problems, create content, analyze files, and accomplish more with intelligent AI assistance.',
          )}
        </p>
      </div>

      <div className="ac-features" role="list">
        {FEATURES.map((f) => {
          const Icon = f.icon
          return (
            <button key={f.id} role="listitem" className={`ac-feature tone-${f.tone}`} onClick={() => onStart(f)}>
              <span className="ac-feature-ico" aria-hidden="true">
                <Icon size={20} />
              </span>
              <b>{t(f.title)}</b>
              <span className="ac-feature-text">{t(f.text)}</span>
              <span className="ac-feature-try">
                “{t(f.prompt)}” <ArrowRight size={13} aria-hidden="true" />
              </span>
            </button>
          )
        })}
      </div>

      {recent.length > 0 && (
        <div className="ac-resume">
          <span className="ac-resume-label">
            <Clock size={14} aria-hidden="true" /> {t('Pick up where you left off')}
          </span>
          {recent.map((c) => (
            <button key={c.id} className="ac-resume-chip" onClick={() => onOpenConversation(c.id)}>
              <b>{c.title}</b>
              <small>{timeAgo(c.updated_at)}</small>
            </button>
          ))}
        </div>
      )}

      {showSuggestions && <SuggestionCards onPick={onStart} />}
    </div>
  )
}

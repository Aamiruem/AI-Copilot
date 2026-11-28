import { BarChart3 } from 'lucide-react'
import { analyticsConfigured, setConsent, useConsent } from '../lib/analytics'
import { useI18n } from '../lib/i18n'

/** Asks once for analytics consent. Equal-weight choices; nothing loads until "Accept". */
export function ConsentBanner() {
  const consent = useConsent()
  const { t } = useI18n()
  if (!analyticsConfigured || consent) return null
  return (
    <section className="consent" role="region" aria-label={t('Privacy & analytics')}>
      <BarChart3 size={18} aria-hidden="true" />
      <p>
        <b>{t('Privacy & analytics')}.</b>{' '}
        {t(
          'With your permission we use Google Analytics to see which features are used, so we can improve them. No chat content is ever sent.',
        )}
      </p>
      <div className="consent-actions">
        <button className="btn ghost sm" onClick={() => setConsent('denied')}>
          {t('Decline')}
        </button>
        <button className="btn ghost sm" onClick={() => setConsent('granted')}>
          {t('Accept')}
        </button>
      </div>
    </section>
  )
}

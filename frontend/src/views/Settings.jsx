import {
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Languages,
  Monitor,
  Moon,
  Palette,
  PlugZap,
  Sun,
  XCircle,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { analyticsConfigured, setConsent, useConsent } from '../lib/analytics'
import { checkHealth, getApiBase, setApiBase } from '../lib/api'
import { BRAND } from '../lib/brand'
import { LANGUAGES, setLang, useI18n } from '../lib/i18n'
import { ACCENTS, getTheme, onThemeChange, setAccent, setThemeMode } from '../lib/theme'

export function Settings({ system, onSaved, go }) {
  const [base, setBase] = useState(getApiBase())
  const [result, setResult] = useState(null)
  const [testing, setTesting] = useState(false)
  const [theme, setTheme] = useState(getTheme())
  const { t, lang } = useI18n()
  const consent = useConsent()
  useEffect(() => onThemeChange(setTheme), [])

  async function save(e) {
    e.preventDefault()
    setTesting(true)
    setApiBase(base)
    const info = await checkHealth()
    setTesting(false)
    if (info) {
      setResult({ ok: true, text: `Connected to ${info.service} v${info.version} · provider ${info.provider}` })
      onSaved()
    } else {
      setResult({ ok: false, text: `No ${BRAND.name} server answered at ${getApiBase()}.` })
    }
  }

  return (
    <div className="page narrow">
      <header className="page-head">
        <div>
          <div className="eyebrow">Configuration</div>
          <h1>Settings</h1>
          <p className="sub">Appearance and connection settings are stored in this browser or desktop app.</p>
        </div>
      </header>

      <section className="panel stack">
        <div className="panel-head">
          <h3>
            <Languages size={16} /> {t('Language')}
          </h3>
        </div>
        <p className="muted" style={{ margin: 0 }}>
          {t('Interface language and the language agents answer in.')} Voice input and read-aloud follow it too.
        </p>
        <div className="seg" role="radiogroup" aria-label={t('Language')}>
          {LANGUAGES.map((l) => (
            <button
              key={l.id}
              role="radio"
              aria-checked={lang === l.id}
              className={lang === l.id ? 'on' : ''}
              onClick={() => setLang(l.id)}
              lang={l.id}
            >
              {l.label}
            </button>
          ))}
        </div>
      </section>

      <section className="panel stack">
        <div className="panel-head">
          <h3>
            <Palette size={16} /> {t('Appearance')}
          </h3>
        </div>
        <div className="field">
          <span>{t('Theme')}</span>
          <div className="seg" role="radiogroup" aria-label="Theme">
            {[
              ['dark', 'Dark', Moon],
              ['light', 'Light', Sun],
              ['system', 'System', Monitor],
            ].map(([id, label, Icon]) => (
              <button
                key={id}
                role="radio"
                aria-checked={theme.mode === id}
                className={theme.mode === id ? 'on' : ''}
                onClick={() => setThemeMode(id)}
              >
                <Icon size={13} /> {label}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <span>Accent color</span>
          <div className="swatches" role="radiogroup" aria-label="Accent color">
            {ACCENTS.map((a) => (
              <button
                key={a.id}
                role="radio"
                aria-checked={theme.accent.toLowerCase() === a.color}
                aria-label={a.label}
                title={a.label}
                className={`swatch ${theme.accent.toLowerCase() === a.color ? 'on' : ''}`}
                style={{ background: a.color }}
                onClick={() => setAccent(a.color)}
              />
            ))}
            <label className="toggle" title="Pick any color">
              <input
                type="color"
                value={theme.accent}
                onChange={(e) => setAccent(e.target.value)}
                aria-label="Custom accent color"
                style={{ width: 34, height: 34, padding: 0, borderRadius: 10, appearance: 'auto' }}
              />
              Custom
            </label>
          </div>
        </div>
        <div className="row" aria-hidden="true" title="Preview">
          <small className="muted">Preview:</small>
          <span className="btn primary sm">Primary</span>
          <span className="btn ghost sm">Secondary</span>
          <span className="chip cyan">Accent chip</span>
          <span className="state on" style={{ marginLeft: 0 }}>
            Connected
          </span>
        </div>
      </section>

      <form className="panel stack" onSubmit={save}>
        <div className="panel-head">
          <h3>
            <PlugZap size={16} /> Backend connection
          </h3>
        </div>
        <label className="field">
          API base URL
          <input value={base} onChange={(e) => setBase(e.target.value)} placeholder="http://127.0.0.1:8000" />
        </label>
        <small className="muted">If you point this at a different server you will need to sign in there.</small>
        <button className="btn primary" disabled={testing}>
          {testing ? 'Testing…' : 'Save & test connection'}
        </button>
        {result && (
          <div className={`result-line ${result.ok ? 'ok' : 'bad'}`}>
            {result.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />} {result.text}
          </div>
        )}
      </form>

      <section className="panel stack">
        <div className="panel-head">
          <h3>
            <BarChart3 size={16} /> {t('Privacy & analytics')}
          </h3>
          {analyticsConfigured && (
            <span className={`state ${consent === 'granted' ? 'on' : 'off'}`}>
              {consent === 'granted' ? t('Allowed') : t('Not allowed')}
            </span>
          )}
        </div>
        {analyticsConfigured ? (
          <>
            <p className="muted" style={{ margin: 0 }}>
              {t(
                'With your permission we use Google Analytics to see which features are used, so we can improve them. No chat content is ever sent.',
              )}{' '}
              Google's script is only loaded after you allow it.
            </p>
            <label className="switch">
              <input
                type="checkbox"
                checked={consent === 'granted'}
                onChange={(e) => setConsent(e.target.checked ? 'granted' : 'denied')}
              />
              <span>{t('Usage analytics')}</span>
            </label>
          </>
        ) : (
          <p className="muted" style={{ margin: 0 }}>
            Usage analytics are not configured for this deployment, so nothing is sent to any analytics service.
          </p>
        )}
      </section>

      <section className="panel stack">
        <div className="panel-head">
          <h3>Language model</h3>
          <span className={`chip ${system?.model_available ? 'green' : 'amber'}`}>
            {system?.model_available ? `${system.provider} · ${system.model}` : 'demo mode'}
          </span>
        </div>
        <p className="muted" style={{ margin: 0 }}>
          Models are configured on the server in <code>backend/.env</code> (keys never reach the browser). Status,
          per-agent models and a setup guide are on the AI Models page.
        </p>
        <div>
          <button className="btn ghost sm" onClick={() => go('models')}>
            Open AI Models <ArrowRight size={14} />
          </button>
        </div>
      </section>
    </div>
  )
}

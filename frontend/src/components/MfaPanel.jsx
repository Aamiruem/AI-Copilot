import { Copy, KeyRound, Loader2, LockKeyhole, RefreshCw, ShieldCheck, ShieldOff } from 'lucide-react'
import { useState } from 'react'
import { adoptSession, api } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { toast } from '../lib/toast'

/** Authenticator-app two-step verification: enrol (QR + manual key), recovery codes, regenerate, turn off. */
export function MfaPanel({ me, onUpdated }) {
  const { t } = useI18n()
  const [setup, setSetup] = useState(null) // { secret, otpauth_uri, qr_svg }
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [codes, setCodes] = useState(null) // recovery codes shown once
  const [action, setAction] = useState(null) // null | 'disable' | 'regenerate'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function run(fn) {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(e.message)
      setCode('')
    } finally {
      setBusy(false)
    }
  }

  const start = () => run(async () => setSetup(await api('/api/auth/mfa/setup', { method: 'POST' })))

  const enable = (e) => {
    e.preventDefault()
    return run(async () => {
      const r = await api('/api/auth/mfa/enable', { method: 'POST', json: { code } })
      adoptSession(r) // other sessions were signed out; this one continues with fresh tokens
      onUpdated(r.user)
      setCodes(r.recovery_codes)
      setSetup(null)
      setCode('')
      toast.ok('Two-step verification is on')
    })
  }

  const submitAction = (e) => {
    e.preventDefault()
    return run(async () => {
      if (action === 'disable') {
        onUpdated(await api('/api/auth/mfa/disable', { method: 'POST', json: { code, password } }))
        toast.ok('Two-step verification is off')
      } else {
        const r = await api('/api/auth/mfa/recovery-codes', { method: 'POST', json: { code } })
        setCodes(r.recovery_codes)
        onUpdated(await api('/api/auth/me'))
      }
      setAction(null)
      setCode('')
      setPassword('')
    })
  }

  async function copyCodes() {
    try {
      await navigator.clipboard.writeText(codes.join('\n'))
      toast.ok(t('Copied to clipboard'))
    } catch {
      toast.err('Copy failed: the browser blocked clipboard access.')
    }
  }

  const codeInput = (
    <label className="field">
      {t('Authenticator code')}
      <input
        className="mono"
        style={{ letterSpacing: '0.3em' }}
        inputMode={action === 'disable' ? 'text' : 'numeric'}
        autoComplete="one-time-code"
        maxLength={action === 'disable' ? 20 : 6}
        required
        value={code}
        onChange={(e) => setCode(action === 'disable' ? e.target.value : e.target.value.replace(/\D/g, '').slice(0, 6))}
      />
      {action === 'disable' && <small className="muted">A recovery code also works here.</small>}
    </label>
  )

  return (
    <section className="panel stack">
      <div className="panel-head">
        <h3>
          <LockKeyhole size={15} /> {t('Two-step verification')}
        </h3>
        <span className={`state ${me.mfa_enabled ? 'on' : 'off'}`}>{me.mfa_enabled ? t('On') : t('Off')}</span>
      </div>
      <p className="muted" style={{ margin: 0 }}>
        Ask for a 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator, Authy,
        1Password…) every time you sign in, including with Google or an email code.
        {me.mfa_enabled && ` ${me.recovery_codes_left} recovery code(s) left.`}
      </p>

      {codes && (
        <div className="recovery-box" role="alert">
          <b>{t('New recovery codes')}</b>
          <p className="small">
            {t(
              'Save these recovery codes somewhere safe. Each works once if you lose your phone. They will not be shown again.',
            )}
          </p>
          <ol className="recovery-codes mono">
            {codes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ol>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn ghost sm" onClick={() => void copyCodes()}>
              <Copy size={14} /> {t('Copy')}
            </button>
            <button className="btn primary sm" onClick={() => setCodes(null)}>
              {t('I have saved them')}
            </button>
          </div>
        </div>
      )}

      {!me.mfa_enabled && !setup && (
        <div>
          <button className="btn primary" onClick={() => void start()} disabled={busy}>
            {busy ? <Loader2 size={15} className="spin" /> : <ShieldCheck size={15} />}{' '}
            {t('Set up two-step verification')}
          </button>
        </div>
      )}

      {setup && (
        <form className="mfa-setup" onSubmit={enable}>
          {/* rendered as an image (not inline markup), so the SVG can never run script */}
          <img
            className="qr"
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(setup.qr_svg)}`}
            alt="QR code for your authenticator app"
            width={200}
            height={200}
          />
          <div className="stack">
            <ol className="small muted" style={{ margin: 0, paddingLeft: 18 }}>
              <li>Open your authenticator app and scan this QR code.</li>
              <li>
                Can't scan? Enter this key:{' '}
                <code className="mono break">{setup.secret.match(/.{1,4}/g).join(' ')}</code>
              </li>
              <li>Type the 6-digit code the app shows.</li>
            </ol>
            {codeInput}
            {error && (
              <div className="alert" role="alert">
                {error}
              </div>
            )}
            <div className="row" style={{ gap: 8 }}>
              <button className="btn primary" disabled={busy || code.length !== 6}>
                {busy ? <Loader2 size={15} className="spin" /> : <ShieldCheck size={15} />} Turn on
              </button>
              <button type="button" className="btn ghost" onClick={() => setSetup(null)}>
                Cancel
              </button>
            </div>
          </div>
        </form>
      )}

      {me.mfa_enabled && !action && (
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn ghost" onClick={() => setAction('regenerate')}>
            <RefreshCw size={15} /> {t('New recovery codes')}
          </button>
          <button className="btn danger" onClick={() => setAction('disable')}>
            <ShieldOff size={15} /> {t('Turn off two-step verification')}
          </button>
        </div>
      )}

      {action && (
        <form className="stack" onSubmit={submitAction}>
          {action === 'disable' && me.has_password && (
            <label className="field">
              <span>
                <KeyRound size={13} /> Current password
              </span>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
              />
            </label>
          )}
          {codeInput}
          {error && (
            <div className="alert" role="alert">
              {error}
            </div>
          )}
          <div className="row" style={{ gap: 8 }}>
            <button className={`btn ${action === 'disable' ? 'danger' : 'primary'}`} disabled={busy || code.length < 6}>
              {busy && <Loader2 size={15} className="spin" />}
              {action === 'disable' ? t('Turn off two-step verification') : t('New recovery codes')}
            </button>
            <button type="button" className="btn ghost" onClick={() => setAction(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  )
}

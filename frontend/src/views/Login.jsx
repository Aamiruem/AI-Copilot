import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Eye,
  EyeOff,
  KeyRound,
  Languages,
  Loader2,
  LockKeyhole,
  Mail,
  MessageCircle,
  Server,
  ShieldCheck,
  Smartphone,
  UserRound,
  Workflow,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { CodeEntry } from '../components/CodeEntry'
import { Logo } from '../components/Logo'
import { ResponsiveImage } from '../components/Media'
import {
  api,
  consumeOAuthRedirect,
  continueAsGuest,
  getApiBase,
  googleSignInUrl,
  login,
  linkSetupCode,
  register,
  sendCode,
  serverIsRemote,
  setApiBase,
  verifyCode,
  verifyMfa,
} from '../lib/api'
import { LANGUAGES, setLang, useI18n } from '../lib/i18n'
import { IMAGES } from '../lib/images'
import { useSeo } from '../lib/seo'
import './login.css'

const CHANNELS = [
  { id: 'email', label: 'Email', icon: Mail },
  { id: 'sms', label: 'SMS', icon: Smartphone },
  { id: 'whatsapp', label: 'WhatsApp', icon: MessageCircle },
]

const METHODS = [{ id: 'password', label: 'Password', icon: KeyRound }, ...CHANNELS]

const BENEFITS = [
  [Bot, 'Specialist AI agents', 'Plan, do and check your work together'],
  [Workflow, 'Automation that runs for you', 'From one command to a finished job'],
  [ShieldCheck, 'You stay in control', 'Risky actions wait for your approval'],
]

const TITLES = {
  login: 'Sign in',
  register: 'Create your account',
  code: 'Sign in',
  forgot: 'Reset your password',
  verify: 'Enter your code',
  mfa: 'Two-step verification',
  oauth: 'Sign in',
}
const isDesktop = typeof window !== 'undefined' && 'copilotDesktop' in window
const hasOAuthReturn = () => typeof window !== 'undefined' && /oauth_(ticket|error)=/.test(window.location.hash)

function GoogleMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#FFC107"
        d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.2-.1-2.3-.4-3.5z"
      />
      <path
        fill="#FF3D00"
        d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.2-.1-2.3-.4-3.5z"
      />
    </svg>
  )
}

export function Login({ initialMode = 'login' }) {
  const { t, lang } = useI18n()
  const [mode, setMode] = useState(hasOAuthReturn() ? 'oauth' : initialMode) // login|register|code|forgot|verify|mfa|oauth
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [googleNote, setGoogleNote] = useState(false)
  const [name, setName] = useState('')
  const [channel, setChannel] = useState('email')
  const [phone, setPhone] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [challenge, setChallenge] = useState(null)
  const [mfa, setMfa] = useState(null)
  const [mfaRecovery, setMfaRecovery] = useState(false)
  const [mfaCode, setMfaCode] = useState('')
  const [back, setBack] = useState('login')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [wait, setWait] = useState(0) // seconds until the server accepts another try
  const [waking, setWaking] = useState(false)
  const [config, setConfig] = useState(null)
  const signup = mode === 'register'
  useSeo({
    title: signup ? 'Create your free account' : 'Sign in',
    description: signup
      ? 'Create a free Autopilot account: specialist AI agents that plan, do and verify your work, with approval before anything risky.'
      : 'Sign in to your Autopilot workspace: AI agents, knowledge base, automation, JARVIS voice assistant and more.',
    path: signup ? '/register' : '/login',
    noindex: !signup, // the sign-in form has no search value; the sign-up page is in the sitemap
  })
  const [server, setServer] = useState(getApiBase())
  const [showServer, setShowServer] = useState(false)

  useEffect(() => {
    if (!wait) return undefined
    const timer = setTimeout(() => {
      setWait(wait - 1)
      if (wait === 1) setError('')
    }, 1000)
    return () => clearTimeout(timer)
  }, [wait])

  /** Show why it failed. After too many tries: count down, then allow the next one. */
  function fail(err) {
    setError(err.message)
    if (err.status === 429 && err.retryAfter > 0 && err.retryAfter <= 120) setWait(err.retryAfter)
  }

  const loadConfig = () => {
    const slow = setTimeout(() => setWaking(true), 3000)
    return api('/api/auth/config', { auth: false })
      .then((c) => {
        setConfig(c)
        setError('')
        if (!c.has_users) setMode((m) => (m === 'login' ? 'register' : m))
      })
      .catch((e) => setError(e.message))
      .finally(() => {
        clearTimeout(slow)
        setWaking(false)
      })
  }

  useEffect(() => {
    void loadConfig()
    // returning from "Continue with Google": exchange the one-time ticket from the URL fragment
    consumeOAuthRedirect()
      .then((r) => {
        if (!r) return
        if (r.error) {
          setError(r.error)
          setMode('login')
        } else if (r.mfa) needMfa(r.mfa)
      })
      .catch((e) => {
        setError(e.message)
        setMode('login')
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function go(next) {
    setError('')
    setNotice('')
    setWait(0) // each way of signing in has its own count on the server
    setMode(next)
    // keep the address bar in step with the form (without remounting it)
    const url = { login: '/login', register: '/register', forgot: '/forgot-password' }[next]
    if (url && !isDesktop && window.location.pathname !== url)
      window.history.replaceState(window.history.state, '', url)
  }

  function needCode(verification, from) {
    if (!verification.challenge) {
      setError(verification.delivery_error || 'Could not send a verification code. Try signing in again.')
      return
    }
    setChallenge(verification.challenge)
    setBack(from)
    go('verify')
  }

  function needMfa(data) {
    setMfa(data)
    setMfaCode('')
    setMfaRecovery(false)
    go('mfa')
  }

  // the owner's private link carries the code; everybody else signs up without one
  const ownerCode = config?.setup_code_needed ? linkSetupCode : ''

  async function submitPassword(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const r = mode === 'login' ? await login(email, password) : await register(email, password, name, ownerCode)
      if (r.verification) needCode(r.verification, mode)
      else if (r.mfa) needMfa(r.mfa)
    } catch (err) {
      if (mode === 'login' && err.status === 401 && config && !config.has_users) {
        go('register') // nobody can sign in before the first account exists: keep what was typed and offer that
        setNotice(
          t('There is no account on this server yet, so create yours now. Your email and password are filled in.'),
        )
      } else fail(err)
    } finally {
      setBusy(false)
    }
  }

  async function guest() {
    setBusy(true)
    setError('')
    try {
      await continueAsGuest() // App re-renders into the workspace
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  async function submitSend(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const destination = channel === 'email' ? email : phone
      const ch = await sendCode(mode === 'forgot' ? 'reset_password' : 'login', channel, destination)
      setChallenge(ch)
      setBack(mode)
      setNewPassword('')
      go('verify')
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  async function onVerify(code) {
    // a successful verification that returns a session signs in (App re-renders into the workspace)
    const data = await verifyCode(
      challenge.challenge_id,
      code,
      challenge.purpose === 'reset_password' ? newPassword : undefined,
    )
    if (data?.mfa_required) needMfa(data)
  }

  async function submitMfa(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await verifyMfa(mfa.mfa_token, mfaCode.trim())
    } catch (err) {
      fail(err)
      if (err.status === 401) setTimeout(() => go('login'), 1500) // the 5-minute sign-in attempt expired
      setMfaCode('')
    } finally {
      setBusy(false)
    }
  }

  function saveServer(e) {
    e.preventDefault()
    setApiBase(server)
    setShowServer(false)
    void loadConfig()
  }

  const errorBox = error && (
    <div className="alert" role="alert">
      {wait > 0 ? t('Too many attempts. You can try again in {seconds} seconds.', { seconds: wait }) : error}
    </div>
  )
  const howToTurnOn = t(
    'If this is your site: sign in with your password, then open Admin and turn it on under Sign-in options.',
  )
  const firstAccount = config && !config.has_users
  const firstRun = ownerCode || (firstAccount && !config.setup_code_needed) // this account becomes the Super Admin
  const canRegister = config?.registration_open
  // every channel is offered; one the server has no provider for says so instead of being hidden
  const ready = (id) => Boolean(config?.otp_channels?.[id])
  const codeLogin = CHANNELS.some((c) => ready(c.id))
  const channelLabel = CHANNELS.find((c) => c.id === channel).label
  const isReset = challenge?.purpose === 'reset_password'
  const google = config && !isDesktop && ['login', 'register', 'code'].includes(mode)
  const signingIn = mode === 'login' || mode === 'code'
  const method = mode === 'login' ? 'password' : channel
  function pickMethod(id) {
    setError('')
    setWait(0)
    if (id === 'password') return go('login')
    setChannel(id)
    if (mode !== 'forgot') go('code')
  }

  const subtitle = {
    login: firstAccount
      ? t('This server has no account yet. Choose Sign up to create the first one.')
      : t('Welcome back. Sign in to your workspace.'),
    register: firstRun
      ? 'This is a new installation. The first account becomes the Super Admin.'
      : config?.verification_required
        ? 'We will email you a code to verify your address.'
        : 'Your conversations, files and memory stay private to your account.',
    code: t('We will send a one-time code. No password needed.'),
    forgot: 'Get a one-time code, then choose a new password. Other sessions will be signed out.',
    verify: isReset ? 'Enter the code and your new password.' : 'Check your messages for the code.',
    mfa: mfaRecovery
      ? t('Enter one of the recovery codes you saved.')
      : t('Enter the 6-digit code from your authenticator app.'),
    oauth: t('Signing you in…'),
  }[mode]

  return (
    <div className="auth-page">
      <div className="auth-visual" aria-hidden="true">
        <ResponsiveImage image={IMAGES.commandHub} sizes="100vw" eager />
        <div className="auth-visual-text">
          <div className="eyebrow">
            <span className="pulse" /> {t('Universal problem solver')}
          </div>
          <h2>{t('Your AI problem-solving team.')}</h2>
          <p>{t('Understand, plan, delegate, verify and deliver — with your approval on anything risky.')}</p>
          <ul className="auth-benefits">
            {BENEFITS.map(([Icon, title, text]) => (
              <li key={title}>
                <span>
                  <Icon size={18} />
                </span>
                <div>
                  <b>{t(title)}</b>
                  <small>{t(text)}</small>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <main className="auth-panel">
        <div className="auth-card">
          <div className="row between auth-top">
            <Logo size={44} />
            <div className="auth-top-right">
              <div className="auth-tabs" role="group" aria-label={t('Account')}>
                <button
                  type="button"
                  className={signingIn ? 'on' : ''}
                  aria-pressed={signingIn}
                  onClick={() => go('login')}
                >
                  {t('Log in')}
                </button>
                {config?.registration_open !== false && (
                  <button
                    type="button"
                    className={mode === 'register' ? 'on' : ''}
                    aria-pressed={mode === 'register'}
                    onClick={() => go('register')}
                  >
                    {t('Sign up')}
                  </button>
                )}
              </div>
              <label className="lang-pick">
                <Languages size={14} aria-hidden="true" />
                <span className="sr-only">{t('Language')}</span>
                <select value={lang} onChange={(e) => setLang(e.target.value)} aria-label={t('Language')}>
                  {LANGUAGES.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          <h1>{firstRun && mode === 'register' ? t('Create the Super Admin account') : t(TITLES[mode])}</h1>
          <p className="sub">{subtitle}</p>

          {config && !config.auth_configured && (
            <div className="alert">
              The server is missing <code>JWT_SECRET</code>. Add a 32+ character value to <code>backend/.env</code> and
              restart the API.
            </div>
          )}
          {config?.email_dev_console && mode === 'register' && (
            <div className="banner" style={{ margin: 0 }}>
              Email is not set up yet, so codes are written to the backend log (search for “DEV ONLY”).
            </div>
          )}

          {mode === 'oauth' && (
            <p className="muted row" style={{ gap: 8 }}>
              <Loader2 size={16} className="spin" /> {t('Signing you in…')}
            </p>
          )}

          {(signingIn || mode === 'forgot') && (
            <div
              className="auth-methods"
              role="radiogroup"
              aria-label={mode === 'forgot' ? t('Send the code by') : t('Sign in with')}
            >
              {(mode === 'forgot' ? CHANNELS : METHODS).map(({ id, label, icon: Icon }) => (
                <button
                  type="button"
                  key={id}
                  role="radio"
                  aria-checked={method === id}
                  className={method === id ? 'on' : ''}
                  onClick={() => pickMethod(id)}
                >
                  <Icon size={18} aria-hidden="true" /> {t(label)}
                </button>
              ))}
            </div>
          )}

          {(mode === 'login' || mode === 'register') && (
            <form className="stack" onSubmit={submitPassword}>
              {notice && (
                <div className="banner" style={{ margin: 0 }} role="status">
                  {notice}
                </div>
              )}
              {mode === 'register' && (
                <label className="field">
                  {t('Name')}
                  <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={120} />
                </label>
              )}
              <label className="field">
                {t('Email')}
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                  autoFocus
                />
              </label>
              <div className="field">
                {/* the button stays outside the <label>: a label names its first labelable child */}
                <span className="row between">
                  <label htmlFor="login-password">
                    <KeyRound size={13} /> {t('Password')}
                  </label>
                  {mode === 'login' && codeLogin && (
                    <button type="button" className="link-btn" onClick={() => go('forgot')}>
                      {t('Forgot password?')}
                    </button>
                  )}
                </span>
                <span className="auth-reveal">
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={mode === 'register' ? 10 : undefined}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? t('Hide characters') : t('Show characters')}
                  >
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </span>
                {mode === 'register' && (
                  <small className="muted">{t('At least 10 characters, mixing letters and numbers.')}</small>
                )}
              </div>
              {mode === 'register' && ownerCode && (
                <p className="muted small" role="status" style={{ margin: 0 }}>
                  <ShieldCheck size={13} />{' '}
                  {t('Your private owner link is in use: this account becomes the Super Admin.')}
                </p>
              )}
              {errorBox}
              <button className="btn primary lg" disabled={busy || !config || wait > 0}>
                {busy ? <Loader2 size={16} className="spin" /> : <ArrowRight size={16} />}
                {mode === 'login' ? t('Sign in') : firstRun ? t('Create the Super Admin account') : t('Create account')}
              </button>
            </form>
          )}

          {(mode === 'code' || mode === 'forgot') && (
            <form className="stack" onSubmit={submitSend}>
              {config && !ready(channel) && (
                <div className="banner" style={{ margin: 0 }} role="status">
                  {channelLabel} codes are not set up on this server yet. Use another option, or sign in with your
                  password. {howToTurnOn}
                </div>
              )}
              {channel === 'email' ? (
                <label className="field">
                  {t('Email')}
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="email"
                    autoFocus
                  />
                </label>
              ) : (
                <label className="field">
                  Mobile number (verified on your account)
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    autoComplete="tel"
                    placeholder={
                      config?.default_country_code ? `${config.default_country_code} 98765 43210` : '+1 415 555 0100'
                    }
                    autoFocus
                  />
                </label>
              )}
              {errorBox}
              <button className="btn primary lg" disabled={busy || !ready(channel) || wait > 0}>
                {busy ? <Loader2 size={16} className="spin" /> : <ArrowRight size={16} />} {t('Send code')}
              </button>
              {mode === 'forgot' && (
                <button type="button" className="btn ghost" onClick={() => go('login')}>
                  <ArrowLeft size={15} /> {t('Back to sign in')}
                </button>
              )}
            </form>
          )}

          {google && (
            <>
              <div className="divider" role="separator">
                <span>{t('or')}</span>
              </div>
              {config.google_enabled ? (
                <a className="btn ghost lg google-btn" href={googleSignInUrl()}>
                  <GoogleMark /> {t('Continue with Google')}
                </a>
              ) : (
                <button type="button" className="btn ghost lg google-btn" onClick={() => setGoogleNote(true)}>
                  <GoogleMark /> {t('Continue with Google')}
                </button>
              )}
              {googleNote && !config.google_enabled && (
                <div className="banner" style={{ margin: 0 }} role="status">
                  Google sign-in is not set up on this server yet. Use another option. {howToTurnOn}
                </div>
              )}
            </>
          )}

          {config?.guest_enabled && ['login', 'register', 'code'].includes(mode) && (
            <div className="stack">
              {!google ? (
                <div className="divider" role="separator">
                  <span>{t('or')}</span>
                </div>
              ) : null}
              <button type="button" className="btn ghost lg google-btn" disabled={busy} onClick={() => void guest()}>
                <UserRound size={16} /> {t('Continue without an account')}
              </button>
              <small className="muted">
                {t(
                  'Private and temporary: your work is deleted when you sign out. Email, calls, publishing and computer control need an account.',
                )}
              </small>
            </div>
          )}

          {mode === 'verify' && challenge && (
            <>
              <CodeEntry
                challenge={challenge}
                onChallenge={setChallenge}
                onVerify={onVerify}
                submitLabel={isReset ? 'Reset password & sign in' : 'Verify & continue'}
                canSubmit={!isReset || newPassword.length >= 10}
              >
                {isReset && (
                  <label className="field">
                    <span>
                      <KeyRound size={13} /> New password
                    </span>
                    <input
                      type="password"
                      required
                      minLength={10}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      autoComplete="new-password"
                    />
                    <small className="muted">{t('At least 10 characters, mixing letters and numbers.')}</small>
                  </label>
                )}
              </CodeEntry>
              <button type="button" className="btn ghost" onClick={() => go(back)}>
                <ArrowLeft size={15} /> Use a different address
              </button>
            </>
          )}

          {mode === 'mfa' && mfa && (
            <form className="stack" onSubmit={submitMfa}>
              <label className="field">
                <span>
                  <LockKeyhole size={13} /> {mfaRecovery ? t('Recovery code') : t('Authenticator code')}
                </span>
                <input
                  key={mfaRecovery ? 'recovery' : 'totp'}
                  className="mono"
                  style={{ fontSize: 20, letterSpacing: mfaRecovery ? '0.12em' : '0.4em', textAlign: 'center' }}
                  inputMode={mfaRecovery ? 'text' : 'numeric'}
                  autoComplete="one-time-code"
                  maxLength={mfaRecovery ? 20 : 6}
                  required
                  autoFocus
                  value={mfaCode}
                  onChange={(e) =>
                    setMfaCode(mfaRecovery ? e.target.value : e.target.value.replace(/\D/g, '').slice(0, 6))
                  }
                />
              </label>
              {errorBox}
              <button className="btn primary lg" disabled={busy || wait > 0 || (!mfaRecovery && mfaCode.length !== 6)}>
                {busy ? <Loader2 size={16} className="spin" /> : <ShieldCheck size={16} />} {t('Verify')}
              </button>
              <button
                type="button"
                className="btn ghost"
                onClick={() => {
                  setMfaRecovery(!mfaRecovery)
                  setMfaCode('')
                  setError('')
                }}
              >
                {mfaRecovery ? t('Use the authenticator app') : t('Use a recovery code instead')}
              </button>
              <button type="button" className="link-btn" onClick={() => go('login')}>
                <ArrowLeft size={13} /> {t('Back to sign in')}
              </button>
            </form>
          )}

          {!config && (
            <p className="auth-switch">
              <span className="muted" role="status">
                {waking && serverIsRemote()
                  ? t('The server was asleep and is starting. This can take up to a minute.')
                  : t('Waiting for the server…')}
              </span>{' '}
              {error && (
                <button className="link-btn" onClick={() => void loadConfig()}>
                  {t('Retry')}
                </button>
              )}
            </p>
          )}
          {config && (signingIn || mode === 'register') && (
            <p className="auth-switch">
              {signingIn ? (
                canRegister ? (
                  <>
                    {t('New here?')}{' '}
                    <button className="link-btn" onClick={() => go('register')}>
                      {t('Create an account')}
                    </button>
                  </>
                ) : (
                  <span className="muted">Sign-up is closed — ask an administrator for an account.</span>
                )
              ) : (
                <>
                  {t('Already have an account?')}{' '}
                  <button className="link-btn" onClick={() => go('login')}>
                    {t('Sign in')}
                  </button>
                </>
              )}
            </p>
          )}

          {!isDesktop && (
            <p className="auth-switch">
              <a className="link-btn" href="/">
                <ArrowLeft size={13} /> Back to the website
              </a>
            </p>
          )}
          <div className="auth-foot">
            <span className="muted small">
              <ShieldCheck size={13} /> Argon2 · two-step verification · rotating sessions
            </span>
            <button className="link-btn" onClick={() => setShowServer(!showServer)}>
              <Server size={12} /> Server
            </button>
          </div>
          {showServer && (
            <form className="search-row" onSubmit={saveServer}>
              <input value={server} onChange={(e) => setServer(e.target.value)} aria-label="API server URL" />
              <button className="btn ghost">Connect</button>
            </form>
          )}
        </div>
      </main>
    </div>
  )
}

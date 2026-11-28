import {
  ArrowLeft,
  ArrowRight,
  KeyRound,
  Loader2,
  Mail,
  MessageCircle,
  Server,
  ShieldCheck,
  Smartphone,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { CodeEntry } from '../components/CodeEntry'
import { ResponsiveImage } from '../components/Media'
import { api, getApiBase, login, register, sendCode, setApiBase, verifyCode } from '../lib/api'
import { IMAGES } from '../lib/images'

const CHANNELS = [
  { id: 'email', label: 'Email', icon: Mail },
  { id: 'sms', label: 'SMS', icon: Smartphone },
  { id: 'whatsapp', label: 'WhatsApp', icon: MessageCircle },
]

const TITLES = {
  login: 'Sign in',
  register: 'Create your account',
  code: 'Sign in with a code',
  forgot: 'Reset your password',
  verify: 'Enter your code',
}

export function Login() {
  const [mode, setMode] = useState('login') // login | register | code | forgot | verify
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [channel, setChannel] = useState('email')
  const [phone, setPhone] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [challenge, setChallenge] = useState(null)
  const [back, setBack] = useState('login')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [config, setConfig] = useState(null)
  const [server, setServer] = useState(getApiBase())
  const [showServer, setShowServer] = useState(false)

  const loadConfig = () =>
    api('/api/auth/config', { auth: false })
      .then((c) => {
        setConfig(c)
        setError('')
        if (!c.has_users) setMode('register')
      })
      .catch((e) => setError(e.message))

  useEffect(() => {
    void loadConfig()
  }, [])

  function go(next) {
    setError('')
    setMode(next)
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

  async function submitPassword(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const r = mode === 'login' ? await login(email, password) : await register(email, password, name)
      if (r.verification) needCode(r.verification, mode)
    } catch (err) {
      setError(err.message)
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
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function onVerify(code) {
    // a successful verification that returns a session signs in (App re-renders into the workspace)
    await verifyCode(challenge.challenge_id, code, challenge.purpose === 'reset_password' ? newPassword : undefined)
  }

  function saveServer(e) {
    e.preventDefault()
    setApiBase(server)
    setShowServer(false)
    void loadConfig()
  }

  const firstRun = config && !config.has_users
  const canRegister = config?.registration_open
  const channels = CHANNELS.filter((c) => config?.otp_channels?.[c.id])
  const codeLogin = channels.length > 0
  const isReset = challenge?.purpose === 'reset_password'

  const subtitle = {
    login: 'Welcome back. Sign in to your workspace.',
    register: firstRun
      ? 'This is a new installation. The first account becomes the Super Admin.'
      : config?.verification_required
        ? 'We will email you a code to verify your address.'
        : 'Your conversations, files and memory stay private to your account.',
    code: 'We will send a one-time code. No password needed.',
    forgot: 'Get a one-time code, then choose a new password. Other sessions will be signed out.',
    verify: isReset ? 'Enter the code and your new password.' : 'Check your messages for the code.',
  }[mode]

  return (
    <div className="auth-page">
      <div className="auth-visual" aria-hidden="true">
        <ResponsiveImage image={IMAGES.commandHub} sizes="50vw" eager />
        <div className="auth-visual-text">
          <div className="eyebrow">
            <span className="pulse" /> Multi-agent AI platform
          </div>
          <h2>Your AI team, orchestrated.</h2>
          <p>Plan, delegate and run many tasks at once — with approval gates on anything risky.</p>
        </div>
      </div>

      <main className="auth-panel">
        <div className="brand">
          <div className="brand-mark">AI</div>
          <div>
            <b>AAMIR AI</b>
            <small>AGENTIC PLATFORM</small>
          </div>
        </div>

        <h1>{firstRun && mode === 'register' ? 'Create the Super Admin account' : TITLES[mode]}</h1>
        <p className="sub">{subtitle}</p>

        {config && !config.auth_configured && (
          <div className="alert">
            The server is missing <code>JWT_SECRET</code>. Add a 32+ character value to <code>backend/.env</code> and
            restart the API.
          </div>
        )}
        {config?.email_dev_console && mode === 'register' && (
          <div className="banner" style={{ margin: 0 }}>
            Development mode: no email server is configured, so codes are written to the backend log (search for “DEV
            ONLY”). Configure SMTP to email them.
          </div>
        )}

        {(mode === 'login' || mode === 'register') && (
          <form className="stack" onSubmit={submitPassword}>
            {mode === 'register' && (
              <label className="field">
                Name
                <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={120} />
              </label>
            )}
            <label className="field">
              Email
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
                  <KeyRound size={13} /> Password
                </label>
                {mode === 'login' && codeLogin && (
                  <button type="button" className="link-btn" onClick={() => go('forgot')}>
                    Forgot password?
                  </button>
                )}
              </span>
              <input
                id="login-password"
                type="password"
                required
                minLength={mode === 'register' ? 10 : undefined}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              />
              {mode === 'register' && (
                <small className="muted">At least 10 characters, mixing letters and numbers.</small>
              )}
            </div>
            {error && (
              <div className="alert" role="alert">
                {error}
              </div>
            )}
            <button className="btn primary lg" disabled={busy || !config}>
              {busy ? <Loader2 size={16} className="spin" /> : <ArrowRight size={16} />}
              {mode === 'login' ? 'Sign in' : firstRun ? 'Create Super Admin account' : 'Create account'}
            </button>
            {mode === 'login' && codeLogin && (
              <button type="button" className="btn ghost" onClick={() => go('code')}>
                <Mail size={15} /> Sign in with a one-time code
              </button>
            )}
          </form>
        )}

        {(mode === 'code' || mode === 'forgot') && (
          <form className="stack" onSubmit={submitSend}>
            {channels.length > 1 && (
              <div className="seg" role="radiogroup" aria-label="Send the code by">
                {channels.map(({ id, label, icon: Icon }) => (
                  <button
                    type="button"
                    key={id}
                    role="radio"
                    aria-checked={channel === id}
                    className={channel === id ? 'on' : ''}
                    onClick={() => setChannel(id)}
                  >
                    <Icon size={13} /> {label}
                  </button>
                ))}
              </div>
            )}
            {channel === 'email' ? (
              <label className="field">
                Email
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
            {error && (
              <div className="alert" role="alert">
                {error}
              </div>
            )}
            <button className="btn primary lg" disabled={busy}>
              {busy ? <Loader2 size={16} className="spin" /> : <ArrowRight size={16} />} Send code
            </button>
            <button type="button" className="btn ghost" onClick={() => go('login')}>
              <ArrowLeft size={15} /> Back to sign in
            </button>
          </form>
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
                  <small className="muted">At least 10 characters, mixing letters and numbers.</small>
                </label>
              )}
            </CodeEntry>
            <button type="button" className="btn ghost" onClick={() => go(back)}>
              <ArrowLeft size={15} /> Use a different address
            </button>
          </>
        )}

        {!config && (
          <p className="auth-switch">
            <span className="muted">Waiting for the server…</span>{' '}
            <button className="link-btn" onClick={() => void loadConfig()}>
              Retry connection
            </button>
          </p>
        )}
        {config && !firstRun && (mode === 'login' || mode === 'register') && (
          <p className="auth-switch">
            {mode === 'login' ? (
              canRegister ? (
                <>
                  New here?{' '}
                  <button className="link-btn" onClick={() => go('register')}>
                    Create an account
                  </button>
                </>
              ) : (
                <span className="muted">Sign-up is closed — ask an administrator for an account.</span>
              )
            ) : (
              <>
                Already have an account?{' '}
                <button className="link-btn" onClick={() => go('login')}>
                  Sign in
                </button>
              </>
            )}
          </p>
        )}

        <div className="auth-foot">
          <span className="muted small">
            <ShieldCheck size={13} /> Argon2 passwords · one-time codes · rotating sessions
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
      </main>
    </div>
  )
}

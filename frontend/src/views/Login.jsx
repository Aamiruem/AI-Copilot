import { ArrowRight, KeyRound, Loader2, Server, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ResponsiveImage } from '../components/Media'
import { api, getApiBase, login, register, setApiBase } from '../lib/api'
import { IMAGES } from '../lib/images'

export function Login() {
  const [mode, setMode] = useState('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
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

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (mode === 'login') await login(email, password)
      else await register(email, password, name)
    } catch (err) {
      setError(err.message)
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

  const firstRun = config && !config.has_users
  const canRegister = config?.registration_open

  return (
    <div className="auth-page">
      <div className="auth-visual" aria-hidden="true">
        <ResponsiveImage image={IMAGES.commandHub} sizes="50vw" eager />
        <div className="auth-visual-text">
          <div className="eyebrow">
            <span className="pulse" /> Multi-agent AI copilot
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
            <small>COPILOT STUDIO</small>
          </div>
        </div>

        <h1>{firstRun ? 'Create the admin account' : mode === 'login' ? 'Sign in' : 'Create your account'}</h1>
        <p className="sub">
          {firstRun
            ? 'This is a new installation. The first account becomes the administrator.'
            : mode === 'login'
              ? 'Welcome back. Sign in to your workspace.'
              : 'Your conversations, files and memory stay private to your account.'}
        </p>

        {config && !config.auth_configured && (
          <div className="alert">
            The server is missing <code>JWT_SECRET</code>. Add a 32+ character value to <code>backend/.env</code> and
            restart the API.
          </div>
        )}

        <form className="stack" onSubmit={submit}>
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
          <label className="field">
            <span>
              <KeyRound size={13} /> Password
            </span>
            <input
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
          </label>
          {error && (
            <div className="alert" role="alert">
              {error}
            </div>
          )}
          <button className="btn primary lg" disabled={busy || !config}>
            {busy ? <Loader2 size={16} className="spin" /> : <ArrowRight size={16} />}
            {mode === 'login' ? 'Sign in' : firstRun ? 'Create admin account' : 'Create account'}
          </button>
        </form>

        {!config && (
          <p className="auth-switch">
            <span className="muted">Waiting for the server…</span>{' '}
            <button className="link-btn" onClick={() => void loadConfig()}>
              Retry connection
            </button>
          </p>
        )}
        {config && !firstRun && (
          <p className="auth-switch">
            {mode === 'login' ? (
              canRegister ? (
                <>
                  New here?{' '}
                  <button className="link-btn" onClick={() => setMode('register')}>
                    Create an account
                  </button>
                </>
              ) : (
                <span className="muted">Sign-up is closed — ask an administrator for an account.</span>
              )
            ) : (
              <>
                Already have an account?{' '}
                <button className="link-btn" onClick={() => setMode('login')}>
                  Sign in
                </button>
              </>
            )}
          </p>
        )}

        <div className="auth-foot">
          <span className="muted small">
            <ShieldCheck size={13} /> Argon2 passwords · rotating sessions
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

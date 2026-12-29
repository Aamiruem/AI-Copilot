import { ExternalLink, KeyRound, Loader2, Plug, RefreshCw, ShieldCheck, Unplug } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Modal, PlatformMark, PlatformName, fmtDate, useSocialRef } from './shared'
import { SETUP_STEPS, fieldProblem } from './tokenSetup'

/** Connect accounts with tokens from each platform's developer portal. Tokens are encrypted and never shown again. */
export function SocialAccounts() {
  const ref = useSocialRef()
  const [accounts, setAccounts] = useState(null)
  const [connecting, setConnecting] = useState(null) // platform object
  const [updating, setUpdating] = useState(null) // account
  const [busy, setBusy] = useState('')
  const load = useCallback(
    () =>
      api('/api/social/accounts')
        .then(setAccounts)
        .catch((e) => toast.err(e)),
    [],
  )
  useEffect(() => {
    load()
  }, [load])

  const check = async (a) => {
    setBusy(a.id)
    try {
      const r = await api(`/api/social/accounts/${a.id}/check`, { method: 'POST' })
      r.status === 'connected' ? toast.ok(`${r.handle} is connected`) : toast.err(r.last_error || r.status)
      load()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const disconnect = async (a) => {
    setBusy(a.id)
    try {
      await api(`/api/social/accounts/${a.id}`, { method: 'DELETE' })
      toast.ok('Disconnected and token deleted')
      load()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const active = (accounts || []).filter((a) => a.status !== 'disconnected')
  return (
    <div className="page">
      <PageHeader id="social-accounts" cards={false} />
      <section className="panel stack">
        <div className="panel-head">
          <h3>Connected accounts</h3>
        </div>
        {!accounts ? (
          <div className="skeleton" style={{ height: 80 }} />
        ) : active.length === 0 ? (
          <p className="muted">No accounts yet. Pick a platform below.</p>
        ) : (
          <ul className="account-list">
            {active.map((a) => (
              <li key={a.id}>
                <PlatformMark id={a.platform} size={34} />
                <div>
                  <b>
                    {a.label} {a.handle && <span className="muted">{a.handle}</span>}
                  </b>
                  <small className="muted">
                    {a.platform_name} · checked {fmtDate(a.last_checked_at)}
                    {a.token_expires_at && ` · token expires ${fmtDate(a.token_expires_at)}`}
                  </small>
                  {a.last_error && <small className="err-text">{a.last_error}</small>}
                </div>
                <span
                  className={`chip tiny ${a.status === 'connected' ? 'green' : a.status === 'expired' ? 'red' : 'amber'}`}
                >
                  {a.status}
                </span>
                <div className="row" style={{ gap: 6 }}>
                  {a.profile_url && (
                    <a
                      className="icon-btn"
                      href={a.profile_url}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="Open profile"
                    >
                      <ExternalLink size={15} />
                    </a>
                  )}
                  <button className="btn sm ghost" disabled={busy === a.id} onClick={() => check(a)}>
                    {busy === a.id ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Check
                  </button>
                  {a.platform !== 'sandbox' && (
                    <button className="btn sm ghost" onClick={() => setUpdating(a)}>
                      <KeyRound size={14} /> New token
                    </button>
                  )}
                  <button className="btn sm ghost danger" disabled={busy === a.id} onClick={() => disconnect(a)}>
                    <Unplug size={14} /> Disconnect
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="stack">
        <h3>Add an account</h3>
        <div className="card-grid platform-cards">
          {(ref?.platforms || []).map((p) => (
            <article key={p.id} className="panel stack platform-card">
              <PlatformName id={p.id} name={p.name} size={30} />
              <span className="small muted">
                {[p.id === 'youtube' ? '' : 'Posts', p.video ? 'Videos' : ''].filter(Boolean).join(' and ')}
              </span>
              <details className="small">
                <summary>Limits and details</summary>
                <dl className="kv small">
                  <dt>Verification</dt>
                  <dd>{p.verify}</dd>
                  <dt>Metrics</dt>
                  <dd>{p.metrics}</dd>
                  <dt>Limits</dt>
                  <dd>
                    {p.max_chars.toLocaleString()} characters · up to {p.max_hashtags} hashtags
                    {p.needs_media ? ' · image required' : ''}
                  </dd>
                </dl>
                {p.note && <p className="small muted">{p.note}</p>}
              </details>
              <div className="row wrap" style={{ gap: 8, marginTop: 'auto' }}>
                {p.publish && (
                  <button className="btn sm primary" onClick={() => setConnecting(p)}>
                    <Plug size={14} /> Connect
                  </button>
                )}
                {p.docs && (
                  <a className="btn sm ghost" href={p.docs} target="_blank" rel="noreferrer">
                    API docs <ExternalLink size={13} />
                  </a>
                )}
              </div>
            </article>
          ))}
        </div>
        <p className="muted small">
          <ShieldCheck size={13} /> Tokens are encrypted at rest with the server's secret key, never sent back to the
          browser, and deleted when you disconnect. This app only uses official platform APIs — no scraping, no
          automation of personal browser sessions.
        </p>
      </section>
      {connecting && (
        <ConnectForm
          platform={connecting}
          onClose={() => setConnecting(null)}
          onDone={() => {
            setConnecting(null)
            load()
          }}
        />
      )}
      {updating && (
        <ConnectForm
          platform={(ref?.platforms || []).find((p) => p.id === updating.platform)}
          account={updating}
          onClose={() => setUpdating(null)}
          onDone={() => {
            setUpdating(null)
            load()
          }}
        />
      )}
    </div>
  )
}

function ConnectForm({ platform, account, onClose, onDone }) {
  const [values, setValues] = useState({})
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [touched, setTouched] = useState({})
  const problems = Object.fromEntries((platform?.connect || []).map((f) => [f.key, fieldProblem(f.key, values[f.key])]))
  const submit = async (e) => {
    e.preventDefault()
    if (Object.values(problems).some(Boolean)) {
      setTouched(Object.fromEntries(Object.keys(problems).map((k) => [k, true])))
      return // nothing is sent while a field holds the wrong kind of value (for example a password)
    }
    setBusy(true)
    setError('')
    try {
      if (account) {
        const r = await api(`/api/social/accounts/${account.id}/credentials`, {
          method: 'PUT',
          json: { credentials: values },
        })
        if (r.status !== 'connected') throw new Error(r.last_error || `Status: ${r.status}`)
        toast.ok('Token updated and verified')
      } else {
        const r = await api('/api/social/accounts', {
          method: 'POST',
          json: { platform: platform.id, label, credentials: values },
        })
        toast.ok(`Connected ${r.handle || r.label} — verified with ${platform.name}`)
      }
      onDone()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }
  if (!platform) return null
  const steps = SETUP_STEPS[platform.id]
  return (
    <Modal title={account ? `New token for ${account.handle}` : `Connect ${platform.name}`} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        {platform.note && <p className="small muted">{platform.note}</p>}
        {!account && (
          <label className="field">
            Name in this app (optional)
            <input value={label} onChange={(e) => setLabel(e.target.value)} />
          </label>
        )}
        {platform.connect.map((f) => {
          const problem = touched[f.key] && problems[f.key]
          return (
            <label key={f.key} className="field">
              {f.label}
              <input
                type={f.secret ? 'password' : 'text'}
                autoComplete={f.secret ? 'new-password' : 'off'}
                value={values[f.key] || ''}
                onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
                onBlur={() => setTouched((t) => ({ ...t, [f.key]: true }))}
                required={!f.label.toLowerCase().includes('optional') && !account}
                aria-invalid={problem ? 'true' : undefined}
                aria-describedby={problem ? `sa-err-${f.key}` : undefined}
              />
              {problem && (
                <small id={`sa-err-${f.key}`} className="sa-field-err" role="alert">
                  {problem}
                </small>
              )}
            </label>
          )
        })}
        {steps && (
          <details className="sa-steps" open>
            <summary>How to get these, step by step</summary>
            <ol>
              {steps.map(([text, link]) => (
                <li key={text}>
                  {text}{' '}
                  {link && (
                    <a href={link} target="_blank" rel="noreferrer">
                      Open <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  )}
                </li>
              ))}
            </ol>
          </details>
        )}
        {platform.docs && (
          <p className="small">
            More detail:{' '}
            <a href={platform.docs} target="_blank" rel="noreferrer">
              {platform.name} developer documentation
            </a>
            . The account is checked with {platform.name} before it is saved.
          </p>
        )}
        {error && <div className="alert">{error}</div>}
        <div className="row" style={{ gap: 8 }}>
          <button className="btn primary" disabled={busy}>
            {busy && <Loader2 size={15} className="spin" />} {account ? 'Save and verify' : 'Connect and verify'}
          </button>
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  )
}

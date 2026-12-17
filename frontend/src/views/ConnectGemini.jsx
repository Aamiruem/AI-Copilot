import { CheckCircle2, ExternalLink, Eye, EyeOff, KeyRound, Loader2, Sparkles, Unplug, XCircle } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { toast } from '../lib/toast'
import './connect-gemini.css'

const KEY_PAGE = 'https://aistudio.google.com/apikey'

/** Connect Google Gemini by pasting a key: the server checks it, stores it encrypted and uses it at once. */
export function ConnectGemini({ onChanged }) {
  const [status, setStatus] = useState(null)
  const [unavailable, setUnavailable] = useState(false)
  const [key, setKey] = useState('')
  const [show, setShow] = useState(false)
  const [changing, setChanging] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [limited, setLimited] = useState(false)

  const load = useCallback(() => {
    api('/api/admin/ai-connection')
      .then(setStatus)
      .catch(() => setUnavailable(true)) // an older server without this feature: the setup guide still applies
  }, [])
  useEffect(load, [load])

  async function connect(e) {
    e.preventDefault()
    setBusy('connect')
    setError('')
    try {
      const r = await api('/api/admin/ai-connection', { method: 'PUT', json: { key: key.trim() }, timeout: 60000 })
      setStatus(r)
      setLimited(r.limited)
      setKey('')
      setChanging(false)
      toast.ok(`Gemini is connected (${r.model})`)
      onChanged?.()
    } catch (err) {
      setError(
        err.status === 422
          ? 'That does not look like a Gemini key. Copy the whole key and paste it again.'
          : err.message,
      )
    } finally {
      setBusy('')
    }
  }

  async function disconnect() {
    if (!window.confirm('Remove the saved Gemini key from this server?')) return
    setBusy('disconnect')
    try {
      setStatus(await api('/api/admin/ai-connection', { method: 'DELETE' }))
      setLimited(false)
      toast.ok('The saved key was removed')
      onChanged?.()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy('')
    }
  }

  if (unavailable) return null
  if (!status) return <div className="skeleton" style={{ height: 120 }} />

  const formOpen = !status.connected || changing
  return (
    <section className={`panel cg ${status.connected ? 'cg-on' : ''}`} aria-labelledby="cg-title">
      <div className="cg-head">
        <span className="cg-ico" aria-hidden="true">
          <Sparkles size={20} />
        </span>
        <div>
          <h3 id="cg-title">{status.connected ? 'AI model connected' : 'Connect Google Gemini for free'}</h3>
          <p className="muted">
            {status.connected
              ? `${status.model} answers in JARVIS, Nova, AI Chat and every agent.`
              : 'One key turns on real answers in JARVIS, Nova, AI Chat and every agent. It takes about a minute.'}
          </p>
        </div>
        {status.connected && (
          <span className="state on">
            <CheckCircle2 size={13} /> Connected
          </span>
        )}
      </div>

      {status.needs_reconnect && (
        <p className="cg-note" role="alert">
          The saved key can no longer be read because the server's secret changed. Paste your key again.
        </p>
      )}
      {limited && (
        <p className="cg-note" role="status">
          The key is saved, but its free limit is used up right now. Answers start again when Google resets the limit.
        </p>
      )}

      {formOpen ? (
        <form onSubmit={connect}>
          <ol className="cg-steps">
            <li>
              <span>
                Open Google AI Studio, sign in and choose <b>Create API key</b>.
              </span>
              <a className="btn ghost sm" href={KEY_PAGE} target="_blank" rel="noreferrer">
                Get a free key <ExternalLink size={14} />
              </a>
            </li>
            <li>
              <label htmlFor="cg-key">Paste the key here.</label>
              <span className="cg-input">
                <KeyRound size={16} aria-hidden="true" />
                <input
                  id="cg-key"
                  type={show ? 'text' : 'password'}
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  placeholder="Gemini API key"
                  autoComplete="off"
                  spellCheck="false"
                />
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={show ? 'Hide key' : 'Show key'}
                  onClick={() => setShow((s) => !s)}
                >
                  {show ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </span>
            </li>
          </ol>
          {error && (
            <div className="result-line bad" role="alert">
              <XCircle size={15} /> {error}
            </div>
          )}
          <div className="cg-actions">
            <button className="btn primary" disabled={!key.trim() || !!busy}>
              {busy === 'connect' ? <Loader2 size={15} className="spin" /> : <CheckCircle2 size={15} />}
              {busy === 'connect' ? 'Checking the key…' : 'Check and connect'}
            </button>
            {changing && (
              <button type="button" className="btn ghost" onClick={() => setChanging(false)}>
                Cancel
              </button>
            )}
          </div>
          <small className="muted">
            The key is stored encrypted on the server and is never shown again. Google's free plan has daily limits, and
            Google may use free-plan content to improve its products.
          </small>
        </form>
      ) : (
        <div className="cg-actions">
          <span className="muted">
            {status.source === 'app' ? `Key ending in ${status.key_hint}, saved here` : 'Key set on the server'}
          </span>
          <button className="btn ghost sm" onClick={() => setChanging(true)}>
            <KeyRound size={14} /> {status.source === 'app' ? 'Change key' : 'Use another key'}
          </button>
          {status.source === 'app' && (
            <button className="btn ghost sm" onClick={() => void disconnect()} disabled={!!busy}>
              <Unplug size={14} /> Remove key
            </button>
          )}
        </div>
      )}
    </section>
  )
}

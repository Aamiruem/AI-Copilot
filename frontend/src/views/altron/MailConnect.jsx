// Connect Gmail inside ALTRON: the server signs in with the app password first and stores it encrypted.
import { Check, ExternalLink, Eye, EyeOff, Loader2, Mail, Plug } from 'lucide-react'
import { useState } from 'react'
import { api, currentUser } from '../../lib/api'
import { toast } from '../../lib/toast'

/**
 * What is wrong with a typed app password, or '' when it looks right. Google shows it once, as 16 lowercase letters
 * in four groups of four ("abcd efgh ijkl mnop"), so capitals, digits or the name from the email address mean it is
 * the normal Google password, which Gmail always refuses here.
 */
export function appPasswordProblem(value, address = '') {
  const p = value.replace(/\s+/g, '')
  if (!p) return ''
  if (/[^a-z]/i.test(p))
    return 'This looks like your normal Google password. An app password has only letters, no numbers or symbols.'
  if (p.length !== 16) return `${p.length} of 16 letters. Your normal Google password does not work here.`
  const name = address
    .split('@')[0]
    .toLowerCase()
    .replace(/[^a-z]/g, '')
  if (name.length >= 6 && (name.includes(p.toLowerCase().slice(0, 8)) || p.toLowerCase().includes(name.slice(0, 8))))
    return 'This matches the name in your email address, so it is not an app password. Create one with the link above.'
  if (/[A-Z]/.test(p))
    return 'Google shows app passwords in small letters, like abcd efgh ijkl mnop. This looks like your normal password.'
  return ''
}

export function MailConnect({ status, onStatus }) {
  const [address, setAddress] = useState(() => currentUser()?.email || '')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const problem = appPasswordProblem(password, address)

  async function connect(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const s = await api('/api/jarvis/mail/connection', {
        method: 'PUT',
        json: { address: address.trim(), app_password: password },
        timeout: 60000,
      })
      setPassword('')
      toast.ok('Gmail is connected')
      onStatus?.(s)
    } catch (err) {
      setError(err.status === 422 ? 'Check the email address and the app password.' : err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="al-setup">
      <h3>
        <Mail size={18} /> Connect your Gmail
      </h3>
      <p className="al-setup-sub">About two minutes. Your normal Google password is never used or stored.</p>
      {status.configured || !status.can_connect ? (
        <p>{status.configured ? status.reason : 'No mailbox is connected. An administrator can connect one here.'}</p>
      ) : (
        <form onSubmit={connect}>
          <ol>
            <li>
              Turn on 2-Step Verification for this Gmail account. Skip this if it is already on.
              <a
                className="al-setup-link"
                href="https://myaccount.google.com/signinoptions/twosv"
                target="_blank"
                rel="noreferrer"
              >
                Open 2-Step Verification <ExternalLink size={14} />
              </a>
            </li>
            <li>
              Create an app password: type any name, such as Autopilot, and press Create. Google shows 16 letters once.
              Copy them.
              <a
                className="al-setup-link"
                href="https://myaccount.google.com/apppasswords"
                target="_blank"
                rel="noreferrer"
              >
                Get an app password <ExternalLink size={14} />
              </a>
              <details>
                <summary>Google says the setting is not available?</summary>
                Turn on 2-Step Verification first, then open the link again. Work or school accounts need their
                administrator to allow app passwords, and accounts with Advanced Protection cannot use them.
              </details>
            </li>
            <li>
              Paste the 16 letters here with the same Gmail address.
              <div className="al-setup-fields">
                <label>
                  Gmail address
                  <input
                    type="email"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    autoComplete="email"
                    required
                  />
                </label>
                <label>
                  App password (16 letters)
                  <input
                    type={show ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value)
                      setError('')
                    }}
                    placeholder="abcd efgh ijkl mnop"
                    autoComplete="new-password"
                    autoCapitalize="none"
                    spellCheck={false}
                    aria-describedby="al-app-password-hint"
                    required
                  />
                </label>
              </div>
              <div className="al-setup-check">
                <span id="al-app-password-hint" role="status">
                  {problem}
                </span>
                <button type="button" onClick={() => setShow(!show)} aria-pressed={show}>
                  {show ? <EyeOff size={14} /> : <Eye size={14} />} {show ? 'Hide' : 'Show'} what I typed
                </button>
              </div>
            </li>
          </ol>
          {error && (
            <div className="al-error" role="alert">
              {error}
            </div>
          )}
          <button className="al-primary" disabled={busy || !address.trim() || !password.trim() || !!problem}>
            {busy ? <Loader2 size={15} className="al-spin" /> : <Plug size={15} />}
            {busy ? 'Signing in to Gmail…' : 'Connect Gmail'}
          </button>
        </form>
      )}
      <ul className="al-setup-promise" aria-label="How ALTRON treats your mail">
        {[
          'Only your account opens it',
          'Stored encrypted',
          'Reads without marking as read',
          'Replies only to the sender',
          'Never sends without your OK',
        ].map((t) => (
          <li key={t}>
            <Check size={13} /> {t}
          </li>
        ))}
      </ul>
    </div>
  )
}

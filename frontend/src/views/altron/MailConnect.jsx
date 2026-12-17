// Connect Gmail inside ALTRON: the server signs in with the app password first and stores it encrypted.
import { ExternalLink, Loader2, Mail, Plug } from 'lucide-react'
import { useState } from 'react'
import { api, currentUser } from '../../lib/api'
import { toast } from '../../lib/toast'

export function MailConnect({ status, onStatus }) {
  const [address, setAddress] = useState(() => currentUser()?.email || '')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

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
      {status.configured || !status.can_connect ? (
        <p>{status.configured ? status.reason : 'No mailbox is connected. An administrator can connect one here.'}</p>
      ) : (
        <form onSubmit={connect}>
          <ol>
            <li>
              Create an app password on Google's page. It needs 2-Step Verification on your Google account.
              <a
                className="al-setup-link"
                href="https://myaccount.google.com/apppasswords"
                target="_blank"
                rel="noreferrer"
              >
                Get an app password <ExternalLink size={14} />
              </a>
            </li>
            <li>
              Enter it here with your Gmail address.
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
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="off"
                    required
                  />
                </label>
              </div>
            </li>
          </ol>
          {error && (
            <div className="al-error" role="alert">
              {error}
            </div>
          )}
          <button className="al-primary" disabled={busy || !address.trim() || !password.trim()}>
            {busy ? <Loader2 size={15} className="al-spin" /> : <Plug size={15} />}
            {busy ? 'Signing in to Gmail…' : 'Connect Gmail'}
          </button>
        </form>
      )}
      <small>
        Only your Autopilot account can open this mailbox, and the password is stored encrypted. ALTRON reads without
        marking mail as read, replies only to the original sender, and never sends without your approval.
      </small>
    </div>
  )
}

import { BadgeCheck, Crown, KeyRound, Loader2, LogOut, Save, Smartphone, Trash2, UserRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { CodeEntry } from '../components/CodeEntry'
import { MfaPanel } from '../components/MfaPanel'
import { adoptSession, api, claimOwner, logout, verifyCode } from '../lib/api'
import { toast } from '../lib/toast'
import { PageHeader } from '../components/PageHeader'

export function Profile({ me, onUpdated }) {
  const [name, setName] = useState(me.name || '')
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [msg, setMsg] = useState(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)

  const say = (ok, text) => setMsg({ ok, text })

  async function saveName(e) {
    e.preventDefault()
    try {
      onUpdated(await api('/api/auth/me', { method: 'PATCH', json: { name } }))
      say(true, 'Profile saved.')
    } catch (err) {
      say(false, err.message)
    }
  }

  async function changePassword(e) {
    e.preventDefault()
    try {
      const data = await api('/api/auth/password', {
        method: 'POST',
        json: { current_password: current, new_password: next },
      })
      adoptSession(data)
      setCurrent('')
      setNext('')
      say(true, 'Password changed. Other sessions were signed out.')
    } catch (err) {
      say(false, err.message)
    }
  }

  async function deleteData() {
    setBusy(true)
    try {
      const r = await api('/api/auth/me/data', { method: 'DELETE' })
      const total = Object.values(r.deleted).reduce((a, b) => a + b, 0)
      say(true, `Deleted ${total} records: conversations, memory, tasks, jobs and notifications.`)
      setConfirmDelete(false)
    } catch (err) {
      say(false, err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="page narrow">
      <PageHeader
        id="profile"
        sub={
          <>
            Signed in as <b>{me.email}</b> · {me.role_label || me.role}{' '}
            {me.email_verified ? (
              <span className="state on" style={{ marginLeft: 4 }}>
                <BadgeCheck size={12} /> email verified
              </span>
            ) : (
              <span className="state off" style={{ marginLeft: 4 }}>
                email not verified
              </span>
            )}
            {me.google_linked && (
              <span className="state on" style={{ marginLeft: 4 }}>
                Google connected
              </span>
            )}
          </>
        }
      >
        <button className="btn ghost" onClick={() => void logout()}>
          <LogOut size={15} /> Sign out
        </button>
      </PageHeader>
      {msg && <div className={`result-line ${msg.ok ? 'ok' : 'bad'}`}>{msg.text}</div>}

      <OwnerCard me={me} onUpdated={onUpdated} />

      <form className="panel stack" onSubmit={saveName}>
        <div className="panel-head">
          <h3>Profile</h3>
        </div>
        <label className="field">
          Display name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="name" />
        </label>
        <button className="btn primary" disabled={name === (me.name || '')}>
          <Save size={15} /> Save
        </button>
      </form>

      <MfaPanel me={me} onUpdated={onUpdated} />

      <PhonePanel me={me} onUpdated={onUpdated} />

      <form className="panel stack" onSubmit={changePassword}>
        <div className="panel-head">
          <h3>
            <KeyRound size={15} /> {me.has_password ? 'Change password' : 'Password'}
          </h3>
        </div>
        {!me.has_password && (
          <p className="muted" style={{ margin: 0 }}>
            You sign in with Google, so this account has no password. To add one, sign out and use{' '}
            <b>Forgot password?</b> on the sign-in page (it needs a configured email or SMS provider).
          </p>
        )}
        <label className="field">
          Current password
          <input
            type="password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            autoComplete="current-password"
          />
        </label>
        <label className="field">
          New password
          <input
            type="password"
            minLength={10}
            value={next}
            onChange={(e) => setNext(e.target.value)}
            autoComplete="new-password"
          />
        </label>
        <button className="btn primary" disabled={!current || next.length < 10}>
          Update password
        </button>
      </form>

      <div className="panel stack danger-zone">
        <div className="panel-head">
          <h3>
            <Trash2 size={15} /> Delete my data
          </h3>
        </div>
        <p className="muted">
          Permanently deletes your conversations, run history, knowledge base, tasks, jobs, approvals and notifications.
          Your account and the audit trail remain.
        </p>
        {confirmDelete ? (
          <div className="approval-actions start">
            <span className="small">This cannot be undone. Delete everything?</span>
            <button className="btn ghost" onClick={() => setConfirmDelete(false)}>
              Keep my data
            </button>
            <button className="btn danger" disabled={busy} onClick={() => void deleteData()}>
              Yes, delete permanently
            </button>
          </div>
        ) : (
          <button className="btn danger" onClick={() => setConfirmDelete(true)}>
            <Trash2 size={15} /> Delete my data…
          </button>
        )}
      </div>
    </div>
  )
}

function PhonePanel({ me, onUpdated }) {
  const [channels, setChannels] = useState(null)
  const [phone, setPhone] = useState('')
  const [channel, setChannel] = useState('sms')
  const [challenge, setChallenge] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    api('/api/auth/config', { auth: false })
      .then((c) => {
        setChannels(c.otp_channels)
        if (!c.otp_channels.sms && c.otp_channels.whatsapp) setChannel('whatsapp')
      })
      .catch(() => setChannels({}))
  }, [])

  async function start(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      setChallenge(await api('/api/auth/me/phone', { method: 'POST', json: { phone, channel } }))
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function onVerify(code) {
    const r = await verifyCode(challenge.challenge_id, code)
    onUpdated(r.user)
    setChallenge(null)
    setPhone('')
    toast.ok('Mobile number verified')
  }

  async function remove() {
    setBusy(true)
    try {
      onUpdated(await api('/api/auth/me/phone', { method: 'DELETE' }))
      toast.ok('Mobile number removed')
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy(false)
    }
  }

  const available = ['sms', 'whatsapp'].filter((c) => channels?.[c])
  return (
    <section className="panel stack">
      <div className="panel-head">
        <h3>
          <Smartphone size={15} /> Mobile number
        </h3>
        {me.phone_verified && (
          <span className="state on">
            <BadgeCheck size={12} /> verified
          </span>
        )}
      </div>
      {me.phone_verified ? (
        <div className="row between">
          <span className="mono">{me.phone}</span>
          <button className="btn ghost sm" onClick={() => void remove()} disabled={busy}>
            <Trash2 size={14} /> Remove
          </button>
        </div>
      ) : null}
      {channels === null ? (
        <div className="skeleton" style={{ height: 60 }} />
      ) : available.length === 0 ? (
        <p className="muted small" style={{ margin: 0 }}>
          SMS and WhatsApp codes are not configured on this server yet, so a number cannot be verified. An administrator
          can add Twilio, MSG91 or WhatsApp Cloud API credentials in backend/.env.
        </p>
      ) : challenge ? (
        <>
          <CodeEntry challenge={challenge} onChallenge={setChallenge} onVerify={onVerify} submitLabel="Verify number" />
          <button className="btn ghost" onClick={() => setChallenge(null)}>
            Cancel
          </button>
        </>
      ) : (
        <form className="stack" onSubmit={start}>
          <p className="muted small" style={{ margin: 0 }}>
            {me.phone_verified
              ? 'Replace it with a new number:'
              : 'Add a number to sign in or reset your password by code.'}
          </p>
          <div className="row">
            <input
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 98765 43210"
              autoComplete="tel"
              aria-label="Mobile number"
              style={{ flex: 1, minWidth: 180 }}
            />
            {available.length > 1 && (
              <select value={channel} onChange={(e) => setChannel(e.target.value)} aria-label="Send code by">
                <option value="sms">SMS</option>
                <option value="whatsapp">WhatsApp</option>
              </select>
            )}
            <button className="btn primary" disabled={busy || !phone.trim()}>
              {busy ? <Loader2 size={15} className="spin" /> : <Smartphone size={15} />} Send code
            </button>
          </div>
          {error && (
            <div className="alert" role="alert">
              {error}
            </div>
          )}
        </form>
      )}
    </section>
  )
}

/** Only on a new site that has no owner yet: its owner enters the private code once. */
function OwnerCard({ me, onUpdated }) {
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (['super_admin', 'guest'].includes(me.role)) return
    api('/api/auth/config')
      .then((c) => setOpen(Boolean(c.setup_code_needed)))
      .catch(() => {})
  }, [me.role])
  if (!open || me.role === 'super_admin') return null

  async function claim(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      onUpdated(await claimOwner(code))
      toast.ok('You are now the owner (Super Admin) of this site')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="panel stack" onSubmit={claim}>
      <div className="panel-head">
        <h3>
          <Crown size={15} /> Is this your site?
        </h3>
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        This site has no owner yet. Paste the private setup code or link once to become its Super Admin. It is not your
        password.
      </p>
      <label className="field">
        Setup code
        <input
          required
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoComplete="off"
          spellCheck="false"
          maxLength={300}
        />
      </label>
      {error && (
        <div className="alert" role="alert">
          {error}
        </div>
      )}
      <button className="btn primary" disabled={busy || !code.trim()}>
        {busy ? <Loader2 size={15} className="spin" /> : <Crown size={15} />} Become the owner
      </button>
    </form>
  )
}

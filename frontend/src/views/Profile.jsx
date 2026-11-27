import { KeyRound, LogOut, Save, Trash2, UserRound } from 'lucide-react'
import { useState } from 'react'
import { adoptSession, api, logout } from '../lib/api'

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
      <header className="page-head">
        <div>
          <div className="eyebrow">
            <UserRound size={13} /> Account
          </div>
          <h1>Profile & privacy</h1>
          <p className="sub">
            Signed in as <b>{me.email}</b> · {me.role === 'admin' ? 'Administrator' : 'User'}
          </p>
        </div>
        <button className="btn ghost" onClick={() => void logout()}>
          <LogOut size={15} /> Sign out
        </button>
      </header>
      {msg && <div className={`result-line ${msg.ok ? 'ok' : 'bad'}`}>{msg.text}</div>}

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

      <form className="panel stack" onSubmit={changePassword}>
        <div className="panel-head">
          <h3>
            <KeyRound size={15} /> Change password
          </h3>
        </div>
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

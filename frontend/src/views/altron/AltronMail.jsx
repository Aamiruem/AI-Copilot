// ALTRON inbox: what arrived, what needs a reply, and better replies drafted by the assistant. Nothing is sent until
// you press "Approve & send" on the exact text (the server refuses a send without that approval).
import { Check, Inbox, Mail, MailOpen, RefreshCw, Send, Sparkles, Volume2, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { mailSentence } from './logic'

const when = (iso) => {
  if (!iso) return ''
  const d = new Date(iso)
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString([], { day: 'numeric', month: 'short' })
}

export function AltronMail({ status, onSpeak, onInbox }) {
  const [inbox, setInbox] = useState(null)
  const [unreadOnly, setUnreadOnly] = useState(true)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(null) // uid
  const [drafts, setDrafts] = useState({}) // uid -> {text, to, subject, note, busy, sent, error}
  const [batch, setBatch] = useState(null) // {done, total}

  const load = useCallback(async () => {
    if (!status?.enabled) return
    setLoading(true)
    try {
      const r = await api(`/api/jarvis/mail/inbox?unread=${unreadOnly}&limit=20`)
      setInbox(r)
      if (unreadOnly) onInbox?.(r)
      setError('')
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [status?.enabled, unreadOnly, onInbox])
  useEffect(() => {
    void load()
  }, [load])

  const patch = (uid, p) => setDrafts((d) => ({ ...d, [uid]: { ...d[uid], ...p } }))

  const draft = async (m, { tone = 'professional', instructions = '' } = {}) => {
    patch(m.uid, { busy: true, error: '' })
    try {
      const r = await api(`/api/jarvis/mail/${m.uid}/draft`, { method: 'POST', json: { tone, instructions } })
      patch(m.uid, { text: r.draft, to: r.to, subject: r.subject, note: r.note, busy: false, tone })
      return true
    } catch (e) {
      patch(m.uid, { busy: false, error: e.message })
      return false
    }
  }

  const draftAll = async () => {
    const todo = (inbox?.items || []).filter((m) => m.needs_reply && !m.answered && !drafts[m.uid]?.text)
    if (!todo.length) return toast.ok('Every message that needs a reply already has a draft.')
    setBatch({ done: 0, total: todo.length })
    let ok = 0
    for (const m of todo) {
      if (await draft(m)) ok += 1
      setBatch((b) => ({ ...b, done: b.done + 1 }))
    }
    setBatch(null)
    const say = `I drafted ${ok} repl${ok === 1 ? 'y' : 'ies'}. Review each one, then approve it to send.`
    toast.ok(say)
    onSpeak?.(say)
  }

  const send = async (m) => {
    const d = drafts[m.uid]
    if (!d?.text?.trim()) return
    if (!d.confirm) return patch(m.uid, { confirm: true })
    patch(m.uid, { busy: true, error: '' })
    try {
      const r = await api(`/api/jarvis/mail/${m.uid}/send`, {
        method: 'POST',
        json: { body: d.text, approved: true },
      })
      patch(m.uid, { busy: false, sent: true, confirm: false })
      toast.ok(`Reply sent to ${r.to}`)
      onSpeak?.(`Done. Your reply to ${m.from_name} has been sent.`)
      setInbox((x) => x && { ...x, items: x.items.map((i) => (i.uid === m.uid ? { ...i, answered: true } : i)) })
    } catch (e) {
      patch(m.uid, { busy: false, error: e.message, confirm: false })
    }
  }

  const markRead = async (m) => {
    try {
      await api(`/api/jarvis/mail/${m.uid}/read`, { method: 'POST' })
      setInbox((x) => x && { ...x, items: x.items.map((i) => (i.uid === m.uid ? { ...i, unread: false } : i)) })
    } catch (e) {
      toast.err(e)
    }
  }

  if (!status) return <div className="al-empty">Checking the mailbox…</div>
  if (!status.enabled)
    return (
      <div className="al-setup">
        <h3>
          <Mail size={18} /> Connect your Gmail
        </h3>
        <p>{status.reason}</p>
        {!status.configured && (
          <ol>
            <li>
              Turn on 2-Step Verification for your Google account, then create an app password at{' '}
              <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">
                myaccount.google.com/apppasswords
              </a>
              .
            </li>
            <li>
              In <code>backend/.env</code> add <code>JARVIS_MAIL_ADDRESS=you@gmail.com</code> and{' '}
              <code>JARVIS_MAIL_APP_PASSWORD=the 16-letter password</code>.
            </li>
            <li>
              If you sign in to Autopilot with a different email, also add <code>JARVIS_MAIL_OWNERS=that@email</code>.
            </li>
            <li>Restart the backend and open this tab again.</li>
          </ol>
        )}
        <small>
          ALTRON reads without marking mail as read, replies only to the original sender, and never sends without your
          approval.
        </small>
      </div>
    )

  const items = inbox?.items || []
  return (
    <div className="al-mail">
      <div className="al-mailbar">
        <div>
          <b>{status.address}</b>
          <small>{inbox ? mailSentence(unreadOnly ? inbox : null) || `${items.length} recent messages` : '…'}</small>
        </div>
        <div className="al-mailtools">
          <button className={unreadOnly ? 'on' : ''} onClick={() => setUnreadOnly(true)}>
            <Mail size={14} /> Unread
          </button>
          <button className={unreadOnly ? '' : 'on'} onClick={() => setUnreadOnly(false)}>
            <Inbox size={14} /> Recent
          </button>
          <button onClick={() => onSpeak?.(mailSentence(inbox) || 'No unread email.')} disabled={!inbox}>
            <Volume2 size={14} /> Read summary
          </button>
          <button onClick={load} disabled={loading} aria-label="Refresh inbox">
            <RefreshCw size={14} className={loading ? 'al-spin' : ''} />
          </button>
          <button className="al-primary" onClick={draftAll} disabled={!!batch || !inbox?.needs_reply}>
            <Sparkles size={14} /> {batch ? `Drafting ${batch.done}/${batch.total}…` : 'Draft replies for all'}
          </button>
        </div>
      </div>
      {error && <div className="al-error">{error}</div>}
      {inbox && !items.length && <div className="al-empty">Nothing here. Your inbox is clear.</div>}
      <ul className="al-msgs">
        {items.map((m) => {
          const d = drafts[m.uid] || {}
          const isOpen = open === m.uid || Boolean(d.text)
          return (
            <li key={m.uid} className={`al-msg ${m.unread ? 'unread' : ''} ${isOpen ? 'open' : ''}`}>
              <button className="al-msghead" onClick={() => setOpen(isOpen && !d.text ? null : m.uid)}>
                <span className="al-from">{m.from_name}</span>
                <span className="al-subj">
                  {m.subject}
                  <small>{m.snippet}</small>
                </span>
                <span className="al-tags">
                  {m.answered || d.sent ? (
                    <i className="ok">replied</i>
                  ) : m.automated ? (
                    <i>automated</i>
                  ) : m.needs_reply ? (
                    <i className="hot">needs reply</i>
                  ) : null}
                  <time>{when(m.date)}</time>
                </span>
              </button>
              {isOpen && (
                <MessageBody
                  m={m}
                  d={d}
                  onDraft={(opts) => draft(m, opts)}
                  onEdit={(text) => patch(m.uid, { text, confirm: false })}
                  onSend={() => send(m)}
                  onCancel={() => patch(m.uid, { confirm: false })}
                  onDiscard={() => {
                    setDrafts((x) => ({ ...x, [m.uid]: undefined }))
                    setOpen(null)
                  }}
                  onRead={() => markRead(m)}
                />
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function MessageBody({ m, d, onDraft, onEdit, onSend, onCancel, onDiscard, onRead }) {
  const [full, setFull] = useState(null)
  const [tone, setTone] = useState(d.tone || 'professional')
  const [instructions, setInstructions] = useState('')
  useEffect(() => {
    let live = true
    api(`/api/jarvis/mail/${m.uid}`)
      .then((r) => live && setFull(r))
      .catch((e) => live && setFull({ body: `Could not open the message: ${e.message}` }))
    return () => {
      live = false
    }
  }, [m.uid])
  return (
    <div className="al-msgbody">
      <div className="al-from-line">
        From <b>{m.from}</b>
        {m.unread && (
          <button className="al-link" onClick={onRead}>
            <MailOpen size={13} /> Mark read
          </button>
        )}
      </div>
      <pre className="al-text">{full ? full.body : 'Opening…'}</pre>
      {d.sent ? (
        <div className="al-sent">
          <Check size={15} /> Reply sent to {d.to}.
        </div>
      ) : (
        <>
          <div className="al-draftbar">
            <select value={tone} onChange={(e) => setTone(e.target.value)} aria-label="Reply tone">
              <option value="professional">Professional</option>
              <option value="friendly">Friendly</option>
              <option value="short">Short</option>
              <option value="formal">Formal</option>
            </select>
            <input
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="Optional: what to say (e.g. “yes, Tuesday 3 pm works, price ₹25,000”)"
              maxLength={1000}
            />
            <button className="al-primary" onClick={() => onDraft({ tone, instructions })} disabled={d.busy}>
              <Sparkles size={14} /> {d.text ? 'Redraft' : 'Draft a better reply'}
            </button>
          </div>
          {d.note && <div className="al-note">{d.note}</div>}
          {d.error && <div className="al-error">{d.error}</div>}
          {d.busy && !d.text && <div className="al-empty">ALTRON is writing the reply…</div>}
          {d.text !== undefined && d.text !== null && (
            <div className="al-draft">
              <label>
                Reply to <b>{d.to}</b> · {d.subject}
              </label>
              <textarea value={d.text} onChange={(e) => onEdit(e.target.value)} rows={8} />
              <div className="al-draftactions">
                {d.confirm ? (
                  <>
                    <span>Send this reply to {d.to}?</span>
                    <button className="al-primary" onClick={onSend} disabled={d.busy}>
                      <Send size={14} /> {d.busy ? 'Sending…' : 'Yes, send it'}
                    </button>
                    <button onClick={onCancel}>Cancel</button>
                  </>
                ) : (
                  <>
                    <button className="al-primary" onClick={onSend} disabled={!d.text.trim()}>
                      <Check size={14} /> Approve &amp; send
                    </button>
                    <button onClick={onDiscard}>
                      <X size={14} /> Discard
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

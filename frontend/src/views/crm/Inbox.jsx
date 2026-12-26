// WhatsApp inbox: conversations, the thread, AI drafts (approve / edit / discard), human takeover, internal notes,
// approved templates outside the 24-hour window, voice notes (transcribed when speech-to-text is configured) and the
// customer's CRM profile beside the chat. The server enforces opt-out, the window and consent; the reason it gives
// is shown instead of the composer.
import { Bot, Check, Lock, Mic, NotebookPen, Send, UserRound, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { ProfilePanel } from './ProfilePanel'
import { Chip, Empty, MSG_STATUS, PRIORITY_TONE, when } from './shared'

const FILTERS = [
  ['', 'All'],
  ['awaiting', 'Awaiting reply'],
  ['open', 'Open'],
  ['pending', 'Pending'],
  ['closed', 'Closed'],
]
const SENTIMENT_TONE = { angry: 'red', negative: 'amber', positive: 'green', neutral: '' }

function Draft({ m, onDone }) {
  const [body, setBody] = useState(m.body)
  const [busy, setBusy] = useState(false)
  const reasons = m.ai?.reasons || []
  const act = async (path, json) => {
    setBusy(true)
    try {
      const r = await api(`/api/crm/messages/${m.id}/${path}`, { method: 'POST', json })
      toast.ok(
        path === 'discard' ? 'Draft discarded.' : r.status === 'sandbox' ? 'Saved in the sandbox (not sent).' : 'Sent.',
      )
      onDone()
    } catch (e) {
      toast.err(e.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="crm-draft" aria-label="AI draft awaiting approval">
      <div className="crm-draft-head">
        <Bot size={14} aria-hidden="true" /> AI draft · confidence {Math.round((m.ai?.confidence || 0) * 100)}%
        {m.ai?.engine && <Chip>{m.ai.engine === 'model' ? 'AI model' : 'rules'}</Chip>}
      </div>
      {reasons.length > 0 && (
        <ul className="crm-reasons">
          {reasons.map((r) => (
            <li key={r}>Held because {r}</li>
          ))}
        </ul>
      )}
      {(m.ai?.sources?.length > 0 || m.ai?.catalog?.length > 0) && (
        <p className="crm-note">
          Grounded in: {[...(m.ai.catalog || []), ...(m.ai.sources || []).map((s) => s.title)].join(', ')}
        </p>
      )}
      <label className="sr-only" htmlFor={`draft-${m.id}`}>
        Edit draft
      </label>
      <textarea id={`draft-${m.id}`} value={body} onChange={(e) => setBody(e.target.value)} rows={3} />
      <div className="crm-row">
        <button
          className="btn sm primary"
          disabled={busy || !body.trim()}
          onClick={() => void act('approve', { body })}
        >
          <Check size={14} aria-hidden="true" /> {body !== m.body ? 'Send edited' : 'Approve & send'}
        </button>
        <button className="btn sm ghost" disabled={busy} onClick={() => void act('discard')}>
          <X size={14} aria-hidden="true" /> Discard
        </button>
      </div>
    </div>
  )
}

function Bubble({ m }) {
  if (m.kind === 'audio')
    return (
      <div className="crm-bubble">
        <span className="crm-voice">
          <Mic size={13} aria-hidden="true" /> Voice note{m.media?.transcribed ? ' (transcribed)' : ''}
        </span>
        {m.body ? <div>{m.body}</div> : <div className="crm-sub">{m.media?.stt || 'Not transcribed.'}</div>}
      </div>
    )
  return (
    <div className="crm-bubble">
      {m.body}
      {m.kind !== 'text' && m.kind !== 'template' && m.media?.mime_type && <span className="crm-sub"> [{m.kind}]</span>}
    </div>
  )
}

function Thread({ id, reloadList, openCustomer, setContext }) {
  const [t, setT] = useState(null)
  const [text, setText] = useState('')
  const [note, setNote] = useState(false)
  const [tpl, setTpl] = useState({ name: '', params: '' })
  const [busy, setBusy] = useState(false)

  const load = useCallback(
    () =>
      api(`/api/crm/conversations/${id}`)
        .then((r) => {
          setT(r)
          setContext?.(r.customer_id)
        })
        .catch((e) => toast.err(e.message)),
    [id, setContext],
  )
  useEffect(() => {
    void load()
    const timer = setInterval(() => !document.hidden && void load(), 15000)
    return () => clearInterval(timer)
  }, [load])

  const refresh = () => {
    void load()
    reloadList()
  }
  const post = async (path, json, ok) => {
    setBusy(true)
    try {
      const r = await api(`/api/crm/conversations/${id}/${path}`, { method: 'POST', json })
      if (ok) toast.ok(typeof ok === 'function' ? ok(r) : ok)
      refresh()
      return true
    } catch (e) {
      toast.err(e.message)
      return false
    } finally {
      setBusy(false)
    }
  }
  const send = async (e) => {
    e.preventDefault()
    if (!text.trim()) return
    const done = note
      ? await post('notes', { body: text }, 'Note added.')
      : await post('messages', { body: text }, (r) =>
          r.status === 'sandbox'
            ? 'Saved in the sandbox (not sent).'
            : r.status === 'failed'
              ? `Not delivered: ${r.error}`
              : 'Sent.',
        )
    if (done) setText('')
  }
  const sendTemplate = async (e) => {
    e.preventDefault()
    const params = tpl.params
      .split('|')
      .map((p) => p.trim())
      .filter(Boolean)
    if (await post('messages', { template: { name: tpl.name.trim(), language: 'en', params } }, 'Template queued.'))
      setTpl({ name: '', params: '' })
  }

  if (!t) return <p className="crm-empty">Loading conversation…</p>
  const windowClosed = t.channel === 'whatsapp' && !t.window_open
  return (
    <div className="crm-thread-grid">
      <div className="crm-thread">
        <header className="crm-thread-head">
          <div>
            <button className="crm-linkbtn" onClick={() => openCustomer(t.customer_id)}>
              {t.name}
            </button>
            <span className="crm-sub">
              {t.contact} · {t.channel === 'sandbox' ? 'sandbox' : 'WhatsApp'}
            </span>
          </div>
          <div className="crm-row">
            {t.intent && <Chip tone="violet">{t.intent.replace('_', ' ')}</Chip>}
            <Chip tone={SENTIMENT_TONE[t.sentiment]}>{t.sentiment}</Chip>
            <Chip tone={PRIORITY_TONE[t.priority]}>{t.priority}</Chip>
            {t.mode === 'human' ? (
              <button
                className="btn sm"
                disabled={busy}
                onClick={() => void post('mode', { mode: 'ai' }, 'Handed back to the AI assistant.')}
              >
                <Bot size={14} aria-hidden="true" /> Hand back to AI
              </button>
            ) : (
              <button
                className="btn sm"
                disabled={busy}
                onClick={() => void post('mode', { mode: 'human' }, 'You are handling this conversation.')}
              >
                <UserRound size={14} aria-hidden="true" /> Take over
              </button>
            )}
            <label className="sr-only" htmlFor="crm-conv-status">
              Conversation status
            </label>
            <select
              id="crm-conv-status"
              value={t.status}
              onChange={(e) => void post('status', { status: e.target.value })}
              disabled={busy}
            >
              <option value="open">Open</option>
              <option value="pending">Pending</option>
              <option value="closed">Closed</option>
            </select>
          </div>
        </header>
        {t.channel === 'sandbox' && (
          <p className="crm-note">Sandbox conversation: replies are stored here and never sent to anyone.</p>
        )}
        <ol className="crm-messages" aria-label="Messages">
          {t.messages.map((m) =>
            m.status === 'draft' ? (
              <li key={m.id}>
                <Draft m={m} onDone={refresh} />
              </li>
            ) : (
              <li key={m.id} className={`crm-msg ${m.direction}`}>
                <Bubble m={m} />
                <span className="crm-meta">
                  {m.direction === 'in' ? 'Customer' : m.author === 'ai' ? 'AI assistant' : m.author} ·{' '}
                  {when(m.created_at)}
                  {m.direction !== 'in' && ` · ${MSG_STATUS[m.status] || m.status}`}
                  {m.ai?.auto && m.direction === 'out' && ' · automatic'}
                  {m.error && ` · ${m.error}`}
                </span>
              </li>
            ),
          )}
        </ol>
        {t.send_block && !note ? (
          <div className="crm-blocked" role="status">
            <Lock size={14} aria-hidden="true" /> {t.send_block}
            <button className="btn sm ghost" onClick={() => setNote(true)}>
              <NotebookPen size={14} aria-hidden="true" /> Add an internal note
            </button>
          </div>
        ) : (
          <form className="crm-composer" onSubmit={(e) => void send(e)}>
            <div className="crm-row">
              <label className="crm-toggle">
                <input type="checkbox" checked={note} onChange={(e) => setNote(e.target.checked)} /> Internal note
              </label>
            </div>
            <label className="sr-only" htmlFor="crm-compose">
              {note ? 'Internal note' : 'Reply'}
            </label>
            <textarea
              id="crm-compose"
              rows={2}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={note ? 'Visible only to your team' : 'Write a reply'}
            />
            <button className="btn sm primary" disabled={busy || !text.trim()}>
              {note ? <NotebookPen size={14} aria-hidden="true" /> : <Send size={14} aria-hidden="true" />}{' '}
              {note ? 'Add note' : 'Send'}
            </button>
          </form>
        )}
        {windowClosed && !t.opted_out && (
          <form className="crm-template" onSubmit={(e) => void sendTemplate(e)}>
            <strong>Approved template</strong>
            <span className="crm-sub">
              {t.consent ? 'Customer opted in.' : 'Needs the customer’s recorded WhatsApp opt-in (Customers tab).'}
            </span>
            <label className="sr-only" htmlFor="crm-tpl-name">
              Template name
            </label>
            <input
              id="crm-tpl-name"
              placeholder="template_name (as approved in Meta)"
              value={tpl.name}
              onChange={(e) => setTpl({ ...tpl, name: e.target.value })}
              pattern="[a-z0-9_]+"
            />
            <label className="sr-only" htmlFor="crm-tpl-params">
              Template parameters
            </label>
            <input
              id="crm-tpl-params"
              placeholder="Parameters separated by |"
              value={tpl.params}
              onChange={(e) => setTpl({ ...tpl, params: e.target.value })}
            />
            <button className="btn sm" disabled={busy || !tpl.name.trim() || !t.consent}>
              Send template
            </button>
          </form>
        )}
      </div>
      <aside className="crm-pp-col" aria-label="Customer profile">
        <ProfilePanel p={t.profile} onChange={() => void load()} />
      </aside>
    </div>
  )
}

export function Inbox({ initial, openCustomer, setContext }) {
  const [filter, setFilter] = useState('')
  const [q, setQ] = useState('')
  const [list, setList] = useState(null)
  const [active, setActive] = useState(initial || null)

  const load = useCallback(() => {
    const p = new URLSearchParams()
    if (filter) p.set('status', filter)
    if (q.trim()) p.set('q', q.trim())
    return api(`/api/crm/conversations?${p}`)
      .then(setList)
      .catch((e) => toast.err(e.message))
  }, [filter, q])
  useEffect(() => {
    void load()
    const timer = setInterval(() => !document.hidden && void load(), 15000)
    return () => clearInterval(timer)
  }, [load])

  return (
    <div className="crm-inbox">
      <aside className="crm-convs" aria-label="Conversations">
        <div className="crm-row">
          <label className="sr-only" htmlFor="crm-inbox-q">
            Search conversations
          </label>
          <input
            id="crm-inbox-q"
            placeholder="Search name or number"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div className="crm-filters" role="group" aria-label="Filter conversations">
          {FILTERS.map(([id, label]) => (
            <button
              key={id}
              className={`crm-pill${filter === id ? ' active' : ''}`}
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>
        {list === null && <p className="crm-empty">Loading…</p>}
        {list?.length === 0 && (
          <Empty>No conversations yet. Try the sandbox simulator in Settings, or connect WhatsApp.</Empty>
        )}
        <ul>
          {list?.map((c) => (
            <li key={c.id}>
              <button className={`crm-conv${active === c.id ? ' active' : ''}`} onClick={() => setActive(c.id)}>
                <span className="crm-conv-top">
                  <strong>{c.name}</strong>
                  <span className="crm-sub">{when(c.last_message_at)}</span>
                </span>
                <span className="crm-conv-last">{c.last_message?.body || '—'}</span>
                <span className="crm-row">
                  {c.unread > 0 && <Chip tone="blue">{c.unread} new</Chip>}
                  {c.drafts > 0 && <Chip tone="amber">{c.drafts} draft</Chip>}
                  {c.mode === 'human' && <Chip tone="violet">person</Chip>}
                  {c.channel === 'sandbox' && <Chip>sandbox</Chip>}
                  {c.opted_out && <Chip tone="red">opted out</Chip>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <section className="crm-thread-wrap">
        {active ? (
          <Thread
            key={active}
            id={active}
            reloadList={() => void load()}
            openCustomer={openCustomer}
            setContext={setContext}
          />
        ) : (
          <Empty>Select a conversation.</Empty>
        )}
      </section>
    </div>
  )
}

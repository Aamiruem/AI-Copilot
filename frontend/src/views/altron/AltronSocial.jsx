// ALTRON social room. One order, typed or spoken ("post about our new feature on Instagram and LinkedIn"), becomes
// researched posts for each connected channel, with a picture and quality checks. They wait here for your OK, then
// go out through the official APIs at the best free slot and are verified. The daily autopilot does the same every
// morning on the server, so it keeps working when this page is closed. Nothing is published without approval
// unless you choose a different mode on the Social settings page, and risky posts always wait for a person.
import {
  AtSign,
  CalendarClock,
  Check,
  ChevronDown,
  CircleAlert,
  Cloud,
  ExternalLink,
  Facebook,
  FlaskConical,
  Instagram,
  Linkedin,
  Loader2,
  Mail,
  MessageCircle,
  Mic,
  MicOff,
  Pause,
  Pin,
  Play,
  Plug,
  Send,
  Sparkles,
  TrendingUp,
  Twitter,
  X,
  Youtube,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, getApiBase } from '../../lib/api'
import { toast } from '../../lib/toast'
import { PLATFORM_WORDS, socialOrder } from './logic'

// [icon, colour from, colour to]
const LOOK = {
  instagram: [Instagram, '#f58529', '#dd2a7b'],
  facebook: [Facebook, '#1877f2', '#0a5bd8'],
  youtube: [Youtube, '#ff0033', '#c4001f'],
  telegram: [Send, '#2aabee', '#1e88d0'],
  linkedin: [Linkedin, '#0a66c2', '#004182'],
  x: [Twitter, '#3f3f46', '#111114'],
  whatsapp: [MessageCircle, '#25d366', '#128c4a'],
  gmail: [Mail, '#ea4335', '#b31412'],
  threads: [AtSign, '#52525b', '#18181b'],
  pinterest: [Pin, '#e60023', '#ad081b'],
  bluesky: [Cloud, '#1185fe', '#0560c4'],
  sandbox: [FlaskConical, '#8b5cf6', '#6d28d9'],
}

/** Where to get the details each connect form asks for, in plain steps. */
const HOW = {
  instagram:
    'Needs an Instagram professional (Business or Creator) account linked to a Facebook Page. In Meta Graph API Explorer pick your app, add instagram_basic and instagram_content_publish, generate a token, then copy your Instagram account ID.',
  facebook:
    'In Meta Graph API Explorer pick your app and your Page, add pages_manage_posts and pages_read_engagement, generate a Page access token, and copy the Page ID.',
  telegram:
    'In Telegram, open @BotFather, send /newbot and copy the token. Add the bot to your channel as an administrator who can post messages. Paste the token and the channel username here.',
  linkedin:
    'Create an app at LinkedIn Developers, add “Share on LinkedIn” and “Sign In with LinkedIn using OpenID Connect”, then generate a token with w_member_social, openid and profile.',
  x: 'In the X developer portal, turn on OAuth 2.0 user authentication for your app and create a user access token with tweet.write, tweet.read, users.read, media.write and offline.access.',
  threads:
    'In Meta for Developers add the Threads use case to your app and generate a token with threads_basic and threads_content_publish.',
  pinterest:
    'Create an app at Pinterest Developers and generate a token with pins:write, boards:read and user_accounts:read. Copy the board ID from the board URL.',
  bluesky: 'In Bluesky, open Settings > Privacy and security > App passwords and create one. Use your handle with it.',
  sandbox: 'A test account inside Autopilot. Nothing leaves this app: use it to try the whole flow first.',
}
const MAIN = ['instagram', 'facebook', 'youtube', 'telegram', 'linkedin', 'x', 'whatsapp', 'gmail']

const fmtTime = (iso) =>
  iso ? new Date(iso).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : ''

export function AltronSocial({ go, mailStatus, onOpenMail, order, onSpeak, voice, onCounts }) {
  const [hub, setHub] = useState(null)
  const [error, setError] = useState('')
  const [topic, setTopic] = useState('')
  const [making, setMaking] = useState(null) // { topic, platforms }
  const [made, setMade] = useState(null)
  const [open, setOpen] = useState('') // channel id whose connect form is open
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState('') // post id or switch being changed
  const lastOrder = useRef(null)

  const load = useCallback(async () => {
    try {
      const h = await api('/api/social/hub')
      setHub(h)
      setError('')
      onCounts?.({ waiting: h.waiting.length, connected: h.channels.filter((c) => c.state === 'connected').length })
      return h
    } catch (e) {
      setError(e.message)
      return null
    }
  }, [onCounts])

  useEffect(() => {
    void load()
    const id = setInterval(() => !document.hidden && load(), 30000)
    return () => clearInterval(id)
  }, [load])

  const make = useCallback(
    async (what, platforms = []) => {
      setMaking({ topic: what, platforms })
      setMade(null)
      try {
        const out = await api('/api/social/autopilot/run', {
          method: 'POST',
          json: { topic: what, platforms },
          timeout: 240000,
        })
        setMade(out)
        const line = out.posts
          ? `${out.posts} post${out.posts === 1 ? '' : 's'} ready: ${out.awaiting_approval} waiting for your OK, ${out.scheduled} scheduled.`
          : 'No posts were written. Try a more specific topic.'
        onSpeak?.(line)
        await load()
      } catch (e) {
        setMade({ error: e.message })
        onSpeak?.(`I could not make the posts. ${e.message}`)
      } finally {
        setMaking(null)
      }
    },
    [load, onSpeak],
  )

  // an order given on the Command tab (typed or spoken) runs here once
  useEffect(() => {
    if (!order || lastOrder.current === order.id) return
    lastOrder.current = order.id
    setTopic(order.topic)
    void make(order.topic, order.platforms)
  }, [order, make])

  const setSwitch = async (key, body, path = '/api/social/settings', method = 'PUT') => {
    setBusy(key)
    try {
      await api(path, { method, json: body })
      await load()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }

  const act = async (p, how) => {
    setBusy(p.id)
    try {
      if (how === 'reject') {
        await api(`/api/social/posts/${p.id}/reject`, { method: 'POST', json: { reason: 'Declined in ALTRON' } })
        toast.ok('Declined')
      } else {
        await api(`/api/social/posts/${p.id}/approve`, { method: 'POST', json: {} })
        if (how === 'now') {
          const done = await api(`/api/social/posts/${p.id}/publish`, { method: 'POST', json: {} })
          toast[done.status === 'success' ? 'ok' : 'err'](
            done.status === 'success'
              ? `Published on ${p.platform_name} and verified`
              : done.error || done.status_label,
          )
        } else if (p.can_publish) {
          const s = await api(`/api/social/posts/${p.id}/schedule`, { method: 'POST', json: {} })
          toast.ok(`Approved: goes out ${fmtTime(s.scheduled_at)}`)
        } else toast.ok('Approved')
      }
      await load()
    } catch (e) {
      toast.err(e)
      await load()
    } finally {
      setBusy('')
    }
  }

  if (!hub)
    return (
      <div className="al-so">
        {error ? (
          <div className="al-error" role="alert">
            {error}
          </div>
        ) : (
          <p className="al-dim">
            <Loader2 size={14} className="al-spin" /> Loading your social channels…
          </p>
        )}
      </div>
    )

  const s = hub.settings
  const gmail = {
    id: 'gmail',
    name: 'Gmail',
    kind: 'mail',
    state: mailStatus?.enabled ? 'connected' : 'not_connected',
  }
  const all = [...hub.channels, gmail]
  const byId = Object.fromEntries(all.map((c) => [c.id, c]))
  const main = MAIN.map((id) => byId[id]).filter(Boolean)
  const extra = all.filter((c) => !MAIN.includes(c.id))
  const connected = all.filter((c) => c.state === 'connected' && c.kind === 'post')
  const canOrder = connected.length > 0 && hub.llm_available
  const r = hub.results

  return (
    <div className="al-so">
      {/* the switches: what is connected, the daily autopilot and the stop switch */}
      <div className="al-so-bar">
        <span className="al-so-pill">
          <Plug size={14} /> {connected.length} posting channel{connected.length === 1 ? '' : 's'} connected
        </span>
        <label className={`al-so-pill sw ${s.autopilot_enabled ? 'on' : ''}`}>
          <input
            type="checkbox"
            checked={s.autopilot_enabled}
            disabled={busy === 'auto' || !connected.length}
            onChange={(e) => setSwitch('auto', { autopilot_enabled: e.target.checked })}
          />
          <Sparkles size={14} /> Daily autopilot
          <input
            type="time"
            aria-label="Daily autopilot time"
            value={s.autopilot_time}
            onChange={(e) => e.target.value && setSwitch('auto', { autopilot_time: e.target.value })}
          />
        </label>
        <button
          className={`al-so-pill ${s.publishing_paused ? 'stopped' : ''}`}
          disabled={busy === 'pause'}
          onClick={() => setSwitch('pause', { paused: !s.publishing_paused }, '/api/social/publishing', 'POST')}
          title={s.publishing_paused ? 'Nothing goes out until you resume' : 'Stop everything from going out'}
        >
          {s.publishing_paused ? <Play size={14} /> : <Pause size={14} />}
          {s.publishing_paused ? 'Publishing stopped · Resume' : 'Publishing on · Stop all'}
        </button>
      </div>
      <p className="al-so-mode">
        {s.mode === 'approval'
          ? 'You only verify: ALTRON researches, writes, makes the picture, checks and schedules. Every post waits for your OK.'
          : `Mode: ${s.mode === 'semi' ? 'safe categories go out on their own' : 'autopilot'}. Risky posts still wait for you.`}{' '}
        {s.autopilot_enabled ? `Every day at ${s.autopilot_time} it prepares ${s.autopilot_ideas} new idea(s).` : ''}
      </p>

      {/* one order */}
      <form
        className="al-so-order"
        onSubmit={(e) => {
          e.preventDefault()
          if (!topic.trim() || making) return
          const parsed = socialOrder(topic) // "post about X on Instagram" -> X, [instagram]
          void make(parsed?.topic || topic.trim(), parsed?.platforms || platformsIn(topic))
        }}
      >
        {voice?.sttSupported && (
          <button
            type="button"
            className={`al-mic ${voice.listening ? 'on' : ''}`}
            onClick={() => (voice.listening ? voice.stopListening() : voice.listenOnce())}
            aria-label={voice.listening ? 'Stop listening' : 'Speak the order'}
          >
            {voice.listening ? <MicOff size={18} /> : <Mic size={18} />}
          </button>
        )}
        <input
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="One order, e.g. “post about our new AI feature on Instagram and LinkedIn”"
          maxLength={300}
          disabled={!!making}
          aria-label="What should ALTRON post about?"
        />
        <button className="al-primary" disabled={!topic.trim() || !!making || !canOrder}>
          {making ? <Loader2 size={16} className="al-spin" /> : <Sparkles size={16} />}
          {making ? 'Working…' : 'Make posts'}
        </button>
      </form>
      {!canOrder && (
        <p className="al-so-hint">
          <CircleAlert size={14} />{' '}
          {!hub.llm_available
            ? 'Connect an AI model first, so ALTRON can write.'
            : 'Connect at least one channel below (or the Sandbox test account) to start.'}
        </p>
      )}
      {making && (
        <ol className="al-so-run" aria-live="polite">
          {[
            'Researching the topic',
            'Writing a post for each channel',
            'Making the picture',
            'Checking every post',
          ].map((t) => (
            <li key={t}>
              <Loader2 size={13} className="al-spin" /> {t}
            </li>
          ))}
        </ol>
      )}
      {made && (
        <div className={`al-so-made ${made.error ? 'bad' : ''}`} role="status">
          {made.error ? (
            <>
              <X size={14} /> {made.error}
            </>
          ) : (
            <>
              <Check size={14} /> {made.posts} post{made.posts === 1 ? '' : 's'} written for{' '}
              {(made.platforms || []).length} channel{(made.platforms || []).length === 1 ? '' : 's'}:{' '}
              {made.awaiting_approval} waiting for your OK, {made.scheduled} scheduled.
              {made.skipped?.length ? ` Not connected, skipped: ${made.skipped.join(', ')}.` : ''}
            </>
          )}
        </div>
      )}

      {/* what waits for the owner */}
      <section className="al-so-sec">
        <h3>
          <Check size={16} /> Waiting for your OK <b>{hub.waiting.length}</b>
        </h3>
        {hub.waiting.length === 0 ? (
          <p className="al-dim">Nothing is waiting. Give an order above or switch on the daily autopilot.</p>
        ) : (
          <ul className="al-so-posts">
            {hub.waiting.map((p) => (
              <WaitingPost key={p.id} p={p} busy={busy === p.id} onAct={(how) => act(p, how)} />
            ))}
          </ul>
        )}
        {hub.problems > 0 && (
          <button className="al-so-link" onClick={() => go('social-posts')}>
            <CircleAlert size={14} /> {hub.problems} post{hub.problems === 1 ? '' : 's'} need attention (failed or to
            confirm) <ExternalLink size={13} />
          </button>
        )}
      </section>

      {/* channels */}
      <section className="al-so-sec">
        <h3>
          <Plug size={16} /> Channels
        </h3>
        <div className="al-so-grid">
          {main.map((c) => (
            <Channel
              key={c.id}
              c={c}
              open={open === c.id}
              setOpen={setOpen}
              go={go}
              onOpenMail={onOpenMail}
              onConnected={load}
            />
          ))}
        </div>
        <button className="al-so-link" onClick={() => setMore((v) => !v)} aria-expanded={more}>
          <ChevronDown size={14} className={more ? 'flip' : ''} /> {more ? 'Fewer channels' : 'More channels'} (
          {extra.map((c) => c.name.split(' ')[0]).join(', ')})
        </button>
        {more && (
          <div className="al-so-grid">
            {extra.map((c) => (
              <Channel
                key={c.id}
                c={c}
                open={open === c.id}
                setOpen={setOpen}
                go={go}
                onOpenMail={onOpenMail}
                onConnected={load}
              />
            ))}
          </div>
        )}
      </section>

      {/* results from real platform numbers */}
      <div className="al-so-two">
        <section className="al-so-sec">
          <h3>
            <TrendingUp size={16} /> What works best <small>last 30 days</small>
          </h3>
          {r.published ? (
            <>
              <div className="al-so-nums">
                <span>
                  <b>{r.published}</b> published
                </span>
                <span>
                  <b>{r.engagement}</b> engagements
                </span>
                {r.reach != null && (
                  <span>
                    <b>{r.reach}</b> reach
                  </span>
                )}
              </div>
              <ul className="al-so-list">
                {r.insights.map((t) => (
                  <li key={t}>{t}</li>
                ))}
                {r.top_posts.map((p) => (
                  <li key={p.id}>
                    Top: {p.title} <small>({p.platform_name})</small>
                  </li>
                ))}
              </ul>
              <small className="al-dim">The daily autopilot writes new posts in the style of your best ones.</small>
            </>
          ) : (
            <p className="al-dim">
              No published posts yet. After the first ones go out, the real likes, comments and reach show here, and
              ALTRON uses them to write better posts.
            </p>
          )}
        </section>
        <section className="al-so-sec">
          <h3>
            <CalendarClock size={16} /> Coming up
          </h3>
          {hub.upcoming.length ? (
            <ul className="al-so-list">
              {hub.upcoming.map((p) => (
                <li key={p.id}>
                  <Badge id={p.platform} /> {p.title} <small>{fmtTime(p.scheduled_at)}</small>
                </li>
              ))}
            </ul>
          ) : (
            <p className="al-dim">Nothing scheduled.</p>
          )}
          <button className="al-so-link" onClick={() => go('social-calendar')}>
            Open the calendar <ExternalLink size={13} />
          </button>
        </section>
      </div>
    </div>
  )
}

/** Platforms named in a typed order, using the same words ALTRON listens for. */
function platformsIn(text) {
  return PLATFORM_WORDS.filter(([, rx]) => rx.test(text)).map(([id]) => id)
}

function Badge({ id, size = 13 }) {
  const [Icon, c1, c2] = LOOK[id] || LOOK.sandbox
  return (
    <span className="al-so-badge" style={{ '--c1': c1, '--c2': c2 }} aria-hidden="true">
      <Icon size={size} />
    </span>
  )
}

function WaitingPost({ p, busy, onAct }) {
  const [full, setFull] = useState(false)
  const errors = p.checks?.errors || []
  const img = p.media?.slides?.[0]
  return (
    <li className="al-so-post">
      {img && <img src={`${getApiBase()}${img}`} alt={p.alt_text || ''} loading="lazy" />}
      <div>
        <p className="al-so-post-head">
          <Badge id={p.platform} /> <b>{p.platform_name}</b> <span>{p.title}</span>
        </p>
        <p className={`al-so-cap ${full ? 'full' : ''}`} onClick={() => setFull(!full)}>
          {p.final_text || p.caption}
        </p>
        {p.risk_flags?.length > 0 && (
          <p className="al-so-warn">
            <CircleAlert size={13} /> Needs a careful look: {p.risk_flags.map((f) => f.message || f.code).join(' ')}
          </p>
        )}
        {errors.length > 0 && (
          <p className="al-so-warn">
            <CircleAlert size={13} /> Fix first: {errors.join(' ')}
          </p>
        )}
        <div className="al-so-acts">
          <button className="al-primary" disabled={busy || errors.length > 0} onClick={() => onAct('schedule')}>
            {busy ? <Loader2 size={14} className="al-spin" /> : <Check size={14} />}
            {p.can_publish ? 'Approve & schedule' : 'Approve'}
          </button>
          {p.can_publish && (
            <button disabled={busy || errors.length > 0} onClick={() => onAct('now')}>
              <Send size={14} /> Publish now
            </button>
          )}
          <button disabled={busy} onClick={() => onAct('reject')}>
            <X size={14} /> Decline
          </button>
        </div>
      </div>
    </li>
  )
}

function Channel({ c, open, setOpen, go, onOpenMail, onConnected }) {
  const state =
    c.state === 'connected'
      ? 'Connected'
      : c.state === 'attention'
        ? 'Reconnect needed'
        : c.state === 'manual'
          ? 'You upload'
          : 'Not connected'
  const handles = (c.accounts || []).map((a) => a.handle).filter(Boolean)
  let action
  if (c.kind === 'mail')
    action = <button onClick={onOpenMail}>{c.state === 'connected' ? 'Open inbox' : 'Connect'}</button>
  else if (c.kind === 'messages')
    action =
      c.state === 'connected' ? (
        <button onClick={() => go('crm')}>Open inbox</button>
      ) : (
        <a href={c.docs} target="_blank" rel="noreferrer">
          Setup guide <ExternalLink size={12} />
        </a>
      )
  else if (c.state === 'manual') action = <button onClick={() => go('social-posts')}>Open posts</button>
  else if (c.state === 'connected') action = <button onClick={() => go('social-accounts')}>Manage</button>
  else
    action = (
      <button className="al-primary" onClick={() => setOpen(open ? '' : c.id)} aria-expanded={open}>
        {open ? 'Close' : c.state === 'attention' ? 'Reconnect' : 'Connect'}
      </button>
    )
  const about =
    c.kind === 'messages'
      ? c.state === 'connected'
        ? 'Replies to customers who message you, in the UltraCRM inbox.'
        : 'Not set up on the server yet. Replies to customers who message you first; WhatsApp has no API for Status or Channel posts, and no bulk messages are sent.'
      : c.kind === 'mail'
        ? 'Reads and drafts replies in the Inbox tab; sends only with your OK.'
        : c.state === 'manual'
          ? 'ALTRON writes the title, description, tags and thumbnail. Video upload is manual: upload it, then paste the link.'
          : c.state === 'connected'
            ? `Posts here through the official API. ${c.metrics && !c.metrics.startsWith('Not') ? 'Results are measured.' : ''}`
            : ''
  return (
    <div className={`al-so-ch ${c.state} ${open ? 'open' : ''}`}>
      <div className="al-so-ch-head">
        <Badge id={c.id} size={16} />
        <span>
          <b>{c.name}</b>
          <small>
            <i /> {state}
            {handles.length ? ` · ${handles.join(', ')}` : ''}
          </small>
        </span>
        {action}
      </div>
      {about && <p className="al-so-about">{about}</p>}
      {open && <ConnectForm c={c} onDone={() => (setOpen(''), onConnected())} />}
    </div>
  )
}

function ConnectForm({ c, onDone }) {
  const [vals, setVals] = useState({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const a = await api('/api/social/accounts', {
        method: 'POST',
        json: { platform: c.id, credentials: vals },
        timeout: 60000,
      })
      toast.ok(`${c.name} connected: ${a.handle || a.label}`)
      onDone()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="al-so-form" onSubmit={submit}>
      {HOW[c.id] && <p>{HOW[c.id]}</p>}
      {c.note && c.id !== 'telegram' && <p className="al-dim">{c.note}</p>}
      {c.connect.map((f) => (
        <label key={f.key}>
          {f.label}
          <input
            type={f.secret ? 'password' : 'text'}
            autoComplete="off"
            spellCheck={false}
            value={vals[f.key] || ''}
            onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value }))}
            required={!/optional/i.test(f.label)}
          />
        </label>
      ))}
      {error && (
        <div className="al-error" role="alert">
          {error}
        </div>
      )}
      <div className="al-so-acts">
        <button className="al-primary" disabled={busy}>
          {busy ? <Loader2 size={14} className="al-spin" /> : <Plug size={14} />}
          {busy ? 'Checking with the platform…' : `Connect ${c.name.split(' ')[0]}`}
        </button>
        {c.docs && (
          <a href={c.docs} target="_blank" rel="noreferrer">
            Official guide <ExternalLink size={12} />
          </a>
        )}
      </div>
      <small className="al-dim">
        Checked with the platform before saving, stored encrypted, and never shown again.
      </small>
    </form>
  )
}

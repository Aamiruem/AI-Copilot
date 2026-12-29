// What the Skydive app in the frame may ask this page to do. Skydive has no sign-in of its own, so real posting and
// AI answers go through the signed-in Autopilot page: only the calls below, and nothing is approved, published or
// deleted until the person confirms it in a dialog of THIS page (the framed page cannot press that button).
import { api } from '../../lib/api'

const post = (url, json = {}, timeout = 60000) => api(url, { method: 'POST', json, timeout })
const OPENS = ['social-create', 'social-posts', 'social-accounts', 'social-calendar', 'social-video', 'models']
const text = (v, max) => String(v ?? '').slice(0, max)

const short = (p) => ({
  id: p.id,
  platform: p.platform,
  platform_name: p.platform_name,
  title: p.title,
  caption: p.caption,
  hashtags: p.hashtags || [],
  status: p.status,
  status_label: p.status_label,
  scheduled_at: p.scheduled_at,
  published_at: p.published_at,
  post_url: p.post_url,
  error: p.error,
  can_publish: p.can_publish,
  account: p.account ? p.account.handle || p.account.label : '',
})

async function social() {
  const [ref, accounts, settings, posts] = await Promise.all([
    api('/api/social/platforms'),
    api('/api/social/accounts'),
    api('/api/social/settings'),
    api('/api/social/posts?limit=40'),
  ])
  const list = Array.isArray(accounts) ? accounts : accounts.items || accounts.accounts || []
  const usable = list.filter((a) => a.status !== 'disconnected')
  return {
    paused: settings.publishing_paused,
    channels: ref.platforms.map((p) => {
      const a =
        usable.find((x) => x.platform === p.id && x.status === 'connected') || usable.find((x) => x.platform === p.id)
      return {
        id: p.id,
        name: p.name,
        max_chars: p.max_chars,
        needs_media: p.needs_media || p.id === 'youtube',
        publish: p.publish,
        connected: a?.status === 'connected',
        account: a ? a.handle || a.label : '',
        problem: a && a.status !== 'connected' ? a.last_error || a.status : '',
      }
    }),
    posts: posts.items.map(short),
  }
}

const act = (id, action, json) => post(`/api/social/posts/${encodeURIComponent(id)}/${action}`, json, 120000)

/** confirm: opens this page's dialog and resolves true or false. go: opens an Autopilot page. */
export function skydiveCalls({ confirm, go, onAnswer = () => {} }) {
  const get = (id) => api(`/api/social/posts/${encodeURIComponent(text(id, 80))}`)
  return {
    hello: async () => ({ ok: true }),
    social,

    async write({ topic, platform, tone }) {
      const r = await post(
        '/api/social/generate',
        { topic: text(topic, 400), platforms: [text(platform, 40)], notes: tone ? `Tone: ${text(tone, 40)}` : '' },
        150000,
      )
      const v = r.variants[0]
      return {
        title: r.title,
        caption: v.caption,
        hashtags: v.hashtags,
        ai: r.generated_by === 'ai',
        problems: v.checks?.errors || [],
      }
    },

    // when: '' = wait for approval, 'now' = publish now, or an ISO time
    async send({ platform, title, caption, when }) {
      const at = when && when !== 'now' ? new Date(when) : null
      if (at && Number.isNaN(at.getTime())) throw new Error('That is not a valid time.')
      const body = text(caption, 70000)
      if (when) {
        const ok = await confirm({
          title: at ? 'Schedule this post?' : 'Publish this post now?',
          body: `${at ? `It goes out on ${at.toLocaleString()}` : 'It goes public right away'} on ${text(platform, 40)}, from your connected account:\n\n${text(body, 600)}`,
          confirmLabel: at ? 'Schedule' : 'Publish now',
        })
        if (!ok) return { cancelled: true }
      }
      const [created] = await post('/api/social/posts', {
        title: text(title, 200) || text(body.split('\n')[0], 80) || 'Skydive post',
        variants: [{ platform: text(platform, 40), caption: body }],
        submit: true,
        planned_at: at ? at.toISOString() : null,
      })
      let p = created
      if (when) {
        try {
          if (p.status === 'pending_approval') p = await act(p.id, 'approve')
          if (when === 'now') p = await act(p.id, 'publish')
          else if (p.status === 'approved') p = await act(p.id, 'schedule', { at: at.toISOString() })
        } catch (e) {
          throw new Error(`${e.message} The post is kept in Autopilot's Posts.`)
        }
      }
      return { post: short(p) }
    },

    async post({ id, action }) {
      const p = await get(id)
      const ask = {
        approve: ['Approve this post?', 'Approve', p.scheduled_at ? 'It goes out at its planned time.' : ''],
        publish: ['Publish this post now?', 'Publish now', `It goes public right away on ${p.platform_name}.`],
        delete: ['Delete this post from Autopilot?', 'Delete', 'A post that is already public stays on the platform.'],
      }[action]
      if (!ask) throw new Error('Unknown action')
      const ok = await confirm({
        title: ask[0],
        body: `${ask[2]}\n\n${text(p.caption, 600)}`.trim(),
        confirmLabel: ask[1],
        danger: action === 'delete',
      })
      if (!ok) return { cancelled: true }
      if (action === 'delete') {
        await api(`/api/social/posts/${encodeURIComponent(p.id)}`, { method: 'DELETE' })
        return { deleted: true }
      }
      return { post: short(await act(p.id, action)) }
    },

    async ask({ text: q, history }) {
      const r = await post(
        '/api/skydive/command',
        {
          text: text(q, 2000),
          history: (Array.isArray(history) ? history : [])
            .slice(-8)
            .map((h) => ({ role: h.role === 'user' ? 'user' : 'assistant', content: text(h.content, 2000) })),
        },
        150000,
      )
      onAnswer(r)
      return { reply: r.reply || '', status: r.status || '' }
    },

    async open({ view }) {
      if (!OPENS.includes(view)) throw new Error('Unknown page')
      go?.(view)
      return { ok: true }
    },
  }
}

/** Answers the framed page's messages. Anything from another window or address is ignored. Returns the cleanup. */
export function listenToSkydive({ frame, origin, calls }) {
  const onMessage = async (e) => {
    if (e.origin !== origin || !frame() || e.source !== frame()) return
    const { skydive, id, call, args } = e.data || {}
    if (skydive !== 1 || typeof call !== 'string') return
    const answer = { skydive: 1, id }
    try {
      if (!Object.hasOwn(calls, call)) throw new Error('This Autopilot does not know that request.')
      answer.result = await calls[call](args || {})
      answer.ok = true
    } catch (err) {
      answer.ok = false
      answer.error = err.message || 'It did not work.'
    }
    e.source.postMessage(answer, origin)
  }
  window.addEventListener('message', onMessage)
  return () => window.removeEventListener('message', onMessage)
}

// Pure helpers for the AI Chat page: history grouping, sources found in an answer, file sizes, file names.

const DAY = 86400000
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()

/**
 * Group conversations by their last activity: Today, Yesterday, Previous 7 days, Previous 30 days, Older.
 * Returns [[label, rows], …] in that order, leaving out empty groups. `now` is injectable for tests.
 */
export function groupByDate(rows, now = new Date()) {
  const today = startOfDay(now)
  const groups = [
    ['Today', []],
    ['Yesterday', []],
    ['Previous 7 days', []],
    ['Previous 30 days', []],
    ['Older', []],
  ]
  for (const c of rows) {
    const t = new Date(c.updated_at || c.created_at || 0).getTime()
    const i = t >= today ? 0 : t >= today - DAY ? 1 : t >= today - 7 * DAY ? 2 : t >= today - 30 * DAY ? 3 : 4
    groups[i][1].push(c)
  }
  return groups.filter(([, list]) => list.length)
}

/**
 * Links an answer actually contains (Markdown links and bare URLs), for the source cards under it.
 * Returns [{ url, title, host }] — de-duplicated, http(s) only, at most `max`.
 */
export function extractSources(text, max = 6) {
  const out = []
  const seen = new Set()
  const add = (url, title = '') => {
    let u
    try {
      u = new URL(url.replace(/[).,;:!?'"]+$/, ''))
    } catch {
      return
    }
    if (!/^https?:$/.test(u.protocol)) return
    const key = u.href.replace(/#.*$/, '').replace(/\/$/, '')
    if (seen.has(key)) return
    seen.add(key)
    const host = u.hostname.replace(/^www\./, '')
    out.push({ url: u.href, host, title: title.trim() && title.trim() !== u.href ? title.trim() : host })
  }
  const body = String(text || '').replace(/```[\s\S]*?```/g, '') // never treat code as a source
  for (const m of body.matchAll(/\[([^\]]{1,200})\]\((https?:\/\/[^\s)]+)\)/g)) add(m[2], m[1])
  for (const m of body.replace(/\[[^\]]*\]\([^)]*\)/g, '').matchAll(/https?:\/\/[^\s<>()\]]+/g)) add(m[0])
  return out.slice(0, max)
}

export function fileSize(bytes) {
  if (!bytes && bytes !== 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`
}

export const safeName = (title, fallback = 'conversation') =>
  (title || fallback)
    .replace(/[^\w.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || fallback

/** Short clock time for a message ("14:05"), or "" when unknown. */
export function clockTime(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export function saveText(text, name, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

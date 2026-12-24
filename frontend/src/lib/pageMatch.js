// Smarter page search for the Ctrl K palette: understands "open settings", "crm kholo", small typos and words from a
// page's description, and tells a question apart from a page name so Enter does what was meant.

const VERBS =
  /^(?:please\s+)?(?:open|go to|goto|show(?: me)?|take me to|launch|start|switch to|navigate to|jump to|visit)\s+(?:the\s+|my\s+)?/i
const HINGLISH = /\s+(?:kholo|khol do|kholiye|dikhao|dikha do|par jao|pe jao|chalo|le chalo|open karo|kar do)$/i
const TAIL = /\s+(?:page|screen|tab|app|section)$/i
const QUESTION =
  /\?\s*$|^(?:what|why|how|when|where|who|which|whose|can|could|should|would|is|are|do|does|did|will|kya|kaise|kyu|kyun|kab|kahan|kaun|kitna|kitne)\b/i

/** The page name inside a command: "open the settings page" -> "settings". */
export function pageQuery(text) {
  return String(text || '')
    .trim()
    .replace(VERBS, '')
    .replace(HINGLISH, '')
    .replace(TAIL, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/** True when the text reads like a question for the AI rather than a page to open. */
export const looksLikeQuestion = (text) =>
  QUESTION.test(String(text || '').trim()) && pageQuery(text).split(' ').length > 1

// Edits needed to turn a into b, stopping early once it is clearly more than `max`.
function near(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return false
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      best = Math.min(best, cur[j])
    }
    if (best > max) return false
    prev = cur
  }
  return prev[b.length] <= max
}

const words = (s) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9\u0900-\u097f]+/)
    .filter(Boolean)

/** How well a page fits the query (0 = not at all). Name beats description; exact beats a typo. */
export function pageScore(page, query) {
  const q = pageQuery(query)
  if (!q) return 0
  const label = String(page.label || '').toLowerCase()
  const id = String(page.id || '').toLowerCase()
  if (label === q || id === q) return 100
  if (label.startsWith(q)) return 90
  if (label.includes(q) || id.includes(q.replace(/\s+/g, '-'))) return 80
  const qw = words(q)
  const lw = words(label + ' ' + id.replace(/-/g, ' '))
  const hw = words(page.hint || '')
  const allIn = (pool) => qw.every((w) => pool.some((p) => p.startsWith(w)))
  if (allIn(lw)) return 70
  const typo = (w) => w.length >= 4 && lw.some((p) => near(w, p, w.length >= 7 ? 2 : 1))
  if (qw.every((w) => lw.some((p) => p.startsWith(w)) || typo(w))) return 60
  if (qw.every((w) => w.length >= 3) && allIn([...lw, ...hw])) return 40
  return 0
}

// Among equal matches the page whose name has no extra words wins: "setings" -> Settings before Support settings.
const extra = (page, query) =>
  Math.min(9, Math.max(0, words(String(page.label || '')).length - words(pageQuery(query)).length))

/** The best pages for the query, best first. */
export function matchPages(pages, query, limit = 4) {
  return pages
    .map((p, i) => {
      const s = pageScore(p, query)
      return { p, i, s: s && s - extra(p, query) }
    })
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.p)
}

// Everything the Briefing page can do, as one list of commands. The buttons and the voice use the same list, so whatever
// can be pressed can be said.
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { addDays, asDate, dayNamed, dayWords, friendlyDates, iso, monthOf, parseWhen, timeWords } from './when'

const rx = (s) => new RegExp(`^(?:${s})$`, 'i')
const LIST = '(?:my |the )?(?:to[- ]?do(?: list)?|tasks?(?: list)?|list|calendar|schedule|reminders?)'
const VIEW_WORDS = {
  briefing: 'briefing|news|headlines|weather',
  goals: 'goals?|targets?|habits?',
  alarms: 'alarms?|reminders?',
  mail: 'mails?|e-?mails?|inbox',
  alerts: 'alerts?|notifications?',
  progress: 'progress|numbers|statistics|stats',
  day: "agenda|today'?s? agenda",
  plan: "plan|day plan|today'?s? plan|plan for today",
  finished: 'finished(?: tasks| work)?|done(?: tasks| list)?|completed(?: tasks)?',
  settings: 'briefing settings|settings',
}
const VIEWS = Object.entries(VIEW_WORDS).map(([k, s]) => [
  k,
  rx(`(?:(?:show|open|check|see)(?: me)? )?(?:my |the )?(?:${s})`),
])
const MONTH_WORD =
  /^(?:(?:show|open|go to)(?: me)? )?(?:the )?(january|february|march|april|may|june|july|august|september|october|november|december)(?: (\d{4}))?(?: calendar)?$/i

/** The command some words stand for, or null. at: is the Briefing page open. ringing: an alarm rings now. */
export function briefingCommand(said, now = new Date(), { at = false, ringing = false } = {}) {
  const q = said
    .trim()
    .replace(/[.!?]+$/, '')
    .replace(/^please /i, '')
    .replace(/ please$/i, '')
  let m
  if (ringing) {
    if (rx('(?:stop|turn off|switch off|dismiss|silence)(?: (?:the|this|my) alarm| it)?|okay|ok|band karo').test(q))
      return { do: 'quiet' }
    if (
      (m = q.match(/^(?:snooze|remind me (?:again|later))(?:(?: it)?(?: for| in)? (\d{1,2}) ?(?:minutes?|mins?))?$/i))
    )
      return { do: 'snooze', value: Number(m[1]) || 10 }
    if (
      rx(
        "(?:i(?:'ve| have)? did (?:it|that)|(?:it'?s |that'?s )?done|finished|mark (?:it|this|that)(?: as)? done)",
      ).test(q)
    )
      return { do: 'rung-done' }
  }
  if (
    rx(
      "(?:brief me|(?:read|tell|give|play)(?: me)? (?:my |the |today'?s? )?(?:morning |daily |executive )?briefing|(?:morning|daily) briefing)(?: now)?",
    ).test(q)
  )
    return { do: 'read' }
  if (
    (m = q.match(/^(?:set|schedule|send|give me) (?:my |the )?(?:daily |morning )?briefing (?:for |to )?(.*\d.*)$/i))
  ) {
    const w = parseWhen(m[1], now, { early: true })
    return w.time ? { do: 'daily', value: w.time } : null
  }
  if (rx('(?:stop|turn off|cancel) (?:my |the )?(?:daily|morning) briefing').test(q)) return { do: 'daily', value: '' }

  if ((m = q.match(/^(?:set|make|put)(?: me)? (?:an |the |my )?alarm (.+)$/i) || q.match(/^wake me(?: up)? (.+)$/i))) {
    const w = parseWhen(m[1], now, { early: true })
    if (w.time || w.wrong) {
      const title = /^wake/i.test(q) ? 'Wake up' : w.title || 'Alarm'
      return { do: 'add', value: { ...w, title } }
    }
  }
  if ((m = q.match(/^remind me (?:to |about |that )?(.+)$/i))) {
    const w = parseWhen(m[1], now)
    // "in 10 minutes" is also a running timer on the console; elsewhere that answer stays as it was
    if ((w.day || w.wrong) && (at || !w.soon)) return { do: 'add', value: w }
  }
  if (
    (m = q.match(
      new RegExp(`^(?:add|put|write)(?: a)?(?: new)?(?: task)? (.+?) (?:to|on|in|into) ${LIST}\\b ?(.*)$`, 'i'),
    )) ||
    (m = q.match(
      /^(?:add|create|make)(?: a| the| new| a new)? (?:task|to-?do|reminder|event)(?: to| for|:| called)? (.+)$/i,
    )) ||
    (m = q.match(/^schedule (.+)$/i)) ||
    (at && (m = q.match(/^add (?!a goal|goal|a habit|habit)(.+)$/i)))
  ) {
    const w = parseWhen([m[1], m[2]].filter(Boolean).join(' '), now)
    // "schedule" is also said about posts and meetings elsewhere: only a sentence with a day belongs here
    if (w.title && (!/^schedule/i.test(q) || at || w.day)) return { do: 'add', value: w }
  }
  if ((m = q.match(/^(?:add|set|create|new)(?: a| the| my| a new| new)? goal(?: to| of|:)? (.+)$/i)))
    return { do: 'add-goal', value: m[1] }
  if ((m = q.match(/^(?:add|create|new)(?: a| the| my| a new| new)? habit(?: to| of|:)? (.+)$/i)))
    return { do: 'add-habit', value: m[1] }
  if ((m = q.match(/^mark (.+?)(?: as)? (?:done|finished|complete|completed)$/i))) return { do: 'finish', value: m[1] }
  if (
    (m = q.match(
      /^(?:what(?:'s| is| do i have)?(?: on| planned| scheduled)?|do i have anything)(?: my calendar)?(?: on| for)? (.+)$/i,
    ))
  ) {
    const day = dayNamed(m[1], iso(now))
    if (day && (at || /have|planned|scheduled|calendar|on\b/i.test(q))) return { do: 'day', value: day }
  }
  // from here on the words are common, so they count only while the page is open
  if (!at) return null
  if ((m = q.match(/^(?:finish|complete|tick(?: off)?|i (?:have )?finished) (.+)$/i)))
    return { do: 'finish', value: m[1] }
  if ((m = q.match(/^(?:delete|remove) (?:the )?(?:task )?(.+?)(?: from (?:my |the )?(?:list|calendar|tasks))?$/i)))
    return { do: 'delete', value: m[1] }
  if ((m = q.match(/^(?:move|shift|reschedule) (.+?) (?:to|for) (.+)$/i))) {
    const w = parseWhen(m[2], now)
    if (w.day || w.wrong) return { do: 'move', value: { name: m[1], ...w } }
  }
  if ((m = q.match(/^(?:(?:show|go to|open)(?: me)? )?(?:the )?(next|previous|last|this) month$/i)))
    return { do: 'month', value: { next: 1, this: 0 }[m[1].toLowerCase()] ?? -1 }
  if ((m = q.match(MONTH_WORD))) {
    const n = monthOf(m[1])
    const [y, cur] = [now.getFullYear(), now.getMonth()]
    // the nearest one: in December "January" is next month, not eleven months ago
    const year =
      Number(m[2]) ||
      [y - 1, y, y + 1].sort((a, b) => Math.abs((a - y) * 12 + n - cur) - Math.abs((b - y) * 12 + n - cur))[0]
    return { do: 'month', value: `${year}-${String(n + 1).padStart(2, '0')}` }
  }
  const day = dayNamed(q.replace(/^(?:show|open|go to)(?: me)? /i, ''), iso(now))
  if (day) return { do: 'day', value: day }
  if (rx('(?:refresh|reload|update)(?: (?:the |my )?(?:briefing|page|board|news))?').test(q)) return { do: 'fresh' }
  if (rx('(?:mark all(?: as)? read|clear (?:my |the |all )?(?:alerts|notifications))').test(q))
    return { do: 'read-all' }
  const view = VIEWS.find(([, r]) => r.test(q))
  return view ? { do: 'view', value: view[0] } : null
}

const plain = (s) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\b(?:the|my|a|an|task|to|it|that)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
/** The one item these words mean. Throws when there is none, or when more than one fits. */
export function pick(list, words) {
  const w = plain(words)
  const named = list.map((x) => [x, plain(x.title)])
  for (const fits of [
    (t) => t === w,
    (t) => w && t.includes(w),
    (t) => w && w.split(' ').every((p) => t.includes(p)),
  ]) {
    const hits = named.filter(([, t]) => fits(t)).map(([x]) => x)
    if (hits.length === 1) return hits[0]
    if (hits.length > 1)
      throw new Error(
        `I found ${hits.length} tasks like that: ${hits
          .slice(0, 3)
          .map((x) => x.title)
          .join(', ')}. Which one?`,
      )
  }
  throw new Error(`I found no open task called “${words}”.`)
}

const many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`
/** A day in words, for the voice. */
export function dayText(board, day) {
  const list = agenda(board, day)
  const when = dayWords(day, board.today)
  if (!list.length) return `Nothing is planned for ${when}.`
  const names = list
    .slice(0, 5)
    .map((e) => `${e.title}${e.time ? ` at ${timeWords(e.time)}` : ''}${e.done ? ', done' : ''}`)
  const more = list.length - names.length
  return `${when[0].toUpperCase()}${when.slice(1)}: ${names.join('; ')}${more ? `; and ${more} more` : ''}.`
}
/** Everything on one day: the work that runs over it first, then the entries of that day. */
export const agenda = (board, day) => [
  ...board.spans
    .filter((s) => s.from <= day && day <= s.day)
    .map((s) => ({ ...s, kind: 'task', time: s.day === day ? s.time : '' })),
  ...(board.days[day] || []),
]

const FRESH = 10 * 60 * 1000 // the briefing is kept for ten minutes
let kept = null // { t, data }: leaving the page and coming back shows it at once
export const forgetBriefing = () => (kept = null)

export function useBriefingDesk({ open, speak, ring, askConfirm }) {
  const [board, setBoard] = useState(null)
  const [month, setMonth] = useState('')
  const [view, setView] = useState('briefing')
  const [day, setDay] = useState('')
  const [shown, setShown] = useState(0) // counts how often something was opened, so the page can bring it into sight
  const [news, setNews] = useState(() => kept?.data || null)
  const [mail, setMail] = useState(null)
  const [failed, setFailed] = useState('')
  const [ringing, setRinging] = useState(null)
  const live = useRef({})
  live.current = { board, month, day, speak, ring, askConfirm, ringing }
  const skew = useRef(0) // the user's clock on the server minus this computer's, in ms
  const turn = useRef(0)

  const clock = useCallback(() => new Date(Date.now() + skew.current), [])

  const load = useCallback(async (m = live.current.month) => {
    const id = ++turn.current
    try {
      const b = await api(`/api/life/board${m ? `?month=${m}` : ''}`)
      if (!Array.isArray(b?.todo)) throw new Error('The server sent no board.')
      const gap = Date.parse(b.now) - Date.now()
      skew.current = Number.isFinite(gap) && Math.abs(gap) > 2000 ? gap : 0
      if (id === turn.current) {
        setBoard(b)
        setFailed('')
      }
      return b
    } catch (e) {
      if (id === turn.current) setFailed(e.message)
      throw e
    }
  }, [])

  const goMonth = useCallback(
    (m) => {
      const today = live.current.board?.today || iso(clock())
      const next = m === today.slice(0, 7) ? '' : m
      setMonth(next)
      live.current.month = next
      return load(next)
    },
    [load, clock],
  )

  const loadNews = useCallback(
    async (fresh = false) => {
      if (!fresh && kept && Date.now() - kept.t < FRESH) return setNews(kept.data), kept.data
      const got = await api('/api/jarvis/digest', { method: 'POST' })
      const words = (t) => friendlyDates(t, iso(clock()))
      const data = {
        ...got,
        spoken: words(got.spoken),
        sections: (got.sections || []).map((s) => ({
          ...s,
          text: words(s.text).replace(/^[a-z]/gm, (c) => c.toUpperCase()),
        })),
      }
      kept = { t: Date.now(), data }
      setNews(data)
      return data
    },
    [clock],
  )

  const loadMail = useCallback(async () => {
    try {
      const s = await api('/api/jarvis/mail/status')
      if (!s?.enabled) return setMail({ off: true })
      const r = await api('/api/jarvis/mail/inbox?unread=true&limit=8')
      setMail(r)
    } catch (e) {
      setMail((m) => ({ ...m, error: e.message }))
    }
  }, [])

  // alarms ring here to the second; the server sends its notification too, for when JARVIS is closed
  const next = board?.alarms?.[0]
  const nextKey = next ? `${next.id} ${next.day}T${next.time}` : ''
  const rung = useRef(new Set())
  useEffect(() => {
    if (!nextKey) return
    const due = live.current.board.alarms.find((a) => !rung.current.has(`${a.id} ${a.day}T${a.time}`))
    if (!due) return
    const wait = Date.parse(`${due.day}T${due.time}`) - (Date.now() + skew.current)
    if (wait > 12 * 3600000) return // the board is read again long before that
    const id = setTimeout(
      () => {
        rung.current.add(`${due.id} ${due.day}T${due.time}`)
        setRinging(due)
        live.current.speak?.(`It is ${timeWords(due.time)}. ${due.title}.`)
        load().catch(() => {})
      },
      Math.max(0, wait),
    )
    return () => clearTimeout(id)
  }, [nextKey, board, load])
  useEffect(() => {
    if (!ringing) return
    live.current.ring?.()
    const id = setInterval(() => live.current.ring?.(), 2500)
    const end = setTimeout(() => clearInterval(id), 60000)
    return () => {
      clearInterval(id)
      clearTimeout(end)
    }
  }, [ringing])

  const patch = useCallback(
    async (id, json) => {
      await api(`/api/life/tasks/${id}`, { method: 'PATCH', json })
      await load()
    },
    [load],
  )
  /** The tick shows at once; the board from the server follows, or puts the item back when saving failed. */
  const tick = useCallback(
    async (t, done) => {
      if (done) setBoard((b) => b && { ...b, todo: b.todo.map((x) => (x.id === t.id ? { ...x, done: true } : x)) })
      try {
        await patch(t.id, { status: done ? 'done' : 'open' })
      } catch (e) {
        setBoard((b) => b && { ...b, todo: b.todo.map((x) => (x.id === t.id ? { ...x, done: false } : x)) })
        throw e
      }
    },
    [patch],
  )

  /** Runs one command and returns the words to say. Throws with a plain reason when it did not work. */
  const run = useCallback(
    async (cmd) => {
      const v = cmd.value
      const now = async () => live.current.board || load()
      const show = (name) => (setView(name), setShown((n) => n + 1), open())
      switch (cmd.do) {
        case 'view': {
          show(v)
          if (v === 'mail') void loadMail()
          if (v === 'day') setDay((await now()).today)
          return { mail: 'Here is your mail.', alerts: 'Here are your alerts.' }[v] || 'Here it is.'
        }
        case 'read': {
          show('briefing')
          return (await loadNews()).spoken
        }
        case 'fresh':
          await Promise.all([load(), loadNews(true)])
          return 'Everything is up to date.'
        case 'day': {
          show('day')
          setDay(v)
          let b = await now()
          if (v.slice(0, 7) !== b.month) b = await goMonth(v.slice(0, 7))
          return dayText(b, v)
        }
        case 'month': {
          open()
          const b = await now()
          const d = asDate(`${b.month}-15`)
          d.setMonth(d.getMonth() + (typeof v === 'number' ? v : 0))
          const m = typeof v === 'string' ? v : v ? iso(d).slice(0, 7) : b.today.slice(0, 7)
          const got = await goMonth(m)
          const n = Object.values(got.days).reduce((a, x) => a + x.length, 0) + got.spans.length
          return `${asDate(`${m}-15`).toLocaleDateString('en', { month: 'long', year: 'numeric' })}: ${n ? many(n, 'entry').replace('entrys', 'entries') : 'nothing planned'}.`
        }
        case 'add': {
          if (v.wrong) throw new Error(`“${v.wrong}” is not a real date or time. Say it again, please.`)
          if (!v.title) throw new Error('What should I add?')
          if (v.daily) return run({ do: 'add-habit', value: v.title })
          await api('/api/life/tasks', {
            method: 'POST',
            json: {
              title: v.title.slice(0, 300),
              notes: v.notes || '',
              due: v.day ? (v.time ? `${v.day}T${v.time}` : v.day) : '',
              start_day: v.from && v.from < v.day ? v.from : '',
              priority: v.priority || 'normal',
            },
          })
          const b = await load(v.day && live.current.month ? v.day.slice(0, 7) : live.current.month)
          if (b.month !== (live.current.month || b.today.slice(0, 7))) setMonth(b.month)
          const at = v.time ? ` at ${timeWords(v.time)}` : ''
          const when = !v.day
            ? ', without a date'
            : v.from
              ? `, from ${dayWords(v.from, b.today)} to ${dayWords(v.day, b.today)}${at}`
              : `, ${dayWords(v.day, b.today)}${at}`
          return `Added: ${v.title}${when}.`
        }
        case 'add-goal':
        case 'add-habit': {
          const what = cmd.do === 'add-goal' ? 'goal' : 'habit'
          const title = v.trim().replace(/^./, (c) => c.toUpperCase())
          if (!title) throw new Error(`What is the ${what}?`)
          await api(`/api/life/${what}s`, { method: 'POST', json: { title } })
          await load()
          return `New ${what}: ${title}.`
        }
        case 'goal':
          await api(`/api/life/goals/${v.id}`, {
            method: 'PATCH',
            json: { progress: v.progress, status: v.progress >= 100 ? 'done' : 'active' },
          })
          await load()
          return v.progress >= 100 ? `Goal reached: ${v.title}.` : `${v.title}: ${v.progress} percent.`
        case 'habit':
          await api(`/api/life/habits/${v.id}/check?done=${v.done}`, { method: 'POST' })
          await load()
          return v.done ? `${v.title}: done for today.` : `${v.title}: open again.`
        case 'tick':
          await tick(v.task, v.done)
          return v.done ? `Done: ${v.task.title}.` : `${v.task.title} is open again.`
        case 'finish': {
          const t = pick((await now()).todo, v)
          await tick(t, true)
          return `Done: ${t.title}.`
        }
        case 'save': {
          const { id, ...json } = v
          await patch(id, json)
          return 'Saved.'
        }
        case 'move': {
          if (v.wrong) throw new Error(`“${v.wrong}” is not a real date or time. Say it again, please.`)
          const t = pick((await now()).todo, v.name)
          const time = v.time || t.time
          // work over several days keeps its length
          const long = t.from ? Math.round((asDate(t.day) - asDate(t.from)) / 86400000) : 0
          await patch(t.id, {
            due: time ? `${v.day}T${time}` : v.day,
            start_day: v.from || (long ? addDays(v.day, -long) : ''),
          })
          return `Moved: ${t.title}, ${dayWords(v.day, live.current.board.today)}${time ? ` at ${timeWords(time)}` : ''}.`
        }
        case 'delete': {
          const t = typeof v === 'string' ? pick((await now()).todo, v) : v
          live.current.askConfirm(`Delete “${t.title}” for good`, async () => {
            await api(`/api/life/tasks/${t.id}`, { method: 'DELETE' })
            await load()
            return `Deleted: ${t.title}.`
          })
          return `Delete “${t.title}”? Say yes or no.`
        }
        case 'quiet':
          setRinging(null)
          return 'Alarm off.'
        case 'snooze': {
          const t = live.current.ringing
          if (!t) throw new Error('No alarm is ringing.')
          setRinging(null)
          const w = parseWhen(`in ${v || 10} minutes`, clock())
          await patch(t.id, { due: `${w.day}T${w.time}` })
          return `I will ring again at ${timeWords(w.time)}.`
        }
        case 'rung-done': {
          const t = live.current.ringing
          if (!t) throw new Error('No alarm is ringing.')
          setRinging(null)
          await tick(t, true)
          return `Done: ${t.title}.`
        }
        case 'daily': {
          const s = await api('/api/jarvis/settings')
          await api('/api/jarvis/settings', {
            method: 'PUT',
            json: { digest_enabled: Boolean(v), ...(v ? { digest_time: v } : {}) },
          })
          if (!v) return 'The daily briefing is off.'
          return `Your briefing comes every day at ${timeWords(v)}, as a notification.${s.location ? '' : ' Tell me your city in the briefing settings to include the weather.'}`
        }
        case 'read-all':
          await api('/api/notifications/read-all', { method: 'POST' })
          await load()
          return 'All alerts are marked as read.'
        default:
          throw new Error('I do not know that one.')
      }
    },
    [load, loadNews, loadMail, goMonth, patch, tick, open, clock],
  )

  return { board, month, goMonth, view, shown, day, news, mail, failed, ringing, run, load, loadNews, loadMail, clock }
}

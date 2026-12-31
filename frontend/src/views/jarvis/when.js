// Finds the day and the time in a sentence ("call Ravi on Friday at 5", "trip from 5 to 8 January"). No AI, so it
// answers at once. Days are "YYYY-MM-DD" and times "HH:MM", both on the user's clock.
const MONTHS = 'january february march april may june july august september october november december'.split(' ')
const DAYS = 'sunday monday tuesday wednesday thursday friday saturday'.split(' ')
const MONTH = `(?:${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join('|')}|sept)`
const NUM = '(\\d{1,2})(?:st|nd|rd|th)?'
const pad = (n) => String(n).padStart(2, '0')

export const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const asDate = (day) => new Date(`${day}T12:00`) // noon: a clock change can never move it to another day
export const addDays = (day, n) => {
  const d = asDate(day)
  d.setDate(d.getDate() + n)
  return iso(d)
}
export const daysBetween = (a, b) => Math.round((asDate(b) - asDate(a)) / 86400000)
export const monthOf = (word) => MONTHS.findIndex((m) => m.slice(0, 3) === word.toLowerCase().slice(0, 3))

/** "Tuesday 5 January", with today and tomorrow by name. */
export function dayWords(day, today) {
  const n = daysBetween(today, day)
  if (n === 0) return 'today'
  if (n === 1) return 'tomorrow'
  if (n === -1) return 'yesterday'
  const d = asDate(day)
  const year = day.slice(0, 4) === today.slice(0, 4) || Math.abs(n) < 90 ? '' : ` ${d.getFullYear()}`
  const month = MONTHS[d.getMonth()]
  const name = DAYS[d.getDay()]
  return `${name[0].toUpperCase()}${name.slice(1)} ${d.getDate()} ${month[0].toUpperCase()}${month.slice(1)}${year}`
}
/** "17:05" -> "5:05 pm" */
export function timeWords(time) {
  const [h, m] = time.split(':').map(Number)
  return `${h % 12 || 12}${m ? `:${pad(m)}` : ''} ${h < 12 ? 'am' : 'pm'}`
}

/** "2027-01-05 17:00" inside a text -> "Tuesday 5 January, 5 pm" */
export const friendlyDates = (text, today) =>
  String(text || '').replace(/\b(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?/g, (_, day, time) =>
    Number.isNaN(asDate(day).getTime()) ? _ : dayWords(day, today) + (time ? `, ${timeWords(time)}` : ''),
  )

const real = (y, m, d) => {
  const x = new Date(y, m, d, 12)
  return x.getMonth() === ((m % 12) + 12) % 12 && x.getDate() === d ? iso(x) : null
}
/** The next time this date comes round; the year only when it was said. null: there is no such date. */
function dated(d, month, year, today) {
  const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1]
  if (year) return real(Number(year), month ? monthOf(month) : m, d)
  for (let i = 0; i < 60; i++) {
    // up to 29 February in a leap year, or the 31st of the next month that has one
    const day = month ? real(y + i, monthOf(month), d) : real(y, m + i, d)
    if (day && day >= today) return day
  }
  return null
}

// every way to name one day, tried in this order. Each gives the day, or null when it does not exist
const ONE = [
  [`(\\d{4})-(\\d{2})-(\\d{2})`, (m) => real(+m[1], +m[2] - 1, +m[3])],
  [`(?:the )?${NUM}(?: of)? (${MONTH})(?:,? (\\d{4}))?`, (m, today) => dated(+m[1], m[2], m[3], today)],
  [`(${MONTH}) (?:the )?${NUM}(?:,? (\\d{4}))?`, (m, today) => dated(+m[2], m[1], m[3], today)],
  [`(?:the )?day after tomorrow|parso`, (m, today) => addDays(today, 2)],
  [`tomorrow|tomorow|kal`, (m, today) => addDays(today, 1)],
  [`today|tonight|aaj`, (m, today) => today],
  [
    `(?:(next|this|coming) )?(${DAYS.join('|')})`,
    (m, today) => {
      const [want, is] = [DAYS.indexOf(m[2].toLowerCase()), asDate(today).getDay()]
      // "next Friday" is the one in next week (Monday to Sunday), "Friday" the nearest one to come
      if (/next/i.test(m[1] || '')) return addDays(today, 7 - ((is + 6) % 7) + ((want + 6) % 7))
      return addDays(today, (want - is + 7) % 7 || 7)
    },
  ],
  [`next week`, (m, today) => addDays(today, 7)],
  [`the (\\d{1,2})(?:st|nd|rd|th)?`, (m, today) => dated(+m[1], '', '', today)],
  [`(\\d{1,2})(?:st|nd|rd|th)`, (m, today) => dated(+m[1], '', '', today)],
]
const ANY = ONE.map(([s]) => s.replace(/\((?!\?)/g, '(?:')).join('|')
const NAMED = new RegExp(`\\b(?:on |by |for |until |till )?(${ANY})\\b`, 'i')

/** One day by its name only ("the 5th", "next friday"), or null. */
export function dayNamed(text, today) {
  for (const [s, get] of ONE) {
    const m = text.trim().match(new RegExp(`^(?:${s})$`, 'i'))
    if (m) return get(m, today)
  }
  return null
}

const RANGE = new RegExp(
  `\\b(?:from |on )?(${ANY}|\\d{1,2}(?:st|nd|rd|th)?) (?:to|until|till|through|-|–) (${ANY})\\b`,
  'i',
)
const FOR_DAYS = /\bfor (\d{1,2}|two|three|four|five|six|seven) days\b/i
const COUNT = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 }
const LATER = /\bin (?:(\d{1,3})|an?|half an) (minute|min|hour|hr|day|week)s?\b/i
const CLOCK = /\b(?:(?:at|by|for) )?(\d{1,2})(?:[:.](\d{2}))? ?(am|pm|a\.m\.?|p\.m\.?)(?![\w])/i
const CLOCK24 = /\b(?:(?:at|by) )?([01]?\d|2[0-3]):([0-5]\d)\b/i
const OCLOCK = /\b(?:at (\d{1,2})|(\d{1,2}) ?o'?clock)\b(?! (?:am|pm))/i
const NOON = /\b(?:at )?(noon|midday|midnight)\b/i

/**
 * What is left of the sentence, with its first day, last day and time.
 * now: a Date on the user's clock. early: a bare hour means the morning (an alarm) more often than the evening.
 * wrong: words that look like a date but are not one ("31 February").
 */
export function parseWhen(text, now, { early = false } = {}) {
  const today = iso(now)
  const out = { title: '', from: '', day: '', time: '', priority: '', daily: false, wrong: '' }
  let t = ` ${text.replace(/\s+/g, ' ').trim()} `
  const take = (rx) => {
    const m = t.match(rx)
    if (m) t = `${t.slice(0, m.index)} ${t.slice(m.index + m[0].length)}`
    return m
  }
  let m
  if (take(/\b(?:with )?(?:high|top) priority\b|\b(?:it is |it's )?(?:urgent|very important)\b/i)) out.priority = 'high'
  else if (take(/\b(?:with )?low priority\b/i)) out.priority = 'low'
  if (take(/\b(?:every ?day|daily)\b/i)) out.daily = true

  if ((m = take(LATER))) {
    const n = m[1] ? Number(m[1]) : /half/i.test(m[0]) ? 0.5 : 1
    const unit = m[2].toLowerCase()
    if (unit === 'day' || unit === 'week') out.day = addDays(today, n * (unit === 'week' ? 7 : 1))
    else {
      // rounded up to the next whole minute, so the alarm never rings too early
      const at = new Date(Math.ceil((now.getTime() + n * (/^h/.test(unit) ? 60 : 1) * 60000) / 60000) * 60000)
      return {
        ...out,
        day: iso(at),
        time: `${pad(at.getHours())}:${pad(at.getMinutes())}`,
        title: clean(t),
        soon: true,
      }
    }
  }
  // the clock first: "at 5 on 6 January" must not lose its 5 to the date
  if ((m = take(CLOCK))) {
    const pm = /^p/i.test(m[3])
    const h = Number(m[1])
    if (h >= 1 && h <= 12 && Number(m[2] || 0) < 60) out.time = `${pad((h % 12) + (pm ? 12 : 0))}:${m[2] || '00'}`
    else out.wrong = m[0].trim()
  } else if ((m = take(CLOCK24))) out.time = `${pad(Number(m[1]))}:${m[2]}`
  else if ((m = take(NOON))) out.time = /midnight/i.test(m[1]) ? '00:00' : '12:00'
  let bare = null
  if (!out.time && !out.wrong && (m = take(OCLOCK))) {
    bare = Number(m[1] || m[2])
    if (bare > 23) out.wrong = m[0].trim()
  }

  if ((m = take(RANGE))) {
    let last = dayNamed(m[2], today)
    // "5 to 8 January": the first day is in the month of the last one
    let first = /^\d{1,2}(?:st|nd|rd|th)?$/i.test(m[1]) ? null : dayNamed(m[1], today)
    if (!first && last) {
      const n = parseInt(m[1], 10)
      const d = asDate(last)
      first = n ? real(d.getFullYear(), d.getMonth() - (n > d.getDate() ? 1 : 0), n) : null
    }
    if (first && last && last < first) last = dayNamed(m[2], first) // "Monday to Friday", said on a Thursday
    if (first && last && first < last) [out.from, out.day] = [first, last]
    else if (first && first === last) out.day = last
    else out.wrong = m[0].trim()
  } else if (!out.day && (m = take(NAMED))) {
    out.day = dayNamed(m[1], today) || ''
    if (!out.day) out.wrong = m[1]
  }
  if ((m = take(FOR_DAYS))) {
    const n = COUNT[m[1].toLowerCase()] || Number(m[1])
    out.from = out.day || today
    out.day = addDays(out.from, n - 1)
    if (n < 2) out.from = ''
  }

  const hm = `${pad(now.getHours())}:${pad(now.getMinutes())}`
  if (bare !== null && !out.wrong) {
    if (bare > 12 || bare === 0) out.time = `${pad(bare)}:00`
    else {
      const [am, pm] = [`${pad(bare % 12)}:00`, `${pad((bare % 12) + 12)}:00`]
      if (out.day && out.day !== today) out.time = early ? am : bare < 7 || bare === 12 ? pm : am
      else out.time = am > hm ? am : pm > hm ? pm : early ? am : bare < 7 || bare === 12 ? pm : am
    }
  }
  // "at 5 pm" with no day: today, or tomorrow when that has passed
  if (out.time && !out.day) out.day = out.time > hm ? today : addDays(today, 1)
  return { ...out, title: clean(t) }
}

const clean = (t) =>
  t
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:to|that|about)\s+/i, '')
    .replace(/\s+(?:on|at|by|for|from|in|to|and)$/i, '')
    .replace(/^[\s,.;:]+|[\s,.;:]+$/g, '')
    .replace(/^./, (c) => c.toUpperCase())

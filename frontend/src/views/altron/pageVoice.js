// Everything on ALTRON's own pages by voice: press a button by its name or number, fill a box, flip a switch, scroll,
// and change ALTRON's modes. It presses the real button, so the same checks and questions apply as with the mouse.
// What can send, publish, remove or stop something asks for a yes first.
const PRESS = /^(?:press|click|tap|push|select|choose|hit)(?: on)? (?:the )?(.+?)(?: (?:button|link|tab|switch))?$/
const FILL = /^(?:type|write|enter|put|fill in|set) (.+)$/i
const FLIP = /^(?:turn|switch) (?:(on|off) (?:the )?(.+)|(?:the )?(.+?) (on|off))$/
const SCROLL =
  /^(?:scroll|go|move)(?: the)?(?: page)?(?: to)?(?: the)? (up|down|top|bottom)(?: of the page| a (?:lot|little))?$/
const RISK =
  /\b(?:delete|remove|clear|disconnect|approve|schedule|publish|send|post now|run now|emergency|lock|sleep|shut|restart|block|close|end|forget|stop all|re-?index|set up all|sort|move|switch off)\b/
const PICKER = /\b(?:attach|choose a file|upload|photo|document or picture|screen|open file)\b/
const WORDS =
  'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(
    ' ',
  )
const NAMES = 'button, a[href], summary, [role=switch], [role=radio], [role=tab], input[type=checkbox]'
const CARD = 'li, tr, article, .al-so-ch, .al-switch, .al-card, .al-so-sec, section'

const plain = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
const shown = (el) => {
  if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true })) return false
  return !el.closest('[hidden]')
}
const around = (el) => {
  const card = el.closest(CARD)
  const head = card && [...card.querySelectorAll('b, h3, td')].find((x) => !el.contains(x))
  return head ? head.textContent : ''
}
/** What a person would call this control. A bare "On" or "Off" takes the words beside it; a switch that shows
 *  another word ("Block") is called by that word and its name. */
export function nameOf(el) {
  const own = el.getAttribute('aria-label') || el.labels?.[0]?.textContent || el.textContent || el.title || ''
  if (/^(?:on|off)?$/.test(plain(own))) return around(el) || own
  const word = el.getAttribute('role') === 'switch' ? el.textContent.trim() : ''
  return /^(?:on|off)?$/i.test(word) || plain(own).includes(plain(word)) ? own : `${word} ${own}`
}
const label = (el) => nameOf(el).replace(/\s+/g, ' ').trim().slice(0, 60)
const controls = (root, pick = NAMES, off = false) =>
  [...root.querySelectorAll(pick)].filter((el) => Boolean(el.disabled) === off && shown(el))
/** The open page first, then the menu and the bars around it, so the page's own buttons get the low numbers. */
const pageFirst = (root) => {
  const inside = (el) => Boolean(el.closest('.al-room'))
  const all = controls(root)
  return [...all.filter(inside), ...all.filter((el) => !inside(el))]
}

/** The controls that fit the words best: the exact name, then its beginning, then all words in any place. */
function find(list, said) {
  const want = plain(said)
  if (!want) return []
  const words = want.split(' ')
  const score = (el) => {
    const name = plain(nameOf(el))
    if (name === want) return 3
    if (name.startsWith(`${want} `)) return 2
    const all = ` ${name} ${plain(around(el))}`
    return want.length > 2 && words.every((w) => all.includes(` ${w}`)) ? 1 : 0
  }
  const scored = list.map((el) => [score(el), el])
  const best = Math.max(0, ...scored.map(([s]) => s))
  return best ? scored.filter(([s]) => s === best).map(([, el]) => el) : []
}

// ---------------------------------------------------------------- numbers on the buttons
let numbered = []
let layer = null
export function hideNumbers() {
  layer?.remove()
  layer = null
  numbered = []
  window.removeEventListener('scroll', hideNumbers, true)
  window.removeEventListener('resize', hideNumbers)
  window.removeEventListener('pointerdown', hideNumbers, true)
}
function onScreen(el) {
  const r = el.getBoundingClientRect()
  if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) return false
  const top = document.elementFromPoint?.(r.left + r.width / 2, r.top + r.height / 2)
  return !top || el.contains(top) || top.contains(el)
}
export function showNumbers(root, list = pageFirst(root)) {
  hideNumbers()
  numbered = list.filter(onScreen).slice(0, 99)
  layer = document.createElement('div')
  layer.className = 'al-nums'
  layer.setAttribute('aria-hidden', 'true')
  const mine = layer
  const tags = numbered.map((el, i) => {
    const tag = document.createElement('b')
    tag.textContent = i + 1
    mine.append(tag)
    return [el, tag]
  })
  const place = () => {
    for (const [el, tag] of tags) {
      const r = el.getBoundingClientRect()
      tag.hidden = !el.isConnected
      tag.style.left = `${Math.max(0, r.left - 6)}px`
      tag.style.top = `${Math.max(0, r.top - 6)}px`
    }
  }
  place()
  document.body.append(mine)
  // the answer to this order moves the buttons of the bar a little
  setTimeout(() => layer === mine && place(), 200)
  window.addEventListener('scroll', hideNumbers, true)
  window.addEventListener('resize', hideNumbers)
  window.addEventListener('pointerdown', hideNumbers, true)
  return numbered.length
}

function press(el, { root, ask, openUrl }) {
  const name = label(el) || 'the button'
  hideNumbers()
  const go = () => {
    // the browser opens a file or screen chooser only after a real click or key
    if (PICKER.test(plain(name)) && navigator.userActivation && !navigator.userActivation.isActive)
      return `The browser opens “${name}” only with a real click. Please click it once.`
    if (!el.isConnected) return `“${name}” is no longer on the page.`
    if (/^https?:/.test(el.getAttribute('href') || '') && openUrl) openUrl(el.href)
    else el.click()
    return `${name}: done.`
  }
  const guarded = root.querySelector('.al-room-security')?.contains(el) && !/^stop what/i.test(name)
  if (!RISK.test(plain(name)) && !guarded) return { say: go(), quiet: true }
  ask(`Press “${name}”`, async () => go())
  return { say: `Press ${name}. Yes or no?` }
}

const setValue = (el, value) => {
  const proto = { TEXTAREA: HTMLTextAreaElement, SELECT: HTMLSelectElement }[el.tagName] || HTMLInputElement
  Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
}

function fill(root, value, where) {
  const fields = controls(root, 'input, textarea, select').filter(
    (el) => !/^(?:checkbox|radio|range|file|hidden|submit|button)$/.test(el.type) && !el.closest('.al-compose'),
  )
  const want = plain(where)
  const names = (el) => plain([el.getAttribute('aria-label'), el.labels?.[0]?.textContent, el.placeholder].join(' '))
  const el = fields.find((f) => want.split(' ').every((w) => ` ${names(f)}`.includes(` ${w}`)))
  if (!el) return null
  if (el.type === 'password')
    return { say: 'I do not take passwords by voice. Type it yourself, so nobody hears it.', ok: false }
  if (el.tagName === 'SELECT') {
    const o = [...el.options].find((x) => plain(x.textContent).startsWith(plain(value)))
    if (!o) return { say: `There is no choice called ${value}.`, ok: false }
    setValue(el, o.value)
  } else {
    setValue(el, value)
    el.focus()
  }
  return { say: `Written: ${value}.`, quiet: true }
}

function scroll(root, dir) {
  const log = root.querySelector('.al-chat-main .al-log')
  const box = log && log.scrollHeight > log.clientHeight + 4 ? log : window
  const end = box === window ? document.documentElement.scrollHeight : log.scrollHeight
  const step = (box === window ? window.innerHeight : log.clientHeight) * 0.75
  if (dir === 'up' || dir === 'down') box.scrollBy({ top: dir === 'up' ? -step : step, behavior: 'smooth' })
  else box.scrollTo({ top: dir === 'top' ? 0 : end, behavior: 'smooth' })
  return { say: dir === 'top' || dir === 'bottom' ? `At the ${dir}.` : `Scrolled ${dir}.`, quiet: true }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/** An order for this page as { say, ok, quiet } (or a promise of it), or null when it is something else.
 *  `ctl` holds what the page can do: ask, openUrl, room, mode, always, mute, newChat, recheck, guide, step. */
export function pageVoice(said, root, ctl) {
  const text = said
    .trim()
    .replace(/^(?:hey |ok |okay )?altron[\s,.!:]+/i, '')
    .replace(/^(?:(?:please|can you|could you|will you)\s+)+/i, '')
    .replace(/(?:[\s,]+please)?[\s.!?]+$|[\s,]+please$/i, '')
  const low = text.toLowerCase()
  let m
  if (!root) return null

  // a number, while the numbers are shown
  if (numbered.length) {
    m = low.match(/^(?:(?:press|click|tap|choose|select)(?: on)? )?(?:number )?(\d{1,2}|[a-z]+)$/)
    const n = m && (Number(m[1]) || WORDS.indexOf(m[1]) + 1)
    if (n && numbered[n - 1]) return press(numbered[n - 1], { root, ...ctl })
    if (n) return { say: `There is no number ${n}.`, ok: false }
  }
  if (
    /^(?:show|put)(?: me)?(?: the)? numbers?(?: on (?:the )?(?:buttons|screen|page))?$|^number the buttons$/.test(low)
  ) {
    const n = showNumbers(root)
    return n ? { say: 'Say the number to press.' } : { say: 'There is nothing to press here.', ok: false }
  }
  if (/^(?:hide|remove|close)(?: the)? numbers?$/.test(low)) return hideNumbers(), { say: 'Hidden.', quiet: true }

  // ALTRON itself
  if (
    /^(?:what can i (?:say|do)(?: here)?|(?:show |open )?(?:the |me )?(?:voice )?commands?|voice help|help)$/.test(low)
  )
    return ctl.guide(true), { say: 'Here is what you can say.' }
  if (/^close(?: the)? (?:voice )?(?:commands|help|guide)$/.test(low))
    return ctl.guide(false), { say: 'Closed.', quiet: true }
  if ((m = low.match(/^(?:(?:switch|change|go) to |use |turn on )?(?:the )?(advisor|commander)(?: mode)?$/)))
    return ctl.mode(m[1]), { say: `${m[1] === 'advisor' ? 'Advisor' : 'Commander'} mode is on.` }
  if (
    /^(?:always listen(?:ing)?(?: on)?|(?:start|turn on|switch on|keep) (?:always )?listening|(?:turn|switch) on always listen(?:ing)?)$/.test(
      low,
    )
  )
    return ctl.always(true), { say: 'I am listening all the time now. Say Altron and your request.' }
  if (/^(?:always listen(?:ing)? off|stop (?:always )?listening|(?:turn|switch) off always listen(?:ing)?)$/.test(low))
    return ctl.always(false), { say: 'I listen only when you press the microphone.' }
  if (/^(?:mute (?:yourself|your voice)|stop talking aloud|silent mode(?: on)?)$/.test(low))
    return ctl.mute(true), { say: 'My voice is off. I answer on the screen.', quiet: true }
  if (/^(?:unmute(?: yourself| your voice)?|talk to me|speak again|silent mode off)$/.test(low))
    return ctl.mute(false), { say: 'My voice is on again.' }
  if (/^(?:start |open |begin )?(?:a )?new (?:conversation|chat)$/.test(low))
    return ctl.newChat(), { say: 'A new conversation is open.' }
  if (/^check (?:(?:the |all |my |all the )?systems?|everything)(?: again)?$/.test(low))
    return ctl.recheck(), { say: 'Checking every system again.' }
  if ((m = low.match(/^(next|previous) (?:page|section)$/)))
    return { say: `${ctl.step(m[1] === 'next' ? 1 : -1)} is open.` }
  if ((m = low.match(SCROLL))) return scroll(root, m[1])
  if (/^(?:connect|set ?up|link) (?:to )?(?:my )?(?:gmail|google mail|e-?mail|mail)(?: account)?$/.test(low))
    return ctl.room('mail'), { say: 'Follow the three steps here. Type the app password yourself.' }
  if (
    (m = low.match(
      /^(?:connect|set ?up|link) (?:to )?(?:my )?(instagram|facebook|telegram|linkedin|twitter|x|threads|pinterest|bluesky)(?: (?:account|page|channel))?$/,
    ))
  )
    return connect(root, m[1], ctl)

  if ((m = text.match(FILL))) {
    // "Office opens at 9 in something to remember": the first place where a box is named by all that follows
    for (const at of m[1].matchAll(/ (?:in|into|as|to) (?:the )?/gi)) {
      const done = fill(
        root,
        m[1].slice(0, at.index).trim(),
        m[1].slice(at.index + at[0].length).replace(/ (?:box|field)$/i, ''),
      )
      if (done) return done
    }
  }
  if ((m = low.match(FLIP))) {
    const on = (m[1] || m[4]) === 'on'
    const [el] = find(controls(root, '[role=switch], input[type=checkbox]'), m[2] || m[3])
    if (el) {
      const now = el.getAttribute('aria-checked') === 'true' || el.checked === true
      return now === on ? { say: `${label(el)} is already ${on ? 'on' : 'off'}.` } : press(el, { root, ...ctl })
    }
  }
  if ((m = low.match(PRESS))) {
    const hits = find(controls(root), m[1])
    if (hits.length === 1) return press(hits[0], { root, ...ctl })
    if (hits.length) {
      const n = showNumbers(root, hits)
      if (n === 1) return press(numbered[0], { root, ...ctl })
      if (n) return { say: `${n} buttons fit. Say the number.` }
      hits[0].scrollIntoView?.({ block: 'center' })
      return { say: `${hits.length} buttons fit. I moved to the first one. Say: show numbers.` }
    }
    const [off] = find(controls(root, NAMES, true), m[1])
    if (off) return { say: `“${label(off)}” cannot be pressed at the moment.`, ok: false }
  }
  return null
}

/** Opens the connect form of one channel, on a page that may still have to load. */
async function connect(root, channel, ctl) {
  ctl.room('social')
  const want = { twitter: 'x twitter', x: 'x twitter' }[channel] || channel
  for (let i = 0; i < 40; i++) {
    const cards = [...root.querySelectorAll('.al-so-ch')]
    const card = cards.find((c) => plain(c.querySelector('b')?.textContent).startsWith(want))
    if (card) {
      const open = [...card.querySelectorAll('button')].find((b) => /^(?:re)?connect$/i.test(b.textContent.trim()))
      if (!open) return { say: `${channel} is already connected.` }
      open.click()
      card.scrollIntoView?.({ block: 'center' })
      return { say: 'Follow the steps in the form. Paste the key yourself.' }
    }
    if (cards.length) [...root.querySelectorAll('.al-so-link')].find((b) => /^\s*more/i.test(b.textContent))?.click()
    await wait(150)
  }
  return { say: 'The social page did not open. Try again.', ok: false }
}

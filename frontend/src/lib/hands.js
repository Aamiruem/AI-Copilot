// JARVIS's hands: spoken steps for the mouse, the keyboard and windows on this PC. parseHands() turns a sentence into
// steps without any AI, so the arrow moves at once; the server (backend app/jarvis/hands.py) enforces the rules.
import { computerStatus, onPc } from './computer'

const AMOUNT = { 'a little': 60, 'a bit': 60, slightly: 60, little: 60, more: 150, 'a lot': 500, far: 500 }
const SIZE = Object.keys(AMOUNT).join('|')
const ARROW = '(?:mouse|cursor|pointer|arrow)(?: (?:arrow|pointer|cursor))?'
const DIR = '(up|down|left|right)(?:wards?)?'
const PC = ' (?:(?:my|the|this) )?(?:pc|computer|laptop|system|screen)(?: now)?'
const RX = {
  move: new RegExp(
    `^(?:(?:move|take|shift|push|slide|bring) )?(?:the |my )?${ARROW} (?:(${SIZE}) )?(?:to(?:wards)? )?(?:the )?${DIR}` +
      `(?: (?:by )?(\\d+)(?: pixels?| px)?)?(?: (${SIZE}))?$`,
  ),
  again: new RegExp(`^(?:move |go )?(?:(${SIZE}) )?(?:(?:more|to the) )?${DIR}(?: (${SIZE}))?$`),
  goto: new RegExp(
    `^(?:move|take|bring|put) (?:the |my )?${ARROW} (?:to|in|at) (?:the )?((?:top|bottom)(?: (?:left|right))?|cent(?:er|re)|middle|(?:left|right) (?:side|edge))(?: corner| of the screen)*$`,
  ),
  point: new RegExp(`^(?:(?:move|take|bring|put) (?:the |my )?${ARROW} (?:to|on|over)|point at) (?:the )?(.+)$`),
  click: /^(?:(left|right|double)[ -]?)?(?:click|tap)(?: (?:here|it|there|now))?$/,
  clickOn: /^(?:(left|right|double)[ -]?)?(?:click(?: on)?|tap on) (?:the )?(.+)$/,
  pressOn: /^(?:press|hit) (?:on )?(?:the )?(.+?) (?:button|link)$/,
  scroll: new RegExp(`^scroll(?: the page)? (up|down)(?: (${SIZE}|(\\d+) times?))?$`),
  type: /^type (?!of\b|[12ab]\b)(?:out |in )?(.+)$/is, // not "type 2 diabetes" or "type of ..."
  typeHi: /^(.+) type (?:karo|kar do|kardo)$/i,
  key: /^(?:press|hit) (?:the )?(.+?)(?: key)?$/,
  window: /^(close|minimi[sz]e|maximi[sz]e) (?:the |this |that )?(?:window|app)$/,
  switch: /^(?:switch|change) (?:the )?(?:window|app)$|^(?:go to )?(?:the )?(?:next|other|previous) window$/,
  open: /^(?:open|start|launch) (?:the |up )?(.+?)(?: app)?$/,
  openHi: /^(.+) (?:kholo|khol do)$/,
  search: /^(?:search|google)(?: (?:for|the web for))? (.+?)(?: (?:on|in) (google|youtube))?$/i,
  searchOn: /^search (google|youtube) for (.+)$/i,
  shot: /^(?:(?:take|capture|grab|get) (?:a |the |my )?)?(?:screen ?shot|screen ?capture)(?: of (?:my |the )?(?:screen|pc|computer|desktop))?$|^take a picture of (?:my |the )?screen$|^screen ?shot (?:lo|le lo|lelo)$/,
  power: new RegExp(`^(shut ?down|turn off|switch off|power off|restart|reboot|lock|sleep)${PC}$`),
  powerSleep: new RegExp(`^put${PC} to sleep$`),
  powerHi: /^(?:computer|pc|laptop) (?:ko )?(band|restart|lock) (?:karo|kar do|kardo)$/,
  powerNo: /^(?:cancel|stop|abort|don'?t) (?:the )?(?:shut ?down|shutting down|restart(?:ing)?|reboot|sleep)$/,
  track: /^(pause|resume|next|previous|skip)(?: (?:the|this|to the next))? ?(?:music|song|video|track|media|playback)$/,
  volume:
    /^(?:(increase|raise|turn up|decrease|reduce|lower|turn down) (?:the |my )?(?:pc |computer |system )?(?:volume|sound)|(?:turn )?(?:the )?(?:pc |computer |system )volume (up|down)|volume (up|down)|(?:turn )?the volume (up|down))$/,
  mute: /^(?:un)?mute (?:the |my )?(?:sound|volume|music|pc|computer|laptop)$/,
}
const KEY_WORDS = {
  return: 'enter',
  esc: 'escape',
  'space bar': 'space',
  spacebar: 'space',
  'back space': 'backspace',
  'page up': 'pageup',
  'page down': 'pagedown',
  'up arrow': 'up',
  'down arrow': 'down',
  'left arrow': 'left',
  'right arrow': 'right',
  windows: 'win',
  start: 'win',
  control: 'ctrl',
}
const KEYS = new Set([
  ...'enter tab escape space backspace delete up down left right home end pageup pagedown win'.split(' '),
  ...Array.from({ length: 12 }, (_, i) => `f${i + 1}`),
])
const SAID = {
  copy: 'ctrl+c',
  paste: 'ctrl+v',
  cut: 'ctrl+x',
  'select all': 'ctrl+a',
  'copy that': 'ctrl+c',
  'copy it': 'ctrl+c',
  'paste it': 'ctrl+v',
  'paste here': 'ctrl+v',
  'save the file': 'ctrl+s',
  'show the desktop': 'win+d',
  'new tab': 'ctrl+t',
  'open a new tab': 'ctrl+t',
}

function keyOf(said) {
  const parts = said
    .replace(/\s*(?:\+| plus )\s*/g, '+')
    .replace(/^(control|ctrl|shift|alt|windows|win) (?=\S)/, '$1+')
    .split('+')
    .map((k) => KEY_WORDS[k.trim()] || k.trim())
  if (parts.length === 1) return KEYS.has(parts[0]) ? parts[0] : null
  const ok = parts.slice(0, -1).every((k) => /^(ctrl|shift|alt|win)$/.test(k))
  const last = parts.at(-1)
  return ok && (KEYS.has(last) || /^[a-z]$/.test(last)) ? parts.join('+') : null
}

const NAME = /^.{1,80}$/
/** One piece of the sentence as a step, or null. `active`: the arrow was moved a moment ago, so "left" is enough. */
function one(piece, active) {
  const text = piece.trim().replace(/^(?:please|now) /i, '')
  let m = text.match(RX.type) || text.match(RX.typeHi)
  if (m) return { kind: 'type', text: m[1].replace(/^["“'](.*)["”']$/s, '$1').slice(0, 500) }
  const low = text
    .toLowerCase()
    .replace(/[.!?]+$/, '')
    .replace(/ please$/, '')
    .trim()
  if (Object.hasOwn(SAID, low)) return { kind: 'key', key: SAID[low] }
  if ((m = low.match(RX.move)))
    return { kind: 'move', dir: m[2], px: Math.min(4000, Math.max(1, Number(m[3]) || AMOUNT[m[1] || m[4]] || 200)) }
  if (active && (m = low.match(RX.again))) return { kind: 'move', dir: m[2], px: AMOUNT[m[1] || m[3]] || 150 }
  if ((m = low.match(RX.goto)))
    return { kind: 'goto', place: m[1].replace(/centre|middle/, 'center').replace(/ (side|edge)$/, '') }
  if ((m = low.match(RX.point)) && NAME.test(m[1])) return { kind: 'find', name: m[1], act: 'move' }
  if ((m = low.match(RX.click))) return { kind: 'click', button: m[1] || 'left' }
  if ((m = low.match(RX.clickOn) || low.match(RX.pressOn))) {
    const name = m.at(-1).replace(/ (button|link|icon|tab|menu)$/, '')
    return NAME.test(name)
      ? { kind: 'find', name, act: m.length > 2 && /right|double/.test(m[1]) ? m[1] : 'click' }
      : null
  }
  if ((m = low.match(RX.scroll)))
    return { kind: 'scroll', dir: m[1], times: Math.min(30, Number(m[3]) || { 60: 2, 500: 12 }[AMOUNT[m[2]]] || 5) }
  if (RX.shot.test(low)) return { kind: 'shot' }
  if (RX.powerNo.test(low)) return { kind: 'power', power: 'cancel' }
  if (RX.powerSleep.test(low)) return { kind: 'power', power: 'sleep' }
  if ((m = low.match(RX.power) || low.match(RX.powerHi))) {
    const what = m[1].replace(' ', '')
    if (what === 'lock') return { kind: 'power', power: 'lock' }
    if (/screen/.test(low)) return null // "turn off the screen" is not a shutdown
    return { kind: 'power', power: /^re/.test(what) ? 'restart' : what === 'sleep' ? 'sleep' : 'shutdown' }
  }
  if ((m = low.match(RX.track)))
    return { kind: 'media', media: { pause: 'pause', resume: 'play', previous: 'previous' }[m[1]] || 'next' }
  if ((m = low.match(RX.volume))) {
    const up = /up|increase|raise/.test(m[1] || m[2] || m[3] || m[4])
    return { kind: 'media', media: up ? 'louder' : 'quieter', times: 5 }
  }
  if (RX.mute.test(low)) return { kind: 'media', media: 'mute' }
  if ((m = low.match(RX.key))) return keyOf(m[1]) ? { kind: 'key', key: keyOf(m[1]) } : null
  if ((m = low.match(RX.window)))
    return { kind: 'window', op: m[1].replace('minimise', 'minimize').replace('maximise', 'maximize') }
  if (RX.switch.test(low)) return { kind: 'window', op: 'switch' }
  if ((m = low.match(RX.open)) || (m = low.match(RX.openHi)))
    return NAME.test(m[1]) ? { kind: 'open', name: m[1] } : null
  if ((m = text.match(RX.searchOn))) return { kind: 'search', q: m[2].slice(0, 200), site: m[1].toLowerCase() }
  if ((m = text.match(RX.search)))
    return { kind: 'search', q: m[1].replace(/[.!?]+$/, '').slice(0, 200), site: (m[2] || 'google').toLowerCase() }
  return null
}

const JOIN =
  /(\s*[,;]\s*(?:(?:and )?then |and |after that )?|\s+(?:and then|then|after that|and|aur phir|phir|aur)\s+)/i
// Opening and searching alone are left to JARVIS's usual skills; these kinds mean the sentence is about the screen.
const SURE = new Set('move goto click scroll type key window find shot media power'.split(' '))
/** Small steps that need no live picture of the screen beside them. */
export const isSmall = (s) => ['shot', 'media', 'url', 'power'].includes(s.kind)
const MAX_STEPS = 12

// "type hello and send it": the second part is another order, not more of the text
const ORDER =
  /^(?:play|book|buy|send|save|submit|post|delete|open|click|download|tell|show|read|copy|reply|share|turn)\b/i

/** The steps up to the first part that is not one, and `rest`: that part and everything after it, as it was said. */
function read(text, active, strict) {
  const parts = text.split(JOIN)
  const steps = []
  for (let i = 0; i < parts.length; i += 2) {
    if (!parts[i].trim()) continue
    const step = one(parts[i], active || steps.length > 0)
    const last = steps.at(-1)
    const more = !(strict && ORDER.test(parts[i].trim()))
    if (step) steps.push(step)
    // "type salt and pepper": what follows still belongs to the text
    else if (last?.kind === 'type' && more) last.text = (last.text + parts[i - 1] + parts[i]).slice(0, 500)
    else if (last?.kind === 'search' && more) last.q = (last.q + parts[i - 1] + parts[i]).slice(0, 200)
    else return { steps, unknown: parts[i].trim(), rest: parts.slice(i).join('').trim() }
  }
  return { steps, unknown: '', rest: '' }
}

/**
 * For Freefall: what can be done at once on this PC, and the `rest` that needs a look at the screen. Every step counts
 * here, also opening an app or a search alone. Null when nothing can be done at once.
 */
export function quickPlan(task) {
  const { steps, rest } = read(task.trim(), false, true)
  if (!steps.length || steps.length > MAX_STEPS) return null
  // before a longer job only the opening is done ahead: the agent should see the screen for everything else
  if (rest) {
    const n = steps.findIndex((s) => s.kind !== 'open')
    if (n >= 0) return null
    const app = steps.at(-1).name
    return { steps, rest: `${rest} (in ${app}, which is already open)` }
  }
  return { steps, rest: '' }
}

/**
 * The steps in a sentence, in order: "open notepad and type hello" -> [open, type]. Null when it is not about the mouse
 * and keyboard; { unknown } when one part of it is not a step this understands.
 */
export function parseHands(sentence, { active = false } = {}) {
  const text = sentence.trim().replace(/^(?:hey |ok |okay )?jarvis[\s,:]+/i, '')
  const { steps, unknown } = read(text, active, false)
  if (!steps.some((s) => SURE.has(s.kind))) return null
  if (unknown) return steps.length > 1 || SURE.has(steps[0].kind) ? { unknown } : null
  return steps.length <= MAX_STEPS ? steps : { unknown: `more than ${MAX_STEPS} steps at once` }
}

/** "on my screen, turn on dark mode": the task for the agent that looks at the screen, or "". */
export function screenTask(sentence) {
  const m = sentence
    .trim()
    .match(
      /^(?:(?:hey |ok |okay )?jarvis[\s,:]+)?(?:please )?(?:do (?:this|it) )?(?:on|using) my (?:screen|pc|computer|laptop)\b[\s,:]*(?:please )?(\S.{4,})$/is,
    )
  return m ? m[1].trim() : ''
}
export const wantsScreen = (low) => {
  if (/^(show|open|display)( me)? (my |the )?(live )?(screen|desktop view)( live)?$/.test(low)) return true
  if (/^(hide|close|stop showing) (my |the )?(live )?screen$/.test(low)) return false
  return null
}
export const isStop = (low) =>
  /^(stop|stop it|stop that|cancel|cancel that|wait|enough|ruko|ruk jao|bas|band karo)$/.test(low)

/** "explain this screen", "what's on my screen?": a question about one picture of the screen. */
export const asksScreen = (low) =>
  /^(?:please )?(?:explain|describe|read|summari[sz]e|look at|analy[sz]e|understand) (?:what(?:'s| is) on )?(?:this|my|the) (?:screen|window|page|error)(?: (?:for|to) me)?$|^what(?:'s| is) (?:on|wrong (?:on|with)) (?:my|this|the) screen$|^what does (?:my|this|the) screen (?:say|show)$/.test(
    low,
  )

const POWER = { shutdown: 'Shut down', restart: 'Restart', sleep: 'Put to sleep', lock: 'Lock' }
const MEDIA = {
  play: 'Play',
  pause: 'Pause',
  next: 'Next track',
  previous: 'Previous track',
  louder: 'Volume up',
  quieter: 'Volume down',
  mute: 'Sound off or on',
}
const ARROWS = { up: '↑', down: '↓', left: '←', right: '→' }
export function stepLabel(s) {
  switch (s.kind) {
    case 'move':
      return `Move the arrow ${ARROWS[s.dir]} ${s.dir}`
    case 'goto':
      return `Move the arrow to the ${s.place}`
    case 'find':
      return `${{ move: 'Point at', click: 'Click', double: 'Double-click', right: 'Right-click' }[s.act]} “${s.name}”`
    case 'click':
      return { left: 'Click', double: 'Double-click', right: 'Right-click' }[s.button]
    case 'scroll':
      return `Scroll ${s.dir}`
    case 'type':
      return `Type “${s.text.length > 60 ? `${s.text.slice(0, 60)}…` : s.text}”`
    case 'key':
      return `Press ${s.key.replaceAll('+', ' + ')}`
    case 'open':
      return `Open ${s.name}`
    case 'search':
      return `Search ${s.site === 'youtube' ? 'YouTube' : 'Google'} for “${s.q}”`
    case 'shot':
      return 'Take a screenshot'
    case 'media':
      return MEDIA[s.media]
    case 'power':
      return s.power === 'cancel' ? 'Keep the computer on' : `${POWER[s.power]} this computer`
    case 'url':
      return 'Open the page'
    default:
      return s.op === 'switch' ? 'Switch window' : `${s.op[0].toUpperCase()}${s.op.slice(1)} the window`
  }
}

/** Throws with the reason when this page can't use the mouse of this PC. */
export async function handsReady() {
  const s = await computerStatus()
  if (!s?.enabled) throw new Error(s?.bridgeReason || s?.reason || 'I can only use the mouse on your own PC.')
}
export const handsStep = (step, sure = false) =>
  onPc('/hands', { method: 'POST', json: { ...step, sure }, timeout: 40000 })
export const handsStop = () => onPc('/hands/stop', { method: 'POST' })
/** Open a web page in the PC's own browser: a page may not open tabs itself after a spoken command. */
export async function openOnPc(url) {
  await handsReady()
  return handsStep({ kind: 'url', url })
}
export const screenShot = () => onPc('/screen', { timeout: 8000 })

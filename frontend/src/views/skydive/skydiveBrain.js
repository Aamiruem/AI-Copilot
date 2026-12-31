// What SkyDive can decide by itself, with no waiting for a server: splitting one sentence into separate tasks, commands
// for the page and its voice ("louder", "stop", "open the tasks page"), and which requests are worth offering to the PC.
// Pure functions, so every rule here is tested.
export const WAKE = /^\s*(?:(?:hey|hi|ok|okay)\s+)?(?:sky ?dive|sky ?drive|skydiving)\b[\s,.:!-]*/i
export const stripWake = (text) =>
  String(text || '')
    .replace(WAKE, '')
    .trim() || String(text || '').trim()

/** SkyDive's own voice: clear Indian-English (reads Hinglish well), no effect, as loud as it goes without clipping. */
export const SKYDIVE_VOICE = {
  engine: 'neural',
  persona: 'natural',
  lang: 'auto',
  warp: 0,
  pitch: 0,
  rate: 4,
  clarity: true,
  volume: 100,
  boost: 'ultra',
  muted: false,
}

// ------------------------------------------------------------------ several tasks in one sentence
const OPENS = /^(?:please\s+)?(?:open|launch|start)\b/i
const CLEAR =
  /^(?:please\s+)?(?:open|launch|start|close|play|search|find|tell|show|give|explain|summari[sz]e|translate|remind|check|calculate|what|what's|set|turn|mute|unmute|increase|decrease|take|lock|read)\b/i
// these also continue a question ("explain how to cook and make rice"), so they never start a task after one
const LOOSE = /^(?:please\s+)?(?:write|draft|make|create|plan|research|compare|build|list|send|add|suggest)\b/i
const HINDI =
  /\b(?:kholo|khol do|band karo|band kar do|batao|bata do|likho|likh do|chalao|chala do|bajao|dikhao|dikha do|badhao|kam karo|karo|kar do|bhejo|dhundo|sunao)[.!]?$/i
const QUESTION = /^(?:please\s+)?(?:explain|how|why|what|describe|teach)\b/i
// the later part needs the earlier one, or the order matters: keep it as one request
const LINKED =
  /\b(?:it|its|them|this|that|these|those|there|which|same|both|above|result|results|answer|then|after(?:wards)?|before|phir|uske|usko|usme|uspar|use|isko|iska|isme|wahan)\b/i
// "open notepad and type hello", "open YouTube and play a song": the second step happens inside the first
const INSIDE =
  /^(?:please\s+)?(?:type|write|press|click|search|paste|save|scroll|go|play|select|find|likho|draw|add|create|make|send|read|show)\b/i
const INSIDE_HINDI = /\b(?:likho|likh do|search karo|dhundo|chalao|bajao|bhejo)[.!]?$/i

const starts = (piece, before) =>
  CLEAR.test(piece) || HINDI.test(piece) || (LOOSE.test(piece) && !QUESTION.test(before))

/** Independent tasks in one sentence, in order. Anything doubtful stays together: one request, answered as one. */
export function splitTasks(text) {
  const whole = String(text || '').trim()
  if (whole.length > 300 || /[\n`]/.test(whole)) return [whole]
  const tokens = whole.split(/(\s*;\s*|\s*,\s+(?:(?:and|also|aur)\s+)?|\s+(?:and also|and|also|plus|aur|और)\s+)/i)
  const parts = []
  for (let i = 0; i < tokens.length; i += 2) {
    const piece = tokens[i].trim()
    if (!piece) continue
    if (!parts.length) parts.push(piece)
    else if (starts(piece, parts.at(-1))) parts.push(piece)
    else parts[parts.length - 1] += `${tokens[i - 1]}${piece}`
  }
  if (parts.length < 2 || parts.length > 5 || !starts(parts[0], '')) return [whole]
  for (let i = 1; i < parts.length; i++) {
    const opened = OPENS.test(parts[i - 1]) || /\bkhol(?:o| do)[.!]?$/i.test(parts[i - 1])
    if (LINKED.test(parts[i]) || (opened && (INSIDE.test(parts[i]) || INSIDE_HINDI.test(parts[i])))) return [whole]
  }
  return parts
}

// ------------------------------------------------------------------ who should get it first
const ASKS =
  /^(?:please\s+)?(?:hi|hello|hey|thanks?|explain|describe|define|why|how|who|which|when|where|tell|give|write|draft|plan|research|compare|summari[sz]e|translate|analy[sz]e|suggest|recommend|create|build|make|fix|debug|solve|calculate|teach|are|is|do|does|can|could|should|would|what(?!\s+(?:time|day|date)\b))\b/i
// "is form ko bhar do" is Hinglish for "fill in this form", not an English question
const HINGLISH_ORDER = /^(?:is|do|are)\s.*\b(?:ko|mein|par|pe|ka|ki|ke)\b(?!.*\b(?:batao|bata do|samjhao)[.!?]*$)/i
/** Questions and writing go straight to the AI; asking the PC first would only cost time. */
export const asksAi = (text) => {
  const t = String(text || '').trim()
  return ASKS.test(t) && !HINGLISH_ORDER.test(t)
}

// ------------------------------------------------------------------ commands for the page itself
const LOUDER =
  /^(?:speak|talk|bolo|voice)?\s*(?:more\s+)?(?:louder|loud|very loud|loudly|zor se|aur zor se|tez awaaz)(?:\s+(?:bolo|voice|please))?$/
const QUIETER = /^(?:speak|talk|voice)?\s*(?:more\s+)?(?:quieter|softer|lower|dheere)(?:\s+(?:bolo|please))?$/
const VOLUME = /^(?:set\s+)?(?:your|skydive|voice|reply)\s+(?:voice\s+)?volume\s+(?:to\s+)?(\d{1,3})\s*(?:%|percent)?$/

/**
 * A command SkyDive carries out in the page at once, or null. `pages` maps a spoken page name to its id, `modes` the
 * working modes, `own(text)` the commands only this page has. Volume of the PC itself ("volume 80") is not here: that is the PC's work.
 */
export function pageCommand(text, { pages = {}, tabs = {}, modes = [], own } = {}) {
  const t = stripWake(text)
    .toLowerCase()
    .replace(/[.!?,।]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!t || t.length > 60) return null
  if (
    /^(?:please )?(?:stop|stop it|stop talking|stop speaking|quiet|be quiet|chup|chup karo|bas|bas karo|ruko|cancel)$/.test(
      t,
    )
  )
    return { do: 'hush' }
  if (/^(?:stop everything|stop all|emergency stop|sab rok do|sab roko)$/.test(t)) return { do: 'stopAll' }
  const mine = own?.(t)
  if (mine) return mine
  if (LOUDER.test(t)) return { do: 'louder' }
  if (QUIETER.test(t)) return { do: 'quieter' }
  const v = VOLUME.exec(t)
  if (v) return { do: 'volume', value: Math.min(100, Number(v[1])) }
  if (/^(?:speak|talk|bolo) (?:faster|jaldi)$|^jaldi bolo$/.test(t)) return { do: 'faster' }
  if (/^(?:speak|talk) slower$|^aaram se bolo$/.test(t)) return { do: 'slower' }
  if (/^(?:voice off|mute yourself|do not speak|don't speak)$/.test(t)) return { do: 'voiceOff' }
  if (/^(?:voice on|unmute yourself|speak to me)$/.test(t)) return { do: 'voiceOn' }
  if (/^(?:change|change your|another|next) voice$|^awaaz badlo$/.test(t)) return { do: 'nextVoice' }
  if (/^(?:repeat|repeat that|say (?:that|it) again|phir se bolo|dobara bolo)$/.test(t)) return { do: 'repeat' }
  if (/^(?:clear|clear (?:the )?(?:chat|screen|conversation)|new chat)$/.test(t)) return { do: 'clear' }
  if (/^(?:stop listening|mic off|microphone off)$/.test(t)) return { do: 'listen', value: 'push' }
  if (/^(?:always listen|keep listening)$/.test(t)) return { do: 'listen', value: 'always' }
  if (/^(?:help|voice commands|what can i say|what can you do)$/.test(t)) return { do: 'help' }
  const mode = /^(?:(?:switch|change|go) to )?(?:the )?(\w+) mode$/.exec(t)
  if (mode) {
    const m = modes.find((x) => x.id === mode[1] || x.label.toLowerCase() === mode[1])
    if (m) return { do: 'mode', value: m.id, label: m.label }
  }
  const page = /^(?:(?:open|show|go to) (?:the |my )?(.+?)( page| screen)?|(.+?) page (?:kholo|khol do|dikhao))$/.exec(
    t,
  )
  const name = page && (page[1] || page[3])
  const tab = tabs[name] || tabs[t] || tabs[t.replace(/ (?:kholo|khol do|dikhao)$/, '')]
  if (tab) return { do: 'tab', value: tab }
  if (name && pages[name] && (page[2] || page[3])) return { do: 'page', value: pages[name], label: name }
  return null
}

// ------------------------------------------------------------------ careful listening
const PC_KNOWN =
  /^(?:(?:open|close|start|launch) (?:chrome|edge|notepad|calculator|paint|word|excel|powerpoint|whatsapp|youtube|gmail|google|spotify|settings|file explorer|downloads|task manager|vs code|camera|(?:wifi|wi-fi|bluetooth|display|sound) settings)|(?:set )?(?:the )?(?:volume|brightness)(?: to)? \d{1,3}(?: ?%| percent)?|(?:volume|brightness) (?:up|down|full)|mute|unmute|(?:play|pause|next|previous)(?: (?:music|song|track))?|take a screenshot|show desktop|lock (?:the |my )?(?:pc|computer|screen)|what(?:'s| is) the (?:time|date)|what time is it)$/i
/**
 * Which reading of a spoken phrase to act on, and whether to ask first. `conf` is the recogniser's own confidence (0-1;
 * exactly 1 means it gave none). A known command among the readings wins over a doubtful first guess; an unclear phrase
 * that would DO something is checked with the person, an unclear question is simply answered.
 */
export function understand(readings, conf = 1, env = {}) {
  const all = readings.filter(Boolean)
  const known = (t) => Boolean(pageCommand(t, env)) || PC_KNOWN.test(t.replace(/[.!?]+$/, ''))
  const first = all[0] || ''
  const text = known(first) || conf >= 0.85 ? first : all.find(known) || first
  const least = known(text) ? 0.45 : asksAi(text) ? 0.3 : 0.6
  return { text, known: known(text), sure: conf >= least, others: all.filter((t) => t !== text).slice(0, 2) }
}
const SOON =
  /^(?:(?:set )?(?:the )?(?:volume|brightness)(?: to)? \d{2,3}(?: ?%| percent)?|volume (?:up|down|full)|full volume|mute|unmute|(?:play|pause|next|previous) (?:music|song|track)|take a screenshot|show desktop|what(?:'s| is) the (?:time|date)|what time is it|(?:switch|maximi[sz]e|minimi[sz]e)(?: this)? window)$/i
/**
 * A spoken command that is complete as it stands, so it can be done before the browser has made up its mind about the
 * phrase. Opening an app is left out ("open Notepad … and type hello" must stay one request), and so is all that is
 * hard to take back.
 */
export const doSoon = (text, env = {}) => {
  const t = text.trim().replace(/[.!?]+$/, '')
  const page = pageCommand(t, env)
  return page ? !page.final && !['clear', 'page'].includes(page.do) : SOON.test(t)
}
/** The sentence stops in the middle ("open Chrome and …"): wait for the rest instead of acting on half of it. */
export const unfinished = (text) =>
  /\s(?:and|also|then|or|to|for|with|the|a|an|my|about|aur|phir|ki|ke|ka)$/i.test(String(text || '').trim())
export const yesNo = (text) => {
  const t = String(text || '')
    .toLowerCase()
    .replace(/[.!?,।]/g, '')
    .trim()
  if (/^(?:yes|yes please|yeah|yep|ok|okay|correct|right|sure|do it|haan?|haan ji|ji|sahi hai|हाँ|हां)$/.test(t))
    return true
  if (/^(?:no|nope|no no|wrong|cancel|stop|nahi|nahin|na|galat|नहीं)$/.test(t)) return false
  return null
}

// ------------------------------------------------------------------ this PC, as the page really reaches it
/**
 * The server measures its own computer. When the page reaches your PC another way (the PC bridge here, or your linked
 * PC), these put what is really true into the status lights, the modules and the permissions.
 */
export function deskFacts(desk) {
  if (!desk?.access?.enabled) return null
  const j = desk.jiwa
  return {
    where: desk.remote?.name ? `linked PC: ${desk.remote.name}` : 'this PC',
    jiwaOk: Boolean(j?.running),
    jiwa: j?.running
      ? `running${j.instant ? ' · instant commands' : ''}`
      : j?.installed
        ? 'installed, not running'
        : 'not installed on the PC',
  }
}
export function mergeHealth(health, facts) {
  if (!health || !facts) return health
  const services = health.services.map((s) =>
    s.id === 'desktop'
      ? { ...s, ok: true, detail: facts.where }
      : s.id === 'jiwa'
        ? { ...s, ok: facts.jiwaOk, detail: facts.jiwa }
        : s,
  )
  return { ...health, services, ok: services.filter((s) => s.ok).length }
}
export const mergeModules = (mods, facts) =>
  facts && mods ? mods.map((m) => (m.id === 'desktop' ? { ...m, state: 'ready', note: facts.where } : m)) : mods
export const mergePerms = (perms, facts) =>
  facts && perms ? { ...perms, computer: true, computer_reason: '', computer_where: facts.where } : perms

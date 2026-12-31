// What Open Ultron understands without any AI: its own controls, routines, and which sentences are steps for this PC.
import { parseHands, quickPlan } from '../../lib/hands'
import { pcPlan } from '../jarvis/pcCommands'

export const ACCENTS = {
  red: { label: 'Ultron red', c: '#ff2a1f' },
  blue: { label: 'Neon blue', c: '#2f9bff' },
  cyan: { label: 'Arc cyan', c: '#3ee6ff' },
  crimson: { label: 'Crimson', c: '#ff4d5e' },
  gold: { label: 'Gold', c: '#ffc247' },
  green: { label: 'Emerald', c: '#3dffa8' },
  violet: { label: 'Violet', c: '#b388ff' },
}
const COLOUR = { emerald: 'green', purple: 'violet', yellow: 'gold', golden: 'gold' }

/** The words without "hey Ultron, please". */
export const bare = (said) =>
  said
    .trim()
    .replace(/’/g, "'")
    .replace(/^(?:(?:hey|ok|okay)\s+)?ultron[\s,.!:]+/i, '')
    .replace(/^(?:(?:please|can you|could you|will you)\s+)+/i, '')
    .replace(/(?:[\s,]+please)?[\s.!?]+$|[\s,]+please$/i, '')
    .trim()
const low = (s) => bare(s).toLowerCase()

/** One of the page's own controls as { do, value }, or null. */
export function control(said) {
  const t = low(said)
  let m
  if (/^(?:stop|stop it|stop talking|cancel|enough|quiet|be quiet|ruko|bas)$/.test(t)) return { do: 'stop' }
  if (/^(?:(?:switch to |go to |use )?(?:the )?humanoid(?: mode| look)?|show (?:me )?your face)$/.test(t))
    return { do: 'look', value: 'humanoid' }
  if (/^(?:(?:go |switch )?back to (?:the )?orb|(?:the )?orb(?: mode| look)?|(?:switch to|use) (?:the )?orb)$/.test(t))
    return { do: 'look', value: 'orb' }
  if (
    (m = t.match(
      /^(?:(?:make (?:it|yourself|the orb)|turn|change (?:the )?colou?r to|go|be) )(red|blue|cyan|crimson|gold|golden|yellow|green|emerald|violet|purple)$/,
    ))
  )
    return { do: 'colour', value: COLOUR[m[1]] || m[1] }
  if (/^(?:(?:turn |switch )?(?:off|stop|exit|leave|end) pilot(?: mode)?|pilot(?: mode)? off)$/.test(t))
    return { do: 'pilot', value: false }
  if (
    (m = bare(said).match(/^(?:(?:turn on |switch on |start )?pilot mode|pilot)(?: on)?(?:[\s,.:]+(?:and )?(.+))?$/i))
  )
    return { do: 'pilot', value: true, task: m[1] || '' }
  if (/^(?:vision mode|open (?:the |your )?camera|(?:look|see) (?:at )?(?:this|me))$/.test(t))
    return { do: 'camera', value: true }
  if (/^(?:close (?:the |your )?(?:camera|vision(?: mode)?)|(?:vision mode|camera) off)$/.test(t))
    return { do: 'camera', value: false }
  if (/^learn my voice$/.test(t)) return { do: 'learn' }
  if (/^forget my voice$/.test(t)) return { do: 'forget' }
  if (
    /^(?:what|which) apps? (?:did|have) i used? (?:the )?(?:most )?today$|^(?:show )?(?:my )?(?:app usage|screen time)(?: today)?$/.test(
      t,
    )
  )
    return { do: 'usage' }
  if (/^(?:clean|clear|delete|remove)(?: up)? (?:my |the |old )*temp(?:orary)? files$/.test(t)) return { do: 'temp' }
  if (/^(?:open |show )?settings$/.test(t)) return { do: 'settings' }
  return null
}

const JOIN = /\s*[,;]\s*(?:(?:and )?then |and )?|\s+(?:and then|then|and)\s+/i
/** The steps for this PC in a sentence, for usePcDesk().start(), or null when a part of it is something else. */
export function stepsOf(said) {
  const whole = (t) => {
    const pc = pcPlan(t, { at: true })
    if (pc) return pc
    const hands = parseHands(t)
    if (Array.isArray(hands)) return hands.map((step) => ({ do: 'hands', step }))
    const quick = quickPlan(t)
    return quick && !quick.rest ? quick.steps.map((step) => ({ do: 'hands', step })) : null
  }
  const t = bare(said)
  if (!t) return null
  const all = whole(t)
  if (all) return all
  const parts = t.split(JOIN).filter(Boolean)
  if (parts.length < 2 || parts.length > 8) return null
  const steps = parts.map(whole)
  return steps.every(Boolean) ? steps.flat() : null
}

/** With Pilot on, an order goes to Pilot; a question is answered. */
export const isOrder = (said) =>
  !/^(?:what(?:'s|s)?|who(?:'s|se)?|where|when|why|how|which|is|are|was|were|do you|does|did|am i|have you)\b/.test(
    low(said),
  )

// ---------------------------------------------------------------- routines
const KEY = 'ultron.routines'
const same = (a, b) => low(a).replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ') === low(b).replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
export function routines() {
  try {
    const r = JSON.parse(localStorage.getItem(KEY) || '[]')
    return Array.isArray(r) ? r.filter((x) => x?.say && x?.what) : []
  } catch {
    return []
  }
}
const keep = (r) => localStorage.setItem(KEY, JSON.stringify(r))
export const dropRoutine = (say) => keep(routines().filter((r) => !same(r.say, say)))

/** Makes, lists, deletes or finds a routine: { say } to answer, { run } the sentence to carry out, or null. */
export function routine(said) {
  const text = bare(said)
  const all = routines()
  const hit = all.find((r) => same(r.say, text))
  if (hit) return { run: hit.what }
  if (/^(?:what are |list |show |read )?(?:all )?my routines$/i.test(text))
    return {
      say: all.length
        ? `You have ${all.length === 1 ? 'one routine' : `${all.length} routines`}: ${all.map((r) => r.say).join(', ')}.`
        : 'You have no routines yet. Say, for example: when I say movie time, volume 40 and open Netflix.',
    }
  let m = text.match(/^(?:delete|remove|forget) (?:the |my )?(?:routine (.+)|(.+) routine)$/i)
  if (m) {
    const name = m[1] || m[2]
    if (!all.some((r) => same(r.say, name))) return { say: `I have no routine called ${name}.` }
    dropRoutine(name)
    return { say: `Deleted the routine ${name}.` }
  }
  m = text.match(/^when(?:ever)? i say (.+)$/i)
  if (!m) return null
  // speech has no commas: the phrase ends at the first place where everything after it is steps
  const words = m[1].split(/\s+/)
  for (let i = 1; i <= Math.min(8, words.length - 1); i++) {
    const say = words
      .slice(0, i)
      .join(' ')
      .replace(/["“”,.:;]/g, '')
      .trim()
    const what = words
      .slice(i)
      .join(' ')
      .replace(/^(?:then |do |and )+/i, '')
    if (!say || !stepsOf(what)) continue
    if (control(say) || stepsOf(say)) return { say: `“${say}” is already a command. Pick another phrase.` }
    if (all.length >= 30 && !all.some((r) => same(r.say, say)))
      return { say: 'You have 30 routines, which is the most I keep.' }
    keep([...all.filter((r) => !same(r.say, say)), { say, what }])
    return { say: `Saved. When you say ${say}, I will do this: ${what}.` }
  }
  return { say: 'I can only put PC steps in a routine, like “volume 40”, “open Netflix” or “lock my PC”.' }
}

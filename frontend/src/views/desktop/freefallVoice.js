// What Freefall's page understands by itself, spoken or typed. Everything else is a task for the PC.
import { wantsScreen } from '../../lib/hands'
import { yesNo } from '../skydive/skydiveBrain'

export const WAKE = /^\s*(?:(?:hey|hi|hello|ok|okay)\s+)?(?:free ?fall|free ?form)\b[\s,.:!-]*/i

/** The page's own command in `t` (lower case, no punctuation), or undefined. `waiting`: Freefall asked a question. */
export function ownCommand(t, { waiting = false, dryDone = false } = {}) {
  if (waiting) {
    const yes = yesNo(t) ?? (/^(?:go ahead|yes do it|yes go ahead|now|haan karo|kar do)$/.test(t) ? true : null)
    // `final`: never done from half a phrase ("yes" could become "yes but wait")
    if (yes !== null) return { do: yes ? 'yes' : 'no', final: true }
  }
  if (dryDone && /^(?:do it|do it now|do it for real|now do it|really do it|kar do|haan karo)$/.test(t))
    return { do: 'real', final: true }
  if (/^(?:drive|drive mode|live mode|real mode)$/.test(t)) return { do: 'mode', value: true }
  if (/^(?:dry ?run|dry ?run mode|practice mode|plan only)$/.test(t)) return { do: 'mode', value: false }
  const show = wantsScreen(t)
  if (show !== null) return { do: 'screen', value: show }
  if (/^(?:run|start|resume) (?:the |my )?queue$/.test(t)) return { do: 'runQueue' }
  if (/^(?:clear|empty) (?:the |my )?queue$/.test(t)) return { do: 'clearQueue', final: true }
  if (/^(?:again|do (?:it|that) again|repeat|phir se karo)$/.test(t)) return { do: 'again', final: true }
  return undefined
}

/** "next: open paint", "add open paint to the queue" -> the task, or "". */
export function queued(text) {
  const m =
    /^(?:next|after that|then)\b[\s,:]+(?!(?:window|tab|page|slide|song|track|video|one)\b)(.{3,})$/i.exec(text) ||
    /^add (.{3,}?) to (?:the |my )?queue$/i.exec(text)
  return m ? m[1].trim() : ''
}

/** How a run ended, in words a person says. Freefall reports "done after 2 turn(s), 5 command(s)". */
export function outcome({ state, result = '' }, reply = '') {
  if (reply) return reply
  const m = /^(\w+) after (\d+) turn\(s\)(?:, (\d+) command\(s\))?(?:[;:.]\s*(.*))?$/s.exec(result.trim())
  if (state === 'stopped') return (!m && result) || 'Stopped.'
  if (!m) return result || (state === 'done' ? 'Done.' : 'That did not work.')
  const [, how, , , more = ''] = m
  if (how === 'done') return more || 'Done.'
  if (how === 'unverified') return `Finished, but I could not check it worked. ${more}`.trim()
  return more || 'I could not finish that. Try saying it in smaller steps.'
}

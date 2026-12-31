// What you can say or type to run the JARVIS command center itself. These run in the page, with no AI and no server
// round trip, so they answer at once. Anything not matched here goes to JARVIS as usual.

const on = (w) => /^(on|enable|start|activate)$/.test(w)
/** "switch auto-approve off", "auto approve off", "turn off auto approve" -> true / false / null */
function toggled(low, name) {
  const m =
    low.match(new RegExp(`^(?:(?:turn|switch|set) )?(?:the |your )?(?:${name}) (?:to )?(on|off)$`)) ||
    low.match(new RegExp(`^(?:turn|switch) (on|off) (?:the |your )?(?:${name})$`)) ||
    low.match(new RegExp(`^(enable|disable|start|stop|activate|deactivate) (?:the |your )?(?:${name})$`))
  return m ? on(m[1]) : null
}

const TAB_WORDS = {
  'pc intelligence': 'pc',
  'voice hud': 'interface',
  'voice mode': 'interface',
  'my pc': 'pc',
  console: 'console',
  'ai voice': 'voice',
  'voice center': 'voice',
  'voice settings': 'voice',
  briefing: 'briefing',
  'deep research': 'research',
  monitors: 'monitors',
  skills: 'skills',
  engines: 'engines',
  doctor: 'doctor',
  diagnostics: 'doctor',
  capabilities: 'abilities',
  'jarvis settings': 'settings',
}
const LAYOUT_WORDS = { dashboard: 'dash', 'command center': 'command', mainframe: 'mainframe', 'ai core': 'core' }

/** The command a phrase stands for: { do, value } or null. `low` is lower case without the final punctuation. */
export function deckCommand(low) {
  const t = low.replace(/^please /, '').replace(/ please$/, '')
  if (/^(emergency stop|stop everything)$/.test(t)) return { do: 'estop' }
  if (/^(resume (all )?(operations|background work)|(release|clear|end) (the )?emergency stop)$/.test(t))
    return { do: 'resume' }
  if (/^(take control|let me take (over|control)|i('ll| will) take (over|control)|pause (yourself|jarvis))$/.test(t))
    return { do: 'hold' }
  if (/^((give|take|have) (you )?(back )?(the )?control( back)?|carry on|resume( jarvis)?|continue working)$/.test(t))
    return { do: 'release' }
  if (/^(approve|accept) (it|((the|this|that) )?(request|action)|this|that)$/.test(t))
    return { do: 'decide', value: true }
  if (/^(decline|deny|reject) (it|((the|this|that) )?(request|action)|this|that)$/.test(t))
    return { do: 'decide', value: false }
  if (/^what (needs|is waiting for|needs) (me|my (approval|attention))$/.test(t)) return { do: 'waiting' }
  if (
    /^((show|open)( me)? )?((the )?keyboard )?shortcuts$|^(what can i say|(show|list)( me)? (the |all )?(voice )?commands)$/.test(
      t,
    )
  )
    return { do: 'help' }
  if (/^(run (a )?)?(system scan|full diagnostics|diagnostics)$|^scan (my |the )?system$/.test(t))
    return { do: 'tab', value: 'doctor' }
  // the voice itself: when it listens, how it speaks, and the last thing it said
  if (/^(go to sleep|sleep mode|stop listening( to me)?)$/.test(t)) return { do: 'doze', value: true }
  if (/^(wake up|start listening|listen( to me)?( again)?|are you there)$/.test(t)) return { do: 'doze', value: false }
  if (/^(repeat( that| it)?|say (that|it) again|what did you say|come again|pardon|phir se bolo|dobara bolo)$/.test(t))
    return { do: 'repeat' }
  if (/^clear (the |my |this )?(transcript|conversation|chat)$/.test(t)) return { do: 'clear' }
  if (/^((that|it|this) was for you|i was talking to you|i meant you)$/.test(t)) return { do: 'forme' }
  const quiet =
    t.match(/^(mute|unmute) (?:yourself|your voice|jarvis)$/) || (/^(be quiet|quiet)$/.test(t) && ['', 'mute'])
  if (quiet) return { do: 'speak', value: quiet[1] === 'unmute' }
  const pace = t.match(/^(?:speak|talk) (?:a (?:bit|little) )?(faster|slower|louder|softer|quieter)$/)
  if (pace)
    return {
      do: 'pace',
      value: { faster: { rate: 10 }, slower: { rate: -10 }, louder: { volume: 15 } }[pace[1]] || { volume: -15 },
    }
  const ear = t.match(/^(?:listen|hear me) in (english|hindi)$/)
  if (ear) return { do: 'hear', value: ear[1] === 'hindi' ? 'hi-IN' : 'en-IN' }
  const auto = toggled(t, 'auto[- ]?approve|auto[- ]?approval')
  if (auto !== null) return { do: 'auto', value: auto }
  const free = toggled(t, 'free ?hand(?:s)?(?: mode)?|hands[- ]?free(?: mode)?')
  if (free !== null) return { do: 'free', value: free }
  const speak = toggled(
    t,
    'speech|voice repl(?:y|ies)|spoken (?:answers|replies)|speak(?:ing)?(?: responses| answers)?',
  )
  if (speak !== null) return { do: 'speak', value: speak }
  const priv = t.match(
    /^(?:(?:use|set|switch to|turn on) )?(?:the )?(?:privacy (?:mode )?(?:to )?)?(this computer only|local only|redact(?:ed)?(?: secrets)?|standard)(?: privacy)?(?: mode)?$/,
  )
  if (priv && (priv[1] !== 'standard' || /privacy/.test(t)))
    return {
      do: 'privacy',
      value: /only/.test(priv[1]) ? 'local_only' : /redact/.test(priv[1]) ? 'redacted' : 'cloud_first',
    }
  const view = t.match(/^(?:show|switch to|go to)(?: me)? (?:the )?(.+?)(?: (?:view|layout|tab|page))?$/)
  if (view && LAYOUT_WORDS[view[1]]) return { do: 'layout', value: LAYOUT_WORDS[view[1]] }
  const tab = t.match(/^(?:show|open|switch to|go to)(?: me)? (?:the )?(.+?)(?: (?:tab|page))?$/)
  if (tab && Object.hasOwn(TAB_WORDS, tab[1])) return { do: 'tab', value: TAB_WORDS[tab[1]] }
  return null
}

const COMPLETE =
  /^(what time is it|what('s| is) the (time|date)|system status|check my tasks|what are my tasks|what should i do now|latest news|undo( that)?)$/
/** True when these words are already a whole command that is safe to run before the phrase has ended. */
export function sayNow(low) {
  const cmd = deckCommand(low)
  return cmd ? !['decide', 'privacy'].includes(cmd.do) : COMPLETE.test(low)
}

/** Shown in the shortcuts window and, shortened, on the command center. */
export const SAY = [
  [
    'My voice',
    [
      'Say that again',
      'Speak slower',
      'Speak louder',
      'Mute yourself',
      'Listen in Hindi',
      'Go to sleep',
      'Jarvis, wake up',
    ],
  ],
  ['Your day', ['Check my tasks', 'What should I do now?', 'Remind me to call Sam in 10 minutes', 'Start my day']],
  [
    'Briefing',
    [
      'Brief me',
      'Add call Ravi to my list tomorrow at 5 pm',
      'Schedule Goa trip from 5 to 8 January',
      'Set an alarm for 6 am',
      'What do I have on Friday?',
      'Mark call Ravi as done',
      'Set my briefing at 8 am',
    ],
  ],
  [
    'Research',
    [
      'Deep research on solar power',
      'Go deeper',
      'Read it to me',
      'Open source 2',
      'Save it',
      'Make slides',
      'Show my reports',
    ],
  ],
  ['This page', ['What needs me?', 'Approve it', 'Take control', 'Emergency stop', 'Auto approve off', 'Free hand on']],
  [
    'My screen',
    [
      'Show my screen',
      'Move the cursor left',
      'Click on File',
      'Open Notepad and type hello',
      'Press enter',
      'Scroll down',
      'Switch window',
      'Explain this screen',
      'Take a screenshot',
      'Stop',
      'On my screen, turn on dark mode',
    ],
  ],
  [
    'My PC',
    [
      'Open my project and start the backend',
      'Set the volume to 40',
      'Brightness 70 percent',
      'Turn on Bluetooth',
      'Switch to Chrome window',
      'Run git status',
      'Stop the server',
      'Check my system performance',
      'Prepare my development environment',
      'Create a Python file that renames photos by date',
      'Volume up',
      'Pause the music',
      'Next song',
      'Play lo-fi music',
      'Lock my computer',
      'Shut down my computer',
    ],
  ],
  [
    'Files',
    [
      'Search my PC for Python files',
      'Open the latest downloaded PDF',
      'Create a new project folder',
      'Organize my desktop',
      'Find the largest files in Downloads',
      'Find duplicate photos',
      'Organize my downloads',
      'Undo that',
    ],
  ],
  ['Ask', ['Weather', 'Latest news', 'System status', 'Search the web for solar panels']],
  ['Brains', ['Ask Claude to explain this', 'Ask ChatGPT for ideas', 'Double check: is this right?']],
  [
    'Eyes',
    [
      'Open your eyes',
      'What is this?',
      'What is wrong with this?',
      'How do I fix this?',
      'Look this up',
      'Read my expression',
    ],
  ],
  [
    'Watch',
    [
      'Start watching',
      'What did you see while I was away?',
      'Stop watching',
      'What is that sound?',
      'Satellite view of Jaipur',
      'Take a photo',
      'Zoom in',
    ],
  ],
  ['Privacy', ['Privacy this computer only', 'Privacy redact secrets', 'Privacy standard']],
]
export const TYPE = [
  ['/help', 'every typed shortcut'],
  ['/weather Delhi', 'also /tasks, /timer, /find, /largest, /duplicates, /slides'],
  ['gemini: explain this', 'one request to one model; also claude:, chatgpt:, gateway:, local:'],
]
export const KEYS = [
  ['Alt + J', 'Talk to JARVIS'],
  ['Ctrl + Alt + Shift + J', 'Emergency stop'],
  ['Ctrl + /  or  ?', 'Show or hide this list'],
  ['Enter', 'Send your message'],
  ['Esc', 'Close windows and leave full screen'],
]

export const PRIVACY = [
  ['cloud_first', 'Standard', 'Messages go to your cloud model as written; a model on this computer is the backup.'],
  [
    'redacted',
    'Redact secrets',
    'Passwords, keys, tokens and card numbers are removed before a message goes to a cloud model. It knows common formats, not every one.',
  ],
  [
    'local_only',
    'This computer only',
    'Only models on this computer answer (Ollama). Nothing is sent to a cloud model.',
  ],
]

/** One plain sentence for what an approval will do, and whether it shows everything there is to see. */
export function approvalText(a) {
  const args = Object.entries(a?.arguments || {}).filter(([, v]) => v !== '' && v != null)
  const full = args
    .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join(' · ')
  const title = String(a?.tool || 'action').replace(/[_.]/g, ' ')
  return { title: title[0].toUpperCase() + title.slice(1), detail: full.slice(0, 160), complete: full.length <= 160 }
}

/** A score from what is measured now, with every reason it is not 100. */
export function healthScore(hud, online = true) {
  if (!hud) return { score: null, why: [] }
  const why = []
  const h = hud.host
  const take = (n, text) => why.push([n, text])
  if (h.cpu >= 85) take(15, `processor ${Math.round(h.cpu)}% busy`)
  if (h.mem.percent >= 85) take(h.mem.percent >= 95 ? 25 : 15, `memory ${Math.round(h.mem.percent)}% full`)
  if (h.disk.percent >= 90) take(15, `disk ${Math.round(h.disk.percent)}% full`)
  if (h.battery && !h.battery.plugged && h.battery.percent <= 20) take(10, `battery at ${h.battery.percent}%`)
  if (!online) take(15, 'no internet connection')
  if (!hud.engines.cloud.ok && !hud.engines.local.ok) take(15, 'no AI model connected')
  const stalled = (hud.workers || []).filter((w) => w.state === 'stalled').length
  if (stalled) take(10 * stalled, `${stalled} service${stalled === 1 ? '' : 's'} stalled`)
  if (hud.halt?.on) take(30, 'emergency stop is on')
  return {
    score: Math.max(
      0,
      why.reduce((s, [n]) => s - n, 100),
    ),
    why: why.map(([, t]) => t),
  }
}

/** Open tasks, the ones due first at the top. `pct`: how much of the time until it is due has passed. */
export function activeTasks(tasks, now = new Date()) {
  return (tasks || [])
    .filter((t) => t.status === 'open')
    .map((t) => {
      const due = t.due ? new Date(t.due) : null
      if (!due || Number.isNaN(due.getTime()))
        return { ...t, at: Infinity, pct: null, when: 'No due date', late: false }
      const made = new Date(t.created_at || now)
      const span = due - made
      const late = due < now
      const pct = late ? 100 : span > 0 ? Math.max(0, Math.min(100, Math.round(((now - made) / span) * 100))) : 0
      const today = due.toDateString() === now.toDateString()
      const time = due.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      const day = due.toLocaleDateString([], { day: 'numeric', month: 'short' })
      return { ...t, at: +due, pct, late, when: `${late ? 'Overdue · ' : 'Due '}${today ? `today ${time}` : day}` }
    })
    .sort((a, b) => a.at - b.at)
}

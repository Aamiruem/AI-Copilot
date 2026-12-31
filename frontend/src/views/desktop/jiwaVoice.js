// Everything on the Jiwa page by voice: the spoken form of each of its buttons, in English and Hinglish. Pure, so every
// phrase is tested. What is not here is work for the PC or a question for the AI.
const TAB_WORDS = {
  home: ['home', 'go home', 'jiwa home'],
  voice: ['voice', 'voice tab'],
  models: ['connections', 'connection'],
  tasks: ['tasks', 'workflows', 'my workflows', 'routines'],
  history: ['activity', 'history', 'my activity'],
  apps: ['apps', 'all apps', 'my apps', 'app list', 'quick controls'],
  settings: ['jiwa page settings', 'page settings', 'settings tab', 'settings page'],
}
const TABS = Object.fromEntries(Object.entries(TAB_WORDS).flatMap(([id, words]) => words.map((w) => [w, id])))

const OWN = [
  [
    /^(?:switch to |turn on |use )?(?:the )?(light|dark|auto(?:matic)?) (?:mode|theme)(?: on| karo)?$/,
    (m) => ({
      do: 'theme',
      value: m[1].startsWith('auto') ? 'system' : m[1],
    }),
  ],
  [
    /^(?:show|open|turn on) (?:the )?floating bar$|^floating bar (?:on|dikhao|kholo)$/,
    () => ({ do: 'bar', value: true }),
  ],
  [
    /^(?:hide|close|turn off) (?:the )?floating bar$|^floating bar (?:off|hatao|band karo)$/,
    () => ({
      do: 'bar',
      value: false,
    }),
  ],
  [/^(?:show|open) (?:the )?jiwa(?: window| app)?$|^jiwa (?:kholo|dikhao)$/, () => ({ do: 'act', value: 'open' })],
  [/^(?:close|quit|exit) (?:the )?jiwa(?: window| app)?$|^jiwa band karo$/, () => ({ do: 'act', value: 'close' })],
  [/^(?:open |show )?jiwa(?:'s)?(?: own)? settings$/, () => ({ do: 'act', value: 'settings' })],
  [/^use (?:the )?(?:pc|computer)(?:'s)? (?:mic|microphone)$/, () => ({ do: 'act', value: 'listen' })],
  [/^(?:enable|turn on) hey jiwa$|^hey jiwa on$/, () => ({ do: 'listen', value: 'wake' })],
  [/^(?:clear|delete) (?:the |my )?(?:activity|history|list)$/, () => ({ do: 'clear' })],
  // "final": more words may follow, so it waits for the end of the sentence
  [
    /^(?:run|start) (?:the |my )?(.+?) (?:workflow|routine)$|^(?:run|start) (?:the |my )?(?:workflow|routine) (.+)$|^(.+?) workflow (?:chalao|chalu karo)$/,
    (m) => ({
      do: 'flow',
      value: m[1] || m[2] || m[3],
      final: true,
    }),
  ],
]
function own(t) {
  for (const [rx, make] of OWN) {
    const m = rx.exec(t)
    if (m) return make(m)
  }
  return null
}

/** What pageCommand() knows on this page. */
export const JIWA_ENV = { pages: { approvals: 'approvals' }, tabs: TABS, own }

/** The saved workflow a spoken name means: the same name, else the only one that contains it. */
export function findFlow(flows, said) {
  const plain = (s) =>
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
      .trim()
  const want = plain(said)
  if (!want) return null
  const near = flows.filter((f) => plain(f.name).includes(want))
  return flows.find((f) => plain(f.name) === want) || (near.length === 1 ? near[0] : null)
}

/** The Voice tab's list, and what "help" shows. */
export const SPOKEN = [
  ['This page', ['Show activity', 'Open connections', 'Show my apps', 'Go home', 'Dark mode', 'Floating bar on']],
  ['Your PC', ['Volume 40', 'Open Chrome', 'Search AI news on YouTube', 'Take a screenshot', 'Lock the PC']],
  ['The window in front', ['Maximize', 'Switch window', 'Scroll down', 'Copy', 'Paste', 'Undo', 'Save this file']],
  ['Hinglish', ['Notepad kholo aur hello likho', 'Volume badhao', 'Agla gaana', 'Aaj ki date kya hai']],
  ['Jiwa itself', ['Stop', 'Louder', 'Voice off', 'Mic off', 'Run the morning workflow', 'Clear activity']],
]

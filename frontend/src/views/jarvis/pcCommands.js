// The words that control this PC from the PC Intelligence page or by voice from any JARVIS tab. No AI: a sentence is
// read in the page and carried out at once. The server (backend app/jarvis/pc*.py) enforces every rule.
import { quickPlan } from '../../lib/hands'

const rx = (s) => new RegExp(`^(?:${s})$`, 'i')
const PLACE = '(downloads?|documents?|desktop|pictures?|photos|videos?|music)(?: folder)?'
const placeOf = (w) => {
  const k = (w || '').toLowerCase()
  if (!k) return ''
  if (/^photo|^picture/.test(k)) return 'pictures'
  return { download: 'downloads', document: 'documents', video: 'videos' }[k] || k
}
// what people call a kind of file -> what the search is given
const KINDS = [
  [/^pdfs?$/, { kind: 'pdf' }],
  [/^(?:images?|photos?|pictures?|screenshots?)$/, { kind: 'image' }],
  [/^(?:videos?|movies?)$/, { kind: 'video' }],
  [/^(?:songs?|audio|music)$/, { kind: 'audio' }],
  [/^(?:excel|spreadsheets?)$/, { kind: 'spreadsheet' }],
  [/^(?:power ?points?|presentations?|slides)$/, { kind: 'presentation' }],
  [/^(?:word|documents?)$/, { kind: 'document' }],
  [/^(?:zip|zips|archives?)$/, { kind: 'archive' }],
  [/^(?:installers?|setups?)$/, { kind: 'installer' }],
  [/^folders?$/, { kind: 'folder' }],
  [/^python$/, { ext: 'py' }],
  [/^javascript$/, { ext: 'js' }],
  [/^java$/, { ext: 'java' }],
  [/^(?:text|txt)$/, { ext: 'txt' }],
  [/^html$/, { ext: 'html' }],
  [/^csv$/, { ext: 'csv' }],
  [/^code$/, { kind: 'code' }],
]
/** "invoice pdf files" -> { q: 'invoice', kind: 'pdf', known: true } */
export function fileWords(text) {
  let known = false
  let spec = {}
  const rest = []
  for (const w of text.trim().split(/\s+/).filter(Boolean)) {
    const low = w.toLowerCase()
    const hit = KINDS.find(([r]) => r.test(low))
    if (hit && !spec.kind && !spec.ext) {
      spec = hit[1]
      if (/^screenshot/.test(low)) rest.push('screenshot')
      known = true
    } else if (/^(files?|named|called|downloaded|downloads?)$/.test(low)) known = true
    else if (!/^(the|my|a|an|all|any|every|with|for|of|that|which|is|are)$/.test(low)) rest.push(w)
  }
  return { q: rest.join(' '), ...spec, known }
}

const ON = /^(on|enable|start|chalu|chalao)$/i
const VIEWS = {
  control: 'control',
  controls: 'control',
  'control center': 'control',
  files: 'files',
  'my files': 'files',
  terminal: 'terminal',
  health: 'health',
  permissions: 'rules',
  'recent commands': 'rules',
  activity: 'rules',
}
const num = (w) =>
  ({ first: 1, one: 1, second: 2, two: 2, third: 3, three: 3, fourth: 4, four: 4, fifth: 5, five: 5 })[
    w.toLowerCase()
  ] || Number(w)
const NTH = '(?:(?:the )?(?:number |file |result )?(\\d{1,2})|the (first|second|third|fourth|fifth)(?: one| file)?)'

const RULES = [
  // sound and screen
  [
    `(?:(?:set|change|put|turn|make) )?(?:the |my )?(?:pc |screen |system |laptop )?(volume|sound|brightness)(?: level)?(?: up| down)?(?: to| at)? (\\d{1,3}) ?(?:%|per ?cent)?`,
    (m) => ({ do: 'level', what: /^b/i.test(m[1]) ? 'brightness' : 'volume', value: Math.min(100, Number(m[2])) }),
  ],
  [
    '(?:(?:set|put|turn) )?(?:the )?(?:(full|max(?:imum)?|half|min(?:imum)?) (volume|brightness)|(volume|brightness) (?:to |at )?(full|max(?:imum)?|half|min(?:imum)?))',
    (m) => {
      const how = (m[1] || m[4]).toLowerCase()
      const what = (m[2] || m[3]).toLowerCase()
      return { do: 'level', what, value: how === 'half' ? 50 : /^min/.test(how) ? (what === 'volume' ? 0 : 10) : 100 }
    },
  ],
  [
    '(increase|raise|turn up|decrease|reduce|lower|turn down|dim) (?:the |my )?(?:screen )?(volume|sound|brightness)(?: by (\\d{1,2}) ?(?:%|per ?cent)?)?',
    (m) => {
      if (!/^b/i.test(m[2]) && !m[3]) return null // plain "volume up" is a key press, done elsewhere
      const by = Number(m[3]) || 20
      const up = /^(increase|raise|turn up)$/i.test(m[1])
      return { do: 'level', what: /^b/i.test(m[2]) ? 'brightness' : 'volume', by: up ? by : -by }
    },
  ],
  [
    '(?:brightness (up|down)|(?:make )?(?:the |my )?screen (?:is )?(?:too )?(brighter|darker|dimmer|bright|dark)|brightness (?:thod[ai] )?(kam|badhao|badha do|zyada)(?: karo| kar do)?)',
    (m) => {
      const w = (m[1] || m[2] || m[3]).toLowerCase()
      const tooBright = /too bright|is bright/i.test(m[0])
      const up = !tooBright && (/^(up|brighter|badha|zyada)/.test(w) || /too dark/i.test(m[0]))
      return { do: 'level', what: 'brightness', by: up ? 20 : -20 }
    },
  ],
  [
    '(?:(?:turn|switch) (on|off) (?:the |my )?(wi-?fi|bluetooth)|(?:turn|switch) (?:the |my )?(wi-?fi|bluetooth) (on|off)|(enable|disable) (?:the |my )?(wi-?fi|bluetooth)|(wi-?fi|bluetooth) (on|off|band|chalu)(?: karo| kar do)?)',
    (m) => ({
      do: 'radio',
      what: /^w/i.test(m[2] || m[3] || m[6] || m[7]) ? 'wifi' : 'bluetooth',
      on: ON.test(m[1] || m[4] || m[5] || m[8]),
    }),
  ],
  // windows, projects, servers, terminal
  [
    '(?:switch|go|change) to (?:the |my )?(.+?) (?:window|app)|bring (?:up )?(?:the |my )?(.+?) to (?:the )?front',
    (m) => ({ do: 'focus', name: m[1] || m[2] }),
  ],
  [
    '(?:open|load)(?: up)? (?:my |the )?(?:(.+?) )?project(?: (?:in|with) (?:vs ?code|visual studio code))?',
    (m) => ({ do: 'project', name: m[1] || '' }),
  ],
  [
    '(?:create|make|start|set up)(?: me)? (?:a |an )?(?:new )?(python|website|web|html)(?: app| site)? project(?: (?:called|named) (.+))?',
    (m) => ({ do: 'newproject', kind: /^p/i.test(m[1]) ? 'python' : 'web', name: m[2] || '' }),
  ],
  [
    '(?:start|run|launch)(?: up)? (?:my |the )?(?:(development|dev|local|back ?end|front ?end) ?(?:server|app)?|server)(?: (?:of|for|in) (?:my |the )?(.+?)(?: project)?)?',
    (m) => ({
      do: 'server',
      kind: /^b/i.test(m[1] || '') ? 'backend' : /^f/i.test(m[1] || '') ? 'frontend' : 'any',
      project: m[2] || '',
    }),
  ],
  [
    '(?:stop|close|end|kill) (?:my |the |all )?(?:(?:development|dev|local|back ?end|front ?end|running) )?(?:servers?|commands?)',
    () => ({ do: 'stopserver' }),
  ],
  [
    '(?:run|execute)(?: the)?(?: command)? ((?:git|npm|pip|python|pytest|ipconfig|ping|systeminfo|tasklist|netstat|hostname|whoami|node|driverquery)\\b.*)',
    (m) => ({ do: 'term', command: m[1] }),
  ],
  // files
  [
    `(?:create|make|add)(?: me)? (?:a |an )?(?:new )?(project )?folder(?:(?: (?:called|named|with (?:the )?name))? (?!in |on |inside )(.+?))?(?: (?:in|on|inside) (?:my |the )?${PLACE})?`,
    (m) => ({
      do: 'folder',
      name: m[2] || (m[1] ? 'New project' : 'New folder'),
      folder: placeOf(m[3]) || 'documents',
    }),
  ],
  [
    `open (?:the |my )?(?:latest|newest|last|most recent) (.+?)(?: (?:in|from) (?:my |the )?${PLACE})?`,
    (m) => {
      const f = fileWords(m[1])
      const folder = placeOf(m[2]) || (/download/i.test(m[1]) ? 'downloads' : '')
      return f.known ? { do: 'openlatest', q: f.q, kind: f.kind, ext: f.ext, folder } : null
    },
  ],
  [
    `(?:search|look|scan)(?: (?:on|in|through))? (?:my |the )?(?:whole )?(?:pc|computer|laptop|files)(?: for)? (.+)`,
    (m) => ({ do: 'find', ...spec(m[1]) }),
  ],
  [
    `(?:find|look for|show|list)(?: me)? (.+?)(?: (?:in|on|from) (?:my |the )?(?:${PLACE}|(pc|computer|laptop)))?`,
    (m) => {
      if (/\b(largest|biggest|duplicates?|identical|same)\b/i.test(m[1])) return null
      const f = fileWords(m[1].replace(/\b(?:latest|newest|last|most recent|recent)\b/gi, ' '))
      if (!f.known && !m[3]) return null
      if (!f.q && !f.kind && !f.ext && !m[2] && !/download/i.test(m[1])) return null
      return { do: 'find', ...spec(m[1]), folder: placeOf(m[2]) || (/download/i.test(m[1]) ? 'downloads' : '') }
    },
  ],
  // questions about the PC
  [
    '(?:check|test|analy[sz]e|show)(?: me)? (?:my |the )?(?:system|pc|computer|laptop)(?:.s)? (?:performance|health|speed)|how is my (?:pc|computer|laptop)(?: doing)?|(?:pc|system) health(?: check)?',
    () => ({ do: 'check' }),
  ],
  [
    '(?:what|which|show)(?: me)?(?: my| the)? (?:connected )?devices(?: are)?(?: connected)?(?: to (?:my |this )?(?:pc|computer|laptop))?',
    () => ({ do: 'devices' }),
  ],
  [
    '(?:explain|read|fix|what is) (?:the |this )?(?:error|problem) on (?:my|the) screen',
    (m) => ({ do: 'screen', question: m[0] }),
  ],
  [
    '(?:show|open)(?: me)? (?:the |my )?(?:pc )?(permissions|control center)',
    (m) => ({ do: 'view', value: VIEWS[m[1].toLowerCase()] }),
  ],
  ['show(?: me)? (?:the |my )?(terminal|recent commands)', (m) => ({ do: 'view', value: VIEWS[m[1].toLowerCase()] })],
].map(([s, fn]) => [rx(s), fn])

function spec(text) {
  const { q, kind, ext } = fileWords(text.replace(/\b(?:latest|newest|last|most recent|recent)\b/gi, ' '))
  return { q, kind: kind || '', ext: ext || '' }
}

// only while the PC Intelligence page is open: short words that mean something else elsewhere
const HERE = [
  [
    '(?:show|open|go to)(?: me)? (?:the |my )?(controls?|files|health|activity)',
    (m) => ({ do: 'view', value: VIEWS[m[1].toLowerCase()] || 'control' }),
  ],
  [`(?:open|show) ${NTH}`, (m) => ({ do: 'openfile', n: num(m[1] || m[2]) })],
  [`rename ${NTH} (?:to|as) (.+)`, (m) => ({ do: 'rename', n: num(m[1] || m[2]), name: m[3] })],
  [
    `(move|copy) ${NTH} (?:to|into) (?:my |the )?${PLACE}`,
    (m) => ({ do: m[1].toLowerCase(), n: num(m[2] || m[3]), to: placeOf(m[4]) }),
  ],
  ['(?:switch|go) to (?:the |my )?(.+)', (m) => ({ do: 'focus', name: m[1] })],
  [
    '(?:explain|read|what (?:does|is)) (?:the |this |that )?(?:terminal |command )?(?:output|error|result)(?: mean)?',
    () => ({ do: 'explain' }),
  ],
  ['undo(?: that| it| the last (?:file )?change)?', () => ({ do: 'undo' })],
].map(([s, fn]) => [rx(s), fn])

const clean = (said) =>
  said
    .trim()
    .replace(/^(?:(?:hey|ok|okay) )?jarvis[\s,:]+/i, '')
    .replace(/^please /i, '')
    .replace(/[?.!]+$/, '')
    .replace(/ please$/i, '')
    .trim()

/** The one command these words stand for, or null. `at`: the PC Intelligence page is open. */
export function pcCommand(said, { at = false } = {}) {
  const t = clean(said)
  for (const [r, fn] of at ? [...HERE, ...RULES] : RULES) {
    const m = t.match(r)
    const cmd = m && fn(m)
    if (cmd) return cmd
  }
  return null
}

const JOIN = /\s*[,;]\s*(?:and )?(?:then )?|\s+(?:and then|then|and|aur phir|phir|aur)\s+/i
/**
 * Every step of a sentence, in order: "open VS Code, load my project and start the backend". Null when no part is about
 * this PC, or when a part is not understood: then the whole sentence goes to JARVIS's brain, never half of it.
 */
export function pcPlan(said, opts) {
  const parts = clean(said)
    .split(JOIN)
    .filter((p) => p.trim())
  if (parts.length > 1 && parts.length <= 8) {
    const steps = parts.map((p) => {
      const own = pcCommand(p, opts)
      if (own) return [own]
      const plan = quickPlan(p)
      return plan && !plan.rest ? plan.steps.map((step) => ({ do: 'hands', step })) : null
    })
    if (steps.every(Boolean)) {
      const all = steps.flat()
      const mine = all.some((s) => s.do !== 'hands')
      // the project opens in VS Code by itself, so opening VS Code first would only show the wrong window
      const project = all.some((s) => s.do === 'project')
      const out = all.filter(
        (s) => !(project && s.step?.kind === 'open' && /^(vs ?code|visual studio code)$/i.test(s.step.name)),
      )
      if (mine) return out
    }
  }
  const one = pcCommand(said, opts)
  return one ? [one] : null
}

const NAME = { wifi: 'Wi-Fi', bluetooth: 'Bluetooth', volume: 'volume', brightness: 'brightness' }
const cap = (s) => s[0].toUpperCase() + s.slice(1)
const thing = (c) => [c.q && `“${c.q}”`, c.kind || c.ext, c.folder && `in ${cap(c.folder)}`].filter(Boolean).join(' ')
/** What a step is called in the list of steps. */
export function pcLabel(c) {
  switch (c.do) {
    case 'level':
      return c.by ? `${cap(NAME[c.what])} ${c.by > 0 ? 'up' : 'down'}` : `Set the ${NAME[c.what]} to ${c.value}%`
    case 'radio':
      return `Turn ${NAME[c.what]} ${c.on ? 'on' : 'off'}`
    case 'focus':
      return c.name ? `Switch to ${c.name}` : 'Switch window'
    case 'project':
      return `Open ${c.name ? `the project ${c.name}` : 'my project'} in VS Code`
    case 'newproject':
      return `Create a ${c.kind === 'web' ? 'website' : 'Python'} project${c.name ? ` called ${c.name}` : ''}`
    case 'server':
      return c.kind === 'any' ? 'Start the development server' : `Start the ${c.kind}`
    case 'stopserver':
      return 'Stop what I started'
    case 'term':
      return `Run ${c.command}`
    case 'folder':
      return `Create the folder “${c.name}” in ${cap(c.folder)}`
    case 'openlatest':
      return `Open the newest ${thing(c) || 'file'}`
    case 'find':
      return `Find ${thing(c) || 'files'}`
    case 'openfile':
      return `Open file ${c.n}`
    case 'rename':
      return `Rename to “${c.name}”`
    case 'move':
    case 'copy':
      return `${cap(c.do)} to ${cap(c.to)}`
    case 'undo':
      return 'Undo the last file change'
    case 'check':
      return "Check this PC's health"
    case 'devices':
      return 'List the connected devices'
    case 'screen':
      return 'Look at the screen'
    case 'explain':
      return 'Explain the output'
    case 'view':
      return 'Open the page'
    default:
      return ''
  }
}

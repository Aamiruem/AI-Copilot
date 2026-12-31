// Bigger spoken orders JARVIS does in one go: getting the development tools ready, writing a new file, and answering a
// question about what is on the screen. Each one reports what it checked, never more.
import { api } from '../../lib/api'
import { pcViaBridge, saveOnPc } from '../../lib/computer'
import { handsReady, handsStep, screenShot } from '../../lib/hands'
import { bridgeGet } from '../../lib/pcSource'

export const asksDev = (low) =>
  /^(?:please )?(?:open|start|prepare|set ?up|launch|get)(?: me)? (?:everything (?:i need )?for (?:development|coding|programming)|(?:my |the )?(?:development|dev|coding|programming) (?:environment|workspace|setup|tools)(?: ready)?|(?:vs ?code|visual studio code) and (?:start|open) my project)$/.test(
    low,
  )

const TOOLS = [
  ['python', 'Python'],
  ['node', 'Node.js'],
  ['git', 'Git'],
]
const pcRead = (name) => (pcViaBridge() ? bridgeGet(`/bridge/pc/${name}`) : api(`/api/jarvis/pc/${name}`))

/** Open VS Code while the tools and the load of the PC are checked: { text, items }. */
export async function prepareDev() {
  await handsReady()
  const [code, tools, load] = await Promise.allSettled([
    handsStep({ kind: 'open', name: 'visual studio code' }),
    pcRead('tools'),
    pcRead('overview'),
  ])
  const items = [
    { name: 'VS Code', meta: code.status === 'fulfilled' ? 'open, in front' : code.reason.message },
    ...(tools.status === 'fulfilled'
      ? TOOLS.map(([id, name]) => {
          const t = tools.value.tools[id]
          return { name, meta: t?.installed ? t.version || 'installed' : 'not found' }
        })
      : [{ name: 'Tools', meta: `not checked: ${tools.reason.message}` }]),
  ]
  const live = load.status === 'fulfilled' ? load.value.live : null
  items.push({
    name: 'Computer',
    meta: live
      ? `processor ${Math.round(live.cpu.percent)}% busy, memory ${live.mem.percent}% full`
      : `not checked: ${load.reason?.message}`,
  })
  const missing = items.filter((x) => x.meta === 'not found').map((x) => x.name)
  const text = [
    code.status === 'fulfilled'
      ? 'Your development tools are ready: VS Code is open with your last project.'
      : `VS Code did not open: ${code.reason.message}`,
    missing.length ? `I did not find ${missing.join(' or ')} on this PC.` : '',
    live?.mem.percent >= 90 ? `Memory is ${live.mem.percent}% full, so things may be slow.` : '',
  ]
  return { text: text.filter(Boolean).join(' '), items }
}

const EXT = {
  python: 'py',
  javascript: 'js',
  typescript: 'ts',
  html: 'html',
  css: 'css',
  sql: 'sql',
  java: 'java',
  'c++': 'cpp',
  'c#': 'cs',
  go: 'go',
  rust: 'rs',
  text: 'txt',
  markdown: 'md',
  csv: 'csv',
  json: 'json',
}
const FILE_RX = new RegExp(
  `^(?:please )?(?:create|make|write|generate)(?: me)? (?:an? |the )?(?:new )?(${Object.keys(EXT)
    .map((k) => k.replace(/\+/g, '\\+'))
    .join(
      '|',
    )}) (?:file|script|program|page|code)\\b[\\s,:]*(?:(?:called|named) ([\\w-]{1,50})(?:\\.\\w{1,5})?[\\s,]*)?(.*)$`,
  'i',
)

/** "create a python file that adds two numbers" -> { lang, name, what }, or null. `what` may be empty. */
export function fileOrder(sentence) {
  const m = sentence
    .trim()
    .replace(/^(?:hey |ok |okay )?jarvis[\s,:]+/i, '')
    .replace(/[.!?]+$/, '')
    .match(FILE_RX)
  if (!m) return null
  const what = m[3]
    .replace(/^(?:and )?(?:write|add|put) (?:the |some )?code(?: (?:in|into) it)?\s*/i, '')
    .replace(/^(?:that|which|to|for|with|about|and)\s+/i, '')
    .trim()
  const lang = m[1].toLowerCase()
  const words = what.toLowerCase().match(/[a-z0-9]+/g) || []
  const plain = words.filter((w) => !/^(a|an|the|to|and|of|for|in|my|me|it|can|will)$/.test(w)).slice(0, 4)
  return { lang, what, name: `${m[2] || plain.join('_') || 'new_file'}.${EXT[lang]}` }
}

/** Ask the AI for the file, save it on the PC and show it in an editor. The code is not run. */
export async function writeFile({ lang, what, name }, privacy) {
  await handsReady()
  const engine = privacy === 'local_only' ? 'local' : 'cloud'
  const r = await api('/api/jarvis/ask', {
    method: 'POST',
    timeout: 120000,
    json: {
      text:
        `${engine}: Write one complete ${lang} file. What it must do: ${what}. ` +
        'Reply with the whole content in exactly one fenced code block and nothing else.',
    },
  })
  const code = String(r.reply || '').match(/```[^\n]*\n([\s\S]*?)```/)?.[1]
  if (!code?.trim()) throw new Error(String(r.reply || '').slice(0, 300) || 'The AI model sent no code.')
  const f = await saveOnPc(name, code)
  return (
    `I wrote ${f.name} and saved it in Documents, JARVIS.` +
    `${f.editor ? ` It is open in ${f.editor}.` : ''} I have not run it, so check it first.`
  )
}

/** One picture of the screen with the arrow goes to the vision model, only when asked. */
export async function explainScreen(question) {
  await handsReady()
  const shot = await screenShot()
  return api('/api/jarvis/vision/describe', {
    method: 'POST',
    timeout: 60000,
    json: {
      image: shot.image,
      question: `This is a picture of my computer screen. ${question}. Say what it shows and, if there is an error, how to fix it.`,
    },
  })
}

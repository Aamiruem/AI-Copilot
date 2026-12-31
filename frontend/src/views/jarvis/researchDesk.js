// Everything the Deep research page can do, as one list of commands. The buttons and the voice use the same list, so
// whatever can be pressed can be said.
import { useCallback, useRef, useState } from 'react'
import { api, apiStream } from '../../lib/api'
import { downloadPresentation } from '../../lib/jarvisCommands'

const rx = (s) => new RegExp(`^(?:${s})$`, 'i')
const IT = '(?:it|this|that|the (?:report|answer|research))'
const PAGE = [
  ['stop', `(?:stop|cancel)(?: (?:the )?(?:research|searching))?`],
  ['read', `read (?:${IT}|aloud)(?: aloud| to me)?`],
  ['copy', `copy ${IT}`],
  ['save', `save ${IT}(?: (?:to|in) (?:my )?(?:knowledge(?: base)?|notes))?`],
  [
    'slides',
    `(?:make|create|prepare)(?: me)? (?:a )?(?:slides|presentation|power ?point)(?: (?:of|from|about) ${IT})?`,
  ],
  ['download', `download ${IT}`],
  ['deeper', `(?:go|look|dig) deeper|(?:research|check) ${IT} (?:more )?(?:deeply|deeper|again)`],
  ['new', `(?:new|start a new) (?:research|question)|clear ${IT}`],
  ['list', `(?:show|open)(?: me)? (?:my |the )?(?:old |saved |last )?(?:reports|researches)`],
].map(([k, s]) => [k, rx(s)])

/** The command some words stand for, or null. at: is the Deep research page open. working: a research runs now. */
export function researchCommand(said, { at = false, working = false } = {}) {
  const q = said
    .trim()
    .replace(/[.!]+$/, '')
    .replace(/^please /i, '')
  // "deep research" is always meant for this page; plain "research" only while it is open
  const m =
    q.match(/^(?:do |start |run )?(?:a |some )?deep(?:ly)? research(?: on| about| into|:)? (.{3,})$/i) ||
    (at && q.match(/^(?:do (?:some )?)?(?:research|find out|look up|investigate)(?: on| about| into|:)? (.{3,})$/i))
  if (!at) return m ? { do: 'research', value: m[1] } : null
  let n = q.match(/^(?:open|show)(?: me)? (?:source|site|page|link) (?:number )?(\d{1,2})$/i)
  if (n) return { do: 'open', value: Number(n[1]) }
  n = q.match(/^(?:follow up|also|and)[:,]? (.{3,})$/i)
  if (n) return { do: 'follow', value: n[1] }
  for (const [what, r] of PAGE) if (r.test(q) && (what !== 'stop' || working)) return { do: what }
  return m ? { do: 'research', value: m[1] } : null
}

export const withoutCites = (t) => String(t || '').replace(/\s*\[\d+\]/g, '')

/** What the model has written so far, by its headings: only the parts a reader wants to see arrive. */
export function soFar(text) {
  const parts = { ANSWER: '', FINDINGS: '' }
  let now = 'ANSWER'
  for (const line of text.split('\n')) {
    const h = line.match(/^\s*#{1,4}\s*\**\s*([A-Z]*)\**:?\s*$/)
    if (h) now = h[1]
    else if (now in parts) parts[now] += `${line}\n`
  }
  return {
    answer: parts.ANSWER.replace(/\*\*/g, '').trim(),
    findings: parts.FINDINGS.split('\n')
      .map((l) =>
        l
          .replace(/^\s*[-*•]\s+/, '')
          .replace(/\*\*/g, '')
          .trim(),
      )
      .filter(Boolean),
  }
}

const GROUPS = [
  ['backed', 'Backed by two or more sites'],
  ['single', 'From one site only'],
  ['unsure', 'Not certain'],
]
export function asMarkdown(r) {
  const out = [`# ${r.question}`, r.answer]
  for (const [key, title] of GROUPS)
    if (r[key]?.length) out.push(`## ${title}`, r[key].map((x) => `- ${x.text}`).join('\n'))
  if (r.confidence) out.push(`Confidence: ${r.confidence}. ${r.why}`)
  out.push('## Sources', r.sources.map((s) => `[${s.n}] ${s.title}: ${s.url}`).join('\n'))
  return `${out.join('\n\n')}\n`
}

export function useResearchDesk({ open, speak, askConfirm }) {
  const [job, setJob] = useState(null) // the research that runs now
  const [report, setReport] = useState(null)
  const [reports, setReports] = useState(null)
  const [error, setError] = useState('')
  const [depth, setDepth] = useState('standard')
  const live = useRef({})
  live.current = { report, depth, speak, askConfirm, open }
  const abort = useRef(null)

  const loadReports = useCallback(async () => {
    const list = await api('/api/jarvis/research/reports')
    if (Array.isArray(list)) setReports(list)
  }, [])

  const stop = useCallback(() => {
    const was = Boolean(abort.current)
    abort.current?.abort()
    abort.current = null
    setJob(null)
    return was
  }, [])

  const start = useCallback(
    async (question, { follow = null, deep = '' } = {}) => {
      stop()
      const ctl = new AbortController()
      abort.current = ctl
      const mine = () => abort.current === ctl
      const change = (fn) => mine() && setJob((j) => j && { ...j, ...fn(j) })
      setError('')
      setReport(null)
      setJob({ question, phase: 'search', queries: [], sources: [], reads: {}, text: '' })
      const use = deep || live.current.depth
      try {
        const r = await apiStream(
          '/api/jarvis/research/stream',
          { question: question.slice(0, 500), depth: use, report_id: follow?.id || '' },
          {
            signal: ctl.signal,
            onEvent: (e) => {
              if (e.type === 'search') change(() => ({ queries: e.queries }))
              else if (e.type === 'sources') change(() => ({ sources: e.sources, phase: 'read' }))
              else if (e.type === 'read') change((j) => ({ reads: { ...j.reads, [e.n]: e } }))
              else if (e.type === 'write') change(() => ({ phase: 'write' }))
              else if (e.type === 'delta') change((j) => ({ text: j.text + e.text }))
              else if (e.type === 'reset') change(() => ({ text: '' }))
            },
          },
        )
        if (!mine()) return null
        abort.current = null
        setJob(null)
        setReport(r)
        void loadReports().catch(() => {})
        return r
      } catch (e) {
        if (!mine()) return null // stopped by the user, or a newer question took its place
        abort.current = null
        setJob(null)
        setError(e.message)
        throw e
      }
    },
    [stop, loadReports],
  )

  /** Runs one command and returns the words to say. Throws with a plain reason when it did not work. */
  const run = useCallback(
    async (cmd, { aloud = false } = {}) => {
      const v = cmd.value
      const r = live.current.report
      const need = () => {
        if (!r) throw new Error('There is no report yet. Ask me something first.')
        return r
      }
      /** The work goes on by itself: the voice stays free, and the result is read when it is there. */
      const go = (question, opts) => {
        live.current.open()
        const work = start(question, opts)
        if (!aloud) return work.then(() => '')
        work.then(
          (x) => x && live.current.speak(spokenReport(x)),
          (e) => live.current.speak(`The research did not work. ${e.message}`),
        )
        return `I am researching ${question}. I will read you the answer.`
      }
      switch (cmd.do) {
        case 'research':
          return go(v[0].toUpperCase() + v.slice(1))
        case 'follow':
          return go(v[0].toUpperCase() + v.slice(1), { follow: r })
        case 'deeper':
          return go(need().question, { deep: 'deep' })
        case 'stop':
          return stop() ? 'I stopped the research.' : 'No research is running.'
        case 'read':
          return spokenReport(need())
        case 'copy':
          await navigator.clipboard.writeText(asMarkdown(need()))
          return 'Copied.'
        case 'save':
          await api('/api/knowledge', {
            method: 'POST',
            json: { title: need().question.slice(0, 300), content: asMarkdown(r), source: 'jarvis-research' },
          })
          return 'Saved to your knowledge base.'
        case 'slides': {
          const { name } = await downloadPresentation(need().question.slice(0, 200))
          return `Your presentation is in your downloads: ${name}.`
        }
        case 'download': {
          const url = URL.createObjectURL(new Blob([asMarkdown(need())], { type: 'text/markdown' }))
          const name = `${
            r.question
              .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
              .replace(/^-|-$/g, '')
              .slice(0, 60) || 'research'
          }.md`
          Object.assign(document.createElement('a'), { href: url, download: name }).click()
          setTimeout(() => URL.revokeObjectURL(url), 5000)
          return 'The report is in your downloads.'
        }
        case 'open': {
          const s = need().sources.find((x) => x.n === v)
          if (!s) throw new Error(`This report has ${r.sources.length} sources.`)
          const tab = window.open(s.url, '_blank')
          if (!tab)
            throw new Error('The browser blocked the new tab. Allow pop-ups for this site, or click the source.')
          tab.opener = null
          return `Opening ${s.site}.`
        }
        case 'new':
          stop()
          setReport(null)
          setError('')
          return 'What do you want to find out?'
        case 'list':
          live.current.open()
          await loadReports()
          setTimeout(() => document.getElementById('jr-old')?.scrollIntoView?.({ behavior: 'smooth' }), 50)
          return 'Here are your reports.'
        case 'show':
          stop()
          setError('')
          setReport(await api(`/api/jarvis/research/reports/${v}`))
          return ''
        case 'delete':
          live.current.askConfirm(`Delete the report “${v.question}” for good`, async () => {
            await api(`/api/jarvis/research/reports/${v.id}`, { method: 'DELETE' })
            if (live.current.report?.id === v.id) setReport(null)
            await loadReports()
            return 'Report deleted.'
          })
          return 'Delete this report? Say yes or no.'
        default:
          throw new Error('I do not know that one.')
      }
    },
    [start, stop, loadReports],
  )

  return { job, report, reports, error, depth, setDepth, run, stop, loadReports }
}

/** What is said aloud: the answer and how sure it is. The page shows the rest. */
export function spokenReport(r) {
  const n = r.backed?.length || 0
  const sure = r.confidence
    ? ` My confidence is ${r.confidence}. ${n ? `${n} ${n === 1 ? 'point is' : 'points are'} backed by two or more sites.` : ''}`
    : ''
  return `${withoutCites(r.answer)}${sure}`.trim()
}

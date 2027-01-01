// The PC Intelligence desk: carries out the steps of pcCommands.js one after another, by voice or by button, and keeps
// what the page shows. A step that needs a yes pauses the list; after the yes it goes on from there.
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { computerStatus, onPc, size } from '../../lib/computer'
import { handsStep, stepLabel } from '../../lib/hands'
import { pcGet } from '../../lib/pcSource'
import { explainScreen } from './errands'
import { pcLabel } from './pcCommands'

const post = (path, json, timeout = 60000) => onPc(path, { method: 'POST', json, timeout })
const query = (o) =>
  new URLSearchParams(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null))).toString()
const label = (c) => (c.do === 'hands' ? stepLabel(c.step) : pcLabel(c))
const base = (p) => p.split(/[\\/]/).pop()

export function usePcDesk({ open, speak, askConfirm, pending }) {
  const [view, setView] = useState('control')
  const [flow, setFlow] = useState(null) // { title, steps: [{ label, state, note }], running }
  const [levels, setLevels] = useState(null)
  const [found, setFound] = useState(null) // { title, results, found, cut }
  const [files, setFiles] = useState(null) // { places, last }
  const [term, setTerm] = useState(null)
  const [run, setRun] = useState(null) // the command whose output is shown
  const [explained, setExplained] = useState('')
  const [rules, setRules] = useState(null)
  const [activity, setActivity] = useState(null)
  const live = useRef({})
  live.current = { open, speak, askConfirm, found, run }
  const turn = useRef(0) // a newer order ends the older list of steps

  const loadLevels = useCallback(() => onPc('/controls').then(setLevels), [])
  // the first reading wakes Windows' own helper (about 2 s), so the first spoken "volume up" is quick
  useEffect(() => {
    computerStatus()
      .then((s) => s?.enabled && loadLevels())
      .catch(() => {})
  }, [loadLevels])
  const loadFiles = useCallback(() => onPc('/file/last').then(setFiles), [])
  const loadTerm = useCallback(
    () =>
      onPc('/terminal').then((t) => {
        setTerm(t)
        setRun((r) => t.runs.find((x) => x.id === r?.id) || r || t.runs[0] || null)
        return t
      }),
    [],
  )
  const loadRules = useCallback(() => onPc('/permissions').then(setRules), [])
  const loadActivity = useCallback(() => onPc('/activity').then((a) => setActivity(a.items)), [])

  const search = useCallback(async (s) => {
    const r = await onPc(`/find?${query({ q: s.q, kind: s.kind, ext: s.ext, folder: s.folder })}`, { timeout: 20000 })
    const title = label({ do: 'find', ...s }).replace(/^Find /, '')
    const out = { ...r, asked: s, title: title === 'files' ? 'Newest files' : title[0].toUpperCase() + title.slice(1) }
    setFound(out)
    live.current.found = out
    return out
  }, [])

  const nth = (n) => {
    const row = live.current.found?.results[n - 1]
    if (!row) throw new Error(live.current.found ? `The list has no number ${n}.` : 'Search for a file first.')
    return row
  }
  const file = useCallback(
    async (json) => {
      const r = await post('/file', json)
      void loadFiles().catch(() => {})
      if (['rename', 'move', 'copy'].includes(json.act))
        setFound(
          (f) =>
            f && {
              ...f,
              results: f.results.filter((x) => json.act === 'copy' || x.path !== json.path || x.folder !== json.folder),
            },
        )
      return r.say
    },
    [loadFiles],
  )

  const explain = useCallback(async (r) => {
    if (!r?.output) throw new Error('There is no output to explain yet.')
    const a = await api('/api/jarvis/pc/explain-output', {
      method: 'POST',
      json: { command: r.command, output: r.output.slice(-11000) },
      timeout: 60000,
    })
    setExplained(a.reply)
    return a.reply
  }, [])

  /** One step: the words to say, or { ask } when it needs a yes first. */
  const one = useCallback(
    async (c, sure) => {
      switch (c.do) {
        case 'hands': {
          const r = await handsStep(c.step, sure)
          return r.done ? r.say : { ask: r.ask }
        }
        case 'level':
        case 'radio': {
          const value = c.do === 'radio' ? Number(c.on) : c.value || 0
          const r = await post('/controls', { what: c.what, value, by: c.by || 0, sure })
          if (!r.done) return { ask: r.ask }
          setLevels((l) => ({
            ...l,
            ...Object.fromEntries(Object.entries(r).filter(([k]) => !['done', 'say'].includes(k))),
          }))
          return r.say
        }
        case 'mute': {
          const r = await post('/controls', { what: 'mute', value: Number(c.on) })
          setLevels((l) => ({ ...l, volume: r.volume, muted: r.muted }))
          return r.say
        }
        case 'focus':
          return (await post('/focus', { name: c.name || '', window: c.window || 0 })).say
        case 'project':
          return (await post('/project/open', { project: c.name || '' })).say
        case 'newproject':
          return (await post('/project/new', { kind: c.kind, name: c.name })).say
        case 'server':
        case 'term': {
          const r = await post('/terminal', {
            command: c.command || '',
            project: c.project || '',
            sub: c.sub || '',
            server: c.do === 'server' && !c.command ? c.kind : '',
            sure,
          })
          if (!r.done) return { ask: r.ask }
          setExplained('')
          setRun(r.run)
          live.current.run = r.run
          setView('terminal')
          void loadTerm().catch(() => {})
          return r.run && !r.run.running && r.run.code ? { bad: r.say } : r.say
        }
        case 'stopserver': {
          const r = c.id ? await post(`/terminal/${c.id}/stop`) : await post('/terminal/stop')
          if (r.run) setRun(r.run)
          void loadTerm().catch(() => {})
          return r.say
        }
        case 'explain':
          setView('terminal')
          return explain(live.current.run)
        case 'folder':
          return file({ act: 'folder', folder: c.folder, name: c.name })
        case 'find': {
          const r = await search(c)
          setView('files')
          if (!r.results.length)
            return `I found nothing${c.q ? ` called ${c.q}` : ''}.${r.cut ? ' I could not look everywhere in time.' : ''}`
          const top = r.results[0]
          return `I found ${r.found}. The newest is ${top.name}, in ${top.folder}. Say open 1 to open it.`
        }
        case 'openlatest': {
          const top = (await search(c)).results.find((x) => !x.dir)
          if (!top) throw new Error('I found no file like that.')
          return file({ act: 'open', folder: top.folder, path: top.path })
        }
        case 'openfile':
        case 'showfile': {
          const f = c.file || nth(c.n)
          return file({ act: c.do === 'openfile' ? 'open' : 'show', folder: f.folder, path: f.path })
        }
        case 'rename':
        case 'move':
        case 'copy': {
          const f = c.file || nth(c.n)
          return file({ act: c.do, folder: f.folder, path: f.path, name: c.name || '', to: c.to || '' })
        }
        case 'undo': {
          const r = await post('/file/undo')
          void loadFiles().catch(() => {})
          return r.say
        }
        case 'check': {
          setView('health')
          const a = await pcGet('/api/jarvis/pc/analyze')
          const bad = a.findings.filter((x) => x.level === 'high' || x.level === 'medium')
          return bad.length
            ? `Your PC's health is ${a.score} out of 100. ${bad
                .slice(0, 2)
                .map((x) => `${x.title}. ${x.text}`)
                .join(' ')}`
            : `Your PC's health is ${a.score} out of 100. Nothing is overloaded.`
        }
        case 'devices': {
          const d = await onPc('/devices', { timeout: 45000 })
          const names = [
            ...new Set(d.items.filter((x) => !['Drive', 'Phone or storage'].includes(x.kind)).map((x) => x.name)),
          ]
          return `${names.length} devices are connected: ${names.slice(0, 6).join(', ')}${names.length > 6 ? ' and more' : ''}.`
        }
        case 'screen':
          return (await explainScreen(c.question)).text
        case 'view':
          setView(c.value)
          return 'Here it is.'
        default:
          throw new Error('I do not know that one.')
      }
    },
    [explain, file, loadFiles, loadTerm, search],
  )

  const go = useCallback(
    async (steps, from, sure, id) => {
      const mark = (i, patch) =>
        id === turn.current &&
        setFlow((f) => f && { ...f, steps: f.steps.map((s, k) => (k === i ? { ...s, ...patch } : s)) })
      const said = []
      for (let i = from; i < steps.length; i++) {
        mark(i, { state: 'now', note: '' })
        let r
        try {
          r = await one(steps[i], sure && i === from)
        } catch (e) {
          mark(i, { state: 'failed', note: e.message })
          if (id === turn.current) setFlow((f) => f && { ...f, running: false })
          void loadActivity().catch(() => {})
          throw new Error([...said, e.message].join(' '))
        }
        if (id !== turn.current) return 'Stopped.'
        if (r?.ask) {
          mark(i, { state: 'ask', note: r.ask })
          setFlow((f) => f && { ...f, running: false })
          live.current.askConfirm(r.ask, () => {
            setFlow((f) => f && { ...f, running: true })
            return go(steps, i, true, id)
          })
          return [...said, `${r.ask}. Say yes to go ahead.`].join(' ')
        }
        if (r?.bad) {
          mark(i, { state: 'failed', note: r.bad })
          setFlow((f) => f && { ...f, running: false })
          void loadActivity().catch(() => {})
          return [...said, r.bad].join(' ')
        }
        mark(i, { state: 'done', note: r })
        said.push(r)
      }
      if (id === turn.current) setFlow((f) => f && { ...f, running: false })
      void loadActivity().catch(() => {})
      return said.join(' ')
    },
    [loadActivity, one],
  )

  /** Do these steps. Returns the words to say; throws with a plain reason when one did not work. */
  const start = useCallback(
    async (steps, { title = '', aloud = false } = {}) => {
      const id = ++turn.current
      if (aloud) {
        const s = await computerStatus()
        if (!s?.enabled) throw new Error(s?.bridgeReason || s?.reason || 'I can only do that on your own PC.')
        if (steps.some((c) => ['find', 'view', 'check', 'term', 'server', 'explain'].includes(c.do)))
          live.current.open()
      }
      setFlow({
        title: title || label(steps[0]),
        at: Date.now(),
        running: true,
        steps: steps.map((c) => ({ label: label(c), state: 'next' })),
      })
      return go(steps, 0, false, id)
    },
    [go],
  )

  /** The Stop button: no further step, and a running command ends. A server the person started keeps running. */
  const halt = useCallback(() => {
    turn.current++
    setFlow(
      (f) =>
        f && {
          ...f,
          running: false,
          steps: f.steps.map((s) =>
            ['now', 'ask', 'next'].includes(s.state) ? { ...s, state: 'stopped', note: '' } : s,
          ),
        },
    )
    const r = live.current.run
    if (r?.running && !r.server)
      post(`/terminal/${r.id}/stop`).then(
        (x) => x.run && setRun(x.run),
        () => {},
      )
  }, [])

  // answered with no, or the question ran out: the rest is not done
  const before = useRef(null)
  useEffect(() => {
    if (before.current && !pending)
      setFlow((f) =>
        !f || f.running || !f.steps.some((s) => s.state === 'ask')
          ? f
          : {
              ...f,
              steps: f.steps.map((s) => (['ask', 'next'].includes(s.state) ? { ...s, state: 'stopped', note: '' } : s)),
            },
      )
    before.current = pending
  }, [pending])

  const permit = useCallback(async (rule, on) => {
    setRules(await post('/permissions', { rule, on }))
  }, [])
  const forget = useCallback(async (key) => {
    setRules(await post('/permissions/forget', { key }))
  }, [])
  const follow = useCallback(async (id) => {
    const r = await onPc(`/terminal/${id}`)
    setRun((cur) => (cur?.id === id ? r : cur))
    return r
  }, [])

  return {
    view,
    setView,
    flow,
    clearFlow: () => setFlow(null),
    levels,
    setLevels,
    found,
    files,
    term,
    run,
    showRun: (r) => (setExplained(''), setRun(r)),
    explained,
    rules,
    activity,
    start,
    halt,
    search,
    permit,
    forget,
    follow,
    loadLevels,
    loadFiles,
    loadTerm,
    loadRules,
    loadActivity,
  }
}

export const fileMeta = (f) =>
  [
    f.folder[0].toUpperCase() +
      f.folder.slice(1) +
      (f.path !== f.name ? ` / ${f.path.slice(0, -base(f.path).length - 1).replaceAll('\\', ' / ')}` : ''),
    f.dir ? 'folder' : size(f.size),
    new Date(f.modified).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }),
  ].join(' · ')

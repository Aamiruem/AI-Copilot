// ALTRON's pages for this PC: control and terminal, programs, files and the web. The steps run through the same desk as
// spoken orders, so the same permissions and questions apply.
import {
  BookOpenText,
  ExternalLink,
  FileSearch,
  Globe2,
  Loader2,
  MousePointerClick,
  Play,
  Search,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { closeProgram, launchOnPc, onPc } from '../../lib/computer'
import { pcGet } from '../../lib/pcSource'
import { toast } from '../../lib/toast'
import { Markdown } from '../../components/Markdown'
import '../jarvis/jarvis.css'
import '../jarvis/pcintel.css'
import { ControlView, FilesView, TerminalView } from '../jarvis/PcControl'
import { PcBanner } from './Brain'
import { Convert } from './Convert'
import { currentBrowserExe, programName } from './logic'

const Need = ({ reason }) => (
  <p className="al-need">{reason || 'I can do this only on your own Windows PC. Start the PC bridge on it.'}</p>
)
const doing = (desk) => (steps, title) => desk.start(steps, { title }).catch((e) => toast.err(e))

export function PcRoom({ desk, enabled, reason, send, fill }) {
  const act = doing(desk)
  if (!enabled)
    return (
      <div className="al-stack">
        <PcBanner />
        <Need reason={reason} />
      </div>
    )
  return (
    <div className="pi al-stack">
      <PcBanner />
      <div className="al-row">
        <button className="al-primary" onClick={() => fill('Pilot, ')}>
          <MousePointerClick size={16} /> Use my mouse and keyboard for a job
        </button>
        <button onClick={() => fill('Create a Python project called ')}>Create a Python project</button>
        <button onClick={() => fill('Create a website project called ')}>Create a website project</button>
        <button onClick={() => fill('Explain this error and how to fix it: ')}>Explain an error</button>
      </div>
      <ControlView desk={desk} act={act} send={send} />
      <h3>Projects and terminal</h3>
      <TerminalView desk={desk} act={act} />
    </div>
  )
}

export function FilesRoom({ desk, enabled, reason, send, attach, openKnowledge }) {
  return (
    <div className="pi al-stack">
      {enabled ? <FilesView desk={desk} act={doing(desk)} send={send} /> : <Need reason={reason} />}
      <Convert attach={attach} openKnowledge={openKnowledge} />
    </div>
  )
}

const size = (mb) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`)

/** Every installed program, what is running and what starts with Windows. */
export function AppsRoom({ desk, enabled, reason, confirm }) {
  const [q, setQ] = useState('')
  const [apps, setApps] = useState(null)
  const [wins, setWins] = useState([])
  const [procs, setProcs] = useState(null)
  const [start, setStart] = useState(null)
  const act = doing(desk)
  useEffect(() => {
    if (!enabled) return undefined
    let on = true
    const t = setTimeout(
      () =>
        onPc(`/apps?q=${encodeURIComponent(q)}`, { timeout: 40000 }).then(
          (r) => on && setApps(r),
          (e) => on && setApps({ apps: [], error: e.message }),
        ),
      q ? 250 : 0,
    )
    return () => ((on = false), clearTimeout(t))
  }, [q, enabled])
  const load = useCallback(
    () =>
      Promise.allSettled([
        onPc('/windows').then((r) => setWins(r.windows)),
        pcGet('/api/jarvis/pc/overview').then((r) => setProcs(r.processes.by_mem)),
      ]),
    [],
  )
  useEffect(() => {
    if (!enabled) return undefined
    void load()
    pcGet('/api/jarvis/pc/startup').then(setStart, (e) => setStart({ apps: [], error: e.message }))
    const t = setInterval(() => !document.hidden && void load(), 6000)
    return () => clearInterval(t)
  }, [enabled, load])
  if (!enabled) return <Need reason={reason} />
  const mine = currentBrowserExe()
  const close = (name) =>
    confirm(`Close ${programName(name)}. It can still ask you to save`, async () => {
      const r = await closeProgram(name)
      void load()
      return r.text
    })
  return (
    <div className="al-cols">
      <section className="al-card">
        <h3>Installed programs{apps?.count ? ` (${apps.count})` : ''}</h3>
        <label className="al-find">
          <Search size={16} aria-hidden="true" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Find a program"
            aria-label="Find a program"
          />
        </label>
        {!apps ? (
          <p className="al-sub">Reading your Start menu…</p>
        ) : apps.error || !apps.apps.length ? (
          <p className="al-sub">{apps.error || 'No program with that name.'}</p>
        ) : (
          <ul className="al-apps">
            {apps.apps.slice(0, 60).map((a) => (
              <li key={a.name}>
                <button
                  onClick={() => act([{ do: 'hands', step: { kind: 'open', name: a.name } }], `Open ${a.name}`)}
                  title={`Open ${a.name}`}
                >
                  {a.icon ? <img src={a.icon} alt="" /> : <Play size={20} />}
                  <span>{a.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <div className="al-stack">
        <section className="al-card">
          <h3>Open windows</h3>
          <ul className="al-list">
            {wins.map((w) => (
              <li key={w.id}>
                <span>{w.title}</span>
                <button disabled={w.front} onClick={() => act([{ do: 'focus', window: w.id }], `Show ${w.title}`)}>
                  {w.front ? 'In front' : 'Show'}
                </button>
              </li>
            ))}
          </ul>
        </section>
        <section className="al-card">
          <h3>Running programs</h3>
          {!procs && <p className="al-sub">Measuring…</p>}
          <ul className="al-list">
            {(procs || []).slice(0, 10).map((g) => (
              <li key={g.name}>
                <span>
                  {programName(g.name)} <small>{size(g.mem_mb)}</small>
                </span>
                {g.name.toLowerCase() === mine ? (
                  <small>this browser</small>
                ) : g.closable ? (
                  <button onClick={() => close(g.name)}>
                    <X size={14} /> Close
                  </button>
                ) : (
                  <small>part of Windows</small>
                )}
              </li>
            ))}
          </ul>
        </section>
        <section className="al-card">
          <h3>Starts with Windows</h3>
          {!start && <p className="al-sub">Reading…</p>}
          {start && !start.apps.length && <p className="al-sub">{start.error || 'Nothing was found.'}</p>}
          <ul className="al-list">
            {(start?.apps || []).map((a) => (
              <li key={a.name + a.where}>
                <span>{a.name}</span>
                <small>{a.where}</small>
              </li>
            ))}
          </ul>
          <button onClick={() => launchOnPc('startupapps').catch((e) => toast.err(e))}>
            <ExternalLink size={15} /> Change this in Windows Settings
          </button>
        </section>
      </div>
    </div>
  )
}

const address = (t) => /^(?:https?:\/\/)?[\w-]+(?:\.[\w-]+)+(?:[/?#:]\S*)?$/i.test(t.trim())
const BROWSER = /(?:chrome|edge|firefox|brave|opera)\b/i

/** Open and search the web, read a page aloud or ask about it, and saved research. */
export function BrowserRoom({ desk, enabled, send, ask, speak, openResearch }) {
  const [q, setQ] = useState('')
  const [page, setPage] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [wins, setWins] = useState([])
  const [reports, setReports] = useState(null)
  useEffect(() => {
    api('/api/jarvis/research/reports').then(setReports, () => setReports([]))
  }, [])
  useEffect(() => {
    if (enabled)
      onPc('/windows').then(
        (r) => setWins(r.windows.filter((w) => BROWSER.test(w.title))),
        () => {},
      )
  }, [enabled])
  const words = q.trim()
  const isUrl = address(words)
  const open = () => {
    const url = isUrl
      ? /^https?:/i.test(words)
        ? words
        : `https://${words}`
      : `https://www.google.com/search?q=${encodeURIComponent(words)}`
    window.open(url, '_blank', 'noopener,noreferrer')
  }
  const read = async () => {
    setBusy(true)
    setError('')
    try {
      setPage(await api('/api/altron/page', { method: 'POST', json: { url: words } }))
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="al-stack">
      <section className="al-card">
        <h3>Open, search or read</h3>
        <form
          className="al-find big"
          onSubmit={(e) => {
            e.preventDefault()
            if (words) open()
          }}
        >
          <Globe2 size={18} aria-hidden="true" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="An address, or words to search for"
            aria-label="An address, or words to search for"
            maxLength={2000}
          />
        </form>
        <div className="al-row">
          <button className="al-primary" onClick={open} disabled={!words}>
            <ExternalLink size={16} /> {isUrl ? 'Open the page' : 'Search the web'}
          </button>
          <button onClick={read} disabled={!isUrl || busy}>
            {busy ? <Loader2 size={16} className="al-spin" /> : <BookOpenText size={16} />} Read this page here
          </button>
          <button onClick={() => send(`Research and summarise: ${words}`)} disabled={!words || isUrl}>
            <FileSearch size={16} /> Research it with sources
          </button>
        </div>
        {error && <p className="al-error">{error}</p>}
        <p className="al-sub">
          I can read public pages. For a page behind your sign-in, say “explain my screen” while it is open, or “Pilot”
          and the job.
        </p>
      </section>
      {page && (
        <section className="al-card">
          <header>
            <h3>{page.title || page.url}</h3>
            <button onClick={() => setPage(null)} aria-label="Close the page">
              <X size={16} />
            </button>
          </header>
          <div className="al-row">
            <button className="al-primary" onClick={() => ask(page, 'Summarise this page in short points.')}>
              Summarise
            </button>
            <button onClick={() => ask(page, 'What is important or doubtful on this page?')}>What matters here?</button>
            <button onClick={() => speak(page.text.slice(0, 3000))}>Read aloud</button>
          </div>
          <div className="al-page">{page.text}</div>
          {page.cut && <p className="al-sub">The page is longer. This is its first part.</p>}
        </section>
      )}
      {wins.length > 0 && (
        <section className="al-card">
          <h3>Open browser windows</h3>
          <ul className="al-list">
            {wins.map((w) => (
              <li key={w.id}>
                <span>{w.title}</span>
                <button
                  disabled={w.front}
                  onClick={() => doing(desk)([{ do: 'focus', window: w.id }], `Show ${w.title}`)}
                >
                  {w.front ? 'In front' : 'Show'}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="al-card">
        <h3>Saved research</h3>
        {reports && !reports.length && <p className="al-sub">Research reports you make are kept here.</p>}
        {(reports || []).slice(0, 8).map((r) => (
          <details key={r.id}>
            <summary>
              {r.question} <small>{r.sources} sources</small>
            </summary>
            <Markdown text={`${r.answer}…`} />
          </details>
        ))}
        <button onClick={openResearch}>Open Deep research</button>
      </section>
    </div>
  )
}

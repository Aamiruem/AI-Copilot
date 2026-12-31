// The Deep research page: ask, watch the pages being read, then a report where every point shows its sources and how
// many different sites support it. Buttons and voice share the commands in researchDesk.js.
import {
  ArrowRight,
  BookmarkPlus,
  CheckCheck,
  CircleHelp,
  Copy,
  Download,
  FileText,
  Globe,
  Loader2,
  Plus,
  Presentation,
  Search,
  Square,
  Telescope,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from '../../lib/toast'
import { pictures } from '../../lib/vision/pictures'
import { soFar } from './researchDesk'
import './research.css'

const DEPTHS = [
  ['quick', 'Quick', '4 pages'],
  ['standard', 'Standard', '7 pages'],
  ['deep', 'Deep', '12 pages'],
]
// [what the photo shows, the question]
const TOPICS = [
  ['Rooftop solar power', 'Is rooftop solar worth it for a home in India?'],
  ['Electric car', 'Electric or petrol car: which costs less over five years?'],
  ['Turmeric', 'What does science really say about turmeric?'],
  ['Industrial robot', 'Which jobs will AI and robots change first?'],
  ['Gold bar', 'What makes the price of gold go up and down?'],
  ['Moon', 'Which countries are going to the Moon next?'],
]
const GROUPS = [
  ['backed', 'Backed by two or more sites', CheckCheck],
  ['single', 'From one site only', FileText],
  ['unsure', 'Not certain', CircleHelp],
]
const when = (iso) => new Date(iso).toLocaleDateString('en', { day: 'numeric', month: 'long', year: 'numeric' })

function usePictures(names) {
  const [list, setList] = useState([])
  const key = names.join('|')
  useEffect(() => {
    let on = true
    setList([])
    const all = key ? key.split('|') : []
    for (let i = 0; i < all.length; i += 3)
      void pictures(all.slice(i, i + 3))
        .then((got) => on && setList((l) => [...l, ...got.filter((p) => !l.some((x) => x.image === p.image))]))
        .catch(() => {})
    return () => {
      on = false
    }
  }, [key])
  return list
}

function AskBar({ desk, press, big = false }) {
  const [q, setQ] = useState('')
  const ask = (e) => {
    e.preventDefault()
    if (q.trim().length < 3) return
    void press({ do: 'research', value: q.trim() })
    setQ('')
  }
  return (
    <form className={`jr-ask ${big ? 'big' : ''}`} onSubmit={ask}>
      <div className="line">
        <Search size={20} aria-hidden="true" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          maxLength={500}
          placeholder="Is RISC-V ready for laptops?"
          aria-label="What do you want to find out?"
        />
        <button type="submit" className="go" disabled={q.trim().length < 3}>
          Research
        </button>
      </div>
      <fieldset>
        <legend>How deep?</legend>
        {DEPTHS.map(([id, name, note]) => (
          <label key={id} className={desk.depth === id ? 'on' : ''}>
            <input type="radio" name="jr-depth" checked={desk.depth === id} onChange={() => desk.setDepth(id)} />
            {name} <small>{note}</small>
          </label>
        ))}
      </fieldset>
    </form>
  )
}

/** Text with its [n] as small buttons that show the source. */
function Cited({ text, sources, onCite }) {
  return text.split(/(\[\d+\])/).map((part, i) => {
    const n = /^\[(\d+)\]$/.exec(part)?.[1]
    if (!n) return part
    const s = sources.find((x) => x.n === Number(n))
    return s ? (
      <button
        key={i}
        type="button"
        className="jr-cite"
        title={s.title}
        aria-label={`Source ${n}: ${s.title}`}
        onClick={() => onCite(s.n)}
      >
        {n}
      </button>
    ) : null
  })
}

function Sources({ sources, reads, used, active }) {
  const list = useRef(null)
  useEffect(() => {
    if (active)
      list.current?.querySelector(`[data-n="${active.n}"]`)?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
  }, [active])
  return (
    <ol className="jr-sources" ref={list}>
      {sources.map((s) => {
        const got = reads ? reads[s.n] : { ok: s.read, words: s.words }
        return (
          <li
            key={s.n}
            data-n={s.n}
            className={`${active?.n === s.n ? 'on' : ''} ${used && !used.includes(s.n) ? 'idle' : ''}`}
          >
            <b>{s.n}</b>
            <div>
              <a href={s.url} target="_blank" rel="noreferrer">
                {s.title}
              </a>
              <small>
                {s.site}
                {' · '}
                {!got ? (
                  <>
                    <Loader2 size={12} className="spin" /> reading
                  </>
                ) : got.ok ? (
                  `${got.words.toLocaleString('en')} words read`
                ) : (
                  'could not be opened, preview only'
                )}
                {used && !used.includes(s.n) && ' · not used'}
              </small>
            </div>
          </li>
        )
      })}
    </ol>
  )
}

const STEPS = [
  ['search', 'Search'],
  ['read', 'Read'],
  ['write', 'Write'],
]
function Working({ job, press }) {
  const at = STEPS.findIndex(([k]) => k === job.phase)
  const now = soFar(job.text)
  const read = Object.values(job.reads).filter((r) => r.ok).length
  const note = {
    search: job.queries.length > 1 ? `Searching the web ${job.queries.length} ways at once` : 'Searching the web',
    read: `Reading: ${read} of ${job.sources.length} pages`,
    write: `Writing from ${read} pages`,
  }[job.phase]
  return (
    <div className="jr-two">
      <article className="jr-report">
        <h2>{job.question}</h2>
        <ol className="jr-steps">
          {STEPS.map(([k, name], i) => (
            <li
              key={k}
              className={i < at ? 'done' : i === at ? 'now' : ''}
              aria-current={i === at ? 'step' : undefined}
            >
              {name}
            </li>
          ))}
        </ol>
        <p className="jr-note" role="status">
          <Loader2 size={16} className="spin" /> {note}
          <button type="button" onClick={() => press({ do: 'stop' })}>
            <Square size={13} fill="currentColor" /> Stop
          </button>
        </p>
        {now.answer && <p className="jr-answer">{now.answer}</p>}
        {now.findings.length > 0 && (
          <ul className="jr-live">
            {now.findings.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
        )}
      </article>
      <aside>
        <h3>Sources</h3>
        {job.sources.length ? (
          <Sources sources={job.sources} reads={job.reads} />
        ) : (
          <ul className="jr-queries">
            {job.queries.map((q) => (
              <li key={q}>
                <Globe size={14} aria-hidden="true" /> {q}
              </li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  )
}

function Report({ r, press, jv }) {
  const [active, setActive] = useState(null)
  const [more, setMore] = useState('')
  const [busy, setBusy] = useState('')
  const photos = usePictures(r.pictures || [])
  const read = r.sources.filter((s) => s.read).length
  const cite = (n) => setActive({ n })
  const act = async (what, opts) => {
    setBusy(what)
    await press({ do: what }, opts)
    setBusy('')
  }
  const tool = (what, name, Icon) => (
    <button type="button" disabled={Boolean(busy)} onClick={() => act(what, { tell: true })}>
      {busy === what ? <Loader2 size={16} className="spin" /> : <Icon size={16} />} {name}
    </button>
  )
  const follow = (q) => press({ do: 'follow', value: q })
  return (
    <div className="jr-two">
      <article className="jr-report">
        <h2>{r.question}</h2>
        <p className="jr-meta">
          {r.confidence && <b className={`jr-sure ${r.confidence}`}>{r.confidence} confidence</b>}
          {read} of {r.sources.length} pages read
          {r.latency_ms ? `, ${Math.max(1, Math.round(r.latency_ms / 1000))} seconds` : ''}
          {r.created_at && `, ${when(r.created_at)}`}
        </p>
        <div className="jr-tools">
          <button
            type="button"
            className="go"
            onClick={() => (jv.speaking ? jv.stop() : press({ do: 'read' }, { say: true }))}
          >
            {jv.speaking ? <VolumeX size={16} /> : <Volume2 size={16} />} {jv.speaking ? 'Stop' : 'Read aloud'}
          </button>
          {tool('copy', 'Copy', Copy)}
          {tool('save', 'Save to knowledge', BookmarkPlus)}
          {tool('slides', 'Make slides', Presentation)}
          {tool('download', 'Download', Download)}
          {r.depth !== 'deep' && (
            <button type="button" onClick={() => press({ do: 'deeper' })}>
              <Telescope size={16} /> Go deeper
            </button>
          )}
        </div>
        {photos.length > 0 && (
          <div className="jr-photos">
            {photos.map((p) => (
              <a key={p.image} href={p.url} target="_blank" rel="noreferrer">
                <img src={p.image} alt={p.title} referrerPolicy="no-referrer" />
                <span>{p.text}</span>
              </a>
            ))}
          </div>
        )}
        {r.reused && (
          <p className="jr-why">
            The web search gave no new pages, so this answer uses the pages of your earlier report.
          </p>
        )}
        <p className="jr-answer">
          <Cited text={r.answer} sources={r.sources} onCite={cite} />
        </p>
        {r.confidence && r.why && (
          <p className="jr-why">
            <Cited text={r.why} sources={r.sources} onCite={cite} />
          </p>
        )}
        {GROUPS.map(([key, title, Icon]) =>
          r[key]?.length ? (
            <section key={key} className={`jr-group ${key}`}>
              <h3>
                <Icon size={19} aria-hidden="true" /> {title}
              </h3>
              <ul>
                {r[key].map((x, i) => (
                  <li key={i}>
                    <Cited text={x.text} sources={r.sources} onCite={cite} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null,
        )}
        {r.id && (
          <section className="jr-next">
            <h3>Ask more about this</h3>
            {(r.next || []).map((q) => (
              <button key={q} type="button" onClick={() => follow(q)}>
                {q} <ArrowRight size={16} aria-hidden="true" />
              </button>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (more.trim().length > 2) void follow(more.trim())
              }}
            >
              <input
                value={more}
                onChange={(e) => setMore(e.target.value)}
                maxLength={500}
                placeholder="Your own question"
                aria-label="Your own follow-up question"
              />
              <button type="submit" disabled={more.trim().length < 3}>
                Ask
              </button>
            </form>
          </section>
        )}
      </article>
      <aside>
        <h3>Sources</h3>
        <Sources sources={r.sources} used={r.used} active={active} />
      </aside>
    </div>
  )
}

function Topics({ press }) {
  const photos = usePictures(TOPICS.map(([name]) => name))
  // a page can have a redirected title, so photos are matched by the name that was asked for
  const of = (name) => photos.find((p) => p.asked === name)
  return (
    <section>
      <h3 className="jr-h">Try one of these</h3>
      <div className="jr-topics">
        {TOPICS.map(([name, q]) => {
          const p = of(name)
          return (
            <div key={name}>
              <button type="button" onClick={() => press({ do: 'research', value: q })}>
                {p ? <img src={p.image} alt="" referrerPolicy="no-referrer" /> : <i aria-hidden="true" />}
                <span>{q}</span>
              </button>
              {p && (
                <a href={p.url} target="_blank" rel="noreferrer">
                  Photo: Wikipedia, {p.title}
                </a>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function ResearchBoard({ desk, jv, pending, confirmPending, cancelPending }) {
  const { job, report, reports, error, run, loadReports } = desk
  const top = useRef(null)
  useEffect(() => {
    void loadReports().catch(() => {})
  }, [loadReports])
  const id = job?.question || report?.id || ''
  useEffect(() => {
    if (id) top.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
  }, [id])
  /** Runs a command; tell: show the result in words. say: read it aloud. */
  const press = async (cmd, { tell = false, say = false } = {}) => {
    try {
      const text = await run(cmd)
      if (tell && text) toast.ok(text)
      if (say) void jv.speak(text)
    } catch (e) {
      if (!['research', 'follow', 'deeper'].includes(cmd.do)) toast.err(e) // these show their reason on the page
    }
  }
  const idle = !job && !report
  return (
    <section className="jr" ref={top}>
      {pending && (
        <div className="jr-pending" role="alert">
          <b>{pending.label}?</b>
          <button type="button" className="go" onClick={() => void confirmPending()}>
            Yes
          </button>
          <button type="button" onClick={cancelPending}>
            No
          </button>
        </div>
      )}
      {idle ? (
        <header className="jr-hero">
          <img src="/images/life-memory.webp" alt="" />
          <div>
            <h2>What do you want to find out?</h2>
            <p>I search the web, read the pages and show which facts more than one site supports.</p>
            <AskBar desk={desk} press={press} big />
          </div>
        </header>
      ) : (
        <div className="jr-top">
          <AskBar desk={desk} press={press} />
          <button type="button" onClick={() => press({ do: 'new' })}>
            <Plus size={16} /> New
          </button>
        </div>
      )}
      {error && !job && (
        <p className="jr-error" role="alert">
          The research did not work: {error}
        </p>
      )}
      {job && <Working job={job} press={press} />}
      {report && !job && <Report key={report.id || report.question} r={report} press={press} jv={jv} />}
      {idle && <Topics press={press} />}
      {reports?.length > 0 && !job && (
        <section id="jr-old">
          <h3 className="jr-h">Your reports</h3>
          <ul className="jr-old">
            {reports.map((x) => (
              <li key={x.id} className={x.id === report?.id ? 'on' : ''}>
                <button type="button" className="open" onClick={() => press({ do: 'show', value: x.id })}>
                  <b>{x.question}</b>
                  <small>
                    {when(x.created_at)}, {x.sources} sources{x.confidence && `, ${x.confidence} confidence`}
                  </small>
                </button>
                <button
                  type="button"
                  className="del"
                  aria-label={`Delete ${x.question}`}
                  onClick={() => press({ do: 'delete', value: x })}
                >
                  <Trash2 size={16} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  )
}

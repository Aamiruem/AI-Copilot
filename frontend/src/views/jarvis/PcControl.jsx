// The working half of PC Intelligence: say or press what this PC should do. Every control calls a real route on this PC
// (backend app/jarvis/pc*.py) and shows what is really set. Prefix: pd-.
import {
  Bluetooth,
  Camera,
  Check,
  CircleDashed,
  Copy,
  ExternalLink,
  FileText,
  Film,
  Folder,
  FolderOpen,
  FolderPlus,
  Hand,
  HardDrive,
  Headphones,
  Image as ImageIcon,
  Keyboard,
  Loader2,
  Lock,
  Mic,
  MicOff,
  Monitor,
  Moon,
  Mouse,
  Music,
  Pencil,
  Play,
  Printer,
  RefreshCw,
  Rocket,
  Search,
  Smartphone,
  Sparkles,
  Square,
  Sun,
  Undo2,
  Volume2,
  VolumeX,
  Wifi,
  X,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { onPc } from '../../lib/computer'
import { toast } from '../../lib/toast'
import { fileMeta } from './usePcDesk'
import './pccontrol.css'

const EXAMPLES = [
  'Open my project and start the backend',
  'Set the volume to 40',
  'Find the latest downloaded PDF',
  'Create a new project folder',
  'Check my system performance',
]
const FLOW = { now: Loader2, done: Check, ask: Hand, failed: XCircle, stopped: XCircle, next: CircleDashed }
const WORD = { now: 'working', ask: 'needs your yes', stopped: 'not done', next: 'next' }
const ago = (iso) => {
  const s = Math.max(0, (Date.now() - new Date(iso)) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short' })
}
const every = (ms, fn) => {
  const t = setInterval(() => document.visibilityState === 'visible' && fn(), ms)
  return () => clearInterval(t)
}

// ---------------------------------------------------------------- the core: three real readings and what JARVIS is doing
const RINGS = [
  ['Processor', 88, '#38bdf8'],
  ['Memory', 74, '#a78bfa'],
  ['Drive', 60, '#34d399'],
]
function Core({ live, state }) {
  const values = [live?.cpu.percent, live?.mem.percent, live?.system_disk?.percent]
  return (
    <div className={`pd-core ${state}`}>
      <svg
        viewBox="0 0 200 200"
        role="img"
        aria-label={RINGS.map(([n], i) => `${n} ${values[i] == null ? 'not read' : `${Math.round(values[i])}%`}`).join(
          ', ',
        )}
      >
        <circle cx="100" cy="100" r="96" className="tick" />
        {RINGS.map(([name, r, color], i) => {
          const c = 2 * Math.PI * r
          return (
            <g key={name} transform="rotate(-90 100 100)">
              <circle cx="100" cy="100" r={r} className="track" />
              <circle
                cx="100"
                cy="100"
                r={r}
                className="arc"
                stroke={color}
                strokeDasharray={`${((values[i] || 0) / 100) * c} ${c}`}
              />
            </g>
          )
        })}
        <circle cx="100" cy="100" r="46" className="heart" />
        <g className="bars">
          {[0, 1, 2, 3, 4].map((i) => (
            <rect
              key={i}
              x={76 + i * 11}
              y="84"
              width="5"
              height="32"
              rx="2.5"
              style={{ animationDelay: `${i * -0.17}s` }}
            />
          ))}
        </g>
      </svg>
      <ul>
        {RINGS.map(([name, , color], i) => (
          <li key={name}>
            <i style={{ background: color }} /> {name} <b>{values[i] == null ? '…' : `${Math.round(values[i])}%`}</b>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The steps under way, one by one, with the question of the step that needs a yes. */
function Flow({ flow, pending, onYes, onNo, onClose }) {
  if (!flow) return null
  return (
    <div className="pd-flow">
      <ol aria-live="polite">
        {flow.steps.map((s, i) => {
          const Icon = FLOW[s.state]
          return (
            <li key={i} className={s.state}>
              <Icon size={16} aria-hidden="true" className={s.state === 'now' ? 'pd-spin' : ''} />
              <span>
                <b>{s.label}</b>
                <small>{s.note || WORD[s.state] || ''}</small>
              </span>
            </li>
          )
        })}
      </ol>
      {pending && flow.steps.some((s) => s.state === 'ask') ? (
        <div className="pd-ask">
          <button type="button" className="pd-main" onClick={onYes}>
            Yes, do it
          </button>
          <button type="button" onClick={onNo}>
            No
          </button>
        </div>
      ) : (
        !flow.running && (
          <button type="button" className="pd-x" onClick={onClose} aria-label="Close the steps">
            <X size={15} />
          </button>
        )
      )}
    </div>
  )
}

export function PcHero({ desk, live, send, status, jv, onMic, last, pending, onYes, onNo }) {
  const [q, setQ] = useState('')
  const [since] = useState(() => Date.now())
  const state = jv?.speaking ? 'speak' : status?.busy ? 'think' : status?.listening ? 'listen' : 'rest'
  const go = (text) => {
    const t = text.trim()
    if (!t) return
    setQ('')
    send(t)
  }
  // the steps already say what came of an order, so the older sentence about it is not repeated
  const { flow } = desk
  const reply = last?.at > since && (!flow || (last.q !== flow.title && last.at > flow.at)) ? last : null
  return (
    <section className="pd-hero" aria-labelledby="pd-h">
      <Core live={live} state={state} />
      <div className="pd-talk">
        <h2 id="pd-h">What should this PC do?</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            go(q)
          }}
        >
          <button
            type="button"
            className={`pd-mic ${status?.handsFree ? 'on' : ''}`}
            onClick={onMic}
            aria-pressed={Boolean(status?.handsFree)}
            aria-label={status?.handsFree ? 'Microphone on. Turn it off' : 'Microphone off. Turn it on'}
          >
            {status?.handsFree ? <Mic size={19} /> : <MicOff size={19} />}
          </button>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            maxLength={500}
            placeholder={status?.handsFree ? 'Speak, or type a command' : 'Type a command'}
            aria-label="Command for this PC"
          />
          <button className="pd-main" disabled={!q.trim()}>
            Do it
          </button>
        </form>
        <div className="pd-examples">
          {EXAMPLES.map((x) => (
            <button key={x} type="button" onClick={() => go(x)}>
              {x}
            </button>
          ))}
        </div>
        <Flow flow={desk.flow} pending={pending} onYes={onYes} onNo={onNo} onClose={desk.clearFlow} />
        {reply && (
          <p className="pd-reply" aria-live="polite">
            <small>{reply.q}</small>
            {reply.error || reply.r?.reply}
          </p>
        )}
      </div>
    </section>
  )
}

// ---------------------------------------------------------------- control
const Panel = ({ title, right, children, className = '' }) => (
  <section className={`pd-panel ${className}`}>
    <header>
      <h3>{title}</h3>
      {right}
    </header>
    {children}
  </section>
)

/** Follows the finger at once and tells Windows the newest value only, a few times a second. */
function Level({ icon: Icon, name, value, onSet, children }) {
  const [drag, setDrag] = useState(null)
  const job = useRef({ busy: false, next: null })
  const push = async (v) => {
    const j = job.current
    if (j.busy) return void (j.next = v)
    j.busy = true
    try {
      await onSet(v)
    } catch (e) {
      toast.err(e)
    }
    j.busy = false
    if (j.next != null) {
      const n = j.next
      j.next = null
      return push(n)
    }
    setDrag(null)
  }
  const v = drag ?? value
  return (
    <div className="pd-level">
      {children || <Icon size={18} aria-hidden="true" />}
      <label>
        <span>{name}</span>
        <input
          type="range"
          min="0"
          max="100"
          value={v}
          style={{ '--v': `${v}%` }}
          onChange={(e) => {
            const n = Number(e.target.value)
            setDrag(n)
            void push(n)
          }}
        />
      </label>
      <output>{v}%</output>
    </div>
  )
}

const DEVICE = {
  Bluetooth,
  Camera,
  Drive: HardDrive,
  'Fingerprint or face': Hand,
  Keyboard,
  Mouse,
  Printer,
  Screen: Monitor,
  Sound: Headphones,
  'Phone or storage': Smartphone,
}

export function ControlView({ desk, act, send }) {
  const { levels: l, loadLevels, loadActivity, setLevels } = desk
  const [wins, setWins] = useState(null)
  const [apps, setApps] = useState(null)
  const [q, setQ] = useState('')
  const [devices, setDevices] = useState(null)
  const [error, setError] = useState('')
  const loadWins = useCallback(() => onPc('/windows').then((r) => setWins(r.windows)), [])
  useEffect(() => {
    const quiet = () => {}
    loadLevels().catch((e) => setError(e.message))
    loadWins().catch(quiet)
    loadActivity().catch(quiet)
    onPc('/devices', { timeout: 45000 }).then(
      (d) => setDevices(d.items),
      (e) => setDevices({ error: e.message }),
    )
    const a = every(15000, () => loadLevels().catch(quiet))
    const b = every(8000, () => loadWins().catch(quiet))
    return () => (a(), b())
  }, [loadLevels, loadWins, loadActivity])
  useEffect(() => {
    const t = setTimeout(
      () =>
        onPc(`/apps?q=${encodeURIComponent(q)}`, { timeout: 40000 }).then(setApps, (e) =>
          setApps({ apps: [], error: e.message }),
        ),
      q ? 250 : 0,
    )
    return () => clearTimeout(t)
  }, [q])
  const set = async (what, value) => {
    const r = await onPc('/controls', { method: 'POST', json: { what, value } })
    setLevels((x) => ({
      ...x,
      ...(what === 'brightness' ? { brightness: r.brightness ?? value } : { volume: r.volume, muted: r.muted }),
    }))
  }
  const hands = (step) => act([{ do: 'hands', step }])
  return (
    <div className="pd-cols">
      <div className="pd-col">
        <Panel title="Quick controls">
          {error && <p className="pd-err">{error}</p>}
          {l?.volume != null && (
            <Level name="Volume" value={l.volume} onSet={(v) => set('volume', v)}>
              <button
                type="button"
                className="pd-icon"
                onClick={() => act([{ do: 'mute', on: !l.muted }])}
                aria-label={l.muted ? 'Turn the sound on' : 'Turn the sound off'}
              >
                {l.muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
              </button>
            </Level>
          )}
          {l?.brightness != null && (
            <Level icon={Sun} name="Brightness" value={l.brightness} onSet={(v) => set('brightness', v)} />
          )}
          <div className="pd-switches">
            {[
              ['wifi', 'Wi-Fi', Wifi],
              ['bluetooth', 'Bluetooth', Bluetooth],
            ]
              .filter(([k]) => l?.[k] != null)
              .map(([k, name, Icon]) => (
                <button
                  key={k}
                  type="button"
                  role="switch"
                  aria-checked={l[k]}
                  className={l[k] ? 'on' : ''}
                  onClick={() => act([{ do: 'radio', what: k, on: !l[k] }])}
                >
                  <Icon size={18} aria-hidden="true" /> {name} <small>{l[k] ? 'On' : 'Off'}</small>
                </button>
              ))}
          </div>
          <div className="pd-acts">
            <button type="button" onClick={() => hands({ kind: 'shot' })}>
              <ImageIcon size={16} /> Screenshot
            </button>
            <button type="button" onClick={() => hands({ kind: 'media', media: 'play' })}>
              <Play size={16} /> Play or pause
            </button>
            <button type="button" onClick={() => hands({ kind: 'power', power: 'lock' })}>
              <Lock size={16} /> Lock
            </button>
            <button type="button" onClick={() => hands({ kind: 'power', power: 'sleep' })}>
              <Moon size={16} /> Sleep
            </button>
          </div>
        </Panel>
        <Panel title="Ready-made jobs">
          <ul className="pd-jobs">
            {[
              [
                Rocket,
                'Start work',
                'Opens your last project and starts its server',
                () => act([{ do: 'project' }, { do: 'server', kind: 'any' }], 'Start work'),
              ],
              [
                Folder,
                'Tidy my Downloads',
                'Shows the plan first, and can be undone',
                () => send('organize my downloads'),
              ],
              [
                Sparkles,
                'Why is my PC slow?',
                'Checks what uses the most right now',
                () => send('what is slowing down my PC'),
              ],
              [Monitor, 'Explain my screen', 'One picture goes to your AI model', () => send('explain my screen')],
            ].map(([Icon, name, what, run]) => (
              <li key={name}>
                <button type="button" onClick={run}>
                  <Icon size={19} aria-hidden="true" />
                  <span>
                    <b>{name}</b>
                    <small>{what}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
      <div className="pd-col">
        <Panel title="Open windows">
          {!wins ? (
            <p className="pd-wait">Looking…</p>
          ) : (
            <ul className="pd-wins">
              {wins.map((w) => (
                <li key={w.id}>
                  <button type="button" disabled={w.front} onClick={() => act([{ do: 'focus', window: w.id }])}>
                    {w.icon ? <img src={w.icon} alt="" /> : <Monitor size={22} />}
                    <span>{w.title}</span>
                    <small>{w.page ? 'this page' : w.front ? 'in front' : 'Switch'}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel
          title="Apps"
          right={
            <label className="pd-find">
              <Search size={15} aria-hidden="true" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={apps && !q ? `Search ${apps.count} apps` : 'Search apps'}
                aria-label="Search apps"
              />
            </label>
          }
        >
          {!apps ? (
            <p className="pd-wait">Reading your Start menu…</p>
          ) : apps.error || !apps.apps.length ? (
            <p className="pd-wait">{apps.error || 'No app with that name.'}</p>
          ) : (
            <ul className="pd-apps">
              {apps.apps.slice(0, 16).map((a) => (
                <li key={a.name}>
                  <button type="button" onClick={() => hands({ kind: 'open', name: a.name })} title={a.name}>
                    {a.icon ? <img src={a.icon} alt="" /> : <Square size={26} />}
                    <span>{a.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
      <div className="pd-col">
        <Panel title="Connected devices">
          {!devices ? (
            <p className="pd-wait">Asking Windows…</p>
          ) : devices.error ? (
            <p className="pd-wait">{devices.error}</p>
          ) : (
            <ul className="pd-devices">
              {devices.map((d) => {
                const Icon = DEVICE[d.kind] || Square
                return (
                  <li key={d.kind + d.name}>
                    <Icon size={16} aria-hidden="true" />
                    <span>{d.name}</span>
                    <small>{d.ok ? d.kind : 'not working'}</small>
                  </li>
                )
              })}
            </ul>
          )}
        </Panel>
        <Panel title="Recent commands">
          <Activity rows={desk.activity} max={7} />
        </Panel>
      </div>
    </div>
  )
}

function Activity({ rows, max = 40 }) {
  if (!rows) return <p className="pd-wait">Reading…</p>
  if (!rows.length) return <p className="pd-wait">Nothing yet. What you ask this PC to do is listed here.</p>
  return (
    <ul className="pd-log">
      {rows.slice(0, max).map((r) => (
        <li key={r.id}>
          <span>{r.text}</span>
          <small>
            {r.kind} · {ago(r.at)}
          </small>
        </li>
      ))}
    </ul>
  )
}

// ---------------------------------------------------------------- files
const KIND_CHIPS = [
  ['', 'Everything'],
  ['pdf', 'PDFs'],
  ['image', 'Photos'],
  ['document', 'Documents'],
  ['spreadsheet', 'Sheets'],
  ['video', 'Videos'],
  ['audio', 'Music'],
  ['code', 'Code'],
]
const FILE_ICON = { Images: ImageIcon, Videos: Film, Audio: Music }
const cap = (s) => s[0].toUpperCase() + s.slice(1)

function Thumb({ file }) {
  const [src, setSrc] = useState('')
  const wants = ['Images', 'Videos'].includes(file.category)
  useEffect(() => {
    if (!wants) return undefined
    let on = true
    onPc(`/preview?folder=${file.folder}&path=${encodeURIComponent(file.path)}`).then(
      (r) => on && setSrc(r.image),
      () => {},
    )
    return () => (on = false)
  }, [wants, file.folder, file.path])
  const Icon = file.dir ? Folder : FILE_ICON[file.category] || FileText
  return <span className="pd-thumb">{src ? <img src={src} alt="" /> : <Icon size={22} aria-hidden="true" />}</span>
}

export function FilesView({ desk, act, send }) {
  const { found, files, search, loadFiles } = desk
  const [s, setS] = useState({ q: '', kind: '', folder: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [edit, setEdit] = useState(null) // { path, name }
  const [fresh, setFresh] = useState('')
  const look = useCallback(
    async (x) => {
      setBusy(true)
      setError('')
      await search(x).catch((e) => setError(e.message))
      setBusy(false)
    },
    [search],
  )
  const had = useRef(Boolean(found))
  useEffect(() => {
    loadFiles().catch(() => {})
    if (!had.current) void look({ q: '', kind: '', folder: '' })
  }, [loadFiles, look])
  // a spoken search shows in the same boxes as a typed one
  const asked = found?.asked
  useEffect(() => {
    if (asked) setS({ q: asked.q || '', kind: asked.kind || '', folder: asked.folder || '' })
  }, [asked])
  const change = (p) => {
    const n = { ...s, ...p }
    setS(n)
    void look(n)
  }
  const places = files?.places || []
  return (
    <div className="pd-files">
      <Panel
        title={
          (!asked?.q && asked?.kind && KIND_CHIPS.find(([k]) => k === asked.kind)?.[1]) ||
          found?.title ||
          'Newest files'
        }
        right={
          <form
            className="pd-find wide"
            onSubmit={(e) => {
              e.preventDefault()
              void look(s)
            }}
          >
            <Search size={15} aria-hidden="true" />
            <input
              value={s.q}
              onChange={(e) => setS({ ...s, q: e.target.value })}
              placeholder="Part of the name"
              aria-label="Search files by name"
            />
            <button className="pd-main">{busy ? 'Looking…' : 'Search'}</button>
          </form>
        }
      >
        <div className="pd-chips" role="group" aria-label="Kind of file">
          {KIND_CHIPS.map(([k, name]) => (
            <button
              key={k}
              type="button"
              aria-pressed={s.kind === k}
              className={s.kind === k ? 'on' : ''}
              onClick={() => change({ kind: k })}
            >
              {name}
            </button>
          ))}
          <select value={s.folder} onChange={(e) => change({ folder: e.target.value })} aria-label="Folder">
            <option value="">All my folders</option>
            {places.map((p) => (
              <option key={p} value={p}>
                {cap(p)}
              </option>
            ))}
          </select>
        </div>
        {error && <p className="pd-err">{error}</p>}
        {found && !found.results.length && <p className="pd-wait">No file like that in your folders.</p>}
        <ol className="pd-rows">
          {(found?.results || []).map((f, i) => {
            const key = `${f.folder}/${f.path}`
            return (
              <li key={key}>
                <em>{i + 1}</em>
                <Thumb file={f} />
                {edit?.key === key ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      setEdit(null)
                      void act([{ do: 'rename', file: f, name: edit.name }]).then(() => look(s))
                    }}
                  >
                    <input
                      autoFocus
                      value={edit.name}
                      onChange={(e) => setEdit({ key, name: e.target.value })}
                      aria-label={`New name for ${f.name}`}
                    />
                    <button className="pd-main">Rename</button>
                    <button type="button" onClick={() => setEdit(null)}>
                      Cancel
                    </button>
                  </form>
                ) : (
                  <>
                    <span className="pd-name">
                      <b title={f.name}>{f.name}</b>
                      <small>{fileMeta(f)}</small>
                    </span>
                    <span className="pd-rowacts">
                      <button
                        type="button"
                        onClick={() => act([{ do: 'openfile', file: f }])}
                        aria-label={`Open ${f.name}`}
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        className="pd-icon"
                        onClick={() => act([{ do: 'showfile', file: f }])}
                        aria-label={`Show ${f.name} in its folder`}
                        title="Show in its folder"
                      >
                        <FolderOpen size={16} />
                      </button>
                      <button
                        type="button"
                        className="pd-icon"
                        onClick={() => setEdit({ key, name: f.name })}
                        aria-label={`Rename ${f.name}`}
                        title="Rename"
                      >
                        <Pencil size={15} />
                      </button>
                      <select
                        value=""
                        aria-label={`Move or copy ${f.name}`}
                        onChange={(e) => {
                          const [what, to] = e.target.value.split(':')
                          void act([{ do: what, file: f, to }]).then(() => look(s))
                        }}
                      >
                        <option value="">Move or copy</option>
                        {places.flatMap((p) => [
                          <option key={`m${p}`} value={`move:${p}`}>
                            Move to {cap(p)}
                          </option>,
                          ...(f.dir
                            ? []
                            : [
                                <option key={`c${p}`} value={`copy:${p}`}>
                                  Copy to {cap(p)}
                                </option>,
                              ]),
                        ])}
                      </select>
                    </span>
                  </>
                )}
              </li>
            )
          })}
        </ol>
        {found?.cut && (
          <p className="pd-wait">
            Your folders are very large, so I looked at the first {found.looked_at.toLocaleString()} files only.
          </p>
        )}
      </Panel>
      <div className="pd-col">
        <Panel title="New folder">
          <form
            className="pd-line"
            onSubmit={(e) => {
              e.preventDefault()
              const name = fresh.trim()
              if (!name) return
              setFresh('')
              void act([{ do: 'folder', name, folder: s.folder || 'documents' }]).then(() => look(s))
            }}
          >
            <input
              value={fresh}
              onChange={(e) => setFresh(e.target.value)}
              maxLength={100}
              placeholder="Name"
              aria-label="Name of the new folder"
            />
            <button className="pd-main" disabled={!fresh.trim()}>
              <FolderPlus size={16} /> Create
            </button>
          </form>
          <p className="pd-wait">In {cap(s.folder || 'documents')}</p>
        </Panel>
        <Panel title="Last change">
          {files?.last ? (
            <>
              <p className="pd-last">{files.last.say}</p>
              <button type="button" onClick={() => act([{ do: 'undo' }]).then(() => look(s))}>
                <Undo2 size={16} /> Undo it
              </button>
            </>
          ) : (
            <p className="pd-wait">No changes yet. Every change I make can be undone here.</p>
          )}
        </Panel>
        <Panel title="Tidy up">
          <div className="pd-acts">
            <button type="button" onClick={() => send('organize my downloads')}>
              Sort Downloads
            </button>
            <button type="button" onClick={() => send('find the largest files in downloads')}>
              Largest files
            </button>
            <button type="button" onClick={() => send('find duplicate files in downloads')}>
              Duplicates
            </button>
          </div>
          <p className="pd-wait">I never delete files. Remove what you do not need yourself.</p>
        </Panel>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- terminal
export function TerminalView({ desk, act }) {
  const { term, run, follow, loadTerm, explained } = desk
  const [pick, setPick] = useState('')
  const [q, setQ] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const out = useRef(null)
  useEffect(() => {
    loadTerm().catch((e) => setError(e.message))
  }, [loadTerm])
  const id = run?.id
  const running = run?.running
  useEffect(() => {
    if (!id || !running) return undefined
    return every(1200, () => follow(id).catch(() => {}))
  }, [id, running, follow])
  useEffect(() => {
    if (out.current) out.current.scrollTop = out.current.scrollHeight
  }, [run?.output])
  if (error) return <p className="pd-err">{error}</p>
  if (!term) return <p className="pd-wait">Looking for your projects…</p>
  const p = term.projects.find((x) => x.id === pick) || term.projects[0]
  if (!p) return <p className="pd-wait">I found no project. Open its folder once in VS Code, then I can see it here.</p>
  const go = (c) => act([{ project: p.id, ...c }])
  return (
    <div className="pd-term">
      <Panel
        title="Project"
        right={
          <select value={p.id} onChange={(e) => setPick(e.target.value)} aria-label="Project">
            {term.projects.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        }
      >
        <p className="pd-path">{p.path}</p>
        <div className="pd-servers">
          <button type="button" onClick={() => act([{ do: 'project', name: p.id }])}>
            <ExternalLink size={16} /> Open in VS Code
          </button>
          {p.servers.map((s) => (
            <button
              key={s.label + s.command}
              type="button"
              onClick={() => go({ do: 'server', kind: s.kind, command: s.command, sub: s.sub })}
              title={s.command}
            >
              <Play size={16} /> {s.label}
            </button>
          ))}
        </div>
        {!p.servers.length && <p className="pd-wait">No server found in this project.</p>}
        <h4>Commands</h4>
        <ul className="pd-runs">
          {term.runs.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                aria-pressed={r.id === id}
                className={r.id === id ? 'on' : ''}
                onClick={() => desk.showRun(r)}
              >
                <code>{r.command}</code>
                <small>
                  {r.running
                    ? 'running'
                    : r.stopped
                      ? 'stopped'
                      : r.code === 0
                        ? 'finished'
                        : r.code == null
                          ? 'ended'
                          : 'error'}{' '}
                  · {r.project}
                </small>
              </button>
            </li>
          ))}
          {!term.runs.length && <li className="pd-wait">Nothing was run yet.</li>}
        </ul>
      </Panel>
      <Panel title="Terminal" className="pd-screen">
        <form
          className="pd-prompt"
          onSubmit={(e) => {
            e.preventDefault()
            if (!q.trim()) return
            void go({ do: 'term', command: q.trim() })
            setQ('')
          }}
        >
          <span aria-hidden="true">&gt;</span>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            maxLength={300}
            placeholder="git status"
            aria-label="Command"
            spellCheck={false}
            autoCapitalize="off"
          />
          <button className="pd-main" disabled={!q.trim()}>
            Run
          </button>
        </form>
        <div className="pd-chips">
          {term.examples.map((x) => (
            <button key={x} type="button" onClick={() => go({ do: 'term', command: x })}>
              {x}
            </button>
          ))}
        </div>
        {run && (
          <div className="pd-out">
            <header>
              <code>{run.command}</code>
              {run.running && <Loader2 size={15} className="pd-spin" aria-label="running" />}
              <span />
              {run.url && (
                <a href={run.url} target="_blank" rel="noreferrer">
                  {run.url.replace('http://', '')}
                </a>
              )}
              {run.running && (
                <button type="button" onClick={() => act([{ do: 'stopserver', id: run.id }])}>
                  <Square size={14} /> Stop
                </button>
              )}
              <button
                type="button"
                disabled={!run.output || busy}
                onClick={async () => {
                  setBusy(true)
                  await act([{ do: 'explain' }])
                  setBusy(false)
                }}
              >
                <Sparkles size={15} /> {busy ? 'Reading…' : 'Explain'}
              </button>
              <button
                type="button"
                className="pd-icon"
                aria-label="Copy the output"
                onClick={() => navigator.clipboard.writeText(run.output).then(() => toast.ok('Copied'), toast.err)}
              >
                <Copy size={15} />
              </button>
            </header>
            {explained && <p className="pd-explained">{explained}</p>}
            <pre ref={out} tabIndex={0}>
              {run.output || (run.running ? 'Waiting for the first line…' : 'It printed nothing.')}
            </pre>
          </div>
        )}
        <p className="pd-wait">
          Git, npm, pip, Python, pytest and Windows look-up commands. Anything that changes something asks you first.
        </p>
      </Panel>
    </div>
  )
}

// ---------------------------------------------------------------- permissions
export function RulesView({ desk, name = 'JARVIS' }) {
  const { rules, loadRules, loadActivity, permit, forget } = desk
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  useEffect(() => {
    loadRules().catch((e) => setError(e.message))
    loadActivity().catch(() => {})
  }, [loadRules, loadActivity])
  const flip = async (r) => {
    setBusy(r.id)
    await permit(r.id, !r.on).catch(toast.err)
    void loadActivity().catch(() => {})
    setBusy('')
  }
  return (
    <div className="pd-rules">
      <Panel title={`What ${name} may do on this PC`}>
        {error && <p className="pd-err">{error}</p>}
        <ul>
          {(rules?.rules || []).map((r) => (
            <li key={r.id}>
              <span>
                <b>{r.label}</b>
                {r.what}
                <small>{r.guard}</small>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={r.on}
                aria-label={r.label}
                className={`pi-switch ${r.on ? 'on' : ''}`}
                disabled={busy === r.id}
                onClick={() => void flip(r)}
              >
                <i />
              </button>
            </li>
          ))}
        </ul>
        <p className="pd-wait">
          {name} never uses administrator rights, reads saved passwords or changes your antivirus. The red Stop button
          ends the steps and any command that is running. A server you started keeps running until you stop it in
          Terminal.
        </p>
      </Panel>
      <div className="pd-col">
        <Panel title="Starts without asking">
          {rules?.trusted.length ? (
            <ul className="pd-trusted">
              {rules.trusted.map((t) => (
                <li key={t.key}>
                  <span>
                    <code>{t.text}</code>
                    <small>{t.project}</small>
                  </span>
                  <button type="button" onClick={() => forget(t.key).catch(toast.err)}>
                    Ask again
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="pd-wait">Nothing yet. After you say yes to a project's server once, it is listed here.</p>
          )}
        </Panel>
        <Panel
          title="Everything that was done"
          right={
            <button
              type="button"
              className="pd-icon"
              aria-label="Refresh the list"
              onClick={() => loadActivity().catch(toast.err)}
            >
              <RefreshCw size={15} />
            </button>
          }
        >
          <Activity rows={desk.activity} />
        </Panel>
      </div>
    </div>
  )
}

export const PC_VIEWS = [
  ['control', 'Control'],
  ['files', 'Files'],
  ['terminal', 'Terminal'],
  ['health', 'Health'],
  ['rules', 'Permissions'],
]

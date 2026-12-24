// JARVIS home page: the landing screen of the app. It composes the hero, the advanced AI input, quick access,
// live monitoring, agents, voice, command center, productivity, activity and capabilities, all on real data.
import {
  ArrowRight,
  CircleAlert,
  FilePlus2,
  FolderOpen,
  Keyboard,
  LayoutGrid,
  ListChecks,
  MessageSquare,
  Mic,
  Plug,
  Search,
  SlidersHorizontal,
  Sparkles,
  StickyNote,
  Terminal,
  WifiOff,
  Zap,
} from 'lucide-react'
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { live } from '../../lib/live'
import { navigate } from '../../lib/router'
import { toast } from '../../lib/toast'
import { HomeComposer } from './HomeComposer'
import { HomeSimple } from './HomeSimple'
import { VoiceSection, useHomeVoice } from './HomeVoice'
import { CAPABILITIES, QUICK, SECTIONS, SHORTCUTS } from './homeData'
import {
  Card,
  Empty,
  Modal,
  Pill,
  Skeleton,
  ago,
  bytes,
  capState,
  modalOpen,
  useConfirm,
  useLoad,
  useOpener,
} from './kit'
import './home.css'

// The full dashboard is opened on request, so its sections load only then and the simple home starts fast.
const part = (load, name) => lazy(() => load().then((m) => ({ default: m[name] })))
const HomeActivity = part(() => import('./HomeActivity'), 'HomeActivity')
const HomeAgents = part(() => import('./HomeAgents'), 'HomeAgents')
const HomeCommand = part(() => import('./HomeCommand'), 'HomeCommand')
const HomeHero = part(() => import('./HomeHero'), 'HomeHero')
const HomeMonitor = part(() => import('./HomeMonitor'), 'HomeMonitor')
const HomeNav = part(() => import('./HomeNav'), 'HomeNav')
const HomeProductivity = part(() => import('./HomeProductivity'), 'HomeProductivity')

const PREFS_KEY = 'jh.prefs'
// full: false = the simple home (greeting, ask box, shortcuts, two cards); true = every section below
const DEFAULT_PREFS = { hidden: [], refresh: 5, compact: false, reduceMotion: false, full: false }
function loadPrefs() {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }
  } catch {
    return DEFAULT_PREFS
  }
}
const OPTIONAL = SECTIONS.filter(([id]) => !['jh-top', 'jh-chat'].includes(id))

function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return online
}

export function JarvisHome({ go, user, health, feed, agents = [], agent, setAgent, openConversation }) {
  const [prefs, setPrefsState] = useState(loadPrefs)
  const setPrefs = (patch) =>
    setPrefsState((p) => {
      const next = { ...p, ...patch }
      localStorage.setItem(PREFS_KEY, JSON.stringify(next))
      return next
    })
  const online = useOnline()
  const [summary, reloadSummary, summaryErr] = useLoad('/api/home/summary', { every: 60 })
  const [caps] = useLoad('/api/chat/capabilities')
  const [sys] = useLoad('/api/system')
  const voice = useHomeVoice()
  const [dialog, confirm] = useConfirm()
  const composer = useRef(null)
  const command = useRef(null)
  const prod = useRef(null)
  const [filesOpen, setFilesOpen] = useState(false)
  const [missing, setMissing] = useState(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [keysOpen, setKeysOpen] = useState(false)
  const [active, setActive] = useState('jh-top')

  // live refresh of the summary when tasks or notifications change
  useEffect(() => {
    let timer = null
    const again = () => {
      clearTimeout(timer)
      timer = setTimeout(() => void reloadSummary(), 1000)
    }
    const offs = ['job', 'notification'].map((t) => live.on(t, again))
    return () => {
      clearTimeout(timer)
      offs.forEach((off) => off())
    }
  }, [reloadSummary])

  const scrollTo = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  const onChatMode = useCallback((mode) => {
    composer.current?.draft('', mode)
    document.getElementById('jh-chat')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [])
  const onUpload = useCallback((kind) => composer.current?.openUpload(kind), [])
  const onFiles = useCallback(() => setFilesOpen(true), [])
  const onMissing = useCallback((label, msg) => setMissing({ label, msg }), [])
  const opener = useOpener({ go, onChatMode, onUpload, onFiles, onMissing })
  const startChat = () => {
    composer.current?.focus()
    document.getElementById('jh-chat')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
  const toggleVoice = () => {
    voice.toggle()
    scrollTo('jh-voice')
  }
  const focusCommand = () => {
    scrollTo('jh-command')
    setTimeout(() => command.current?.focus(), 300)
  }

  // keyboard shortcuts — only when not typing and no dialog is open
  const keyRef = useRef(null)
  keyRef.current = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || modalOpen()) return
    const t = e.target
    if (t.closest?.('input, textarea, select, [contenteditable="true"]')) return
    const k = e.key.toLowerCase()
    const map = {
      c: startChat,
      v: toggleVoice,
      x: focusCommand,
      t: () => prod.current?.addTask(),
      n: () => prod.current?.newNote(),
      '?': () => setKeysOpen(true),
    }
    const fn = map[e.key === '?' ? '?' : k]
    if (fn) {
      e.preventDefault()
      fn()
    }
  }
  useEffect(() => {
    const onKey = (e) => keyRef.current(e)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  // highlight the section in view in the rail
  useEffect(() => {
    const els = SECTIONS.map(([id]) => document.getElementById(id)).filter(Boolean)
    if (!('IntersectionObserver' in window) || !els.length) return undefined
    const io = new IntersectionObserver(
      (entries) => {
        const vis = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
        if (vis[0]) setActive(vis[0].target.id)
      },
      { rootMargin: '-140px 0px -55% 0px' },
    )
    els.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [prefs.hidden])

  const shown = (id) => !prefs.hidden.includes(id)
  const llm = caps
    ? { available: caps.model.available, provider: caps.model.provider, model: caps.model.default }
    : null
  const actions = [
    ['New conversation', MessageSquare, startChat, 'C'],
    ['Voice assistant', Mic, toggleVoice, 'V'],
    ['Run a command', Terminal, focusCommand, 'X'],
    ['Add a task', ListChecks, () => prod.current?.addTask(), 'T'],
    ['Write a note', StickyNote, () => prod.current?.newNote(), 'N'],
    ['Upload a file', FilePlus2, () => composer.current?.openUpload(), ''],
    ['File manager', FolderOpen, onFiles, ''],
  ]

  const composerEl = (
    <HomeComposer ref={composer} go={go} caps={caps} agents={agents} agent={agent} setAgent={setAgent} />
  )
  const banners = (
    <>
      {!online && (
        <p className="jh-offline" role="alert">
          <WifiOff size={16} aria-hidden="true" /> You are offline. Live data pauses and resumes automatically when the
          connection returns.
        </p>
      )}
      {online && health === 'offline' && (
        <p className="jh-offline" role="alert">
          <CircleAlert size={16} aria-hidden="true" /> The JARVIS server cannot be reached. Showing the last data
          loaded; actions will work again once it is back.
        </p>
      )}
    </>
  )

  if (!prefs.full)
    return (
      <div className={`jh jh-simple ${prefs.reduceMotion ? 'still' : ''}`}>
        {banners}
        <HomeSimple
          user={user}
          summary={summary}
          go={go}
          openConversation={openConversation}
          composer={composerEl}
          onFull={() => setPrefs({ full: true })}
          llm={llm}
          health={health}
        />
        {dialog}
      </div>
    )

  return (
    <Suspense fallback={<div className="jh-loading" role="status" aria-label="Loading dashboard" />}>
      <div className={`jh ${prefs.compact ? 'compact' : ''} ${prefs.reduceMotion ? 'still' : ''}`}>
        <div className="jh-mode-row">
          <button type="button" className="jh-btn sm" onClick={() => setPrefs({ full: false })}>
            <Sparkles size={14} aria-hidden="true" /> Simple home
          </button>
        </div>
        <HomeNav
          online={online && health !== 'offline'}
          model={llm?.available}
          sections={SECTIONS.filter(([id]) => shown(id))}
          active={active}
          onJump={scrollTo}
          actions={actions}
          onSettings={() => setSettingsOpen(true)}
          onShortcuts={() => setKeysOpen(true)}
        />
        {banners}
        <div className="jh-layout">
          <main className="jh-main">
            <HomeHero
              user={user}
              online={online}
              backend={health}
              llm={llm}
              voice={voice}
              go={go}
              onStartChat={startChat}
              summary={summary}
              agentCount={agents.length}
            />
            {composerEl}

            {shown('jh-quick') && (
              <Card
                id="jh-quick"
                title="Quick access"
                icon={LayoutGrid}
                sub="Status is checked live against this server"
              >
                <ul className="jh-quick">
                  {QUICK.map((q) => {
                    const c = capState(caps, q.cap)
                    const [label, tone] = q.missing
                      ? ['Not connected', 'off']
                      : c
                        ? c.ok
                          ? ['Ready', 'ok']
                          : ['Needs setup', 'warn']
                        : q.cap && !caps
                          ? ['Checking…', 'off']
                          : ['Ready', 'ok']
                    const Icon = q.icon
                    return (
                      <li key={q.id} className={`jh-qcard ${q.missing ? 'missing' : ''}`}>
                        <span className="jh-qicon" aria-hidden="true">
                          <Icon size={20} />
                        </span>
                        <b>{q.title}</b>
                        <p>{q.text}</p>
                        {c && !c.ok && <small className="jh-note">{c.setup || c.detail}</small>}
                        <div className="jh-qfoot">
                          <Pill tone={tone}>{label}</Pill>
                          <button
                            className="jh-btn sm"
                            onClick={() => (q.missing ? onMissing(q.title, q.need) : opener(q.open, q.title))}
                            aria-label={`Open ${q.title}`}
                          >
                            Open <ArrowRight size={13} aria-hidden="true" />
                          </button>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </Card>
            )}

            {shown('jh-monitor') && <HomeMonitor refresh={prefs.refresh} feed={feed} go={go} />}
            {shown('jh-agents') && <HomeAgents go={go} caps={caps} onMissing={onMissing} />}
            {shown('jh-voice') && <VoiceSection voice={voice} go={go} />}
            {shown('jh-command') && (
              <HomeCommand
                ref={command}
                go={go}
                confirm={confirm}
                automations={summary?.automations}
                onFiles={onFiles}
                openConversation={openConversation}
              />
            )}
            {shown('jh-productivity') && (
              <HomeProductivity
                ref={prod}
                go={go}
                confirm={confirm}
                summary={summary}
                reloadSummary={reloadSummary}
                openConversation={openConversation}
              />
            )}
            {shown('jh-activity') && (
              <HomeActivity
                summary={summary}
                reload={reloadSummary}
                go={go}
                confirm={confirm}
                openConversation={openConversation}
                onFiles={onFiles}
              />
            )}
            {summaryErr && !summary && (
              <p className="jh-error" role="alert">
                <CircleAlert size={15} aria-hidden="true" /> Could not load your activity: {summaryErr.message}
              </p>
            )}

            {shown('jh-capabilities') && (
              <Card
                id="jh-capabilities"
                title="Capabilities"
                icon={Zap}
                sub="What JARVIS can do on this server, checked live"
              >
                <div className="jh-caps">
                  {CAPABILITIES.map((cat) => {
                    const CatIcon = cat.icon
                    return (
                      <section key={cat.id} className={`jh-capcat c-${cat.id}`} aria-labelledby={`jh-cap-${cat.id}`}>
                        <h3 id={`jh-cap-${cat.id}`}>
                          <CatIcon size={16} aria-hidden="true" /> {cat.title}
                        </h3>
                        <ul>
                          {cat.items.map(([label, it]) => {
                            const c = capState(caps, it.cap)
                            const ok = !it.missing && (!c || c.ok)
                            return (
                              <li key={label}>
                                <button
                                  onClick={() => (it.missing ? onMissing(label, it.missing) : opener(it.go, label))}
                                  title={it.missing || (c && !c.ok ? c.setup : c?.detail) || ''}
                                >
                                  <span>{label}</span>
                                  <Pill tone={ok ? 'ok' : it.missing ? 'off' : 'warn'}>
                                    {it.missing ? 'Not connected' : c && !c.ok ? 'Needs setup' : 'Available'}
                                  </Pill>
                                </button>
                              </li>
                            )
                          })}
                        </ul>
                      </section>
                    )
                  })}
                </div>
              </Card>
            )}

            <footer className="jh-footer">
              <div className="jh-foot-brand">
                <b>JARVIS AI</b>
                <small className="jh-muted">
                  Your personal AI operating system · part of {sys?.name || 'Autopilot'}
                </small>
              </div>
              <nav aria-label="About JARVIS">
                {[
                  ['About', () => navigate('/about')],
                  ['Features', () => navigate('/features')],
                  ['Documentation', () => navigate('/docs')],
                  ['Privacy', () => navigate('/privacy')],
                  ['Terms', () => navigate('/terms')],
                  ['Help', () => go('help')],
                  ['Product tour', () => go('tour')],
                ].map(([label, fn]) => (
                  <button key={label} className="jh-link" onClick={fn}>
                    {label}
                  </button>
                ))}
              </nav>
              <div className="jh-foot-status">
                <Pill tone={health === 'online' ? 'ok' : health === 'checking' ? 'off' : 'bad'}>
                  {health === 'online'
                    ? 'All systems connected'
                    : health === 'checking'
                      ? 'Checking…'
                      : 'Server unreachable'}
                </Pill>
                <small className="jh-muted">
                  {sys ? `Version ${sys.version} · ${sys.environment}` : 'Version …'}
                  {summary?.generated_at ? ` · data ${ago(summary.generated_at)}` : ''}
                </small>
              </div>
            </footer>
          </main>
        </div>

        {filesOpen && <FileManager onClose={() => setFilesOpen(false)} summary={summary} go={go} composer={composer} />}
        {missing && (
          <Modal title={`${missing.label} — not connected`} icon={Plug} size="sm" onClose={() => setMissing(null)}>
            <div className="jh-confirm">
              <p>{missing.msg}</p>
              <p className="jh-muted">
                JARVIS never pretends to do this. An administrator can connect an integration from Integrations; until
                then this feature stays off.
              </p>
              <div className="jh-row end">
                <button
                  className="jh-btn"
                  onClick={() => {
                    setMissing(null)
                    go('integrations')
                  }}
                >
                  Open integrations
                </button>
                <button className="jh-btn primary" onClick={() => setMissing(null)}>
                  OK
                </button>
              </div>
            </div>
          </Modal>
        )}
        {settingsOpen && (
          <PrefsModal prefs={prefs} setPrefs={setPrefs} onClose={() => setSettingsOpen(false)} go={go} />
        )}
        {keysOpen && (
          <Modal title="Keyboard shortcuts" icon={Keyboard} size="sm" onClose={() => setKeysOpen(false)}>
            <dl className="jh-keys">
              {SHORTCUTS.map(([k, label]) => (
                <div key={k}>
                  <dt>
                    {k.split(' ').map((p) => (
                      <kbd key={p}>{p}</kbd>
                    ))}
                  </dt>
                  <dd>{label}</dd>
                </div>
              ))}
            </dl>
            <p className="jh-muted">Single-letter shortcuts work when you are not typing in a field.</p>
          </Modal>
        )}
        {dialog}
      </div>
    </Suspense>
  )
}

function PrefsModal({ prefs, setPrefs, onClose, go }) {
  const toggleSection = (id) =>
    setPrefs({ hidden: prefs.hidden.includes(id) ? prefs.hidden.filter((x) => x !== id) : [...prefs.hidden, id] })
  return (
    <Modal title="Home preferences" icon={SlidersHorizontal} onClose={onClose}>
      <div className="jh-form">
        <fieldset>
          <legend>Sections on the home page</legend>
          <div className="jh-check-grid">
            {OPTIONAL.map(([id, label]) => (
              <label key={id} className="jh-switch">
                <input type="checkbox" checked={!prefs.hidden.includes(id)} onChange={() => toggleSection(id)} />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <label className="jh-field">
          <span>System monitor refresh</span>
          <select value={prefs.refresh} onChange={(e) => setPrefs({ refresh: Number(e.target.value) })}>
            {[3, 5, 10, 30, 60].map((s) => (
              <option key={s} value={s}>
                Every {s} seconds
              </option>
            ))}
          </select>
        </label>
        <label className="jh-switch">
          <input type="checkbox" checked={prefs.compact} onChange={(e) => setPrefs({ compact: e.target.checked })} />
          <span>Compact layout</span>
        </label>
        <label className="jh-switch">
          <input
            type="checkbox"
            checked={prefs.reduceMotion}
            onChange={(e) => setPrefs({ reduceMotion: e.target.checked })}
          />
          <span>Reduce motion (orb and animations)</span>
        </label>
        <div className="jh-row end">
          <button
            className="jh-btn"
            onClick={() => {
              setPrefs(DEFAULT_PREFS)
              toast.ok('Home preferences reset')
            }}
          >
            Reset
          </button>
          <button
            className="jh-btn"
            onClick={() => {
              onClose()
              go('settings')
            }}
          >
            All app settings
          </button>
          <button className="jh-btn primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </Modal>
  )
}

function FileManager({ onClose, summary, go, composer }) {
  const [ws, reload, error] = useLoad('/api/workspace')
  const [q, setQ] = useState('')
  const files = (ws?.files || []).filter((f) => !q || f.path.toLowerCase().includes(q.toLowerCase()))
  const mtimes = Object.fromEntries((summary?.files || []).map((f) => [f.path, f.modified]))
  return (
    <Modal title="File manager" icon={FolderOpen} size="lg" onClose={onClose}>
      <div className="jh-filters">
        <label className="jh-search">
          <Search size={15} aria-hidden="true" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter files…"
            aria-label="Filter files"
          />
        </label>
        <button
          className="jh-btn sm primary"
          onClick={() => {
            onClose()
            composer.current?.openUpload()
          }}
        >
          <FilePlus2 size={14} aria-hidden="true" /> Upload to a chat
        </button>
        <button className="jh-btn sm" onClick={reload}>
          Refresh
        </button>
      </div>
      <div className="jh-split">
        <div>
          <h3>Workspace files</h3>
          {error && <p className="jh-error-text">{error.message}</p>}
          {!ws && !error ? (
            <Skeleton rows={4} />
          ) : files.length === 0 ? (
            <Empty icon={FolderOpen} title={q ? 'No file matches' : 'Your workspace is empty'}>
              Files that agents write (reports, code, exports) appear here.
            </Empty>
          ) : (
            <ul className="jh-mini jh-files">
              {files.slice(0, 200).map((f) => (
                <li key={f.path}>
                  <span title={f.path}>{f.path}</span>
                  <small className="jh-muted">
                    {bytes(f.size)}
                    {mtimes[f.path] ? ` · ${ago(mtimes[f.path] * 1000)}` : ''}
                  </small>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <h3>Saved documents</h3>
          {!summary ? (
            <Skeleton rows={3} />
          ) : summary.documents.length === 0 ? (
            <p className="jh-muted">No documents in the knowledge base.</p>
          ) : (
            <ul className="jh-mini">
              {summary.documents.map((d) => (
                <li key={d.id}>
                  <span>{d.title || d.filename}</span>
                  <small className="jh-muted">
                    {[d.mime, d.size_bytes ? bytes(d.size_bytes) : ''].filter(Boolean).join(' · ')}
                  </small>
                </li>
              ))}
            </ul>
          )}
          <button
            className="jh-btn sm"
            onClick={() => {
              onClose()
              go('knowledge')
            }}
          >
            Open knowledge base
          </button>
        </div>
      </div>
    </Modal>
  )
}

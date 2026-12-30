// Jiwa: this PC, driven by a sentence or one click. Simple commands are done directly on the PC in well under a second,
// work on the screen goes to the Jiwa app and is followed until it ends, and questions go to the AI. Several at once
// are fine (see useSkydive).
import {
  AppWindow,
  ArrowUp,
  BatteryMedium,
  Camera,
  Download,
  Folder,
  Gauge,
  HardDrive,
  House,
  Link2,
  ListChecks,
  Loader2,
  Lock,
  Mic,
  Monitor,
  Music,
  PanelTop,
  Power,
  PowerOff,
  Search,
  Settings2,
  SkipForward,
  Square,
  Sun,
  Volume1,
  Volume2,
  VolumeX,
  Wifi,
  XCircle,
  Youtube,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { deskVia, jiwaAction, pcApps, pcDo, useDeskStatus } from '../../lib/desktopAgents'
import { toast } from '../../lib/toast'
import { Turn } from '../jiwa-ai/JiwaAnswer'
import { Chip, Core, Panel, PulsePanel } from '../jiwa-ai/JiwaParts'
import '../jiwa-ai/jiwa-ai.css'
import { asksAi, pageCommand } from '../skydive/skydiveBrain'
import { DidYouSay, useCarefulVoice } from '../skydive/useCarefulVoice'
import { useSkydive, useSpeaker } from '../skydive/useSkydive'
import { useUltronVoice } from '../ultron/ultronTalk'
import '../ultron/deck.css'
import { DeskGate, KeyLine } from './DeskGate'
import { JiwaFlows } from './JiwaFlows'
import './desktop.css'
import './jiwa-look.css'
import './jiwa-page.css'

const TABS = [
  ['home', 'Home', House],
  ['apps', 'Apps', AppWindow],
  ['flows', 'Workflows', ListChecks],
  ['settings', 'Settings', Settings2],
]
// one click: icon, label, the command
const QUICK = [
  [Volume2, 'Volume 100', 'volume 100'],
  [Volume1, 'Volume 40', 'volume 40'],
  [VolumeX, 'Mute', 'mute'],
  [Sun, 'Brightness 70', 'brightness 70'],
  [Music, 'Play or pause', 'pause the music'],
  [SkipForward, 'Next song', 'next song'],
  [Camera, 'Screenshot', 'take a screenshot'],
  [Monitor, 'Show desktop', 'show desktop'],
  [Folder, 'Files', 'open file explorer'],
  [Download, 'Downloads', 'open downloads'],
  [Wifi, 'Wi-Fi', 'open wifi settings'],
  [Youtube, 'YouTube', 'open youtube'],
  [Gauge, 'How is my PC?', 'how is my pc'],
  [BatteryMedium, 'Battery', 'battery status'],
  [HardDrive, 'Free space', 'how much storage is left'],
  [Lock, 'Lock PC', 'lock the pc'],
]
const EXAMPLES = [
  'Open Chrome and set volume to 40',
  'Notepad kholo aur Hello Jiwa likho',
  'Search AI tutorials on YouTube',
  'Open Calculator and tell me today’s date',
]
const FIRST_APPS =
  /^(?:google chrome|microsoft edge|file explorer|notepad|calculator|visual studio code|whatsapp|word|excel|powerpoint|spotify|settings|paint|task manager)$/i
const ENV = { pages: { tasks: 'tasks', settings: 'settings', approvals: 'approvals' } }
const HUES = ['#7c3aed', '#2563eb', '#0891b2', '#059669', '#b45309', '#be185d', '#4f46e5']
const hueOf = (name) => HUES[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % HUES.length]

function useKept(key, first) {
  const [value, set] = useState(() => localStorage.getItem(key) || first)
  useEffect(() => localStorage.setItem(key, value), [key, value])
  return [value, set]
}

/** The apps opened from here most recently, on this device. */
function useRecentApps() {
  const [recent, setRecent] = useState(() => {
    try {
      const list = JSON.parse(localStorage.getItem('jiwa.recentApps') || '[]')
      return Array.isArray(list) ? list.filter((x) => typeof x === 'string') : []
    } catch {
      return []
    }
  })
  const used = useCallback((name) => {
    setRecent((old) => {
      const next = [name, ...old.filter((x) => x !== name)].slice(0, 8)
      localStorage.setItem('jiwa.recentApps', JSON.stringify(next))
      return next
    })
  }, [])
  return [recent, used]
}

export function JiwaPage({ go }) {
  const { status, error, refresh } = useDeskStatus(5000)
  const access = status?.access
  const jiwa = status?.jiwa
  const ready = Boolean(access?.enabled && jiwa?.installed)

  const [tab, setTab] = useState('home')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState('')
  const [apps, setApps] = useState({ list: null, error: '' })
  const [recent, used] = useRecentApps()
  const [listen, setListen] = useKept('jiwa.pcListen', 'push')
  const [speak, setSpeak] = useKept('jiwa.pcSpeak', 'on')
  const [autoStart, setAutoStart] = useKept('jiwa.autoStart', 'on')
  const aloud = speak === 'on'
  const { jv, prefs, setVoice } = useUltronVoice()
  const speaker = useSpeaker(jv)

  const { turns, run, stop, note, clear, active } = useSkydive({
    endpoint: '/api/jiwa/command',
    focus: 'assistant',
    setFocus: () => {},
    speaker,
    aloud,
    halted: false, // the server refuses PC work while the emergency stop is on, and says so
    go,
    pc: useCallback(async (q, signal) => pcDo(q, { isQuestion: asksAi(q), signal }), []),
    onDone: refresh,
  })

  const act = useCallback(
    async (action) => {
      setBusy(action)
      try {
        const r = await jiwaAction(action)
        toast.ok(r.message)
      } catch (err) {
        toast.err(err)
      } finally {
        setBusy('')
        void refresh()
      }
    },
    [refresh],
  )
  const stopAll = () => {
    stop()
    speaker.hush()
    void jiwaAction('stop').catch(() => {})
  }
  // Jiwa is started quietly once per visit, so work on the screen does not wait for it later
  const woke = useRef(false)
  const closed = ready && !status.stale && !jiwa.running
  useEffect(() => {
    if (!closed || autoStart !== 'on' || woke.current) return
    woke.current = true
    jiwaAction('wake')
      .catch(() => {})
      .finally(refresh)
  }, [closed, autoStart, refresh])

  const loadApps = useCallback(() => {
    setApps((a) => ({ ...a, error: '' }))
    pcApps()
      .then((list) => setApps({ list, error: '' }))
      .catch((e) =>
        setApps({
          list: null,
          error: e.status === 404 ? 'Autopilot on the PC is still updating. Try again soon.' : e.message,
        }),
      )
  }, [])
  useEffect(() => {
    if (ready) loadApps()
  }, [ready, loadApps])

  /** Commands for the page itself; everything else is work. */
  const handle = (raw, source = 'text') => {
    const q = String(raw || '')
      .replace(/^\s*(?:(?:hey|hi|ok|okay)\s+)?(?:jiwa|jeeva|jiva)\b[\s,:!-]*/i, '')
      .trim()
    if (!q) return
    forget()
    setTab('home')
    const c = pageCommand(q, ENV)
    const say = (line) => {
      note(q, line)
      if (aloud) void speaker.say(line)
    }
    if (c?.do === 'hush' || c?.do === 'stopAll') return stopAll()
    if (c?.do === 'clear') return clear()
    if (c?.do === 'page') return go(c.value)
    if (c?.do === 'listen') return setListen(c.value)
    if (c?.do === 'voiceOff' || c?.do === 'voiceOn') {
      speaker.hush()
      setSpeak(c.do === 'voiceOn' ? 'on' : 'off')
      return note(q, c.do === 'voiceOn' ? 'Voice is on.' : 'Voice is off.')
    }
    if (c?.do === 'louder' || c?.do === 'quieter') {
      const up = c.do === 'louder'
      setVoice({ volume: Math.max(20, Math.min(100, prefs.volume + (up ? 20 : -20))) })
      return say(up ? 'Louder now.' : 'Softer now.')
    }
    return void run(q, source)
  }
  const handleRef = useRef(handle)
  handleRef.current = handle
  const {
    voice,
    check,
    act: yes,
    dismiss,
    ignored,
    forget,
  } = useCarefulVoice({
    wake: 'jiwa',
    listen: ready ? listen : 'push',
    lang: localStorage.getItem('life.sttLang') || 'en-IN',
    env: ENV,
    jv,
    speaker,
    aloud,
    // with an open microphone, talk in the room must not move the mouse
    overheard: (q) => listen === 'always' && !/\b(?:jiwa|jeeva|jiva|jeewa)\b/i.test(q),
    onCommand: (q) => handleRef.current(q, 'voice'),
  })

  const openApp = (name) => {
    used(name)
    handle(`open ${name}`, 'button')
  }
  const submit = (e) => {
    e.preventDefault()
    jv.unlock()
    handle(text)
    setText('')
  }
  const mine = useMemo(() => {
    const list = apps.list || []
    return [...new Set([...recent.filter((a) => list.includes(a)), ...list.filter((a) => FIRST_APPS.test(a))])].slice(
      0,
      8,
    )
  }, [apps.list, recent])

  const hearing = voice.listening || voice.pushing
  const state = active ? 'thinking' : jv.speaking ? 'speaking' : hearing ? 'listening' : 'idle'
  const line =
    voice.interim ||
    (jiwa?.asking
      ? 'Jiwa is asking you something in its window on the PC.'
      : active
        ? `Working on ${active} request${active === 1 ? '' : 's'}. You can give the next one.`
        : listen === 'wake'
          ? 'Say “Hey Jiwa” and your command'
          : listen === 'always'
            ? 'Listening. Say “Jiwa” first for bigger tasks.'
            : hearing
              ? 'Listening…'
              : 'Hindi, English or Hinglish. Type or speak.')
  const via = deskVia()
  const spin = (name, Icon, size = 17) =>
    busy === name ? <Loader2 size={size} className="jx-spin" /> : <Icon size={size} />

  return (
    <div className="jx jd">
      <header className="jd-hero">
        <img src="/images/life-computer.webp" width={576} height={384} alt="" decoding="async" />
        <div className="jd-hero-text">
          <p className="jx-eyebrow">Your PC, by voice or one click</p>
          <h1>Jiwa</h1>
          <p className="jx-greet">Tell your PC what to do. Simple commands are done at once.</p>
          <div className="jx-chips">
            <Chip tone={!status ? 'wait' : access?.enabled ? 'ok' : 'warn'}>
              {!status
                ? 'Looking for your PC…'
                : !access?.enabled
                  ? 'PC not connected'
                  : via === 'relay'
                    ? `Linked PC${status.remote?.name ? `: ${status.remote.name}` : ''}`
                    : 'This PC connected'}
            </Chip>
            {ready && (
              <Chip tone={jiwa.running ? 'ok' : 'warn'}>
                {jiwa.running ? 'Jiwa is running' : woke.current ? 'Jiwa is starting' : 'Jiwa is closed'}
              </Chip>
            )}
            {ready && <Chip tone={jiwa.key ? 'ok' : 'warn'}>{jiwa.key ? 'Gemini Live' : 'Local commands only'}</Chip>}
          </div>
          {ready && (
            <div className="jd-row">
              <button type="button" className="jx-btn on" onClick={() => void act('open')} disabled={!!busy}>
                {spin('open', jiwa.running ? PanelTop : Power)} {jiwa.running ? 'Show Jiwa' : 'Open Jiwa'}
              </button>
              {jiwa.running && (
                <button type="button" className="jx-btn" onClick={() => void act('close')} disabled={!!busy}>
                  {spin('close', PowerOff)} Close Jiwa
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      <DeskGate access={access} error={!status && error} page="jiwa" onRetry={refresh} />
      {!status && !error && <div className="skeleton" style={{ height: 160 }} />}
      {access?.enabled && jiwa && !jiwa.installed && (
        <section className="jx-panel dk-gate">
          <XCircle size={20} aria-hidden="true" />
          <div>
            <h3>Jiwa is not installed on this PC</h3>
            <p className="jx-muted">
              Autopilot looks for it in <code>{jiwa.dir}</code>. Clone github.com/AryaBandhu/jiwa there and run{' '}
              <code>npm ci --ignore-scripts</code> then <code>node node_modules/electron/install.js</code>, or set{' '}
              <code>JIWA_DIR</code> in backend/.env.
            </p>
          </div>
        </section>
      )}

      {ready && (
        <>
          <div className="jd-tabs" role="navigation" aria-label="Jiwa">
            {TABS.map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                className={tab === id ? 'on' : ''}
                aria-current={tab === id ? 'page' : undefined}
                onClick={() => setTab(id)}
              >
                <Icon size={17} aria-hidden="true" /> {label}
              </button>
            ))}
          </div>

          {tab === 'home' && (
            <div className="jx-grid">
              <section className="jx-panel jx-chat" aria-label="Commands for your PC">
                <div className="jx-chat-head">
                  <Core state={state} />
                  <div className="jx-chat-title">
                    <h2>What can I do for you?</h2>
                    <p aria-live="polite">{line}</p>
                  </div>
                  <div className="jx-chat-tools">
                    <select value={listen} onChange={(e) => setListen(e.target.value)} aria-label="How Jiwa listens">
                      <option value="push">Push to talk</option>
                      <option value="wake">“Hey Jiwa”</option>
                      <option value="always">Always listening</option>
                    </select>
                    <button
                      type="button"
                      className="jx-icon"
                      onClick={() => {
                        if (aloud) speaker.hush()
                        setSpeak(aloud ? 'off' : 'on')
                      }}
                      aria-pressed={aloud}
                      aria-label={aloud ? 'Spoken replies on' : 'Spoken replies off'}
                      title={aloud ? 'Spoken replies on' : 'Spoken replies off'}
                    >
                      {aloud ? <Volume2 size={18} /> : <VolumeX size={18} />}
                    </button>
                  </div>
                </div>
                <form className="jx-composer" onSubmit={submit}>
                  <button
                    type="button"
                    className={`jx-mic ${hearing ? 'on' : ''}`}
                    onClick={() => {
                      jv.unlock()
                      if (voice.pushing) voice.stopListening()
                      else voice.listenOnce()
                    }}
                    disabled={!voice.sttSupported || voice.blocked}
                    title={voice.sttSupported ? 'Speak a command' : 'Voice input needs Chrome or Edge'}
                    aria-label="Speak"
                  >
                    <Mic size={20} />
                  </button>
                  <input
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="Open any app, change the volume, type, search…"
                    aria-label="Command for Jiwa"
                    maxLength={2000}
                    autoComplete="off"
                  />
                  {(active > 0 || jv.speaking) && (
                    <button type="button" className="jx-icon" onClick={stopAll} aria-label="Stop" title="Stop">
                      <Square size={16} />
                    </button>
                  )}
                  <button type="submit" className="jx-send" disabled={!text.trim()} aria-label="Send">
                    <ArrowUp size={19} />
                  </button>
                </form>
                <DidYouSay {...{ check, act: yes, dismiss }} cls={{ box: 'jx-ask', row: 'jx-row', button: 'jx-btn' }} />
                {voice.error && <p className="jx-note t-warn">{voice.error}</p>}
                {ignored && listen === 'wake' && (
                  <p className="jx-note">Heard “{ignored}”. Start with “Hey Jiwa” so I know it is for me.</p>
                )}
                {listen !== 'push' && (
                  <p className="jx-note">
                    Your browser turns speech into text, and may use its maker’s servers for that. “Push to talk” keeps
                    the microphone off.
                  </p>
                )}

                {turns.length === 0 ? (
                  <div className="jd-examples" aria-label="Examples">
                    {EXAMPLES.map((x) => (
                      <button key={x} type="button" onClick={() => handle(x, 'button')}>
                        {x}
                      </button>
                    ))}
                  </div>
                ) : (
                  <>
                    <div className="jx-turns jd-turns" aria-live="polite" aria-label="Sent to Jiwa" role="log">
                      {[...turns].reverse().map((t) => (
                        <Turn
                          key={t.id}
                          turn={t}
                          go={go}
                          again={(q) => handle(q)}
                          stop={(id) => {
                            stop(id)
                            void jiwaAction('stop').catch(() => {})
                          }}
                          setHud={() => {}}
                          onChange={refresh}
                        />
                      ))}
                    </div>
                    {active === 0 && (
                      <button type="button" className="jx-btn jx-new" onClick={clear}>
                        Clear the list
                      </button>
                    )}
                  </>
                )}

                <h3 className="jd-h3">One click</h3>
                <div className="jd-quick">
                  {QUICK.map(([Icon, label, command]) => (
                    <button key={label} type="button" onClick={() => handle(command, 'button')}>
                      <Icon size={20} aria-hidden="true" /> {label}
                    </button>
                  ))}
                </div>
              </section>

              <div className="jx-side">
                <Panel
                  icon={AppWindow}
                  title="My apps"
                  action={
                    <button type="button" className="jx-btn" onClick={() => setTab('apps')}>
                      {apps.list ? `All ${apps.list.length}` : 'All apps'}
                    </button>
                  }
                >
                  <AppsState apps={apps} retry={loadApps} />
                  <AppGrid list={mine} open={openApp} />
                </Panel>
                {via !== 'relay' && <PulsePanel here />}
              </div>
            </div>
          )}

          {tab === 'apps' && <AllApps apps={apps} retry={loadApps} open={openApp} />}

          {tab === 'flows' && (
            <div className="jw-win jd-win">
              <JiwaFlows />
            </div>
          )}

          {tab === 'settings' && (
            <div className="jx-grid">
              <Panel icon={Link2} title="Jiwa’s AI">
                <p>
                  {jiwa.key
                    ? 'Gemini Live is connected. Jiwa uses the Gemini key saved in Autopilot for work on the screen.'
                    : 'No Gemini key yet, so only the built-in commands work.'}
                </p>
                <KeyLine hasKey={jiwa.key} go={go} what="Jiwa's AI" />
                <div className="jd-row">
                  <button type="button" className="jx-btn" onClick={() => void act('settings')} disabled={!!busy}>
                    {spin('settings', Settings2)} Open Jiwa’s own settings
                  </button>
                </div>
              </Panel>
              <Panel icon={Mic} title="Start and listening">
                <label className="jd-check">
                  <input
                    type="checkbox"
                    checked={autoStart === 'on'}
                    onChange={(e) => setAutoStart(e.target.checked ? 'on' : 'off')}
                  />
                  Start Jiwa quietly when I open this page
                </label>
                <p className="jx-muted">Jiwa can also listen with the PC’s own microphone, useful from your phone.</p>
                <div className="jd-row">
                  <button type="button" className="jx-btn" onClick={() => void act('listen')} disabled={!!busy}>
                    {spin('listen', Mic)} Use the PC’s microphone
                  </button>
                </div>
                <p className="jx-muted">Jiwa asks you first before anything that sends, buys, moves or deletes.</p>
              </Panel>
            </div>
          )}
        </>
      )}
    </div>
  )
}

function AppsState({ apps, retry }) {
  if (apps.error)
    return (
      <div className="jd-row">
        <span className="jx-muted">{apps.error}</span>
        <button type="button" className="jx-btn" onClick={retry}>
          Try again
        </button>
      </div>
    )
  return apps.list ? null : <p className="jx-muted">Reading your apps…</p>
}

function AppGrid({ list, open }) {
  return (
    <div className="jd-apps">
      {list.map((a) => (
        <button key={a} type="button" onClick={() => open(a)} title={`Open ${a}`}>
          <i style={{ '--h': hueOf(a) }} aria-hidden="true">
            {a[0].toUpperCase()}
          </i>
          <span>{a}</span>
        </button>
      ))}
    </div>
  )
}

/** Every app installed on the PC: type a few letters, Enter opens the first one. */
function AllApps({ apps, retry, open }) {
  const [find, setFind] = useState('')
  const q = find.trim().toLowerCase()
  const found = (apps.list || []).filter((a) => a.toLowerCase().includes(q))
  return (
    <Panel
      icon={AppWindow}
      title="All apps on this PC"
      action={apps.list && <span className="jx-muted">{found.length}</span>}
    >
      <form
        className="jd-find"
        onSubmit={(e) => {
          e.preventDefault()
          if (q && found[0]) open(found[0])
        }}
      >
        <Search size={18} aria-hidden="true" />
        <input
          value={find}
          onChange={(e) => setFind(e.target.value)}
          placeholder="Find an app. Enter opens the first one."
          aria-label="Find an app"
        />
      </form>
      <AppsState apps={apps} retry={retry} />
      {apps.list && !found.length && <p className="jx-muted">No app with that name is installed.</p>}
      <AppGrid list={found} open={open} />
    </Panel>
  )
}

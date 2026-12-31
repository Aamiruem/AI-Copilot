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
  Sun,
  Volume1,
  Volume2,
  VolumeX,
  Wifi,
  XCircle,
  Youtube,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { deskVia, jiwaAction, jiwaFlows, pcApps, pcDo, useDeskStatus } from '../../lib/desktopAgents'
import { getTheme, onThemeChange, setThemeMode } from '../../lib/theme'
import { toast } from '../../lib/toast'
import { Turn } from '../jiwa-ai/JiwaAnswer'
import { Panel, PulsePanel } from '../jiwa-ai/JiwaParts'
import '../jiwa-ai/jiwa-ai.css'
import { asksAi, pageCommand } from '../skydive/skydiveBrain'
import { DidYouSay, useCarefulVoice } from '../skydive/useCarefulVoice'
import { turnStatus, useSkydive, useSpeaker } from '../skydive/useSkydive'
import { useUltronVoice } from '../ultron/ultronTalk'
import '../ultron/deck.css'
import { DeskGate, KeyLine } from './DeskGate'
import { JiwaFlows } from './JiwaFlows'
import { Rail, VoiceTab, Wave } from './JiwaHome'
import { findFlow, JIWA_ENV as ENV } from './jiwaVoice'
import './desktop.css'
import './jiwa-look.css'
import './jiwa-page.css'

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
  ['Take a note', 'open notepad'],
  ['Show controls', 'show numbers'],
  ['Find a video', 'search AI tutorials on youtube'],
]
const FIRST_APPS =
  /^(?:google chrome|microsoft edge|file explorer|notepad|calculator|visual studio code|whatsapp|word|excel|powerpoint|spotify|settings|paint|task manager)$/i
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
  const [theme, setTheme] = useState(() => getTheme().mode)
  useEffect(() => onThemeChange((t) => setTheme(t.mode)), [])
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
  const setBar = async (on) => {
    const now = jiwa?.running ? (jiwa.bar ?? null) : null
    if (now === null) {
      // this Jiwa cannot say whether its bar is there: it can be brought up, not hidden
      if (on === false) return 'Close Jiwa and open it again once, then I can hide its floating bar.'
      return (await jiwaAction('open')).message
    }
    if (now === on) return `The floating bar is already ${on ? 'on' : 'off'}.`
    await jiwaAction('bar')
    setTimeout(refresh, 300)
    return `Floating bar ${now ? 'off' : 'on'}.`
  }
  const pressBar = () => {
    setBusy('bar')
    void setBar()
      .catch((e) => toast.err(e))
      .finally(() => setBusy(''))
  }
  const runFlow = async (name) => {
    const { flows } = await jiwaFlows.list()
    const flow = findFlow(flows, name)
    if (!flow) {
      setTab('tasks')
      return `I have no workflow called ${name}. These are the ones you saved.`
    }
    if (flow.input_names.some((n) => !flow.inputs[n])) {
      setTab('tasks')
      return `${flow.name} needs some details first. Press Run and fill them in.`
    }
    await jiwaFlows.run(flow.id, flow.inputs)
    return `${flow.name} started.`
  }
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
    const c = pageCommand(q, ENV)
    const say = (line) => {
      note(q, line)
      if (aloud) void speaker.say(line)
    }
    const later = (job) =>
      void job.then(say).catch((e) => {
        note(q, e.message)
        toast.err(e)
      })
    switch (c?.do) {
      case 'hush':
      case 'stopAll':
        return stopAll()
      case 'clear':
        return clear()
      case 'page':
        return go(c.value)
      case 'tab':
        return setTab(c.value)
      case 'help':
        setTab('voice')
        return say('These are the things you can say.')
      case 'theme':
        setThemeMode(c.value)
        return say(
          c.value === 'system' ? 'The theme follows Windows.' : `${c.value === 'dark' ? 'Dark' : 'Light'} theme.`,
        )
      case 'listen':
        setListen(c.value)
        return say(c.value === 'push' ? 'The microphone is off.' : 'I am listening.')
      case 'voiceOff':
      case 'voiceOn':
        speaker.hush()
        setSpeak(c.do === 'voiceOn' ? 'on' : 'off')
        return note(q, c.do === 'voiceOn' ? 'Voice is on.' : 'Voice is off.')
      case 'louder':
      case 'quieter':
        setVoice({ volume: Math.max(20, Math.min(100, prefs.volume + (c.do === 'louder' ? 20 : -20))) })
        return say(c.do === 'louder' ? 'Louder now.' : 'Softer now.')
      case 'volume':
        setVoice({ volume: c.value })
        return say(`My voice is at ${c.value}%.`)
      case 'act':
        return later(
          jiwaAction(c.value).then((r) => {
            void refresh()
            return r.message
          }),
        )
      case 'bar':
        return later(setBar(c.value))
      case 'flow':
        return later(runFlow(c.value))
      default:
    }
    setTab('home')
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
    quick: true,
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
  const handsFree = listen !== 'push' && !voice.blocked
  const title = voice.interim
    ? `“${voice.interim}”`
    : active
      ? 'Working…'
      : voice.pushing
        ? 'Listening…'
        : 'What shall we do today?'
  const hint = jiwa?.asking
    ? 'Jiwa is asking you something in its window on the PC.'
    : active
      ? 'You can give the next one already.'
      : listen === 'wake'
        ? 'Say “Hey Jiwa” and your command.'
        : listen === 'always'
          ? 'Listening. Say “Jiwa” first for bigger tasks.'
          : 'Speak naturally or type a task.'
  const talk = () => {
    jv.unlock()
    if (voice.pushing) voice.stopListening()
    else voice.listenOnce()
  }
  const toggleHands = () => {
    jv.unlock()
    setListen(listen === 'push' ? 'wake' : 'push')
  }
  // Esc is Stop, as in Jiwa's own window
  const canStop = active > 0 || jv.speaking || voice.pushing
  const stopRef = useRef(null)
  stopRef.current = () => {
    if (voice.pushing) voice.stopListening()
    stopAll()
  }
  useEffect(() => {
    if (!canStop) return undefined
    const onKey = (e) => e.key === 'Escape' && !e.defaultPrevented && stopRef.current()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canStop])

  const via = deskVia()
  const spin = (name, Icon, size = 17) =>
    busy === name ? <Loader2 size={size} className="jx-spin" /> : <Icon size={size} />
  const latest = turns.at(-1)
  const onHome = turns.filter((t) => t === latest || turnStatus(t) === 'wait').reverse()
  const list = (some) => (
    <div className="jx-turns jd-turns" aria-live="polite" aria-label="Sent to Jiwa" role="log">
      {some.map((t) => (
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
  )
  const where = !status
    ? 'Looking for your PC…'
    : via === 'relay'
      ? `Linked PC${status.remote?.name ? `: ${status.remote.name}` : ''}`
      : 'This PC connected'
  const jiwaState = jiwa?.running ? 'Jiwa is running' : woke.current ? 'Jiwa is starting' : 'Jiwa is closed'

  return (
    <div className="jx jd">
      <DeskGate access={access} error={!status && error} page="jiwa" onRetry={refresh} />
      {!status && !error && <div className="skeleton" style={{ height: 420 }} />}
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
        <div className="jw-win">
          <Rail
            tab={tab}
            setTab={setTab}
            working={active}
            bar={jiwa.running ? jiwa.bar : null}
            onBar={pressBar}
            busy={!!busy}
            theme={theme}
            setTheme={setThemeMode}
          />
          <main className="jw-main">
            <header className="jw-top">
              <button type="button" className="jw-model" onClick={() => setTab('models')}>
                {jiwa.key ? 'Gemini Live' : 'Local commands'}
              </button>
              <span className="jw-push" />
              {handsFree && <span className="jw-hands">Hands-free</span>}
              <button
                type="button"
                className="jw-plain"
                onClick={toggleHands}
                disabled={!voice.sttSupported}
                aria-pressed={handsFree}
                title={handsFree ? 'Turn hands-free listening off' : 'Listen for “Hey Jiwa”'}
              >
                {hearing ? 'Mic on' : 'Mic off'}
              </button>
              <button type="button" className="jw-stop" onClick={() => stopRef.current()}>
                ■ Stop <kbd>Esc</kbd>
              </button>
            </header>

            {tab === 'home' && (
              <section className="jw-home">
                <div className="jw-center">
                  <Wave on={active > 0 || hearing || jv.speaking} />
                  <h1>{title}</h1>
                  <p aria-live="polite">{hint}</p>
                  <form className="jw-ask" onSubmit={submit}>
                    <input
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      placeholder="Tell Jiwa what to do…"
                      aria-label="Command for Jiwa"
                      maxLength={2000}
                      autoComplete="off"
                    />
                    <button
                      type="button"
                      className={`jw-mic ${voice.pushing ? 'on' : ''}`}
                      onClick={talk}
                      disabled={!voice.sttSupported}
                      title={voice.sttSupported ? 'Speak a command' : 'Voice input needs Chrome or Edge'}
                      aria-label="Speak"
                    >
                      <Mic size={19} />
                    </button>
                    <button type="submit" className="jw-send" disabled={!text.trim()} title="Send" aria-label="Send">
                      <ArrowUp size={19} />
                    </button>
                  </form>
                  <DidYouSay
                    {...{ check, act: yes, dismiss }}
                    cls={{ box: 'jx-ask', row: 'jx-row', button: 'jx-btn' }}
                  />
                  {voice.error && <p className="jw-warn">{voice.error}</p>}
                  {ignored && listen === 'wake' && (
                    <p className="jw-small">Heard “{ignored}”. Start with “Hey Jiwa” so I know it is for me.</p>
                  )}
                  <div className="jw-examples" aria-label="Examples">
                    {EXAMPLES.map(([label, command]) => (
                      <button key={label} type="button" onClick={() => handle(command, 'button')}>
                        {label}
                      </button>
                    ))}
                  </div>
                  {listen === 'push' && voice.sttSupported && (
                    <button type="button" className="jw-wake" onClick={toggleHands}>
                      Enable “Hey Jiwa”
                    </button>
                  )}
                  {onHome.length > 0 && list(onHome)}
                </div>
                <footer className="jw-foot">
                  <span>{where}</span>
                  <button type="button" onClick={() => setTab(latest ? 'history' : 'settings')}>
                    {latest ? `Last: ${latest.q}` : jiwaState} ›
                  </button>
                </footer>
              </section>
            )}

            {tab === 'voice' && (
              <VoiceTab
                listen={listen}
                setListen={(v) => {
                  jv.unlock()
                  setListen(v)
                }}
                aloud={aloud}
                setAloud={(on) => {
                  if (!on) speaker.hush()
                  setSpeak(on ? 'on' : 'off')
                }}
                supported={voice.sttSupported}
                error={voice.error}
                onSay={(x) => handle(x, 'button')}
              />
            )}

            {tab === 'models' && (
              <section className="jw-section">
                <h1>Connections</h1>
                <p>What Jiwa uses to understand you and your screen.</p>
                <article>
                  <small>Current connection</small>
                  <h3>{jiwa.key ? 'Gemini Live' : 'Local commands'}</h3>
                  <p>
                    {jiwa.key
                      ? 'Jiwa uses the Gemini key saved in Autopilot for work on the screen. Everyday commands need no AI.'
                      : 'No Gemini key yet, so only the built-in commands work.'}
                  </p>
                  <KeyLine hasKey={jiwa.key} go={go} what="Jiwa's AI" />
                </article>
                <article>
                  <small>Your PC</small>
                  <h3>{where}</h3>
                  <p>{jiwaState}.</p>
                </article>
              </section>
            )}

            {tab === 'tasks' && <JiwaFlows />}

            {tab === 'history' && (
              <section className="jw-section">
                <div className="jd-row">
                  <h1>Activity</h1>
                  <span className="jw-push" />
                  {turns.length > active && (
                    <button type="button" onClick={clear}>
                      Clear
                    </button>
                  )}
                </div>
                <p>What you asked since you opened this page, with the time each one took.</p>
                {turns.length ? list([...turns].reverse()) : <article>Nothing yet.</article>}
                {via !== 'relay' && <PulsePanel here />}
              </section>
            )}

            {tab === 'apps' && (
              <section className="jw-section jw-wide">
                <h1>Apps</h1>
                <p>One click, or say “open” and the name.</p>
                <h3 className="jd-h3">Quick controls</h3>
                <div className="jd-quick">
                  {QUICK.map(([Icon, label, command]) => (
                    <button key={label} type="button" onClick={() => handle(command, 'button')}>
                      <Icon size={20} aria-hidden="true" /> {label}
                    </button>
                  ))}
                </div>
                {mine.length > 0 && <h3 className="jd-h3">My apps</h3>}
                <AppGrid list={mine} open={openApp} />
                <h3 className="jd-h3">All apps</h3>
                <AllApps apps={apps} retry={loadApps} open={openApp} />
              </section>
            )}

            {tab === 'settings' && (
              <section className="jw-section">
                <h1>Settings</h1>
                <p>{jiwaState}.</p>
                <article>
                  <h3>The Jiwa app</h3>
                  <p>It does the work on your screen. Everyday commands also work while it is closed.</p>
                  <div className="jd-row">
                    <button type="button" className="jw-primary" onClick={() => void act('open')} disabled={!!busy}>
                      {spin('open', jiwa.running ? PanelTop : Power)} {jiwa.running ? 'Show Jiwa' : 'Open Jiwa'}
                    </button>
                    {jiwa.running && (
                      <button type="button" onClick={() => void act('close')} disabled={!!busy}>
                        {spin('close', PowerOff)} Close Jiwa
                      </button>
                    )}
                    <button type="button" onClick={() => void act('settings')} disabled={!!busy}>
                      {spin('settings', Settings2)} Jiwa’s own settings
                    </button>
                  </div>
                  <label className="jd-check">
                    <input
                      type="checkbox"
                      checked={autoStart === 'on'}
                      onChange={(e) => setAutoStart(e.target.checked ? 'on' : 'off')}
                    />
                    Start Jiwa quietly when I open this page
                  </label>
                </article>
                <article>
                  <h3>The PC’s own microphone</h3>
                  <p>Jiwa can listen on the PC itself, useful when you are here from your phone.</p>
                  <button type="button" onClick={() => void act('listen')} disabled={!!busy}>
                    {spin('listen', Mic)} Use the PC’s microphone
                  </button>
                </article>
                <p>Jiwa asks you first before anything that sends, buys, moves or deletes.</p>
              </section>
            )}
          </main>
        </div>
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

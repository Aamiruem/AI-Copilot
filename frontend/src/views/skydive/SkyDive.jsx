// SkyDive AI: "one AI, one interface" inside Autopilot. Say or type anything, several things at once if you like. PC work
// runs on this computer through Jiwa in milliseconds, everything else is answered by the ULTRON engine as persona
// "skydive", and separate tasks run side by side (useSkydive.js). Commands for the page itself ("louder", "stop") need
// no server at all (skydiveBrain.js). Around it: measured status, PC control, saved workflows, every module, the three
// permission levels and one global STOP. Every status shown is measured; nothing is assumed.
import {
  BrainCircuit,
  LayoutGrid,
  Loader2,
  Mic,
  MicOff,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Markdown } from '../../components/Markdown'
import { api } from '../../lib/api'
import { deskVia, jiwaAction, useDeskStatus } from '../../lib/desktopAgents'
import { toast } from '../../lib/toast'
import { useVoiceCommand } from '../../lib/useVoiceCommand'
import { Result } from '../ultron/UltronDeck'
import { MODES, modeOf } from '../ultron/UltronModes'
import { spokenForm, useUltronVoice } from '../ultron/ultronTalk'
import '../ultron/deck.css'
import { PcTools } from './PcTools'
import {
  deskFacts,
  mergeHealth,
  mergeModules,
  mergePerms,
  pageCommand,
  SKYDIVE_VOICE,
  understand,
  unfinished,
  yesNo,
} from './skydiveBrain'
import {
  AccessPanel,
  ActivityPanel,
  AppsPanel,
  AutomationPanel,
  DesktopPanel,
  Panel,
  PermissionsPanel,
  PulsePanel,
  SetupPanel,
  StatusPanel,
  took,
  TrailPanel,
  usePulse,
} from './SkydivePanels'
import { onThisPc, SkydiveOS } from './SkydiveOS'
import { SkyHero } from './SkyHero'
import { turnStatus, useSkydive, useSpeaker } from './useSkydive'
import { BOOSTS, voiceName, VoicePanel } from './VoicePanel'
import './skydive.css'

const TABS = [
  ['assistant', 'Talk'],
  ['overview', 'Mission Control'],
  ['control', 'PC & automations'],
  ['social', 'Social studio'],
  ['rag', 'Memory'],
  ['ailab', 'AI lab'],
  ['system', 'System'],
]
// tabs that show a part working directly on this PC (SkydiveOS), and the name that part has there
const ON_PC = { overview: 'overview', control: 'pc', social: 'social', rag: 'rag', ailab: 'ailab' }
const TRY = [
  ['Two at once', 'Open Chrome and tell me today’s top AI news'],
  ['On this PC', 'Open notepad and type Hello from SkyDive'],
  ['Plan', 'Plan my day: tasks, meetings and a focus block'],
  ['हिन्दी', 'Mere aaj ke tasks batao'],
  ['Code', 'Explain this error and how to fix it: ModuleNotFoundError'],
  ['Write', 'Write a polite reply declining a meeting'],
]
// dashboard tiles: count key, label, page it opens
const TILES = [
  ['conversations', 'Conversations', 'workspace'],
  ['open_tasks', 'Open tasks', 'tasks'],
  ['running', 'Running jobs', 'jobs'],
  ['approvals', 'Waiting approval', 'approvals'],
  ['documents', 'Documents', 'knowledge'],
  ['memories', 'Memories', 'memory'],
  ['unread', 'Notifications', 'notifications'],
]
// what people call the pages when they say "open the ... page"
const PAGES = {
  tasks: 'tasks',
  task: 'tasks',
  calendar: 'life',
  jobs: 'jobs',
  automation: 'jobs',
  approvals: 'approvals',
  documents: 'knowledge',
  knowledge: 'knowledge',
  memory: 'memory',
  notifications: 'notifications',
  social: 'social',
  crm: 'crm',
  security: 'cyber',
  models: 'models',
  'ai models': 'models',
  settings: 'settings',
  jiwa: 'jiwa',
  jarvis: 'jarvis',
  ultron: 'ultron',
  chat: 'workspace',
}
// "open mission control", "social studio kholo": the tabs of this page
const TAB_NAMES = {
  talk: 'assistant',
  'mission control': 'overview',
  'pc control': 'control',
  'pc tools': 'control',
  automations: 'control',
  'social studio': 'social',
  'my memory': 'rag',
  'ai lab': 'ailab',
  system: 'system',
  'system status': 'system',
}
const SAY = { pages: PAGES, tabs: TAB_NAMES, modes: MODES }
const HELP = `**Say or type, no waiting:**

- *Voice:* “louder”, “softer”, “your volume 60”, “speak faster”, “change voice”, “repeat”, “voice off”
- *Control:* “stop”, “stop everything”, “clear chat”, “always listen”, “mic off”
- *Go:* “open the tasks page”, “developer mode”
- *PC:* “open Chrome”, “volume 100”, “take a screenshot”, “wifi settings kholo”
- *Several at once:* “open Chrome and tell me today’s news”`

function useStored(key, initial) {
  const [v, set] = useState(() => localStorage.getItem(key) ?? initial)
  useEffect(() => localStorage.setItem(key, v), [key, v])
  return [v, set]
}

export function SkyDive({ go }) {
  const [boot, setBoot] = useState(null)
  const [rawHealth, setHealth] = useState(null)
  const [rawMods, setMods] = useState(null)
  const [rawPerms, setPerms] = useState(null)
  const [focusRaw, setFocusRaw] = useStored('skydive.focus', 'assistant')
  const focus = modeOf(focusRaw).id
  const setFocus = useCallback((id) => setFocusRaw(modeOf(id).id), [setFocusRaw])
  const [speak, setSpeak] = useStored('skydive.speak', 'on')
  const speakOn = speak !== 'off'
  // Listening is never on by itself: the person switches voice control on here, and the choice is kept.
  const [listen, setListen] = useStored('skydive.listen', 'push')
  const [lang, setLang] = useStored('skydive.lang', localStorage.getItem('life.sttLang') || 'en-IN')
  const [wakeJiwa, setWakeJiwa] = useStored('skydive.wakeJiwa', 'on')
  const [tabRaw, setTab] = useStored('skydive.tab', 'assistant')
  const local = onThisPc()
  const tabs = TABS.filter(([id]) => local || id === 'control' || !ON_PC[id])
  const tab = tabs.some(([id]) => id === tabRaw) ? tabRaw : 'assistant'
  // The PC part is loaded when first needed and then kept, so every later change of tab is instant.
  const [pcSection, setPcSection] = useState('')
  useEffect(() => {
    if (local && ON_PC[tab]) setPcSection(ON_PC[tab])
  }, [local, tab])
  const [text, setText] = useState('')
  const [tick, setTick] = useState(0)
  const [stopping, setStopping] = useState(false)
  const [showVoice, setShowVoice] = useState(false)
  const [ignored, setIgnored] = useState('')
  const [check, setCheck] = useState(null) // an unclear spoken request, waiting for yes or no
  const half = useRef({ text: '', timer: 0 })
  const lastHeard = useRef({ q: '', at: 0 })
  const { jv, prefs, setVoice, catalog } = useUltronVoice('skydive.voice', SKYDIVE_VOICE)
  const speaker = useSpeaker(jv)
  const pulse = usePulse()
  const desk = useDeskStatus(8000)
  const listRef = useRef(null)
  const handleRef = useRef(null)

  // what the page really reaches (the PC bridge or your linked PC) corrects what the server can see from where it is
  const facts = useMemo(() => deskFacts(desk.status), [desk.status])
  const health = useMemo(() => mergeHealth(rawHealth, facts), [rawHealth, facts])
  const mods = useMemo(() => mergeModules(rawMods, facts), [rawMods, facts])
  const perms = useMemo(() => mergePerms(rawPerms, facts), [rawPerms, facts])
  const halted = health?.halted

  // 'ok' | 'updating' (the server does not have SkyDive yet, e.g. while a new version deploys) | 'down'
  const [server, setServer] = useState('ok')
  const loadHealth = useCallback(
    () =>
      api('/api/skydive/health')
        .then((h) => {
          setHealth(h)
          setServer('ok')
        })
        .catch((e) => setServer(e.status === 404 ? 'updating' : 'down')),
    [],
  )
  // Everything the page needs once; what failed is fetched again every 10 s, so a page opened during a deploy
  // or a restart fills itself in as soon as the server answers.
  const need = useRef({ boot: true, mods: true, perms: true })
  useEffect(() => {
    let alive = true
    const load = () => {
      const n = need.current
      const get = (key, url, set) =>
        n[key] &&
        api(url)
          .then((r) => {
            if (!alive) return
            n[key] = false
            set(r)
          })
          .catch(() => {})
      get('boot', '/api/skydive/boot?check=false', setBoot)
      get('mods', '/api/skydive/modules', (r) => setMods(r.modules))
      get('perms', '/api/skydive/permissions', setPerms)
    }
    load()
    const id = setInterval(() => {
      const n = need.current
      if (n.boot || n.mods || n.perms) load()
      else clearInterval(id)
    }, 10000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [])
  useEffect(() => {
    void loadHealth()
    const id = setInterval(() => !document.hidden && loadHealth(), 15000)
    return () => clearInterval(id)
  }, [loadHealth, tick])

  // Start Jiwa quietly once per visit, so the first PC command does not wait for it. Only on the PC itself: opening
  // this page on a phone starts nothing at home.
  const woke = useRef(false)
  const closed = facts && desk.status?.jiwa?.installed && !facts.jiwaOk && !desk.status.stale
  const { refresh: refreshDesk } = desk
  useEffect(() => {
    if (!closed || halted !== false || wakeJiwa === 'off' || woke.current || deskVia() === 'relay') return
    woke.current = true
    jiwaAction('wake')
      .then(refreshDesk)
      .catch(() => {}) // an older PC part: the first PC command starts it
  }, [closed, halted, wakeJiwa, refreshDesk])

  const { turns, run, stop, note, clear, active } = useSkydive({
    focus,
    setFocus,
    speaker,
    aloud: speakOn,
    halted,
    go,
    onDone: useCallback(() => setTick((t) => t + 1), []),
  })

  const stopAll = async () => {
    setStopping(true)
    stop()
    speaker.hush()
    try {
      const r = await api('/api/skydive/stop', { method: 'POST', json: {} })
      toast.ok(r.message)
    } catch (err) {
      toast.err(err.message)
    } finally {
      // the server cannot reach this PC from the online site, so the page stops Jiwa itself
      if (facts?.jiwaOk && deskVia() !== 'api') await jiwaAction('stop').catch(() => {})
      setStopping(false)
      setTick((t) => t + 1)
    }
  }
  const resume = async () => {
    try {
      await api('/api/skydive/resume', { method: 'POST' })
      toast.ok('Resumed. Background work can start again.')
    } catch (err) {
      toast.err(err.message)
    } finally {
      setTick((t) => t + 1)
    }
  }

  const doPage = (c, q) => {
    const reply = (line, shown = line) => {
      note(q, shown)
      if (speakOn && c.do !== 'voiceOff') void speaker.say(line)
    }
    const level = BOOSTS.findIndex(([id]) => id === prefs.boost)
    switch (c.do) {
      case 'hush':
        stop()
        speaker.hush()
        if (active && facts?.jiwaOk) void jiwaAction('stop').catch(() => {})
        return undefined
      case 'stopAll':
        return void stopAll()
      case 'louder':
        if (prefs.volume < 100) setVoice({ volume: Math.min(100, prefs.volume + 20) })
        else if (level < BOOSTS.length - 1) setVoice({ boost: BOOSTS[level + 1][0] })
        else if (facts && !halted) return void run('volume 100')
        else return reply('This is my loudest. Please turn up the speaker.')
        return reply('Louder now.')
      case 'quieter':
        if (prefs.volume > 40) setVoice({ volume: prefs.volume - 20 })
        else if (level > 0) setVoice({ boost: BOOSTS[level - 1][0] })
        return reply('Softer now.')
      case 'volume':
        setVoice({ volume: Math.max(10, c.value) })
        return reply(`My volume is ${Math.max(10, c.value)}.`)
      case 'faster':
      case 'slower':
        setVoice({ rate: Math.max(-20, Math.min(40, prefs.rate + (c.do === 'faster' ? 12 : -12))) })
        return reply(c.do === 'faster' ? 'Speaking faster.' : 'Speaking slower.')
      case 'voiceOff':
        speaker.hush()
        setSpeak('off')
        return reply('Voice is off. Say or type “voice on” to hear me again.')
      case 'voiceOn':
        setSpeak('on')
        note(q, 'Voice is on.')
        return void speaker.say('Voice is on.')
      case 'nextVoice': {
        const all = catalog?.personas || []
        const next = all[(all.findIndex((p) => p.id === prefs.persona) + 1) % (all.length || 1)]
        if (!next) return reply('The voices are still loading. Try again in a moment.')
        setVoice({ persona: next.id })
        note(q, `Voice: ${voiceName(next.label)}`)
        // spoken after the new voice is in place
        return void setTimeout(() => speakOn && speaker.say(`This is my ${voiceName(next.label)} voice.`), 60)
      }
      case 'repeat': {
        const last = turns.flatMap((t) => t.parts).findLast((p) => p.r?.reply && !p.r.page)
        return void speaker.say(last ? spokenForm(last.r.reply, true) : 'There is nothing to repeat yet.')
      }
      case 'clear':
        return void clear()
      case 'listen':
        setListen(c.value)
        return reply(c.value === 'push' ? 'The mic is off.' : 'I am always listening now.')
      case 'mode':
        setFocus(c.value)
        return reply(`${c.label} mode.`)
      case 'tab':
        setTab(tabs.some(([id]) => id === c.value) ? c.value : 'assistant')
        return tabs.some(([id]) => id === c.value) ? undefined : reply('That part opens only on your own PC.')
      case 'page':
        return void go(c.value)
      default:
        return reply('Here is what you can say.', HELP)
    }
  }

  const handle = (raw, source = 'text') => {
    const q = raw?.trim()
    if (!q) return
    setIgnored('')
    setCheck(null)
    const c = pageCommand(q, SAY)
    if (c) doPage(c, q)
    else void run(q, source)
  }
  handleRef.current = handle

  // Careful listening: the most sensible reading is used, half a sentence waits for its other half, and an unclear
  // request that would do something is asked back ("Did you say …?") instead of done.
  const act = (q) => {
    setCheck(null)
    const now = Date.now()
    // phones sometimes report the same phrase twice ("louder, louder" is meant twice)
    if (!pageCommand(q, SAY) && q === lastHeard.current.q && now - lastHeard.current.at < 2000) return
    lastHeard.current = { q, at: now }
    handleRef.current?.(q, 'voice')
  }
  const hear = (c, conf, readings) => {
    clearTimeout(half.current.timer)
    const start = half.current.text
    half.current.text = ''
    if (!start && check) {
      const answer = yesNo(c)
      if (answer === true) return act(check.text)
      if (answer === false) return setCheck(null)
    }
    // an open microphone also hears coughs and stray words: one word must be a real command
    if (!start && listen === 'always' && !/\s/.test(c.trim()) && !pageCommand(c, SAY)) return undefined
    const all = (readings?.length ? readings : [c]).map((r) => (start ? `${start} ${r}` : r))
    if (listen !== 'push' && unfinished(all[0])) {
      half.current.text = all[0]
      half.current.timer = setTimeout(() => {
        half.current.text = ''
        act(all[0])
      }, 3500)
      return undefined
    }
    const u = understand(all, conf, SAY)
    if (u.sure) return act(u.text)
    setCheck(u)
    if (speakOn) void speaker.say(`Did you say: ${u.text}?`)
    return undefined
  }
  useEffect(() => () => clearTimeout(half.current.timer), [])

  const voice = useVoiceCommand({
    onCommand: (c, _source, conf, readings) => (c ? hear(c, conf, readings) : speakOn && void speaker.say('Yes?')), // the wake word alone
    wakeWord: listen === 'wake' ? 'skydive' : '',
    lang,
    // after "Hey SkyDive" and an answer, keep talking for 10 s without the wake word
    followUpMs: listen === 'wake' ? 10000 : 0,
    handsFree: listen !== 'push',
    paused: jv.speaking, // never obey its own voice coming back through the microphone
    onBargeIn: speaker.hush,
    onIgnored: (heard) => {
      if (pageCommand(heard)?.do === 'hush') handleRef.current?.(heard, 'voice')
      else setIgnored(heard)
    },
    name: 'skydive',
    isUser: jv.isUser,
    isEcho: jv.isEcho,
  })

  useEffect(() => {
    listRef.current?.scrollTo({ top: 0, behavior: 'smooth' }) // newest first, right under the input
  }, [turns.length])

  const submit = (e) => {
    e?.preventDefault()
    if (!text.trim()) return
    jv.unlock()
    handle(text)
    setText('')
  }

  const hearing = voice.listening || voice.pushing
  const state = active ? 'thinking' : jv.speaking ? 'speaking' : hearing ? 'listening' : 'idle'
  const handsFree = listen !== 'push'
  const lastMs = turns.flatMap((t) => t.parts).findLast((p) => p.ms != null && p.r?.status === 'ok' && !p.r.page)?.ms
  const hint = voice.interim
    ? `“${voice.interim}”`
    : listen === 'wake'
      ? 'Say “Hey SkyDive”, then your request.'
      : listen === 'always'
        ? 'Listening. Just speak.'
        : voice.pushing
          ? 'Listening…'
          : modeOf(focus).hint.replaceAll('ULTRON', 'SkyDive')

  return (
    <div className="sd">
      <SkyHero
        state={state}
        greeting={boot?.greeting || 'Starting SkyDive…'}
        health={health}
        pulse={pulse}
        lastMs={lastMs}
        active={active}
        halted={halted}
        canStopAll={perms?.can_stop_all}
        stopping={stopping}
        onStop={stopAll}
        onResume={resume}
      />

      {server !== 'ok' && (
        <p className={`sd-banner b-${server}`} role="status">
          <RefreshCw size={16} className="sd-spin" aria-hidden="true" />
          {server === 'updating'
            ? 'The server is updating to the version with SkyDive. This page fills itself in as soon as it is ready.'
            : 'The server is not answering right now (it may be restarting). Retrying every 15 seconds.'}
        </p>
      )}

      <div className="sd-tabs" role="tablist" aria-label="SkyDive">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'on' : ''}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {check && (
        <section className="sd-check-ask" role="alertdialog" aria-label="Did I hear that right?">
          <p>
            Did you say <b>“{check.text}”</b>?
          </p>
          <div className="sd-row">
            <button type="button" className="sd-btn on" onClick={() => act(check.text)}>
              Yes, do it
            </button>
            {check.others.map((o) => (
              <button key={o} type="button" className="sd-btn" onClick={() => act(o)}>
                {o}
              </button>
            ))}
            <button type="button" className="sd-btn" onClick={() => setCheck(null)}>
              No
            </button>
          </div>
        </section>
      )}

      {tab === 'assistant' && (
        <>
          <div className="sd-grid">
            <section className="sd-panel sd-chat" aria-label="Talk to SkyDive">
              <div className="sd-chat-head">
                <button
                  type="button"
                  className={`sd-handsfree ${handsFree ? 'on' : ''}`}
                  aria-pressed={handsFree}
                  disabled={!voice.sttSupported}
                  title={voice.sttSupported ? '' : 'Voice input needs Chrome or Edge'}
                  onClick={() => {
                    jv.unlock()
                    setListen(handsFree ? 'push' : 'wake')
                    if (!handsFree && speakOn) void speaker.say('Voice control is on. Say, Hey SkyDive.')
                  }}
                >
                  {handsFree ? <Mic size={18} /> : <MicOff size={18} />}
                  Voice control {handsFree ? 'on' : 'off'}
                </button>
                <div className="sd-row">
                  <button
                    type="button"
                    className="sd-icon"
                    onClick={() => {
                      if (speakOn) speaker.hush()
                      setSpeak(speakOn ? 'off' : 'on')
                    }}
                    aria-pressed={speakOn}
                    aria-label={speakOn ? 'Spoken replies on' : 'Spoken replies off'}
                    title={speakOn ? 'Spoken replies on' : 'Spoken replies off'}
                  >
                    {speakOn ? <Volume2 size={18} /> : <VolumeX size={18} />}
                  </button>
                  <button
                    type="button"
                    className={`sd-btn ${showVoice ? 'on' : ''}`}
                    aria-expanded={showVoice}
                    onClick={() => setShowVoice((v) => !v)}
                  >
                    <SlidersHorizontal size={16} /> Voice settings
                  </button>
                </div>
              </div>
              <form className="sd-composer" onSubmit={submit}>
                <button
                  type="button"
                  className={`sd-mic ${hearing ? 'on' : ''}`}
                  onClick={() => {
                    jv.unlock()
                    if (voice.pushing) voice.stopListening()
                    else voice.listenOnce()
                  }}
                  disabled={!voice.sttSupported || voice.blocked}
                  title={voice.sttSupported ? 'Speak a request' : 'Voice input needs Chrome or Edge'}
                  aria-label="Speak a request"
                >
                  <Mic size={22} />
                </button>
                <input
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Ask, or give me tasks…"
                  aria-label="Your request"
                  maxLength={2000}
                />
                {jv.speaking && (
                  <button type="button" className="sd-icon" onClick={speaker.hush} aria-label="Stop speaking">
                    <Square size={18} />
                  </button>
                )}
                <button type="submit" className="sd-send" disabled={!text.trim()} aria-label="Send">
                  <Send size={20} />
                </button>
              </form>
              <p className="sd-hint" aria-live="polite">
                {hint}
              </p>
              {voice.error && <p className="sd-note t-warn">{voice.error}</p>}
              {ignored && handsFree && (
                <p className="sd-note">Heard “{ignored}”. Start with “Hey SkyDive” so I know it is for me.</p>
              )}
              {showVoice && (
                <VoicePanel
                  {...{ prefs, setVoice, catalog, listen, setListen, lang, setLang }}
                  notice={jv.notice}
                  onTest={() => {
                    jv.unlock()
                    void speaker.say('Hello! SkyDive here, loud and clear. Main aapki kaise madad karoon?')
                  }}
                />
              )}

              <div className="sd-modes" role="radiogroup" aria-label="How SkyDive works on it">
                {MODES.map(({ id, label, Icon, hue, hint }) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={focus === id}
                    className={focus === id ? 'on' : ''}
                    style={{ '--h': hue }}
                    title={hint.replaceAll('ULTRON', 'SkyDive')}
                    onClick={() => setFocus(id)}
                  >
                    <Icon size={15} aria-hidden="true" /> {label}
                  </button>
                ))}
              </div>

              <div className="sd-turns" ref={listRef} aria-live="polite">
                {turns.length === 0 && (
                  <div className="sd-empty">
                    <BrainCircuit size={34} aria-hidden="true" />
                    <h2>What should we do?</h2>
                    <p>English, Hindi or Hinglish. Give several tasks in one sentence and they run at the same time.</p>
                    <div className="sd-suggest">
                      {TRY.map(([tag, s]) => (
                        <button key={s} type="button" onClick={() => handle(s)}>
                          <em>{tag}</em>
                          {s}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {[...turns].reverse().map((t) => (
                  <div key={t.id} className="sd-turn">
                    <p className="sd-q">{t.q}</p>
                    <div className={t.parts.length > 1 ? 'sd-lanes' : ''}>
                      {t.parts.map((p, i) => (
                        <Answer
                          key={i}
                          part={p}
                          title={t.parts.length > 1 ? p.q : ''}
                          go={go}
                          onChange={() => setTick((x) => x + 1)}
                        />
                      ))}
                    </div>
                    {turnStatus(t) === 'wait' && (
                      <button type="button" className="sd-link" onClick={() => stop(t.id)}>
                        Stop this request
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </section>

            <div className="sd-side">
              <TrailPanel turns={turns} onStop={stop} />
              <DesktopPanel
                desk={desk}
                go={go}
                run={(c) => run(c, 'button')}
                wake={wakeJiwa !== 'off'}
                setWake={(on) => setWakeJiwa(on ? 'on' : 'off')}
              />
            </div>
          </div>

          <section className="sd-tiles" aria-label="Your work">
            {TILES.map(([key, label, view]) => (
              <button key={key} type="button" className="sd-tile" onClick={() => go(view)} title={`Open ${label}`}>
                <b>{health ? (health.counts[key] ?? 0) : '…'}</b>
                <span>{label}</span>
              </button>
            ))}
          </section>
        </>
      )}

      {tab === 'control' && (
        <>
          <div className="sd-grid sd-grid-2">
            <AutomationPanel enabled={Boolean(facts)} go={go} tick={tick} />
            <DesktopPanel
              desk={desk}
              go={go}
              run={(c) => {
                setTab('assistant')
                return run(c, 'button')
              }}
              wake={wakeJiwa !== 'off'}
              setWake={(on) => setWakeJiwa(on ? 'on' : 'off')}
            />
          </div>
          <div className="sd-grid sd-grid-2">
            <AppsPanel enabled={Boolean(facts)} run={(c) => run(c, 'button')} />
            <AccessPanel
              desk={desk.status}
              refresh={desk.refresh}
              voiceOn={handsFree}
              setVoiceOn={() => {
                jv.unlock()
                setListen('wake')
              }}
            />
          </div>
          {perms?.pc_tools && !local && <PcTools />} {/* on this PC the same tools are in the part below */}
          <PermissionsPanel perms={perms} halted={halted} />
        </>
      )}

      {tab === 'system' && (
        <>
          <div className="sd-grid sd-grid-2">
            <StatusPanel health={health} refresh={loadHealth} go={go} />
            <div className="sd-side">
              <PulsePanel p={pulse} />
              <ActivityPanel tick={tick} />
            </div>
          </div>
          <Panel icon={LayoutGrid} title="Modules" note="Each one opens the page that does the work">
            {!mods && <p className="sd-muted">Loading modules…</p>}
            <div className="sd-mods">
              {mods?.map((m) => (
                <button key={m.id} type="button" className={`sd-mod st-${m.state}`} onClick={() => go(m.view)}>
                  <span className="sd-mod-top">
                    <b>{m.title}</b>
                    <em>{m.state === 'ready' ? 'Ready' : m.state === 'setup' ? 'Set up' : 'Limited'}</em>
                  </span>
                  <span>{m.what}</span>
                  {m.note && <small>{m.note}</small>}
                </button>
              ))}
            </div>
          </Panel>
          <SetupPanel />
        </>
      )}

      {pcSection && (
        <div hidden={!ON_PC[tab]}>
          <SkydiveOS
            go={go}
            section={ON_PC[tab] || pcSection}
            onSection={(s) => setTab(Object.keys(ON_PC).find((id) => ON_PC[id] === s) || tab)}
          />
        </div>
      )}
    </div>
  )
}

/** One task's answer: written while it arrives, then the result with how long it took. */
function Answer({ part, title, go, onChange }) {
  const { r, live, ms } = part
  const chat = r && (r.kind === 'chat' || !r.kind)
  return (
    <div className={`sd-a s-${r?.status || 'wait'}`}>
      <span className="sd-who">
        {title || 'SkyDive'}
        {ms > 0 && <em>{r?.desktop ? `PC · ${took(ms)}` : took(ms)}</em>}
      </span>
      {!r && !live && (
        <p className="sd-wait">
          <Loader2 size={16} className="sd-spin" /> Working on it…
        </p>
      )}
      {(live || chat) && <Markdown text={r ? r.reply || '' : live} streaming={!r} />}
      {r && !chat && <Result r={r} go={go} onClose={() => {}} setHud={() => {}} onChange={onChange} />}
    </div>
  )
}

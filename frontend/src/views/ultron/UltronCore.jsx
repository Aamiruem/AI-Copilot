// ULTRON Core: the cinematic command dashboard. Every panel is live data — host telemetry and engines from
// /api/jarvis/hud, the agent fleet from /api/fleet/overview, threats from /api/cyber/monitor — and the objective box
// hands real work to the Central Orchestrator (/api/fleet/tasks). When a check fails, the panel says so.
import {
  Activity,
  AudioLines,
  BarChart3,
  Bot,
  Globe2,
  Loader2,
  Mic,
  MicOff,
  Network,
  RefreshCw,
  Send,
  ShieldAlert,
  Siren,
  Sparkles,
  Target,
  Workflow,
} from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { useVoiceCommand } from '../../lib/useVoiceCommand'
import { AgentEngine, FocusBar, imageResult, modeOf, useFocus } from './UltronModes'
import { useUltronTalk, useUltronVoice } from './ultronTalk'
import './ultron.css'
import './deck.css'

const DeckResult = lazy(() => import('./UltronDeck').then((m) => ({ default: m.Result })))
const UltronDeck = lazy(() => import('./UltronDeck').then((m) => ({ default: m.UltronDeck })))
const UltronAutomation = lazy(() => import('./UltronAutomation').then((m) => ({ default: m.UltronAutomation })))
const UltronDashboard = lazy(() => import('./UltronDashboard').then((m) => ({ default: m.UltronDashboard })))

const pct = (n) => `${Math.round(Number(n) || 0)}%`
const gb = (b) => `${((Number(b) || 0) / 1024 ** 3).toFixed(1)} GB`
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour12: false }) : '--:--:--')
const uptime = (s) => {
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  return d ? `${d}d ${h}h` : `${h}h ${Math.floor((s % 3600) / 60)}m`
}
const IMG = (name) => `/images/${name}.webp`

/** The health checks behind the "power core" percentage. Each is a real, named condition. */
export function coreChecks(hud, fleet, monitor) {
  if (!hud) return []
  const severe = (monitor?.alerts || []).filter((a) => a.severity === 'critical' || a.severity === 'high').length
  const stalled = (hud.workers || []).filter((w) => w.state === 'stalled')
  return [
    { id: 'api', label: 'API online', ok: true },
    {
      id: 'model',
      label: 'AI model connected',
      ok: Boolean(hud.engines?.cloud?.ok || hud.engines?.local?.ok),
    },
    { id: 'halt', label: 'Emergency stop off', ok: !hud.halt?.on },
    { id: 'workers', label: 'Background workers', ok: stalled.length === 0, detail: stalled.map((w) => w.label) },
    { id: 'agents', label: 'No failed agents', ok: fleet?.kpis ? fleet.kpis.failed === 0 : null },
    { id: 'threats', label: 'No severe threats', ok: monitor ? severe === 0 : null },
  ]
}

/** ULTRON page: the live Core dashboard and the Command deck (voice, modes, Chronos, Cerebro, Forge, Genesis…). */
export function UltronCore({ go }) {
  const [view, setView] = useState(() => sessionStorage.getItem('ultron.view') || 'dashboard')
  useEffect(() => sessionStorage.setItem('ultron.view', view), [view])
  const switcher = (
    <div className="uc-switch" role="tablist" aria-label="ULTRON view">
      {[
        ['dashboard', 'Dashboard'],
        ['core', 'Core'],
        ['deck', 'Command deck'],
        ['automation', 'AI Automation'],
      ].map(([id, label]) => (
        <button
          key={id}
          role="tab"
          aria-selected={view === id}
          className={view === id ? 'on' : ''}
          onClick={() => setView(id)}
        >
          {label}
        </button>
      ))}
    </div>
  )
  if (view === 'dashboard')
    return (
      <Suspense fallback={<div className="uc-empty">Loading ULTRON…</div>}>
        <UltronDashboard go={go} onView={setView} switcher={switcher} />
      </Suspense>
    )
  if (view === 'core') return <CoreDashboard go={go} switcher={switcher} openDeck={() => setView('deck')} />
  const auto = view === 'automation'
  return (
    <div className="uc uc-deckwrap command-suite-engine">
      <header className="uc-top">
        <div className="uc-brand">
          <ReactorMark />
          <div>
            <h1>ULTRON</h1>
            <span>{auto ? 'AI Automation · one request, many agents' : 'Command deck · say “Ultron, …”'}</span>
          </div>
        </div>
        {switcher}
      </header>
      <Suspense fallback={<div className="uc-empty">Loading…</div>}>
        {auto ? <UltronAutomation go={go} onView={setView} /> : <UltronDeck go={go} />}
      </Suspense>
    </div>
  )
}

function CoreDashboard({ go, switcher, openDeck }) {
  const [focus, setFocus] = useFocus()
  const [agentData, setAgentData] = useState(null)
  const { jv } = useUltronVoice()
  const answerRef = useRef(null)
  const dictated = useRef(false) // asked by voice: answered by voice
  const [hud, setHud] = useState(null)
  const [fleet, setFleet] = useState(null)
  const [monitor, setMonitor] = useState(null)
  const [version, setVersion] = useState('')
  const [error, setError] = useState('')
  const [sourceErrors, setSourceErrors] = useState({})
  const [updatedAt, setUpdatedAt] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const [objective, setObjective] = useState('')
  const [sending, setSending] = useState(false)
  const [submittedTask, setSubmittedTask] = useState(null)
  const [speakUpdates, setSpeakUpdates] = useState(false)
  const [handsFreeVoice, setHandsFreeVoice] = useState(false)
  const inputRef = useRef(null)
  const announcedStatus = useRef('')
  const voiceInput = useCallback((text) => {
    const transcript = text?.trim()
    if (!transcript) return
    dictated.current = true
    setObjective(transcript)
    window.requestAnimationFrame(() => inputRef.current?.focus())
  }, [])
  const voice = useVoiceCommand({
    onCommand: voiceInput,
    lang: localStorage.getItem('life.sttLang') || 'en-IN',
    wakeWord: handsFreeVoice ? 'ultron' : '',
    handsFree: handsFreeVoice,
    minWords: 2,
    followUpMs: handsFreeVoice ? 20000 : 0,
    paused: jv.speaking,
    name: 'ultron',
    onBargeIn: () => jv.stop(),
    isEcho: jv.isEcho,
    isUser: jv.isUser,
  })

  useEffect(() => {
    if (!speakUpdates || !submittedTask?.id) return
    const task = (hud?.tasks?.items || []).find((item) => item.id === submittedTask.id)
    const progress = {
      running: 'is now running',
      paused: 'is paused',
      completed: 'is complete',
      failed: 'failed',
      cancelled: 'was cancelled',
      canceled: 'was cancelled',
    }[task?.status]
    if (!progress) return
    const key = `${task.id}:${task.status}`
    if (announcedStatus.current === key) return
    announcedStatus.current = key
    void jv.speak(`Your objective ${progress}.`)
  }, [hud?.tasks?.items, speakUpdates, submittedTask?.id, jv.speak])

  const loadHud = useCallback(async () => {
    try {
      setHud(await api('/api/jarvis/hud'))
      setError('')
      setUpdatedAt(new Date().toISOString())
    } catch (e) {
      setError(e.message || 'The core is unreachable.')
    }
  }, [])
  useEffect(() => {
    void loadHud()
    const t = setInterval(() => !document.hidden && loadHud(), 4000)
    return () => clearInterval(t)
  }, [loadHud])
  const loadSignals = useCallback(async () => {
    const [fleetResult, monitorResult] = await Promise.allSettled([
      api('/api/fleet/overview'),
      api('/api/cyber/monitor'),
    ])
    setFleet(fleetResult.status === 'fulfilled' ? fleetResult.value : null)
    setMonitor(monitorResult.status === 'fulfilled' ? monitorResult.value : null)
    setSourceErrors({
      ...(fleetResult.status === 'rejected'
        ? { fleet: fleetResult.reason?.message || 'Agent fleet status is unavailable.' }
        : {}),
      ...(monitorResult.status === 'rejected'
        ? { monitor: monitorResult.reason?.message || 'Threat monitoring is unavailable.' }
        : {}),
    })
    if (fleetResult.status === 'fulfilled' || monitorResult.status === 'fulfilled') {
      setUpdatedAt(new Date().toISOString())
    }
  }, [])
  const {
    ask,
    busy: answering,
    answer,
    setAnswer,
  } = useUltronTalk({
    focus,
    setFocus,
    jv,
    aloud: speakUpdates,
    onDone: async (r) => {
      void loadHud()
      if (!r.client?.length) return
      const { openClient } = await import('./UltronDeck')
      openClient(r.client, go)
    },
  })
  const answerId = answer?.id
  useEffect(() => {
    if (answerId) answerRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
  }, [answerId])
  const loadAgents = useCallback(() => {
    api('/api/ultron/agents')
      .then(setAgentData)
      .catch(() => setAgentData((d) => d || { unavailable: true })) // e.g. a server that has not been updated yet
  }, [])
  useEffect(() => {
    loadAgents()
    const t = setInterval(() => !document.hidden && loadAgents(), 20000)
    return () => clearInterval(t)
  }, [loadAgents])
  useEffect(() => {
    void loadSignals()
    api('/health')
      .then((h) => setVersion(h.version || ''))
      .catch(() => {})
    const t = setInterval(() => !document.hidden && loadSignals(), 15000)
    return () => clearInterval(t)
  }, [loadSignals])

  const refreshNow = async () => {
    setRefreshing(true)
    try {
      loadAgents()
      await Promise.all([loadHud(), loadSignals()])
    } finally {
      setRefreshing(false)
    }
  }

  const checks = useMemo(() => coreChecks(hud, fleet, monitor), [hud, fleet, monitor])
  const knownChecks = checks.filter((c) => c.ok !== null)
  const power = knownChecks.length ? Math.round((100 * knownChecks.filter((c) => c.ok).length) / knownChecks.length) : 0
  const counts = hud?.tasks?.counts || {}
  const live = (hud?.tasks?.items || []).filter((j) => ['running', 'queued', 'paused'].includes(j.status))
  const recentTask = submittedTask
    ? (hud?.tasks?.items || []).find((task) => task.id === submittedTask.id) || submittedTask
    : null
  const objectiveItems = [...live]
  if (recentTask && !objectiveItems.some((task) => task.id === recentTask.id)) objectiveItems.unshift(recentTask)
  const running = counts.running || 0
  const threats = (monitor?.alerts || []).length
  const done = counts.completed || 0
  const failed = counts.failed || 0
  const state = hud?.halt?.on ? 'halted' : running ? 'executing' : error ? 'offline' : 'standby'
  const agents = fleet?.kpis

  const submit = async (e) => {
    e.preventDefault()
    const text = objective.trim()
    if (!text) return inputRef.current?.focus()
    if (focus !== 'autonomous') return askUltron(text)
    setSending(true)
    try {
      const task = await api('/api/fleet/tasks', {
        method: 'POST',
        json: { agent: 'ma-orchestrator', prompt: text, title: text.slice(0, 80) },
      })
      setSubmittedTask({ ...task, title: task.title || text.slice(0, 80), status: task.status || 'queued' })
      setObjective('')
      toast.ok('Objective accepted — the orchestrator is planning it')
      if (speakUpdates) void jv.speak('Objective accepted. The orchestrator is planning your task.')
      void loadHud()
    } catch (err) {
      toast.err(err)
    } finally {
      setSending(false)
    }
  }
  const askUltron = async (text) => {
    jv.unlock()
    setObjective('')
    const source = dictated.current ? 'voice' : 'text'
    dictated.current = false
    if (!(await ask(text, source))) setObjective((now) => now || text) // failed: keep what was written
  }
  const askImage = async (read, name) => {
    const question = objective.trim()
    const out = imageResult(question, name, await read(question))
    setAnswer({ ...out, id: `image-${Date.now()}` })
    if (speakUpdates) void jv.speak(out.reply)
    setObjective('')
  }
  const mode = modeOf(focus)
  // an older server has no agent report; whether a model answers is still known from the live HUD data
  const noModel = agentData?.unavailable
    ? Boolean(hud) && !checks.find((c) => c.id === 'model')?.ok
    : Boolean(agentData) && !agentData.model
  const heroText = !agentData
    ? 'Checking every system…'
    : agentData.unavailable
      ? noModel
        ? 'My language model is not connected yet. Connect one on the AI Models page for full answers.'
        : 'What would you like me to accomplish?'
      : agentData.greeting.replace(/^ULTRON CORE ONLINE[.,]\s*/, '')
  const openVoice = () => {
    sessionStorage.setItem('jarvis.tab', 'interface')
    go('jarvis')
  }

  return (
    <div className={`uc uc-${state} command-suite-engine`}>
      <header className="uc-top">
        <div className="uc-brand">
          <ReactorMark />
          <div>
            <h1>ULTRON</h1>
            <span>Artificial intelligence core</span>
            <small>{version ? `Version ${version}` : 'Connecting…'}</small>
          </div>
        </div>
        {switcher}
        <div className="uc-dots" aria-hidden>
          <i className="on" />
          <i className={running ? 'on' : ''} />
          <i className={threats ? 'warn' : ''} />
        </div>
        <div className="uc-tools">
          {updatedAt && <small className="uc-updated">Updated {clock(updatedAt)}</small>}
          <button className="uc-refresh" onClick={refreshNow} disabled={refreshing} aria-label="Refresh live data">
            {refreshing ? <Loader2 size={14} className="uc-refresh-spin" /> : <RefreshCw size={14} />}
            Refresh
          </button>
        </div>
        <div className="uc-state" role="status">
          <b>{state.toUpperCase()}</b>
          <small>
            {state === 'executing'
              ? `${running} task${running === 1 ? '' : 's'} running`
              : state === 'halted'
                ? hud.halt.reason || 'Emergency stop is on'
                : state === 'offline'
                  ? error
                  : 'Awaiting an objective'}
          </small>
        </div>
      </header>

      {Object.keys(sourceErrors).length > 0 && (
        <div className="uc-source-error" role="status">
          <b>Some live checks are unavailable.</b>
          {sourceErrors.fleet && <span>Agent fleet: {sourceErrors.fleet}</span>}
          {sourceErrors.monitor && <span>Threat monitor: {sourceErrors.monitor}</span>}
        </div>
      )}

      <section className="um-hero">
        <img src={IMG('ultron-operator')} alt="" />
        <small className={agentData && !error && !noModel && !agentData.halted ? '' : 'warn'}>
          {error ? 'ULTRON Core unreachable' : agentData ? 'ULTRON Core online' : 'Initializing'}
        </small>
        <h2>The next generation of intelligence</h2>
        <p>{heroText}</p>
        <div className="um-hero-actions">
          {noModel && (
            <button className="um-btn primary" onClick={() => go('models')}>
              <Sparkles size={16} /> Connect free Gemini
            </button>
          )}
          <button className={`um-btn${noModel ? '' : ' primary'}`} onClick={() => inputRef.current?.focus()}>
            <Target size={16} /> Give an objective
          </button>
          <button className="um-btn" onClick={openDeck}>
            <Mic size={16} /> Talk to ULTRON
          </button>
        </div>
      </section>

      <div className="uc-grid">
        {/* left column */}
        <section className="uc-col">
          <Panel title="System status" accent>
            <div className="uc-status">
              <Radar active={state === 'executing'} />
              <dl>
                <dt>Power core</dt>
                <dd>{hud ? pct(power) : '—'}</dd>
                <dt>Systems</dt>
                <dd className={state === 'halted' || state === 'offline' ? 'bad' : ''}>
                  {state === 'halted' ? 'HALTED' : state === 'offline' ? 'OFFLINE' : 'ONLINE'}
                </dd>
                <dt>Model</dt>
                <dd className={hud && !checks.find((c) => c.id === 'model')?.ok ? 'bad' : ''}>
                  {hud?.engines?.cloud?.ok ? hud.engines.cloud.model : hud?.engines?.local?.ok ? 'Local' : 'DEMO'}
                </dd>
                <dt>Threats</dt>
                <dd className={threats ? 'bad' : ''}>{monitor ? threats || 'NONE' : '—'}</dd>
              </dl>
            </div>
          </Panel>
          <Panel title="Live capabilities">
            <Bar label="CPU" value={hud?.host?.cpu} />
            <Bar label="Memory" value={hud?.host?.mem?.percent} />
            <Bar label="Disk" value={hud?.host?.disk?.percent} />
            <Bar label="Agents active" value={agents ? (100 * (agents.busy || 0)) / Math.max(1, agents.total) : null} />
            <Bar label="Task success" value={done + failed ? (100 * done) / (done + failed) : null} empty="no tasks" />
          </Panel>
          <Panel title="System log">
            <div className="uc-log" aria-live="polite">
              {(hud?.activity || []).length === 0 ? (
                <div className="uc-empty">No requests yet today. Ask JARVIS or give an objective.</div>
              ) : (
                hud.activity.slice(0, 8).map((t) => (
                  <div key={t.id} className="uc-logrow">
                    <time>{clock(t.created_at)}</time>
                    <span title={t.reply}>{t.query}</span>
                  </div>
                ))
              )}
            </div>
          </Panel>
        </section>

        {/* centre */}
        <section className="uc-center">
          <div className="um-stage">
            <img src={IMG('ultron-nexus')} alt="" />
            <button
              className="uc-reactor"
              onClick={() => inputRef.current?.focus()}
              aria-label="Give ULTRON an objective"
            >
              <Reactor state={state} load={hud?.host?.cpu || 0} />
            </button>
          </div>
          <form className="uc-objective" onSubmit={submit}>
            <FocusBar focus={focus} setFocus={setFocus} go={go} disabled={sending || answering} onImage={askImage} />
            <label htmlFor="uc-obj">Objective</label>
            <div className="uc-objective-input">
              <input
                id="uc-obj"
                ref={inputRef}
                value={objective}
                onChange={(e) => setObjective(e.target.value)}
                placeholder={`${mode.label} mode: try “${mode.ask[0].trim()}”`}
                maxLength={2000}
                disabled={sending || answering}
              />
              <button
                type="button"
                className={`uc-objective-mic${voice.listening ? ' listening' : ''}`}
                onClick={() => (voice.listening ? voice.stopListening() : voice.listenOnce())}
                disabled={!voice.sttSupported || sending || handsFreeVoice}
                aria-label={
                  handsFreeVoice
                    ? 'Hands-free voice is enabled'
                    : voice.listening
                      ? 'Stop voice capture'
                      : 'Speak objective'
                }
                title={
                  handsFreeVoice
                    ? 'Turn off hands-free voice to use push-to-talk'
                    : voice.sttSupported
                      ? voice.listening
                        ? 'Stop listening'
                        : 'Speak an objective'
                      : 'Speech recognition is not available in this browser'
                }
              >
                {voice.listening ? <MicOff size={16} /> : <Mic size={16} />}
              </button>
              <button type="submit" disabled={sending || answering || !objective.trim()} aria-label="Send objective">
                {sending || answering ? <Loader2 size={16} className="uc-refresh-spin" /> : <Send size={16} />}
              </button>
            </div>
            <div className="uc-voice-feedback" aria-live="polite">
              {jv.speaking && <span>Speaking… talk or say “stop” to interrupt.</span>}
              {voice.listening && !jv.speaking && (
                <span>
                  {voice.interim ||
                    (handsFreeVoice ? 'Listening for “Ultron”…' : 'Listening… speak your objective now.')}
                </span>
              )}
              {voice.error && <span className="bad">{voice.error}</span>}
              {!voice.sttSupported && (
                <span>Voice input needs a browser with speech recognition; typing still works.</span>
              )}
            </div>
            <div className="uc-voice-options">
              <label className="uc-voice-option">
                <input
                  type="checkbox"
                  checked={handsFreeVoice}
                  onChange={(e) => setHandsFreeVoice(e.target.checked)}
                  disabled={!voice.sttSupported || sending}
                />
                <span>
                  <b>Hands-free voice</b>
                  <small>Microphone stays active; say “Ultron” to start, then follow up for 20 seconds.</small>
                </span>
              </label>
              <label className="uc-voice-option">
                <input
                  type="checkbox"
                  checked={speakUpdates}
                  onChange={(e) => setSpeakUpdates(e.target.checked)}
                  disabled={!voice.ttsSupported}
                />
                <span>
                  <b>Speak confirmations and progress</b>
                  <small>
                    {voice.ttsSupported
                      ? 'Hear when your objective is accepted or changes state.'
                      : 'Spoken updates are not available in this browser.'}
                  </small>
                </span>
              </label>
            </div>
            <small>Review the transcript before sending. Sensitive actions still wait for approval.</small>
            <div className="uc-quick-objectives" aria-label="Suggested objectives">
              {mode.ask.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => setObjective(suggestion)}
                  disabled={sending || answering}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </form>
        </section>

        {/* right column */}
        <section className="uc-col">
          <Panel title="Global network" icon={Globe2}>
            <ul className="uc-net">
              <li>
                <i className={hud?.engines?.cloud?.ok ? 'on' : ''} /> Cloud model
                <b>{hud?.engines?.cloud?.ok ? hud.engines.cloud.model : 'not configured'}</b>
              </li>
              <li>
                <i className={hud?.engines?.local?.ok ? 'on' : ''} /> Local models
                <b>{hud?.engines?.local?.ok ? hud.engines.local.models.length : 'offline'}</b>
              </li>
              <li>
                <i className={hud ? 'on' : ''} /> Workers
                <b>
                  {(hud?.workers || []).filter((w) => w.state === 'running').length}/{(hud?.workers || []).length}{' '}
                  running
                </b>
              </li>
              <li>
                <i className={hud ? 'on' : ''} /> Host
                <b>{hud ? `${hud.host.os} · up ${uptime(hud.host.uptime_s)}` : '—'}</b>
              </li>
            </ul>
          </Panel>
          <Panel title="Objective" icon={Target}>
            {objectiveItems.length === 0 ? (
              <div className="uc-empty">No active objective.</div>
            ) : (
              objectiveItems.slice(0, 4).map((j) => (
                <button key={j.id} className="uc-task" onClick={() => go('agent-control')}>
                  <span className={`uc-pill ${j.status}`}>{j.status}</span>
                  <span className="grow">{j.title}</span>
                </button>
              ))
            )}
          </Panel>
          <Panel title="Mission protocol">
            <ol className="uc-protocol">
              <li className={counts.queued ? 'on' : ''}>
                Analyze <b>{counts.queued || 0} queued</b>
              </li>
              <li className={running ? 'on' : ''}>
                Execute <b>{running} running</b>
              </li>
              <li className={done ? 'on' : ''}>
                Verify <b>{done} completed</b>
              </li>
              <li className={failed ? 'bad' : ''}>
                Recover <b>{failed} failed</b>
              </li>
            </ol>
          </Panel>
          <Panel title="Power core">
            <div className="uc-power">
              <Ring value={power} />
              <ul>
                {checks.map((c) => (
                  <li
                    key={c.id}
                    className={c.ok === false ? 'bad' : c.ok === null ? 'unknown' : ''}
                    title={c.detail?.join(', ')}
                  >
                    {c.ok === null ? <span className="uc-check-unknown">—</span> : c.ok ? '✓' : '✕'} {c.label}
                  </li>
                ))}
              </ul>
            </div>
          </Panel>
        </section>
      </div>

      <div ref={answerRef} className="um-answer">
        {answer && (
          <Suspense fallback={null}>
            <DeckResult
              key={answer.id}
              r={answer}
              go={go}
              onClose={() => setAnswer(null)}
              setHud={() => {}}
              onChange={loadHud}
            />
          </Suspense>
        )}
      </div>

      <AgentEngine data={agentData} go={go} />

      <nav className="uc-dock" aria-label="ULTRON modules">
        <button onClick={() => go('altron')}>
          <Bot size={20} /> ALTRON
        </button>
        <button onClick={openVoice}>
          <AudioLines size={20} /> Voice
        </button>
        <button onClick={() => go('jobs')}>
          <Workflow size={20} /> Automation center
        </button>
        <button onClick={() => go('agent-network')}>
          <Network size={20} /> Agent network
        </button>
        <button onClick={() => go('analytics')}>
          <BarChart3 size={20} /> Analytics
        </button>
        <button onClick={() => go('cyber-alerts')}>
          <Siren size={20} /> Alerts
        </button>
        <button onClick={() => go('approvals')}>
          <ShieldAlert size={20} /> Approvals {hud?.approvals ? `(${hud.approvals})` : ''}
        </button>
        <button onClick={() => go('control')}>
          <Activity size={20} /> Control
        </button>
      </nav>
    </div>
  )
}

function Panel({ title, icon: Icon, accent, children }) {
  return (
    <div className={`uc-panel ${accent ? 'accent' : ''}`}>
      <h2>
        {Icon ? <Icon size={14} /> : <i className="uc-tick" />} {title}
      </h2>
      {children}
    </div>
  )
}

function Bar({ label, value, empty = '—' }) {
  const known = value !== null && value !== undefined && !Number.isNaN(Number(value))
  return (
    <div className="uc-bar">
      <span>{label}</span>
      <div className="uc-track">
        <i style={{ width: known ? `${Math.min(100, Number(value))}%` : 0 }} />
      </div>
      <b>{known ? pct(value) : empty}</b>
    </div>
  )
}

function Ring({ value }) {
  const r = 54
  const c = 2 * Math.PI * r
  return (
    <svg viewBox="0 0 140 140" className="uc-ring" role="img" aria-label={`Power core ${value}%`}>
      <circle cx="70" cy="70" r={r} className="bg" />
      <circle
        cx="70"
        cy="70"
        r={r}
        className="fg"
        strokeDasharray={`${(c * value) / 100} ${c}`}
        transform="rotate(-90 70 70)"
      />
      <text x="70" y="78" textAnchor="middle">
        {value}%
      </text>
    </svg>
  )
}

function Radar({ active }) {
  return (
    <svg viewBox="0 0 100 100" className={`uc-radar ${active ? 'on' : ''}`} aria-hidden>
      {[46, 32, 18].map((r) => (
        <circle key={r} cx="50" cy="50" r={r} />
      ))}
      <path d="M50 4V96M4 50H96" />
      <g className="sweep">
        <path d="M50 50L50 4A46 46 0 0 1 90 28Z" />
      </g>
      <circle cx="50" cy="50" r="3" className="dot" />
    </svg>
  )
}

export function ReactorMark() {
  return (
    <svg viewBox="-50 -50 100 100" className="uc-mark" aria-hidden>
      <circle r="44" />
      <path d="M0-30L26 15H-26Z" />
      <circle r="9" className="core" />
    </svg>
  )
}

/** Reactor artwork: rotating rings around ULTRON's portrait. Spin speed follows the work being done. */
function Reactor({ state, load }) {
  const ticks = Array.from({ length: 72 }, (_, i) => i * 5)
  return (
    <svg viewBox="-210 -210 420 420" className={`uc-core ${state}`} style={{ '--load': Math.min(1, load / 100) }}>
      <defs>
        <radialGradient id="uc-glow">
          <stop offset="0" stopColor="#fff" />
          <stop offset="0.25" stopColor="#ffb4a8" />
          <stop offset="0.55" stopColor="#ff2a1a" />
          <stop offset="1" stopColor="#5a0000" stopOpacity="0" />
        </radialGradient>
        <clipPath id="uc-face">
          <circle r="96" />
        </clipPath>
      </defs>
      <circle r="200" className="ring dash spin-slow" />
      <g className="spin-rev">
        {ticks.map((a) => (
          <line key={a} y1={-176} y2={a % 30 === 0 ? -160 : -168} transform={`rotate(${a})`} className="tick" />
        ))}
      </g>
      <circle r="150" className="ring thin" />
      <g className="spin">
        {[0, 120, 240].map((a) => (
          <path key={a} d="M0 -128A128 128 0 0 1 110.85 -64" transform={`rotate(${a})`} className="arc" />
        ))}
      </g>
      <g className="spin-rev-slow">
        {[60, 180, 300].map((a) => (
          <path key={a} d="M0 -104A104 104 0 0 1 73.5 -73.5" transform={`rotate(${a})`} className="arc thin" />
        ))}
      </g>
      <circle r="118" fill="url(#uc-glow)" className="halo" />
      <g clipPath="url(#uc-face)">
        <image href={IMG('ultron-prime')} x="-165" y="-112" width="330" height="330" className="portrait" />
      </g>
      <circle r="96" className="portrait-edge" />
    </svg>
  )
}

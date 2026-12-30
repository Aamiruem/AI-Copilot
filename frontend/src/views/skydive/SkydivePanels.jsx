// The panels around SkyDive's conversation: task trail, status lights, load, PC control, automations, permissions,
// recent activity and the setup report.
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Cpu,
  Gauge,
  AppWindow,
  KeyRound,
  HardDrive,
  ListChecks,
  Loader2,
  Lock,
  MemoryStick,
  MonitorSmartphone,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  Workflow,
  X,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { jiwaAction, jiwaFlows, pcApps } from '../../lib/desktopAgents'
import { toast } from '../../lib/toast'
import { turnStatus } from './useSkydive'

const ICON = { ok: CheckCircle2, warn: AlertTriangle, fail: XCircle }
export const took = (ms) => (ms == null ? '' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`)
const uptime = (s) => {
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  return d ? `${d} d ${h} h` : `${h} h ${Math.floor((s % 3600) / 60)} m`
}

const STATUS_LABEL = { ok: 'Done', pending: 'Needs you', failed: 'Failed', wait: 'Working' }
const labelOf = (p) => (p.r?.stopped ? 'Stopped' : STATUS_LABEL[p.r?.status || 'wait'] || p.r.status)

/** Every task this visit, side by side: how it ended, how long it took and whether the PC or the AI did it. */
export function TrailPanel({ turns, onStop }) {
  const items = turns
    .flatMap((t) => t.parts.map((p, i) => ({ ...p, key: `${t.id}-${i}`, turn: t.id, wait: turnStatus(t) === 'wait' })))
    .filter((x) => !x.r?.page) // "louder" and the like are not tasks
    .reverse()
  const running = items.filter((x) => !x.r).length
  const done = items.filter((x) => x.r?.status === 'ok').length
  return (
    <Panel
      icon={ListChecks}
      title="Tasks"
      note={items.length ? `${done} of ${items.length} done${running ? ` · ${running} running` : ''}` : ''}
    >
      {!items.length && (
        <p className="sd-muted">Your tasks appear here. Give several at once: they run at the same time.</p>
      )}
      <ol className="sd-trail">
        {items.slice(0, 7).map((x) => {
          const st = x.r?.status || 'wait'
          const steps = x.r?.parts?.map((p) => p.q) || x.r?.steps || []
          return (
            <li key={x.key} className={`st-${st}`}>
              <div className="sd-trail-top">
                <span className="sd-trail-dot" />
                <b title={x.q}>{x.q}</b>
                <em>
                  {labelOf(x)}
                  {x.ms != null && ` · ${took(x.ms)}`}
                  {x.r?.desktop && ' · PC'}
                </em>
                {!x.r && (
                  <button type="button" onClick={() => onStop(x.turn)} aria-label={`Stop: ${x.q}`} title="Stop">
                    <X size={15} />
                  </button>
                )}
              </div>
              {steps.length > 1 && (
                <ul>
                  {steps.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              )}
            </li>
          )
        })}
      </ol>
    </Panel>
  )
}

// where each status light can be put right
const FIX = {
  ai: ['models', 'Connect'],
  knowledge: ['knowledge', 'Add documents'],
  jobs: ['jobs', 'Open'],
  desktop: ['jiwa', 'Turn on'],
  jiwa: ['jiwa', 'Open'],
  vision: ['models', 'Connect'],
}
export function StatusPanel({ health, refresh, go, className }) {
  return (
    <Panel
      icon={Gauge}
      title="System status"
      className={className}
      action={
        <button type="button" className="sd-icon" onClick={refresh} title="Check again" aria-label="Check again">
          <RefreshCw size={16} />
        </button>
      }
    >
      {!health && <p className="sd-muted">Measuring every service…</p>}
      <ul className="sd-lights">
        {health?.services.map((s) => (
          <li key={s.id} className={s.ok ? 't-ok' : 't-warn'}>
            <i aria-label={s.ok ? 'ok' : 'needs attention'} />
            <b>{s.name}</b>
            <span>{s.detail}</span>
            {!s.ok && FIX[s.id] && (
              <button type="button" className="sd-link" onClick={() => go(FIX[s.id][0])}>
                {FIX[s.id][1]}
              </button>
            )}
          </li>
        ))}
      </ul>
      {health && <p className="sd-muted">Measured now, every 15 seconds. Autopilot {health.version}</p>}
    </Panel>
  )
}

/** The load of the machine SkyDive runs on, every 5 s while the page is visible. */
export function usePulse() {
  const [p, setP] = useState(null)
  useEffect(() => {
    let alive = true
    const load = () =>
      !document.hidden &&
      api('/api/skydive/pulse')
        .then((x) => alive && setP(x))
        .catch(() => {})
    load()
    const id = setInterval(load, 5000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [])
  return p
}

export function PulsePanel({ p }) {
  return (
    <Panel icon={Activity} title={`System monitor${p ? ` · ${p.where}` : ''}`}>
      <Meter icon={Cpu} label="Processor" value={p?.cpu} detail={p && `${p.cores} threads`} />
      <Meter
        icon={MemoryStick}
        label="Memory"
        value={p?.memory.percent}
        detail={p && `${p.memory.used_gb} of ${p.memory.total_gb} GB`}
      />
      <Meter
        icon={HardDrive}
        label="Storage"
        value={p?.disk?.percent}
        detail={p?.disk && `${p.disk.free_gb} GB free`}
      />
      {p && (
        <p className="sd-muted">
          {p.processes} processes · up {uptime(p.uptime_s)}
        </p>
      )}
    </Panel>
  )
}

/** PC control through the Jiwa desktop app: `desk` is useDeskStatus() from the page, `run` gives SkyDive a command. */
export function DesktopPanel({ desk, go, run, wake, setWake }) {
  const { status, error, refresh } = desk
  const [sending, setSending] = useState('')
  const access = status?.access
  const jiwa = status?.jiwa
  const send = async (action) => {
    setSending(action)
    try {
      const r = await jiwaAction(action)
      toast.ok(r?.message || 'Sent to Jiwa')
      void refresh()
    } catch (err) {
      toast.err(err.message)
    } finally {
      setSending('')
    }
  }
  // Jiwa opened by its own shortcut has no fast link: closing it and starting it from here adds the link
  const relink = async () => {
    setSending('relink')
    try {
      await jiwaAction('close')
      await jiwaAction('wake')
      toast.ok('Jiwa is starting again with fast commands.')
    } catch (err) {
      toast.err(err.message)
    } finally {
      setSending('')
      void refresh()
    }
  }
  const ready = access?.enabled && jiwa?.installed
  return (
    <Panel
      icon={MonitorSmartphone}
      title="PC control"
      action={
        <button type="button" className="sd-btn" onClick={() => go('jiwa')}>
          Jiwa page
        </button>
      }
    >
      {!status && !error && <p className="sd-muted">Checking the Jiwa desktop app…</p>}
      {error && <p className="sd-muted">{error}</p>}
      {status && !ready && (
        <p className="sd-muted">
          {access && !access.enabled
            ? access.bridgeError || access.reason || 'PC control is off for this computer.'
            : 'The Jiwa desktop app is not installed on this PC.'}
        </p>
      )}
      {ready && (
        <>
          <p className="sd-tally">
            <span className={jiwa.running ? 't-ok' : 't-warn'}>
              {jiwa.running ? 'Ready for commands' : 'Jiwa is not running'}
            </span>
            {status.remote?.name && <small>on {status.remote.name}</small>}
          </p>
          <div className="sd-quick">
            {PC_QUICK.map(([label, command]) => (
              <button key={label} type="button" className="sd-btn" onClick={() => void run(command)}>
                {label}
              </button>
            ))}
          </div>
          <div className="sd-row">
            <button
              type="button"
              className="sd-btn"
              onClick={() => send(jiwa.running ? 'open' : 'wake')}
              disabled={!!sending}
            >
              {sending ? <Loader2 size={15} className="sd-spin" /> : <Sparkles size={15} />}
              {jiwa.running ? 'Show Jiwa' : 'Start Jiwa'}
            </button>
            <button type="button" className="sd-btn" onClick={() => send('stop')} disabled={!!sending || !jiwa.running}>
              <Square size={14} /> Stop PC task
            </button>
          </div>
          {jiwa.running && jiwa.instant === false && (
            <p className="sd-row">
              <span className="sd-muted">Jiwa was opened by itself, so PC commands are slower.</span>
              <button type="button" className="sd-btn" onClick={relink} disabled={!!sending}>
                {sending === 'relink' && <Loader2 size={15} className="sd-spin" />} Restart it for fast commands
              </button>
            </p>
          )}
          <label className="sd-check">
            <input type="checkbox" checked={wake} onChange={(e) => setWake(e.target.checked)} />
            Start Jiwa quietly when I open SkyDive
          </label>
          <p className="sd-muted">It asks you first before anything that sends, deletes, buys or moves.</p>
        </>
      )}
    </Panel>
  )
}
const PC_QUICK = [
  ['Open Chrome', 'open chrome'],
  ['Notepad', 'open notepad'],
  ['Volume 100', 'volume 100'],
  ['Screenshot', 'take a screenshot'],
  ['Wi-Fi settings', 'open wifi settings'],
  ['Show desktop', 'show desktop'],
]

/** Saved workflows (made on the Jiwa page): run or stop one from here. */
export function AutomationPanel({ enabled, go, tick }) {
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState('')
  const load = useCallback(
    () =>
      jiwaFlows
        .list()
        .then(setData)
        .catch(() => setData({ flows: [], failed: true })),
    [],
  )
  const active = data?.active
  useEffect(() => {
    if (!enabled) return undefined
    void load()
    const id = setInterval(() => !document.hidden && load(), active ? 3000 : 20000)
    return () => clearInterval(id)
  }, [enabled, load, tick, active])
  const act = async (id, fn, ok) => {
    setBusy(id)
    try {
      await fn()
      toast.ok(ok)
      await load()
    } catch (e) {
      toast.err(e.message)
    } finally {
      setBusy('')
    }
  }
  return (
    <Panel
      icon={Workflow}
      title="Automations"
      action={
        <span className="sd-row">
          <button type="button" className="sd-btn" onClick={() => go('jobs')}>
            Scheduled jobs
          </button>
          <button type="button" className="sd-btn" onClick={() => go('jiwa')}>
            New workflow
          </button>
        </span>
      }
    >
      {!enabled && <p className="sd-muted">PC workflows appear here when PC control is on.</p>}
      {enabled && !data && <p className="sd-muted">Loading your workflows…</p>}
      {enabled && data && !data.flows.length && (
        <p className="sd-muted">
          {data.failed
            ? 'Your workflows could not be loaded. Trying again soon.'
            : 'No workflows yet. Make one with “New workflow”: a list of steps the PC does by itself, now or on a timer.'}
        </p>
      )}
      <ul className="sd-flows">
        {enabled &&
          data?.flows.map((f) => {
            const on = active?.flow_id === f.id
            return (
              <li key={f.id}>
                <div>
                  <b>{f.name}</b>
                  <small>
                    {f.steps.length} {f.steps.length === 1 ? 'step' : 'steps'}
                    {on
                      ? ' · running now'
                      : f.next_run_at && f.enabled
                        ? ` · next ${new Date(f.next_run_at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`
                        : ''}
                  </small>
                </div>
                {on && active.status === 'waiting' ? (
                  <button type="button" className="sd-btn" onClick={() => go('jiwa')}>
                    Answer its question
                  </button>
                ) : on ? (
                  <button
                    type="button"
                    className="sd-btn"
                    onClick={() => act(f.id, () => jiwaFlows.stop(active.id), 'Stopped')}
                  >
                    <Square size={14} /> Stop
                  </button>
                ) : (
                  <button
                    type="button"
                    className="sd-btn"
                    disabled={!!busy || !!active}
                    onClick={() => act(f.id, () => jiwaFlows.run(f.id, f.inputs), `${f.name} started`)}
                  >
                    {busy === f.id ? <Loader2 size={14} className="sd-spin" /> : <Play size={14} />} Run
                  </button>
                )}
              </li>
            )
          })}
      </ul>
    </Panel>
  )
}

export function Panel({ icon: Icon, title, note, action, children, className = '' }) {
  return (
    <section className={`sd-panel ${className}`}>
      <div className="sd-panel-head">
        <h2>
          <Icon size={16} aria-hidden="true" /> {title}
        </h2>
        {action || (note && <span className="sd-muted">{note}</span>)}
      </div>
      {children}
    </section>
  )
}

function Meter({ icon: Icon, label, value, detail }) {
  const v = Math.max(0, Math.min(100, Number(value) || 0))
  return (
    <div className="sd-meter">
      <div>
        <span>
          <Icon size={14} aria-hidden="true" /> {label}
        </span>
        <b>{value == null ? '—' : `${Math.round(v)}%`}</b>
      </div>
      <i className={v > 85 ? 'hot' : v > 65 ? 'warm' : ''} style={{ '--v': `${v}%` }} />
      {detail && <small>{detail}</small>}
    </div>
  )
}

/** Every app installed on the PC: find it and open it with one click (or say "open" and its name). */
export function AppsPanel({ enabled, run }) {
  const [apps, setApps] = useState(null)
  const [error, setError] = useState('')
  const [find, setFind] = useState('')
  const [all, setAll] = useState(false)
  const load = useCallback(() => {
    setError('')
    pcApps()
      .then(setApps)
      .catch((e) =>
        setError(e.status === 404 ? 'The Autopilot app on the PC is still updating. Try again soon.' : e.message),
      )
  }, [])
  useEffect(() => {
    if (enabled) load()
  }, [enabled, load])
  const q = find.trim().toLowerCase()
  const found = (apps || []).filter((a) => a.toLowerCase().includes(q))
  const shown = all || q ? found : found.slice(0, 24)
  return (
    <Panel icon={AppWindow} title="All apps" note={apps ? `${apps.length} on this PC` : ''}>
      {!enabled && <p className="sd-muted">Your apps appear here when PC control is on.</p>}
      {enabled && !apps && !error && <p className="sd-muted">Reading your apps…</p>}
      {error && (
        <p className="sd-row">
          <span className="sd-muted">{error}</span>
          <button type="button" className="sd-btn" onClick={load}>
            Try again
          </button>
        </p>
      )}
      {apps && (
        <>
          <div className="sd-inline">
            <input
              value={find}
              onChange={(e) => setFind(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && found[0] && void run(`open ${found[0]}`)}
              placeholder="Find an app, Enter opens the first one"
              aria-label="Find an app"
            />
          </div>
          <div className="sd-apps">
            {shown.map((a) => (
              <button
                key={a}
                type="button"
                className="sd-btn"
                title={`Open ${a}`}
                onClick={() => void run(`open ${a}`)}
              >
                {a}
              </button>
            ))}
          </div>
          {!found.length && <p className="sd-muted">No app with that name is installed.</p>}
          {!q && found.length > 24 && (
            <button type="button" className="sd-link" onClick={() => setAll((v) => !v)}>
              {all ? 'Show fewer' : `Show all ${found.length}`}
            </button>
          )}
        </>
      )}
    </Panel>
  )
}

const ASK = 'Not asked yet'
/** All the access SkyDive uses, in one place. "Allow everything" asks the browser and starts Jiwa; the browser and
 *  Windows show their own question, and only the person can answer it. */
export function AccessPanel({ desk, refresh, voiceOn, setVoiceOn }) {
  const [mic, setMic] = useState('')
  const [note, setNote] = useState(() => globalThis.Notification?.permission || 'unsupported')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let status
    const read = () => setMic(status.state)
    navigator.permissions
      ?.query({ name: 'microphone' })
      .then((s) => {
        status = s
        read()
        s.addEventListener?.('change', read)
      })
      .catch(() => {})
    return () => status?.removeEventListener?.('change', read)
  }, [])
  const pc = Boolean(desk?.access?.enabled)
  const jiwa = desk?.jiwa
  const word = (s) => ({ granted: 'Allowed', denied: 'Blocked' })[s] || (s === 'unsupported' ? 'Not here' : ASK)
  const rows = [
    ['PC control', pc, pc ? 'On' : 'Off', 'Opens apps, sites, settings; volume and media'],
    [
      'Mouse, keyboard and screen',
      pc && jiwa?.running,
      jiwa?.running ? 'Ready' : 'Jiwa is closed',
      'Works inside apps',
    ],
    ['Microphone', mic === 'granted', word(mic), 'Voice control'],
    ['Notifications', note === 'granted', word(note), 'Tells you when work is done'],
  ]
  const allow = async () => {
    setBusy(true)
    let heard = false
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      stream.getTracks().forEach((t) => t.stop())
      heard = true
      setMic('granted')
    } catch (e) {
      if (e.name === 'NotAllowedError') setMic('denied')
      toast.err(e.name === 'NotFoundError' ? 'No microphone was found.' : 'The microphone is not allowed yet.')
    }
    try {
      if (note === 'default') setNote(await Notification.requestPermission())
      if (pc && jiwa?.installed && !jiwa.running) await jiwaAction('wake')
    } catch (e) {
      toast.err(e.message)
    }
    if (heard && !voiceOn) setVoiceOn()
    setBusy(false)
    void refresh?.()
  }
  const everything = rows.every(([, ok]) => ok)
  return (
    <Panel icon={KeyRound} title="Access" note={everything ? 'Everything is allowed' : 'What SkyDive may use'}>
      <ul className="sd-access">
        {rows.map(([name, ok, state, why]) => (
          <li key={name}>
            {ok ? <CheckCircle2 size={18} className="t-ok" /> : <AlertTriangle size={18} className="t-warn" />}
            <b>{name}</b>
            <em className={ok ? 't-ok' : 't-warn'}>{state}</em>
            <span>{why}</span>
          </li>
        ))}
      </ul>
      {!everything && (
        <button type="button" className="sd-btn on" onClick={allow} disabled={busy}>
          {busy ? <Loader2 size={16} className="sd-spin" /> : <KeyRound size={16} />} Allow everything
        </button>
      )}
      {(mic === 'denied' || note === 'denied') && (
        <p className="sd-muted">
          Blocked in the browser: click the icon left of the address, set it to Allow, then reload this page.
        </p>
      )}
      <p className="sd-muted">When an app needs administrator rights, Windows asks you itself.</p>
    </Panel>
  )
}

export function PermissionsPanel({ perms, halted }) {
  return (
    <Panel icon={Lock} title="Permissions" note="How SkyDive decides what may run">
      {!perms && <p className="sd-muted">Loading…</p>}
      <div className="sd-levels">
        {perms?.levels.map((lv) => (
          <div key={lv.id} className={`sd-level lv-${lv.id}`}>
            <b>{lv.name}</b>
            <p>{lv.rule}</p>
            <ul>
              {lv.examples.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      {perms && (
        <p className="sd-muted">
          Now: STOP is {halted ? 'ON' : 'off'} · PC control:{' '}
          {perms.computer ? `on (${perms.computer_where || 'this PC'})` : `off. ${perms.computer_reason}`}
          {perms.can_stop_all ? ' · you can stop and resume all background work' : ''}
        </p>
      )}
    </Panel>
  )
}

export function ActivityPanel({ tick }) {
  const [items, setItems] = useState(null)
  useEffect(() => {
    api('/api/ultron/log')
      .then((r) => setItems(r.items.slice(0, 6)))
      .catch(() => {})
  }, [tick])
  return (
    <Panel icon={Activity} title="Recent activity">
      {!items && <p className="sd-muted">Loading…</p>}
      {items && items.length === 0 && <p className="sd-muted">Nothing yet. Your requests will appear here.</p>}
      <ul className="sd-log">
        {items?.map((x) => (
          <li key={x.id} className={`t-${x.status === 'ok' ? 'ok' : x.status === 'failed' ? 'fail' : 'warn'}`}>
            <time>{new Date(x.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
            <span>{x.text}</span>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

/** The full verified setup report, run only when asked (it takes a few seconds). */
export function SetupPanel() {
  const [report, setReport] = useState(null)
  const [checking, setChecking] = useState(false)
  const check = async () => {
    setChecking(true)
    try {
      setReport((await api('/api/skydive/boot?check=true')).report)
    } catch (e) {
      toast.err(e.message)
    } finally {
      setChecking(false)
    }
  }
  return (
    <Panel
      icon={ShieldCheck}
      title="Setup report"
      action={
        <button type="button" className="sd-btn" onClick={check} disabled={checking}>
          {checking ? <Loader2 size={14} className="sd-spin" /> : <RefreshCw size={14} />}{' '}
          {report ? 'Check again' : 'Run setup check'}
        </button>
      }
    >
      {!report && (
        <p className="sd-muted">
          Checks hardware, software, developer tools, network, AI, voice, desktop control, connected services and
          safety. Read-only: nothing is installed or changed.
        </p>
      )}
      {report && (
        <>
          <div className="sd-tally">
            <span className="t-ok">{report.ok} ready</span>
            <span className="t-warn">{report.warn} optional</span>
            <span className="t-fail">{report.fail} need attention</span>
            <small>
              {report.where} · {new Date(report.checked_at).toLocaleTimeString()}
            </small>
          </div>
          {report.actions.length > 0 && (
            <ol className="sd-actions">
              {report.actions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ol>
          )}
          <div className="sd-sections">
            {report.sections.map((s) => {
              const bad = s.checks.filter((c) => c.status !== 'ok').length
              return (
                <details key={s.title} open={s.checks.some((c) => c.status === 'fail')}>
                  <summary>
                    <ChevronDown size={14} aria-hidden="true" /> {s.title}
                    <em className={bad ? 't-warn' : 't-ok'}>{bad ? `${bad} to review` : 'all ready'}</em>
                  </summary>
                  <ul>
                    {s.checks.map((c) => {
                      const I = ICON[c.status] || AlertTriangle
                      return (
                        <li key={c.check} className={`t-${c.status}`}>
                          <I size={14} aria-label={c.status} />
                          <b>{c.check}</b>
                          <span>{c.detail}</span>
                          {c.fix && <small>{c.fix}</small>}
                        </li>
                      )
                    })}
                  </ul>
                </details>
              )
            })}
          </div>
        </>
      )}
    </Panel>
  )
}

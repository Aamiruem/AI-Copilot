// JARVIS command center: one screen for the day, the computer, what JARVIS is doing and what it needs from you.
// Every number is measured and every button does the real thing; an empty panel says so.
import {
  AlertTriangle,
  Ban,
  Battery,
  CalendarDays,
  CheckCircle2,
  Clock,
  Cloud,
  Cpu,
  FolderSync,
  Hand,
  HardDrive,
  Keyboard,
  Loader2,
  MemoryStick,
  Mic,
  OctagonX,
  Play,
  Plus,
  Power,
  ScanLine,
  Send,
  ShieldCheck,
  Undo2,
  Volume2,
  VolumeX,
  Wifi,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { undoOrganize, undoable } from '../../lib/computer'
import { toast } from '../../lib/toast'
import { CdPanel, CoreGlobe, feedItems, useOnline } from './CoreDeck'
import { uptime } from './Mainframe'
import { KEYS, PRIVACY, SAY, TYPE, activeTasks, approvalText, healthScore } from './deckVoice'
import './commandDeck.css'

const STAGES = [
  ['listening', 'Listening', ['listening']],
  ['thinking', 'Thinking', ['thinking']],
  ['working', 'Working', ['processing', 'executing']],
  ['speaking', 'Speaking', ['speaking']],
]

function Meter({ icon: Icon, label, value, hot }) {
  return (
    <li className={hot ? 'hot' : ''}>
      <Icon size={14} aria-hidden="true" />
      <span>{label}</span>
      <b>{value}</b>
    </li>
  )
}

function SystemOverview({ hud, online, fmt }) {
  const h = hud?.host
  const { score, why } = healthScore(hud, online)
  const C = 2 * Math.PI * 42
  const pct = (n) => (h ? `${Math.round(n)}%` : '—')
  return (
    <CdPanel title="System overview" className="jv-dk-sys">
      <div className="jv-dk-sysrow">
        <ul className="jv-dk-meters">
          <Meter icon={Cpu} label="CPU" value={pct(h?.cpu)} hot={h?.cpu >= 85} />
          <Meter icon={MemoryStick} label="Memory" value={pct(h?.mem.percent)} hot={h?.mem.percent >= 85} />
          <Meter icon={HardDrive} label="Disk" value={pct(h?.disk.percent)} hot={h?.disk.percent >= 90} />
          <Meter icon={Wifi} label="Network" value={h ? `${fmt(h.netRate || 0)}/s` : '—'} hot={!online} />
          {h?.battery && (
            <Meter
              icon={Battery}
              label="Power"
              value={`${h.battery.percent}%${h.battery.plugged ? ' ⚡' : ''}`}
              hot={!h.battery.plugged && h.battery.percent <= 20}
            />
          )}
          <Meter icon={Clock} label="Uptime" value={h ? uptime(h.uptime_s).replace(/^00D /, '').toLowerCase() : '—'} />
        </ul>
        <div
          className={`jv-dk-health ${score == null ? '' : score >= 85 ? 'ok' : score >= 60 ? 'warn' : 'crit'}`}
          title={why.length ? `Lowered by: ${why.join(', ')}` : 'Nothing measured is overloaded'}
        >
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle cx="50" cy="50" r="42" className="tr" />
            <circle
              cx="50"
              cy="50"
              r="42"
              className="vl"
              strokeDasharray={`${((score || 0) / 100) * C} ${C}`}
              transform="rotate(-90 50 50)"
            />
          </svg>
          <span>
            <b>{score == null ? '—' : `${score}%`}</b>
            <small>health</small>
          </span>
        </div>
      </div>
      {why.length > 0 && <p className="jv-dk-why">Lowered by {why.join(', ')}.</p>}
    </CdPanel>
  )
}

function Services({ services, go }) {
  const live = (services || []).filter((s) => s.on).length
  return (
    <CdPanel
      title="Connected services"
      right={services && <small className={live ? 'jv-cd-ok' : 'jv-cd-dim'}>{live} online</small>}
    >
      {!services ? (
        <div className="jv-cd-skel" />
      ) : (
        <ul className="jv-dk-svc">
          {services.slice(0, 7).map((s) => (
            <li key={s.id} className={s.on ? 'on' : ''}>
              <button type="button" onClick={() => go?.(s.view)} title={s.detail}>
                <span>{s.name}</span>
                <small>{s.on ? 'Online' : 'Not connected'}</small>
                <i aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </CdPanel>
  )
}

function Schedule({ items, go }) {
  return (
    <CdPanel
      title="Upcoming schedule"
      right={
        <button type="button" className="jv-cd-link" onClick={() => go?.('life-calendar')}>
          View calendar
        </button>
      }
    >
      {!items ? (
        <div className="jv-cd-skel" />
      ) : items.length ? (
        <ul className="jv-dk-sched">
          {items.map((e) => (
            <li key={`${e.kind}${e.ref}`}>
              <time>{e.time || 'Today'}</time>
              <div>
                <b>{e.title}</b>
                <small>{e.kind}</small>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="jv-cd-empty">Nothing else is timed for today.</p>
      )}
    </CdPanel>
  )
}

function Alerts({ hud, insights, go, openTab, onConnect }) {
  const items = feedItems(hud, insights).filter((x) => !['LIVE', 'TIP'].includes(x.tag) && x.go !== 'approvals')
  const open = (x) => {
    if (x.action === 'connect') return onConnect?.()
    if (['doctor', 'monitors'].includes(x.action)) return openTab?.(x.action)
    if (x.action && !x.action.startsWith('http')) return go?.(x.action)
    return go?.('notifications')
  }
  return (
    <CdPanel
      title="Important alerts"
      right={
        <button type="button" className="jv-cd-link" onClick={() => go?.('notifications')}>
          View all
        </button>
      }
    >
      {items.length ? (
        <ul className="jv-dk-list">
          {items.slice(0, 4).map((x) => (
            <li key={x.title} className={x.tone}>
              <AlertTriangle size={15} aria-hidden="true" />
              <div>
                <b title={x.title}>{x.title}</b>
                <small>{x.body}</small>
              </div>
              <button type="button" className="jv-dk-btn" onClick={() => open(x)} aria-label={`View ${x.title}`}>
                View
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="jv-cd-empty">
          <CheckCircle2 size={14} /> {hud ? 'All clear.' : 'Checking…'}
        </p>
      )}
    </CdPanel>
  )
}

function Stage({ hud, state, status, providers, services, insights, version, listen, held }) {
  const eng = hud?.engines
  const on = (list) => (list || []).filter((x) => x.on).length
  const model = eng?.cloud.ok ? eng.cloud.model : eng?.local.ok ? eng.local.models[0] : ''
  const rows = [
    ['AI model', eng ? model || 'Not connected' : '…', Boolean(model)],
    ['AI providers', `${on(providers)} connected`, on(providers) > 0],
    [
      'Voice',
      status.blocked ? 'Mic blocked' : status.handsFree ? 'On' : 'Mic off',
      status.handsFree && !status.blocked,
    ],
    ['Services', services ? `${on(services)} of ${services.length}` : '…', on(services) > 0],
    ['Memory', insights ? `${insights.memory.memories.toLocaleString()} saved` : '…', true],
    ['Requests today', hud ? hud.today.requests : '…', true],
    ['Average reply', hud ? `${hud.today.avg_ms} ms` : '…', true],
  ]
  return (
    <section className="jv-cd-panel jv-dk-stage">
      <dl>
        {rows.map(([k, v, ok]) => (
          <div key={k} className={ok ? 'ok' : 'off'}>
            <dt>{k}</dt>
            <dd title={String(v)}>{v}</dd>
          </div>
        ))}
      </dl>
      <CoreGlobe
        state={held ? 'paused' : state}
        cpu={hud?.host.cpu || 0}
        mem={hud?.host.mem.percent || 0}
        version={version}
        onClick={listen}
      />
    </section>
  )
}

function VoiceStrip({ state, status, held, lastExchange }) {
  const reply = lastExchange?.error || lastExchange?.r?.reply
  const line = held
    ? 'You have control. JARVIS is waiting.'
    : status.blocked
      ? status.blocked
      : status.interim
        ? `“${status.interim}”`
        : status.handsFree
          ? status.wakeNeeded
            ? `Say “Hey ${status.wakeWord || 'Jarvis'}”, or press Talk.`
            : 'The microphone is on: just speak.'
          : 'Press Talk and speak.'
  return (
    <section className={`jv-cd-panel jv-dk-voice ${held ? 'held' : state}`} aria-label="Voice">
      <div className="jv-dk-voice-main">
        <div className="jv-dk-bars" aria-hidden="true">
          {Array.from({ length: 48 }, (_, i) => (
            <i key={i} style={{ '--i': i, '--h': 20 + ((i * 37) % 80) }} />
          ))}
        </div>
        <p>{line}</p>
        {lastExchange && (
          <div className="jv-dk-last" aria-live="polite">
            <b>› {lastExchange.q}</b>
            <span>{reply}</span>
          </div>
        )}
      </div>
      <ol>
        {STAGES.map(([id, label, states]) => (
          <li key={id} className={!held && states.includes(state) ? 'on' : ''}>
            {label}
          </li>
        ))}
      </ol>
    </section>
  )
}

function NewTask({ onDone }) {
  const [title, setTitle] = useState('')
  const [due, setDue] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (e) => {
    e.preventDefault()
    if (!title.trim() || busy) return
    setBusy(true)
    try {
      await api('/api/tasks', {
        method: 'POST',
        json: { title: title.trim(), due: due ? new Date(due).toISOString() : '' },
      })
      onDone(true)
    } catch (err) {
      toast.err(err)
      setBusy(false)
    }
  }
  return (
    <form className="jv-dk-new" onSubmit={save}>
      <input
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        maxLength={300}
        placeholder="What needs doing?"
        aria-label="Task title"
      />
      <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due" />
      <button type="submit" className="jv-dk-btn go" disabled={!title.trim() || busy}>
        Add
      </button>
      <button type="button" className="jv-dk-btn" onClick={() => onDone(false)} aria-label="Cancel new task">
        <X size={13} />
      </button>
    </form>
  )
}

function Tasks({ tasks, go, reload }) {
  const [adding, setAdding] = useState(false)
  const items = activeTasks(tasks)
  const finish = async (t) => {
    try {
      await api(`/api/tasks/${t.id}`, { method: 'PATCH', json: { status: 'done' } })
      toast.ok(`Done: ${t.title}`)
      reload()
    } catch (e) {
      toast.err(e)
    }
  }
  return (
    <CdPanel
      title="Active tasks"
      right={
        <>
          <button type="button" className="jv-dk-btn" onClick={() => setAdding(true)}>
            <Plus size={12} /> New
          </button>
          <button type="button" className="jv-cd-link" onClick={() => go?.('tasks')}>
            View all{items.length ? ` (${items.length})` : ''}
          </button>
        </>
      }
    >
      {adding && (
        <NewTask
          onDone={(saved) => {
            setAdding(false)
            if (saved) reload()
          }}
        />
      )}
      {!tasks ? (
        <div className="jv-cd-skel" />
      ) : items.length ? (
        <ul className="jv-dk-tasks">
          {items.slice(0, 4).map((t) => (
            <li key={t.id} className={t.late ? 'late' : ''}>
              <button
                type="button"
                className="tick"
                onClick={() => finish(t)}
                aria-label={`Mark ${t.title} done`}
                title="Mark done"
              />
              <div>
                <b title={t.title}>{t.title}</b>
                <small>{t.when}</small>
              </div>
              {t.pct != null && (
                <span className="bar" title={`${t.pct}% of the time until it is due has passed`}>
                  <i style={{ width: `${t.pct}%` }} />
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="jv-cd-empty">No open tasks.</p>
      )}
    </CdPanel>
  )
}

function Operations({ hud, jobAction, acting, go }) {
  const jobs = (hud?.tasks.items || []).filter((j) => ['running', 'queued', 'paused'].includes(j.status))
  const n = hud?.tasks.counts.running || 0
  return (
    <CdPanel title="Current operations" right={<small className={n ? 'jv-cd-ok' : 'jv-cd-dim'}>{n} running</small>}>
      {jobs.length ? (
        <ul className="jv-dk-list">
          {jobs.slice(0, 3).map((j) => (
            <li key={j.id} className={j.status}>
              {j.status === 'running' ? <Loader2 size={15} className="jv-spin" /> : <Clock size={15} />}
              <div>
                <b title={j.title}>{j.title}</b>
                <small>
                  {j.agent || 'agent'} · {j.status}
                </small>
              </div>
              {j.status === 'paused' && (
                <button
                  type="button"
                  className="jv-dk-btn"
                  disabled={Boolean(acting)}
                  onClick={() => jobAction(j, 'resume')}
                  aria-label={`Resume ${j.title}`}
                >
                  <Play size={12} />
                </button>
              )}
              <button
                type="button"
                className="jv-dk-btn"
                disabled={Boolean(acting)}
                onClick={() => jobAction(j, 'cancel')}
                aria-label={`Cancel ${j.title}`}
              >
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="jv-cd-empty">
          Nothing is running.{' '}
          <button type="button" className="jv-cd-link" onClick={() => go?.('jobs')}>
            Start a job
          </button>
        </p>
      )}
    </CdPanel>
  )
}

function NeedsYou({ items, total, decide, go }) {
  const [busy, setBusy] = useState('')
  const act = async (a, yes) => {
    setBusy(a.id)
    await decide(a, yes)
    setBusy('')
  }
  return (
    <CdPanel
      title="Needs you"
      className={total ? 'jv-dk-needs' : ''}
      right={total > 0 && <b className="jv-hud-badge">{total}</b>}
    >
      {items?.length ? (
        <ul className="jv-dk-list">
          {items.slice(0, 2).map((a) => {
            const t = approvalText(a)
            return (
              <li key={a.id} className="ask">
                <ShieldCheck size={15} aria-hidden="true" />
                <div>
                  <b>{t.title}</b>
                  <small className="wrap">
                    {t.detail}
                    {!t.complete && '…'}
                  </small>
                  <span className="acts">
                    {t.complete ? (
                      <button
                        type="button"
                        className="jv-dk-btn go"
                        disabled={Boolean(busy)}
                        onClick={() => act(a, true)}
                      >
                        Approve
                      </button>
                    ) : (
                      <button type="button" className="jv-dk-btn go" onClick={() => go?.('approvals')}>
                        Read all of it
                      </button>
                    )}
                    <button type="button" className="jv-dk-btn" disabled={Boolean(busy)} onClick={() => act(a, false)}>
                      Decline
                    </button>
                  </span>
                </div>
              </li>
            )
          })}
          {total > 2 && (
            <li>
              <button type="button" className="jv-cd-link" onClick={() => go?.('approvals')}>
                {total - 2} more waiting
              </button>
            </li>
          )}
        </ul>
      ) : (
        <p className="jv-cd-empty">
          <CheckCircle2 size={14} /> Nothing is waiting for your approval.
        </p>
      )}
    </CdPanel>
  )
}

function RightNow({ next, hud, tasks, go }) {
  const late = activeTasks(tasks).filter((t) => t.late).length
  const h = hud?.host
  return (
    <CdPanel title="Right now">
      <ul className="jv-dk-list">
        {next && (
          <li className="best">
            <CheckCircle2 size={15} aria-hidden="true" />
            <div>
              <b title={next.title}>Best next step: {next.title}</b>
              <small>{next.why || 'top of your list'}</small>
            </div>
          </li>
        )}
        {late > 0 && (
          <li className="warn">
            <AlertTriangle size={15} aria-hidden="true" />
            <div>
              <b>
                {late} task{late === 1 ? ' is' : 's are'} overdue
              </b>
              <small>Finish or move {late === 1 ? 'it' : 'them'}</small>
            </div>
            <button type="button" className="jv-dk-btn" onClick={() => go?.('tasks')}>
              Open
            </button>
          </li>
        )}
        <li>
          <Cpu size={15} aria-hidden="true" />
          <div>
            <b>{h ? `CPU usage at ${Math.round(h.cpu)}%` : 'Reading this computer…'}</b>
            <small>{h ? (h.cpu >= 85 ? 'System load high' : 'System load normal') : ''}</small>
          </div>
        </li>
      </ul>
    </CdPanel>
  )
}

function Activity({ hud, openTab, refresh }) {
  const [undos, setUndos] = useState([])
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => {
    undoable()
      .then(setUndos)
      .catch(() => setUndos([]))
  }, [])
  useEffect(load, [load, refresh])
  const undo = async (id) => {
    setBusy(true)
    try {
      toast.ok(await undoOrganize(id))
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
      load()
    }
  }
  const items = hud?.activity || []
  return (
    <CdPanel
      title="Recent activity"
      right={
        <button type="button" className="jv-cd-link" onClick={() => openTab?.('engines')}>
          View all
        </button>
      }
    >
      <ul className="jv-dk-act">
        {undos.slice(0, 2).map((u) => (
          <li key={u.id}>
            <span>
              Tidied Downloads: {u.moved} file{u.moved === 1 ? '' : 's'}
            </span>
            <button type="button" className="jv-dk-btn" disabled={busy} onClick={() => undo(u.id)}>
              <Undo2 size={12} /> Undo
            </button>
          </li>
        ))}
        {items.slice(0, 4).map((t) => (
          <li key={t.id}>
            <span title={t.reply}>{t.query}</span>
            <small>
              {t.engine === 'builtin' ? 'instant' : t.engine === 'none' ? 'no model' : t.model || t.engine} ·{' '}
              {t.latency_ms ?? '—'} ms
            </small>
          </li>
        ))}
      </ul>
      {hud && !items.length && !undos.length && <p className="jv-cd-empty">Nothing yet. Ask JARVIS something.</p>}
    </CdPanel>
  )
}

function Switch({ icon: Icon, label, on, onClick, title }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className={`jv-dk-sw ${on ? 'on' : ''}`}
      onClick={onClick}
      title={title}
    >
      <Icon size={15} aria-hidden="true" />
      <span>{label}</span>
      <i aria-hidden="true" />
    </button>
  )
}

export function ShortcutsDialog({ onClose, send }) {
  const ref = useRef(null)
  useEffect(() => {
    const back = document.activeElement
    ref.current?.focus()
    return () => back?.focus?.()
  }, [])
  return (
    <div className="jv-dk-dialog" role="dialog" aria-modal="true" aria-label="Shortcuts and commands" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()}>
        <header>
          <h3>Shortcuts and commands</h3>
          <button ref={ref} type="button" className="jv-dk-btn" onClick={onClose} aria-label="Close shortcuts">
            <X size={15} />
          </button>
        </header>
        <div className="cols">
          <section>
            <h4>Keys (on this page)</h4>
            <dl>
              {KEYS.map(([k, what]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
            <h4>Type</h4>
            <dl>
              {TYPE.map(([k, what]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section>
            <h4>Say, or press to run</h4>
            {SAY.map(([group, list]) => (
              <div key={group} className="grp">
                <b>{group}</b>
                {list.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      onClose()
                      send(s)
                    }}
                  >
                    “{s}”
                  </button>
                ))}
              </div>
            ))}
          </section>
        </div>
      </div>
    </div>
  )
}

/** Which models may see your messages. Also changeable by voice ("privacy redact secrets"). */
export function PrivacyPanel({ privacy, setPrivacy }) {
  const known = PRIVACY.some(([id]) => id === privacy)
  return (
    <section className="jv-panel">
      <div className="jv-ph">
        <ShieldCheck size={15} aria-hidden="true" />
        <h3>Privacy mode</h3>
      </div>
      <div className="jv-levels" role="radiogroup" aria-label="Privacy mode">
        {PRIVACY.map(([id, name, about]) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={privacy === id}
            className={`jv-level ${privacy === id ? 'on' : ''}`}
            onClick={() => setPrivacy(id)}
          >
            <b>{name}</b>
            <span>{about}</span>
          </button>
        ))}
      </div>
      <p className="jv-small jv-dim">
        {privacy && !known ? 'You chose a different engine policy below; picking a mode here replaces it. ' : ''}
        This covers JARVIS: answers, research, briefings, presentations, camera descriptions and email drafts. Other
        pages, web searches, the browser’s speech recognition and the online voice still use the internet.
      </p>
    </section>
  )
}

export function CommandDeck(props) {
  const { hud, state, status, tasks, providers, insights, version, jv, lastExchange, fmt } = props
  const { send, listen, go, openTab, onConnect, onMic, setWakeNeeded, onHelp, prefs, updatePrefs, reload } = props
  const { held, takeControl, canControl, halt, acting, jobAction } = props
  const [data, setData] = useState(null)
  const [weather, setWeather] = useState(null)
  const [text, setText] = useState('')
  const net = useOnline()
  const approvals = hud?.approvals ?? 0
  const load = useCallback(() => {
    api('/api/jarvis/command')
      .then((x) => setData(x && Array.isArray(x.services) ? x : null))
      .catch(() => {})
  }, [])
  // again when something changed (a command ran, an approval arrived, a task was added), and every 20 s
  useEffect(load, [load, approvals, lastExchange, tasks])
  useEffect(() => {
    const visible = (fn) => () => document.visibilityState === 'visible' && fn()
    const sky = () =>
      api('/api/jarvis/weather')
        .then((w) => setWeather(w && 'ok' in w ? w : null))
        .catch(() => {})
    sky()
    const a = setInterval(visible(load), 20000)
    const b = setInterval(visible(sky), 15 * 60000)
    return () => {
      clearInterval(a)
      clearInterval(b)
    }
  }, [load])
  const decide = async (a, approved) => {
    try {
      const r = await api(`/api/approvals/${a.id}/decision`, { method: 'POST', json: { approved } })
      if (r.status === 'failed') toast.err(`It was approved but failed: ${r.result}`)
      else toast.ok(approved ? `Approved: ${approvalText(a).title}` : 'Declined. Nothing was done.')
    } catch (e) {
      toast.err(e)
    }
    load()
    reload()
  }
  const submit = (e) => {
    e.preventDefault()
    const q = text.trim()
    if (!q) return
    setText('')
    send(q)
  }
  const free = Boolean(status.handsFree && status.wakeNeeded)
  const toggleFree = () => {
    setWakeNeeded?.(!free)
    if (!free && !status.handsFree) onMic?.()
  }
  const auto = (prefs?.autonomy || 2) >= 2
  const halted = hud?.halt?.on
  const live = providers.filter((p) => p.on).length
  return (
    <div className="jv-dk">
      <div className="jv-dk-grid">
        <div className="jv-dk-col a">
          <SystemOverview hud={hud} online={net.online} fmt={fmt} />
          <Services services={data?.services} go={go} />
          <Schedule items={data?.schedule} go={go} />
          <Alerts hud={hud} insights={insights} go={go} openTab={openTab} onConnect={onConnect} />
        </div>
        <div className="jv-dk-col b">
          <Stage {...{ hud, state, status, providers, insights, version, listen, held }} services={data?.services} />
          <VoiceStrip state={state} status={status} held={held} lastExchange={lastExchange} />
          <Activity hud={hud} openTab={openTab} refresh={lastExchange} />
        </div>
        <div className="jv-dk-col c">
          <Tasks tasks={tasks} go={go} reload={reload} />
          <Operations hud={hud} jobAction={jobAction} acting={acting} go={go} />
          <NeedsYou items={data?.waiting} total={approvals} decide={decide} go={go} />
          <RightNow next={data?.next} hud={hud} tasks={tasks} go={go} />
        </div>
        <div className="jv-dk-col d">
          <CdPanel title="Quick actions">
            <nav className="jv-dk-quick" aria-label="Quick actions">
              <button type="button" onClick={listen}>
                <Mic size={16} /> Voice command
              </button>
              <button type="button" onClick={() => go?.('life-calendar')}>
                <CalendarDays size={16} /> Open calendar
              </button>
              <button type="button" onClick={() => openTab?.('doctor')}>
                <ScanLine size={16} /> System scan
              </button>
              <button type="button" onClick={() => send('organize my downloads')}>
                <FolderSync size={16} /> Tidy Downloads
              </button>
            </nav>
          </CdPanel>
          <CdPanel
            title="LLM status"
            right={<small className={live ? 'jv-cd-ok' : 'jv-cd-dim'}>{live} connected</small>}
          >
            <ul className="jv-dk-svc">
              {providers.map((p) => (
                <li key={p.id} className={p.on ? 'on' : ''}>
                  <button type="button" onClick={() => go?.('models')} title={p.detail}>
                    <span>{p.name}</span>
                    <small>{p.on ? 'Connected' : 'Not linked'}</small>
                    <i aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </CdPanel>
          <CdPanel title="Voice commands">
            <ul className="jv-dk-say">
              {['Check my tasks', 'What needs me?', 'What should I do now?', 'Latest news'].map((s) => (
                <li key={s}>
                  <button type="button" onClick={() => send(s)}>
                    {s}
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" className="jv-cd-more" onClick={onHelp}>
              View all commands ›
            </button>
          </CdPanel>
          <CdPanel title="Emergency" className="jv-dk-emg">
            {canControl && (
              <button
                type="button"
                className={halted ? 'resume' : 'stop'}
                disabled={acting === 'halt' || !hud}
                onClick={() => halt(!halted)}
                title={halted ? 'Let background work start again' : 'Stop background jobs, workflows and publishing'}
              >
                {halted ? <Play size={17} /> : <OctagonX size={17} />} {halted ? 'Resume' : 'Emergency stop'}
              </button>
            )}
            <button
              type="button"
              className={held ? 'resume' : 'take'}
              aria-pressed={Boolean(held)}
              onClick={() => takeControl?.(!held)}
              title="JARVIS stops talking, ignores commands and pauses waiting jobs until you give control back"
            >
              <Hand size={17} /> {held ? 'Give back control' : 'Take control'}
            </button>
            {held?.running > 0 && (
              <small className="jv-cd-dim">
                {held.running} job{held.running === 1 ? ' was' : 's were'} already running and will finish. Cancel{' '}
                {held.running === 1 ? 'it' : 'them'} under Current operations.
              </small>
            )}
          </CdPanel>
        </div>
      </div>

      <footer className="jv-dk-bar">
        <div className="info">
          <span>
            <Power size={14} aria-hidden="true" /> JARVIS {version ? `v${version}` : ''}
          </span>
          <button
            type="button"
            onClick={() => openTab?.('settings')}
            title={weather?.ok ? `Weather data by ${weather.credit}` : weather?.reason || ''}
          >
            <Cloud size={14} aria-hidden="true" />{' '}
            {weather?.ok
              ? `${weather.place} ${weather.temp}°C, ${weather.sky}`
              : weather?.place
                ? 'No weather'
                : 'Set your city'}
          </button>
          <span className={net.online ? 'ok' : 'bad'}>
            <Wifi size={14} aria-hidden="true" /> {net.online ? 'Online' : 'Offline'}
          </span>
        </div>
        <button
          type="button"
          className={`jv-dk-talk ${status.pushing || state === 'listening' ? 'live' : ''}`}
          onClick={listen}
        >
          <Mic size={18} aria-hidden="true" /> {status.pushing ? 'Listening…' : 'Talk to JARVIS'}
        </button>
        <form onSubmit={submit}>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={held ? 'You have control' : 'Type a command, or /help'}
            aria-label="Command"
          />
          <button type="submit" disabled={!text.trim()} aria-label="Send">
            {status.busy ? <Loader2 size={16} className="jv-spin" /> : <Send size={16} />}
          </button>
        </form>
        <div className="sw">
          <Switch
            icon={auto ? ShieldCheck : Ban}
            label="Auto-approve"
            on={auto}
            onClick={() => updatePrefs?.({ autonomy: auto ? 1 : 2 })}
            title="On: opening sites and apps runs at once. Off: JARVIS asks first. Sending, publishing and moving files always ask."
          />
          <Switch
            icon={prefs?.muted ? VolumeX : Volume2}
            label="Speak"
            on={!prefs?.muted}
            onClick={() => {
              if (!prefs?.muted) jv.stop?.()
              updatePrefs?.({ muted: !prefs?.muted })
            }}
            title="Read answers aloud"
          />
          <Switch
            icon={Hand}
            label="Free hand"
            on={free}
            onClick={toggleFree}
            title={`On: start with “Hey ${status.wakeWord || 'Jarvis'}”. Off: the open microphone takes every clear sentence.`}
          />
          <button type="button" className="jv-dk-btn" onClick={onHelp} aria-label="Shortcuts and commands">
            <Keyboard size={16} />
          </button>
        </div>
      </footer>
    </div>
  )
}

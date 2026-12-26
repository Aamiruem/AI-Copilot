// JARVIS Mainframe: the Command Center as a starship console (the owner's reference: a blue holographic mainframe
// with drive rings along the top, a reactor dial in the middle, system rows on both sides and status panes below).
// It is an original layout in that style; every gauge is a live value from /api/jarvis/hud and every control runs a
// real JARVIS command or opens the page that does the work.
import {
  Activity,
  BookOpen,
  Cpu,
  FileText,
  Mic,
  MicOff,
  OctagonX,
  Play,
  Send,
  Settings,
  Stethoscope,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import './mainframe.css'

const HISTORY = 40
// bottom dock: every JARVIS section one tap away (tab ids from Jarvis.jsx)
const SECTIONS = [
  ['pc', 'PC'],
  ['interface', 'Voice UI'],
  ['console', 'Console'],
  ['eyes', 'Eyes'],
  ['voice', 'Voice'],
  ['briefing', 'Brief'],
  ['research', 'Research'],
  ['monitors', 'Monitors'],
  ['skills', 'Skills'],
  ['engines', 'Engines'],
]

function bytes(n) {
  if (!Number.isFinite(n)) return '—'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024
    i++
  }
  return `${n.toFixed(n >= 100 || i === 0 ? 0 : 1)} ${u[i]}`
}
const gb = (n) => (Number.isFinite(n) ? `${(n / 1024 ** 3).toFixed(1)} GB` : '—')
export function uptime(s) {
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  return `${String(d).padStart(2, '0')}D ${String(h).padStart(2, '0')}H ${String(m).padStart(2, '0')}M`
}
const tone = (p) => (p >= 90 ? 'crit' : p >= 70 ? 'warn' : 'ok')

/** The drives for the two "capacities" rows: half on the left, half on the right (memory fills an empty side). */
export function capacityRows(host) {
  const drives = (host?.drives || []).map((d) => ({
    id: d.name,
    label: d.name,
    pct: d.percent,
    line1: gb(d.total),
    line2: `${gb(d.free)} free`,
  }))
  if (!drives.length && host?.disk)
    drives.push({
      id: 'sys',
      label: 'System',
      pct: host.disk.percent,
      line1: gb(host.disk.total),
      line2: `${gb(host.disk.total - host.disk.used)} free`,
    })
  const extra = host
    ? [
        {
          id: 'ram',
          label: 'RAM',
          pct: host.mem.percent,
          line1: gb(host.mem.total),
          line2: `${gb(host.mem.total - host.mem.used)} free`,
        },
        {
          id: 'swap',
          label: 'SWAP',
          pct: host.swap ?? 0,
          line1: 'Page file',
          line2: `${Math.round(host.swap ?? 0)}% used`,
        },
      ]
    : []
  const all = [...drives, ...extra].slice(0, 6)
  const half = Math.ceil(all.length / 2)
  return [all.slice(0, half), all.slice(half)]
}

function CapRing({ item }) {
  const C = 2 * Math.PI * 26
  return (
    <div className={`jv-mf-cap ${tone(item.pct)}`}>
      <svg
        viewBox="0 0 64 64"
        role="meter"
        aria-label={`${item.label} used`}
        aria-valuenow={Math.round(item.pct)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <circle cx="32" cy="32" r="26" className="tr" />
        <circle
          cx="32"
          cy="32"
          r="26"
          className="vl"
          strokeDasharray={`${(item.pct / 100) * C} ${C}`}
          transform="rotate(-90 32 32)"
        />
        <text x="32" y="36">
          {Math.round(item.pct)}%
        </text>
      </svg>
      <div>
        <b>
          [{item.label}] {item.line1}
        </b>
        <small>{item.line2}</small>
      </div>
    </div>
  )
}

/** A priority scale like a ship's: tick marks 0–100 and one marker per value. */
function Scale({ title, values }) {
  return (
    <div className="jv-mf-scale">
      <small>{title}</small>
      <div className="ticks" aria-hidden="true">
        {Array.from({ length: 21 }, (_, i) => (
          <i key={i} className={i % 5 === 0 ? 'big' : ''} />
        ))}
        {values.map((v, i) => (
          <b key={i} style={{ left: `${Math.max(0, Math.min(100, v))}%` }} title={`${Math.round(v)}%`} />
        ))}
      </div>
      <div className="nums" aria-hidden="true">
        {[0, 25, 50, 75, 100].map((n) => (
          <span key={n}>{n}</span>
        ))}
      </div>
    </div>
  )
}

function Reactor({ cpu, mem, state, onClick }) {
  const arc = (r, pct) => {
    const c = 2 * Math.PI * r
    return { strokeDasharray: `${(Math.min(100, pct) / 100) * c * 0.75} ${c}` }
  }
  const blades = Array.from({ length: 12 }, (_, i) => i)
  return (
    <button
      type="button"
      className={`jv-mf-reactor ${state}`}
      onClick={onClick}
      aria-label={`JARVIS is ${state}. Talk to JARVIS`}
    >
      <svg viewBox="0 0 500 500" aria-hidden="true">
        <circle cx="250" cy="250" r="238" className="halo" />
        <g className="spin slow">
          {Array.from({ length: 72 }, (_, i) => (
            <line
              key={i}
              x1="250"
              y1="22"
              x2="250"
              y2={i % 6 === 0 ? 40 : 32}
              transform={`rotate(${i * 5} 250 250)`}
              className="tick"
            />
          ))}
        </g>
        <circle cx="250" cy="250" r="200" className="ring" />
        <g className="spin rev">
          <path d="M 250 60 A 190 190 0 0 1 420 160" className="seg" />
          <path d="M 250 440 A 190 190 0 0 1 80 340" className="seg" />
          <circle cx="250" cy="60" r="6" className="node" />
          <circle cx="250" cy="440" r="6" className="node" />
        </g>
        {/* CPU and memory as three-quarter gauges, like the speed scale of the reference */}
        <circle cx="250" cy="250" r="170" className="gtrack" style={arc(170, 100)} transform="rotate(135 250 250)" />
        <circle cx="250" cy="250" r="170" className="gval cpu" style={arc(170, cpu)} transform="rotate(135 250 250)" />
        <circle cx="250" cy="250" r="150" className="gtrack" style={arc(150, 100)} transform="rotate(135 250 250)" />
        <circle cx="250" cy="250" r="150" className="gval mem" style={arc(150, mem)} transform="rotate(135 250 250)" />
        {[0, 20, 40, 60, 80, 100].map((p) => {
          const a = ((135 + p * 2.7) * Math.PI) / 180
          return (
            <text key={p} x={250 + Math.cos(a) * 196} y={254 + Math.sin(a) * 196} className="pct">
              {p}%
            </text>
          )
        })}
        <circle cx="250" cy="250" r="120" className="ring dim" />
        <g className="spin">
          {blades.map((i) => (
            <rect
              key={i}
              x="244"
              y="148"
              width="12"
              height="38"
              rx="2"
              transform={`rotate(${i * 30} 250 250)`}
              className={`blade ${i % 3 === 0 ? 'hot' : ''}`}
            />
          ))}
        </g>
        <circle cx="250" cy="250" r="78" className="ring" />
        <circle cx="250" cy="250" r="44" className="core" />
        <rect x="232" y="234" width="36" height="32" rx="7" className="chip" />
        <text x="250" y="320" className="state">
          {state.toUpperCase()}
        </text>
      </svg>
    </button>
  )
}

function Row({ side, label, value, level = 'ok', hint }) {
  return (
    <li className={`jv-mf-row ${side} ${level}`} title={hint || ''}>
      <i aria-hidden="true" />
      <span>{label}</span>
      <b>{value}</b>
    </li>
  )
}

/** Apps JARVIS opens with an instant skill (no AI call, a few milliseconds). */
const STATIONS = [
  ['Net watcher', 'system status'],
  ['Browser', 'open chrome'],
  ['Messenger', 'open whatsapp'],
  ['Mail', 'open gmail'],
  ['Movie player', 'open youtube'],
  ['Music player', 'open spotify'],
]

export function Mainframe({
  hud,
  error,
  state,
  status,
  version,
  lastExchange,
  send,
  listen,
  openTab,
  go,
  onMic,
  canControl,
  halt,
  acting,
}) {
  const h = hud?.host
  const [hist, setHist] = useState({ net: [], cpu: [] })
  const [text, setText] = useState('')
  const [clock, setClock] = useState(() => new Date())
  const [station, setStation] = useState('')
  const lastHud = useRef(null)
  useEffect(() => {
    const t = setInterval(() => setClock(new Date()), 1000)
    return () => clearInterval(t)
  }, [])
  useEffect(() => {
    if (!h || lastHud.current === hud) return
    lastHud.current = hud
    setHist((x) => ({ net: [...x.net, h.netRate || 0].slice(-HISTORY), cpu: [...x.cpu, h.cpu].slice(-HISTORY) }))
  }, [hud, h])
  useEffect(() => {
    if (!status.busy) setStation('')
  }, [status.busy])

  const [left, right] = capacityRows(h)
  const workers = hud?.workers || []
  const engines = hud?.engines
  const halted = hud?.halt?.on
  const counts = hud?.tasks?.counts || {}
  const run = (label, cmd) => {
    setStation(label)
    send(cmd)
  }
  const submit = (e) => {
    e.preventDefault()
    const q = text.trim()
    if (!q) return
    setText('')
    send(q)
  }
  const maxNet = Math.max(1024, ...hist.net)
  const activity = hud?.activity || []
  const ticker = lastExchange?.r?.reply || activity[0]?.reply || 'All systems standing by. Speak or type a command.'
  const bat = h?.battery

  return (
    <div className={`jv-mf jv-mf-${state}`}>
      {/* ---------------- top: capacities and the clock */}
      <header className="jv-mf-top">
        <section className="jv-mf-caps">
          <h4>Primary capacities</h4>
          <div>
            {left.map((c) => (
              <CapRing key={c.id} item={c} />
            ))}
          </div>
        </section>
        <section className="jv-mf-clock">
          <h4>J.A.R.V.I.S mainframe {version ? `v${version}` : ''}</h4>
          <div className="jv-mf-clock-row">
            <Scale title="CPU core load" values={h?.cores || []} />
            <div className="t">
              <b>
                {clock.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}
              </b>
              <small>
                {clock.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
              </small>
            </div>
            <Scale title="Resource priority" values={h ? [h.cpu, h.mem.percent, h.disk.percent, h.swap ?? 0] : []} />
          </div>
        </section>
        <section className="jv-mf-caps right">
          <h4>Secondary capacities</h4>
          <div>
            {right.map((c) => (
              <CapRing key={c.id} item={c} />
            ))}
          </div>
        </section>
      </header>

      <div className="jv-mf-body">
        {/* ---------------- far left: readouts and level bars */}
        <aside className="jv-mf-read">
          <div>
            <small>Net speed</small>
            <b>{h ? bytes(h.netRate || 0).split(' ')[0] : '—'}</b>
            <em>{h ? `${bytes(h.netRate || 0).split(' ')[1]}/s` : ''}</em>
          </div>
          <div>
            <small>CPU clock</small>
            <b>{h?.cpu_mhz || '—'}</b>
            <em>MHz</em>
          </div>
          <div>
            <small>Processes</small>
            <b>{h?.processes ?? '—'}</b>
            <em>running</em>
          </div>
          <ul className="jv-mf-levels">
            {h &&
              [
                ['CPU', h.cpu],
                ['RAM', h.mem.percent],
                ['SWAP', h.swap ?? 0],
                ...h.cores.slice(0, 4).map((c, i) => [`CORE${i + 1}`, c]),
                ['DISK', h.disk.percent],
                ...(bat ? [['PWR', bat.percent]] : []),
                ['WIFI', typeof navigator !== 'undefined' && navigator.onLine === false ? 0 : 100],
              ].map(([k, v]) => (
                <li key={k} className={k === 'PWR' || k === 'WIFI' ? 'inv' : tone(v)}>
                  <span>{k}</span>
                  <i>
                    <u style={{ width: `${Math.max(3, Math.min(100, v))}%` }} />
                  </i>
                </li>
              ))}
          </ul>
        </aside>

        {/* ---------------- left: I/O and last transmission */}
        <section className="jv-mf-pane jv-mf-io">
          <div className="jv-mf-ioline">
            <span>Input</span>
            <b>{h ? `${bytes(h.netRate || 0)}/s` : '—'}</b>
          </div>
          <div className="jv-mf-ioline">
            <span>Tasks</span>
            <b>
              {(counts.running || 0) + (counts.queued || 0)} active · {counts.completed || 0} done
            </b>
          </div>
          <div className="jv-mf-xmit" aria-live="polite">
            <small>Last transmission</small>
            {lastExchange ? (
              <>
                <b>› {lastExchange.q}</b>
                <p>{lastExchange.error ? `⚠ ${lastExchange.error}` : lastExchange.r?.reply}</p>
              </>
            ) : activity[0] ? (
              <>
                <b>› {activity[0].query}</b>
                <p>{activity[0].reply}</p>
              </>
            ) : (
              <p>No transmissions yet. Say or type a command.</p>
            )}
          </div>
          <div className="jv-mf-iobtns">
            <button type="button" onClick={() => openTab?.('settings')}>
              <Settings size={13} /> Settings
            </button>
            <button type="button" onClick={() => openTab?.('console')}>
              <BookOpen size={13} /> Console
            </button>
          </div>
        </section>

        {/* ---------------- centre: system rows around the reactor */}
        <section className="jv-mf-core">
          <ul className="jv-mf-rows left">
            {workers.slice(0, 7).map((w) => (
              <Row
                key={w.name}
                side="left"
                label={w.label || w.name}
                value={w.state}
                level={w.state === 'running' ? 'ok' : w.state === 'stalled' ? 'crit' : 'warn'}
                hint={w.last_error}
              />
            ))}
            {!workers.length && <Row side="left" label="Services" value={hud ? 'none' : '…'} level="warn" />}
          </ul>
          <div className="jv-mf-dial">
            <Reactor cpu={h?.cpu || 0} mem={h?.mem.percent || 0} state={state} onClick={listen} />
            <span className="jv-mf-legend">
              <i className="cpu" /> CPU {Math.round(h?.cpu || 0)}% <i className="mem" /> RAM{' '}
              {Math.round(h?.mem.percent || 0)}%
            </span>
          </div>
          <ul className="jv-mf-rows right">
            <Row
              side="right"
              label="Cloud engine"
              value={engines ? (engines.cloud.ok ? engines.cloud.model || 'ready' : 'not set') : '…'}
              level={engines?.cloud.ok ? 'ok' : 'warn'}
            />
            <Row
              side="right"
              label="Local engine"
              value={
                engines
                  ? engines.local.ok
                    ? engines.local.models[0] || 'ready'
                    : engines.local.hosted
                      ? 'PC only'
                      : 'offline'
                  : '…'
              }
              level={engines?.local.ok ? 'ok' : 'warn'}
            />
            <Row
              side="right"
              label="Microphone"
              value={status.blocked ? 'blocked' : status.handsFree ? 'on' : 'off'}
              level={status.blocked ? 'crit' : status.handsFree ? 'ok' : 'warn'}
            />
            <Row
              side="right"
              label="Wake word"
              value={status.wakeNeeded ? `“${status.wakeWord || 'Jarvis'}”` : 'open mic'}
            />
            <Row
              side="right"
              label="Command queue"
              value={status.queued ? `${status.queued} waiting` : 'clear'}
              level={status.queued ? 'warn' : 'ok'}
            />
            <Row
              side="right"
              label="Approvals"
              value={hud ? hud.approvals || 0 : '…'}
              level={hud?.approvals ? 'warn' : 'ok'}
            />
            <Row side="right" label="Safety" value={halted ? 'STOPPED' : 'armed'} level={halted ? 'crit' : 'ok'} />
          </ul>
        </section>

        {/* ---------------- right: vertical status bars */}
        <section className="jv-mf-pane jv-mf-status">
          <h4>Status</h4>
          <div className="jv-mf-vbars">
            {h &&
              [
                ['CPU', h.cpu],
                ['RAM', h.mem.percent],
                ['DISK', h.disk.percent],
                ['SWAP', h.swap ?? 0],
                ...(bat ? [['PWR', bat.percent]] : []),
              ].map(([k, v]) => (
                <div key={k} className={k === 'PWR' ? 'inv' : tone(v)}>
                  <em>{Math.round(v)}%</em>
                  <i>
                    <u style={{ height: `${Math.max(2, Math.min(100, v))}%` }} />
                  </i>
                  <span>{k}</span>
                </div>
              ))}
          </div>
        </section>

        {/* ---------------- far right: control column */}
        <aside className="jv-mf-ctl" aria-label="Controls">
          <button
            type="button"
            className={status.handsFree ? 'on' : ''}
            onClick={onMic}
            aria-pressed={Boolean(status.handsFree)}
          >
            {status.handsFree ? <Mic size={18} /> : <MicOff size={18} />}
            <span>Mic</span>
          </button>
          <button type="button" onClick={listen}>
            <Activity size={18} />
            <span>Talk</span>
          </button>
          <button type="button" onClick={() => openTab?.('doctor')}>
            <Stethoscope size={18} />
            <span>Doctor</span>
          </button>
          <button type="button" onClick={() => openTab?.('briefing')}>
            <FileText size={18} />
            <span>Brief</span>
          </button>
          {canControl && hud && (
            <button
              type="button"
              className={halted ? 'resume' : 'stop'}
              onClick={() => halt(!halted)}
              disabled={acting === 'halt'}
            >
              {halted ? <Play size={18} /> : <OctagonX size={18} />}
              <span>{halted ? 'Resume' : 'E-stop'}</span>
            </button>
          )}
        </aside>

        {/* ---------------- communications control pane (under the I/O pane) */}
        <section className="jv-mf-commpane" aria-label="Communications control pane">
          <h5 className="jv-mf-panetitle">Communications control pane</h5>
          <div className="jv-mf-commgrid">
            <div className="jv-mf-commside">
              <section className="jv-mf-pane jv-mf-radar">
                <h4>Agent radar</h4>
                <div className="jv-mf-radar-disc" aria-hidden="true">
                  <i className="sweep" />
                  {activity.slice(0, 6).map((t, i) => (
                    <b
                      key={t.id || i}
                      className={t.engine}
                      style={{ '--a': `${i * 57 + 20}deg`, '--r': `${30 + ((i * 13) % 55)}%` }}
                    />
                  ))}
                </div>
                <small>{activity.length ? `${activity.length} recent requests on scope` : 'No requests yet'}</small>
              </section>
              <section className="jv-mf-pane jv-mf-freq">
                <h4>Network monitor</h4>
                <div className="jv-mf-freq-bars" aria-label="Network activity over the last minute">
                  {(hist.net.length ? hist.net : [0]).map((v, i) => (
                    <i key={i} style={{ height: `${Math.max(3, (v / maxNet) * 100)}%` }} />
                  ))}
                </div>
                <small>peak {bytes(maxNet)}/s</small>
              </section>
            </div>
            <section className="jv-mf-pane jv-mf-stations">
              <h4>Station contacts</h4>
              <ul>
                {STATIONS.map(([label, cmd]) => (
                  <li key={label}>
                    <span className={station === label ? 'act' : ''}>
                      [ {station === label ? 'active' : 'standby'} ]
                    </span>
                    <button
                      type="button"
                      className={station === label ? 'act' : ''}
                      onClick={() => run(label, cmd)}
                      title={`Say “${cmd}”`}
                    >
                      {label}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </section>

        {/* ---------------- status control pane (under the status bars) */}
        <section className="jv-mf-statpane" aria-label="Status control pane">
          <h5 className="jv-mf-panetitle">Status control pane</h5>
          <section className="jv-mf-pane jv-mf-cmd">
            <h4>Command uplink</h4>
            <form onSubmit={submit}>
              <button
                type="button"
                className={status.listening ? 'on' : ''}
                onClick={listen}
                aria-label="Talk to JARVIS"
              >
                <Mic size={16} />
              </button>
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Command JARVIS…"
                aria-label="Mainframe command"
              />
              <button type="submit" disabled={!text.trim()} aria-label="Send command">
                <Send size={16} />
              </button>
            </form>
            <small>
              {status.interim
                ? `Hearing: ${status.interim}`
                : status.queued
                  ? `${status.queued} command${status.queued === 1 ? '' : 's'} queued`
                  : status.wakeNeeded
                    ? `Start with “${status.wakeWord || 'Jarvis'}”`
                    : 'Open mic: just speak'}
            </small>
          </section>
          <section className="jv-mf-pane jv-mf-log">
            <h4>
              Command log <em>{hud ? `${hud.today.requests} today` : ''}</em>
            </h4>
            <ol>
              {activity.slice(0, 5).map((t, i) => (
                <li key={t.id || i} className={t.engine}>
                  <span>{t.query}</span>
                  <em>
                    {t.engine === 'builtin' ? 'instant' : t.engine || '—'} · {t.latency_ms ?? '—'} ms
                  </em>
                </li>
              ))}
              {!activity.length && <li className="none">No commands yet</li>}
            </ol>
          </section>
        </section>
      </div>

      {/* ---------------- bottom status panes */}
      <footer className="jv-mf-bottom">
        <section className="jv-mf-pane">
          <h4>
            AI engine status <em>{engines?.cloud.ok || engines?.local.ok ? 'ALIGNED' : 'NO MODEL'}</em>
          </h4>
          <p>
            <Cpu size={14} />{' '}
            {engines?.cloud.ok
              ? engines.cloud.model
              : engines?.local.ok
                ? `Local · ${engines.local.models[0] || 'ready'}`
                : 'No AI model connected'}
          </p>
          <p className="dim">{hud ? `${hud.today.requests} requests today · avg ${hud.today.avg_ms} ms` : '…'}</p>
        </section>
        <section className="jv-mf-pane jv-mf-temps">
          <h4>
            Core load <em>{h ? (h.cpu >= 85 ? 'HIGH' : 'NOMINAL') : '…'}</em>
          </h4>
          <div>
            {(h?.cores || []).slice(0, 8).map((c, i) => (
              <span key={i} className={tone(c)}>
                <i>
                  <u style={{ height: `${Math.max(3, c)}%` }} />
                </i>
                <small>{Math.round(c)}%</small>
              </span>
            ))}
          </div>
        </section>
        <section className="jv-mf-pane">
          <h4>
            Network status{' '}
            <em>{typeof navigator !== 'undefined' && navigator.onLine === false ? 'OFFLINE' : 'ONLINE'}</em>
          </h4>
          <p>Up / down now: {h ? `${bytes(h.netRate || 0)}/s` : '—'}</p>
          <p className="dim">
            Sent {h ? bytes(h.net.sent) : '—'} · received {h ? bytes(h.net.recv) : '—'}
          </p>
        </section>
        <section className="jv-mf-pane jv-mf-host">
          <h4>
            Host status <em>{h?.os || '…'}</em>
          </h4>
          <p>Uptime: {h ? uptime(h.uptime_s) : '—'}</p>
          <p>RAM: {h ? `${gb(h.mem.used)} used of ${gb(h.mem.total)}` : '—'}</p>
          <p>CPU: {h ? `${h.cpu_mhz || '—'} MHz · ${h.cores.length} threads` : '—'}</p>
          <b className="big">{h ? `${Math.round(h.cpu)}%` : '—'}</b>
        </section>
      </footer>
      <nav className="jv-mf-dock" aria-label="JARVIS sections">
        <div className="jv-mf-dock-keys">
          {SECTIONS.slice(0, 5).map(([id, label]) => (
            <button key={id} type="button" onClick={() => openTab?.(id)} title={`Open ${label}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="jv-mf-dip">
          <small>Requests today</small>
          <b>{hud ? hud.today.requests : '—'}</b>
        </div>
        <div className="jv-mf-ticker" aria-live="off">
          <span>» {error ? `Telemetry offline: ${error}` : ticker.replace(/\s+/g, ' ').slice(0, 220)} «</span>
        </div>
        <div className="jv-mf-dip">
          <small>Avg reply</small>
          <b>{hud ? `${hud.today.avg_ms} ms` : '—'}</b>
        </div>
        <div className="jv-mf-dock-keys">
          {SECTIONS.slice(5).map(([id, label]) => (
            <button key={id} type="button" onClick={() => openTab?.(id)} title={`Open ${label}`}>
              {label}
            </button>
          ))}
        </div>
      </nav>
    </div>
  )
}

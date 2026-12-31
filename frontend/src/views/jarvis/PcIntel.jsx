// JARVIS PC Intelligence: what this computer is, what it is doing right now, how that changed over time, and what
// slows it down. Everything comes from /api/jarvis/pc/* (read-only, this machine only). Prefix: pi-.
import {
  Activity,
  AlertTriangle,
  AppWindow,
  Battery,
  BatteryCharging,
  ChevronDown,
  Cpu,
  HardDrive,
  MemoryStick,
  MonitorCog,
  Power,
  RefreshCw,
  Server,
  Wifi,
} from 'lucide-react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { computerStatus } from '../../lib/computer'
import { pcGet, pcWatchSwitch, probeBridge, setPcBridge } from '../../lib/pcSource'
import { toast } from '../../lib/toast'
import { ControlView, FilesView, PC_VIEWS, PcHero, RulesView, TerminalView } from './PcControl'
import { AskPc, CloseBar, Fixes, Health, Programs, readingsText, Watch } from './PcHealth'
import './pcintel.css'

const LINE = '#1fa9d6' // validated against the dark panel (lightness band + 3:1 contrast)
const LIVE_MS = 4000 // one refresh costs about a third of a second, most of it waiting
const TRAIL = 45 // live readings kept for the small line in each tile

const tone = (pct, warn = 70, high = 85) => (pct == null ? 'off' : pct >= high ? 'high' : pct >= warn ? 'warn' : 'ok')
const toneWord = { ok: 'Normal', warn: 'Elevated', high: 'High', off: 'No data' }
const kbps = (v) => (v == null ? '—' : v >= 1000 ? `${(v / 1000).toFixed(1)} Mbps` : `${Math.round(v)} kbps`)
const hm = (h) =>
  h >= 48 ? `${Math.floor(h / 24)} d ${Math.round(h % 24)} h` : `${Math.floor(h)} h ${Math.round((h % 1) * 60)} min`
const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

function useJson(path, { auto = true } = {}) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const running = useRef('') // the request under way: a slow answer must not pile up behind the timer
  const load = useCallback(
    async (suffix = '') => {
      const url = path + suffix
      if (running.current === url) return
      running.current = url
      setBusy(true)
      try {
        const d = await pcGet(url)
        if (running.current !== url) return // another request (a new time range) has taken over
        setData(d)
        setError('')
      } catch (e) {
        if (running.current === url) setError(e.message)
      } finally {
        if (running.current === url) {
          running.current = ''
          setBusy(false)
        }
      }
    },
    [path],
  )
  useEffect(() => {
    if (auto) void load()
  }, [auto, load])
  return { data, error, busy, load }
}

const INSTALL = 'powershell -ExecutionPolicy Bypass -File pc-bridge\\install-pc-bridge.ps1'

/** `desk`: what the control half needs from the JARVIS page (usePcDesk and the voice). Without it only Health shows. */
export function PcIntel({ jv, desk, ...voice }) {
  // server: the backend runs on this PC · bridge: hosted backend, PC read through the local bridge · off: neither
  const [st, setSt] = useState({ phase: 'checking' })
  const check = useCallback(async () => {
    let s = null
    let err = ''
    try {
      s = await api('/api/jarvis/pc/status')
    } catch (e) {
      err = e.message
    }
    if (s?.enabled) {
      setPcBridge(false)
      setSt({ phase: 'server', s })
      return
    }
    const b = s && !s.hosted ? null : await probeBridge() // a backend on this PC answers for itself
    if (b?.enabled) {
      setPcBridge(true)
      setSt({ phase: 'bridge', s: b })
      return
    }
    setPcBridge(false)
    setSt({ phase: 'off', s, err, bridge: b })
  }, [])
  useEffect(() => {
    void check()
    return () => setPcBridge(false)
  }, [check])
  // While the PC isn't connected, look for the bridge every 5 s: the dashboard appears as soon as it starts.
  const waiting = st.phase === 'off' && (!st.s || st.s.hosted)
  useEffect(() => {
    if (!waiting) return undefined
    const t = setInterval(async () => {
      if (document.visibilityState === 'visible' && (await probeBridge())) void check()
    }, 5000)
    return () => clearInterval(t)
  }, [waiting, check])

  if (st.phase === 'checking') return <div className="jv-empty">Checking access…</div>
  if (st.phase === 'server' || st.phase === 'bridge')
    return (
      <Dashboard
        jv={jv}
        desk={desk}
        voice={voice}
        sampling={st.s.sampling}
        interval={st.s.interval_s}
        bridge={st.phase === 'bridge'}
      />
    )
  if (!waiting)
    return (
      <section className="jv-panel pi-off" role="status">
        <MonitorCog size={22} aria-hidden="true" />
        <div>
          <b>PC Intelligence isn't available here</b>
          <p>{st.s?.reason || st.err}</p>
        </div>
      </section>
    )
  const copy = () =>
    navigator.clipboard?.writeText(INSTALL).then(
      () => toast.ok('Command copied'),
      () => toast.err('Copy failed: select the command and copy it'),
    )
  return (
    <section className="jv-panel pi-off" role="status">
      <MonitorCog size={22} aria-hidden="true" />
      <div>
        <b>Connect this PC</b>
        <p>
          {st.s
            ? 'This site runs on a hosted server, which cannot see your computer.'
            : `The server is not answering (${st.err}).`}{' '}
          The Autopilot PC bridge reads your PC for this page. It runs on your computer, is read-only, and only answers
          this site on 127.0.0.1.
        </p>
        <ol className="pi-steps">
          <li>
            One-time setup: in the Autopilot project folder on this PC, run
            <span className="pi-cmd">
              <code>{INSTALL}</code>
              <button className="jv-btn sm ghost" onClick={copy}>
                Copy
              </button>
            </span>
            It then starts by itself every time you sign in to Windows.
          </li>
          <li>If the browser asks to let this site access apps or devices on this computer, choose Allow.</li>
        </ol>
        <p className="jv-dim jv-small">
          {st.bridge
            ? `The bridge is running but says: ${st.bridge.reason}`
            : 'Waiting for the bridge… this page connects by itself as soon as it starts.'}
        </p>
        <button className="jv-btn sm" onClick={() => void check()}>
          <RefreshCw size={13} aria-hidden="true" /> Check again
        </button>
      </div>
    </section>
  )
}

const every = (ms, fn) => {
  const t = setInterval(() => document.visibilityState === 'visible' && fn(), ms)
  return () => clearInterval(t)
}

function Dashboard({ jv, desk, voice, sampling, interval, bridge = false }) {
  const { data: now, error: nowError, load: loadNow } = useJson('/api/jarvis/pc/overview')
  const specs = useJson('/api/jarvis/pc/specs')
  const analysis = useJson('/api/jarvis/pc/analyze')
  const watch = useJson('/api/jarvis/pc/watch')
  const [hours, setHours] = useState(6)
  const history = useJson(`/api/jarvis/pc/history?hours=${hours}`)
  const [trail, setTrail] = useState([])
  const [control, setControl] = useState({ checked: false, enabled: false })
  const [closing, setClosing] = useState(null) // the program JARVIS is asking about
  const live = now?.live
  const sp = specs.data

  useEffect(() => {
    let on = true
    computerStatus()
      .then(
        (s) => on && setControl({ checked: true, enabled: Boolean(s?.enabled), reason: s?.bridgeReason || s?.reason }),
      )
      .catch((e) => on && setControl({ checked: true, enabled: false, reason: e.message }))
    return () => {
      on = false
    }
  }, [])

  const loadAnalysis = analysis.load
  const loadHistory = history.load
  const loadWatch = watch.load
  useEffect(() => every(LIVE_MS, loadNow), [loadNow])
  useEffect(() => every(120000, loadAnalysis), [loadAnalysis])
  useEffect(() => every(60000, loadHistory), [loadHistory])
  useEffect(() => every(60000, loadWatch), [loadWatch])
  useEffect(() => {
    if (live) setTrail((t) => [...t, live].slice(-TRAIL))
  }, [live])

  // an alert that arrives while this page is open is also said aloud
  const seen = useRef(null)
  const speak = jv?.speak
  useEffect(() => {
    if (!watch.data) return
    const newest = watch.data.events[0]?.at || ''
    if (seen.current != null && newest > seen.current) {
      const e = watch.data.events[0]
      toast.err(`${e.title}. ${e.text}`)
      speak?.(`${e.title}. ${e.text}`)
    }
    seen.current = newest
  }, [watch.data, speak])

  const facts = () =>
    readingsText({ live, processes: now?.processes, specs: sp, analysis: analysis.data, history: history.data })
  const speakFindings = () => {
    const bad = analysis.data.findings.filter((x) => x.level !== 'ok')
    speak(
      bad.length
        ? `Your PC's health is ${analysis.data.score} out of 100. ${bad
            .slice(0, 3)
            .map((x) => `${x.title}. ${x.text}`)
            .join(' ')}`
        : 'Your PC looks healthy right now. Nothing is overloaded.',
    )
  }
  const closed = (did) => {
    setClosing(null)
    if (did) {
      void loadNow()
      void loadAnalysis()
    }
  }
  const p = now?.processes
  const programs = p ? [...p.by_mem, ...p.by_cpu] : []
  const machine = [
    sp && [sp.manufacturer, sp.model].filter(Boolean).join(' '),
    sp?.os.name,
    live && `on for ${hm(live.uptime_h)}`,
    bridge && 'via the PC bridge on this computer',
  ]

  const canAct = Boolean(desk && control.enabled)
  const view = canAct ? desk.view : 'health'
  /** A button's steps. The list of steps on the page shows what happened, also when one failed. */
  const act = (steps, title) => desk.start(steps, { title }).catch((e) => toast.err(e))
  const tabs = canAct && (
    <div className="pd-tabs" role="tablist" aria-label="PC Intelligence">
      {PC_VIEWS.map(([id, name]) => (
        <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => desk.setView(id)}>
          {name}
          {id === 'health' && analysis.data && <em>{analysis.data.score}</em>}
        </button>
      ))}
    </div>
  )
  if (view !== 'health')
    return (
      <div className="pi">
        <PcHero desk={desk} live={live} jv={jv} {...voice} />
        {tabs}
        {view === 'control' && <ControlView desk={desk} act={act} send={voice.send} />}
        {view === 'files' && <FilesView desk={desk} act={act} send={voice.send} />}
        {view === 'terminal' && <TerminalView desk={desk} act={act} />}
        {view === 'rules' && <RulesView desk={desk} />}
      </div>
    )

  return (
    <div className="pi">
      {tabs}
      <Health
        analysis={analysis.data}
        busy={analysis.busy}
        error={analysis.error}
        machine={machine.filter(Boolean).join(' · ')}
        onCheck={() => void loadAnalysis()}
        onSpeak={speak && speakFindings}
      >
        <AskPc jv={jv} facts={facts} programs={programs} canControl={control.enabled} onClose={setClosing} />
      </Health>
      <CloseBar key={closing?.name} program={closing} onDone={closed} jv={jv} />

      {nowError && <div className="pi-error">{nowError}</div>}
      <Kpis live={live} specs={sp} trail={trail} />

      <div className="pi-grid">
        <Fixes analysis={analysis.data} control={control} onClose={setClosing} />
        <div className="pi-col">
          <Programs procs={p} canControl={control.enabled} onClose={setClosing} />
          <Watch
            data={watch.data}
            error={watch.error}
            sampling={sampling}
            onSwitch={async (rule, on) => {
              await pcWatchSwitch(rule, on)
              await loadWatch()
            }}
          />
        </div>
      </div>

      <Trends
        data={history.data}
        hours={hours}
        setHours={setHours}
        sampling={sampling}
        interval={interval}
        error={history.error}
      />
      <Explorer specs={specs} />
    </div>
  )
}

// ---------------------------------------------------------------- KPI tiles
function Meter({ pct, t }) {
  return (
    <span className={`pi-meter ${t}`} aria-hidden="true">
      <i style={{ width: `${Math.min(100, Math.max(0, pct ?? 0))}%` }} />
    </span>
  )
}

/** The last few minutes of one reading, 0-100% (or scaled to its own highest value when `max` is not given). */
function Spark({ values, max }) {
  const v = values.filter((x) => x != null)
  if (v.length < 2) return <span className="pi-spark" aria-hidden="true" />
  const top = max || Math.max(1, ...v)
  const x = (i) => 100 - (v.length - 1 - i) * (100 / (TRAIL - 1))
  const pts = v.map((n, i) => `${x(i).toFixed(1)},${(23 - (Math.min(n, top) / top) * 22).toFixed(1)}`)
  return (
    <svg className="pi-spark" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
      <polygon points={`${x(0)},24 ${pts.join(' ')} 100,24`} />
      <polyline points={pts.join(' ')} />
    </svg>
  )
}

function Tile({ icon: Icon, label, value, pct, t, sub, trail, max }) {
  return (
    <div className={`pi-tile ${t}`}>
      <div className="pi-tile-top">
        <Icon size={15} aria-hidden="true" />
        <span>{label}</span>
        <em>{toneWord[t]}</em>
      </div>
      <b>{value}</b>
      {trail ? <Spark values={trail} max={max} /> : pct != null && <Meter pct={pct} t={t} />}
      <small title={sub}>{sub}</small>
    </div>
  )
}

function Kpis({ live, specs, trail }) {
  if (!live)
    return (
      <section className="pi-kpis" aria-label="Live system status" aria-busy="true">
        {['CPU', 'Memory', 'Drive', 'Network'].map((l) => (
          <div key={l} className="pi-tile off wait">
            <div className="pi-tile-top">{l}</div>
            <b>…</b>
            <small>reading</small>
          </div>
        ))}
      </section>
    )
  const gpuName = specs?.gpus?.[0]?.name || 'GPU'
  const g = live.gpu
  const sd = live.system_disk
  const b = live.battery
  return (
    <section className="pi-kpis" aria-label="Live system status">
      <Tile
        icon={Cpu}
        label="CPU"
        value={`${Math.round(live.cpu.percent)}%`}
        pct={live.cpu.percent}
        t={tone(live.cpu.percent, 60, 85)}
        trail={trail.map((l) => l.cpu.percent)}
        max={100}
        sub={`${specs?.cpu?.cores ?? '?'} cores / ${specs?.cpu?.threads ?? live.cpu.per_core.length} threads${
          live.cpu.mhz ? ` · ${(live.cpu.mhz / 1000).toFixed(2)} GHz` : ''
        }`}
      />
      <Tile
        icon={MemoryStick}
        label="Memory"
        value={`${live.mem.percent}%`}
        pct={live.mem.percent}
        t={tone(live.mem.percent)}
        trail={trail.map((l) => l.mem.percent)}
        max={100}
        sub={`${live.mem.used_gb} of ${live.mem.total_gb} GB · ${live.mem.available_gb} GB free`}
      />
      {g?.util != null && (
        <Tile
          icon={MonitorCog}
          label="Graphics"
          value={`${Math.round(g.util)}%`}
          pct={g.util}
          t={tone(g.util)}
          sub={gpuName}
        />
      )}
      <Tile
        icon={HardDrive}
        label={`Drive ${sd?.mount || ''}`}
        value={sd ? `${sd.percent}%` : '—'}
        pct={sd?.percent}
        t={tone(sd?.percent, 80, 90)}
        sub={sd ? `${sd.free_gb} GB free of ${sd.total_gb} GB` : 'not available'}
      />
      <Tile
        icon={Wifi}
        label="Network"
        value={`↓ ${kbps(live.net.rx_kbps)}`}
        t="ok"
        trail={trail.map((l) => l.net.rx_kbps)}
        sub={`↑ ${kbps(live.net.tx_kbps)}`}
      />
      {b && (
        <Tile
          icon={b.plugged ? BatteryCharging : Battery}
          label="Battery"
          value={`${b.percent}%`}
          pct={b.percent}
          t={b.plugged || b.percent > 30 ? 'ok' : b.percent > 15 ? 'warn' : 'high'}
          sub={b.plugged ? 'plugged in' : b.minutes_left ? `${hm(b.minutes_left / 60)} left` : 'on battery'}
        />
      )}
    </section>
  )
}

// ---------------------------------------------------------------- trends (small multiples, one 0-100% scale)
function TrendChart({ title, points, keyName, showTable, hours, step, stat }) {
  const id = useId().replace(/:/g, '')
  const [hover, setHover] = useState(null)
  const W = 320
  const H = 110
  const P = { t: 8, r: 6, b: 18, l: 30 }
  const iw = W - P.l - P.r
  const ih = H - P.t - P.b
  const n = points.length
  const day = hours > 24
  const when = (iso) =>
    day ? new Date(iso).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : clock(iso)
  const [t0, span] = useMemo(() => {
    const end = n ? +new Date(points[n - 1].at) : 0
    return [n ? +new Date(points[0].at) : 0, Math.max(1, end - (n ? +new Date(points[0].at) : 0))]
  }, [points, n])
  const x = (i) => P.l + (n > 1 ? ((new Date(points[i].at) - t0) / span) * iw : iw / 2)
  const y = (v) => P.t + ih - (Math.min(100, Math.max(0, v)) / 100) * ih
  const runs = useMemo(() => {
    const out = []
    let cur = []
    points.forEach((p, i) => {
      const gap = i > 0 && new Date(p.at) - new Date(points[i - 1].at) > Math.max(300, step * 2.5) * 1000 // sampler was off
      if (p[keyName] == null || gap) {
        if (cur.length) out.push(cur)
        cur = []
      }
      if (p[keyName] != null) cur.push(i)
    })
    if (cur.length) out.push(cur)
    return out
  }, [points, keyName, step])
  const vals = points.map((p) => p[keyName]).filter((v) => v != null)
  const avg = vals.length ? (stat?.avg ?? vals.reduce((s, v) => s + v, 0) / vals.length) : null
  const most = vals.length ? (stat?.max ?? Math.max(...vals)) : null
  const line = (run) =>
    run.map((i, k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)},${y(points[i][keyName]).toFixed(1)}`).join('')
  const area = (run) => `${line(run)}L${x(run.at(-1)).toFixed(1)},${P.t + ih}L${x(run[0]).toFixed(1)},${P.t + ih}Z`
  const pick = (clientX, rect) => {
    const px = ((clientX - rect.left) / rect.width) * W
    let best = 0
    for (let i = 1; i < n; i++) if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i
    setHover(best)
  }
  const h = hover != null ? points[hover] : null
  return (
    <figure className="pi-chart">
      <figcaption>
        <b>{title}</b>
        <span className="jv-dim">
          {avg != null ? `avg ${avg.toFixed(0)}% · max ${most.toFixed(0)}%` : 'no samples'}
        </span>
      </figcaption>
      {showTable ? (
        <div className="pi-table-wrap">
          <table className="pi-table">
            <caption className="sr-only">{title} samples</caption>
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">{title}</th>
              </tr>
            </thead>
            <tbody>
              {points
                .filter((p) => p[keyName] != null)
                .slice(-60)
                .reverse()
                .map((p) => (
                  <tr key={p.at}>
                    <td>{when(p.at)}</td>
                    <td>{p[keyName].toFixed(0)}%</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ) : !vals.length ? (
        <div className="jv-empty">No {title.toLowerCase()} samples in this period.</div>
      ) : (
        <div className="pi-chart-box">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label={`${title} over time, average ${avg.toFixed(0)} percent`}
            tabIndex={0}
            onMouseMove={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect())}
            onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(n - 1)}
            onBlur={() => setHover(null)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') setHover((v) => Math.max(0, (v ?? n - 1) - 1))
              if (e.key === 'ArrowRight') setHover((v) => Math.min(n - 1, (v ?? 0) + 1))
            }}
          >
            <defs>
              <linearGradient id={`pa-${id}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor={LINE} stopOpacity="0.28" />
                <stop offset="1" stopColor={LINE} stopOpacity="0" />
              </linearGradient>
            </defs>
            {[0, 50, 100].map((t) => (
              <text key={t} x={P.l - 6} y={y(t) + 3} className="pi-axis" textAnchor="end">
                {t}%
              </text>
            ))}
            <line x1={P.l} x2={W - P.r} y1={P.t + ih} y2={P.t + ih} className="pi-base" />
            {n > 0 && (
              <>
                <text x={P.l} y={H - 4} className="pi-axis">
                  {when(points[0].at)}
                </text>
                <text x={W - P.r} y={H - 4} className="pi-axis" textAnchor="end">
                  {when(points[n - 1].at)}
                </text>
              </>
            )}
            {runs.map((r) => (
              <g key={r[0]}>
                <path d={area(r)} fill={`url(#pa-${id})`} />
                <path d={line(r)} fill="none" stroke={LINE} strokeWidth="2" strokeLinejoin="round" />
              </g>
            ))}
            {h && h[keyName] != null && (
              <g>
                <line x1={x(hover)} x2={x(hover)} y1={P.t} y2={P.t + ih} className="pi-cross" />
                <circle cx={x(hover)} cy={y(h[keyName])} r="4" fill={LINE} stroke="#08121f" strokeWidth="2" />
              </g>
            )}
          </svg>
          {h && h[keyName] != null && (
            <div className="pi-tip" style={{ left: `${(x(hover) / W) * 100}%` }} role="status">
              <b>{h[keyName].toFixed(0)}%</b> at {when(h.at)}
              {h.top_app && <small>busiest: {h.top_app}</small>}
            </div>
          )}
        </div>
      )}
    </figure>
  )
}

function Trends({ data, hours, setHours, sampling, interval, error }) {
  const [table, setTable] = useState(false)
  const points = data?.points || []
  return (
    <section className="jv-panel" aria-labelledby="pi-trend-h">
      <div className="jv-ph">
        <Activity size={15} className="jv-dim" aria-hidden="true" />
        <h3 id="pi-trend-h">Performance history</h3>
        <span className="sp" />
        <div className="pi-seg" role="group" aria-label="Time range">
          {[
            [1, '1 h'],
            [6, '6 h'],
            [24, '24 h'],
            [168, '7 days'],
          ].map(([v, l]) => (
            <button key={v} className={hours === v ? 'on' : ''} aria-pressed={hours === v} onClick={() => setHours(v)}>
              {l}
            </button>
          ))}
        </div>
        <button className="jv-btn sm ghost" onClick={() => setTable((t) => !t)} aria-pressed={table}>
          {table ? 'Charts' : 'Table'}
        </button>
      </div>
      {error && <div className="pi-error">{error}</div>}
      {!sampling && (
        <p className="jv-dim jv-small">
          History sampling is off (JARVIS_PC_SAMPLE_SECONDS=0), so only earlier samples are shown.
        </p>
      )}
      {sampling && points.length < 2 && (
        <p className="jv-dim jv-small">
          Collecting: one sample every {interval || 60} seconds. The charts fill in as JARVIS keeps running.
        </p>
      )}
      <div className="pi-charts">
        {[
          ['CPU', 'cpu'],
          ['Memory', 'mem'],
          ['Graphics', 'gpu'],
        ]
          .filter(([, k]) => k !== 'gpu' || points.some((p) => p.gpu != null))
          .map(([title, k]) => (
            <TrendChart
              key={k}
              title={title}
              keyName={k}
              points={points}
              showTable={table}
              hours={hours}
              step={data?.step_s || 0}
              stat={data?.summary?.[k]}
            />
          ))}
      </div>
      {data?.busiest_apps?.length > 0 && (
        <p className="jv-small pi-busiest">
          <span className="jv-dim">Busiest program most often in this period:</span>{' '}
          {data.busiest_apps
            .slice(0, 3)
            .map((a) => `${a.name} (${Math.round((a.samples / Math.max(1, data.count)) * 100)}% of the time)`)
            .join(', ')}
        </p>
      )}
    </section>
  )
}

// ---------------------------------------------------------------- hardware
function Specs({ specs: s }) {
  const rows = [
    ['Computer', [s.manufacturer, s.model].filter(Boolean).join(' ') || s.hostname],
    ['Name on network', s.hostname],
    ['Windows', `${s.os.name}${s.os.build ? ` · build ${s.os.build}` : ''} · ${s.os.arch}`],
    [
      'Processor',
      `${s.cpu.name}${s.cpu.cores ? ` · ${s.cpu.cores} cores / ${s.cpu.threads} threads` : ''}${
        s.cpu.max_mhz ? ` · ${(s.cpu.max_mhz / 1000).toFixed(2)} GHz base` : ''
      }`,
    ],
    [
      'Memory',
      `${s.ram.total_gb} GB usable${
        s.ram.modules?.length
          ? ` · ${s.ram.modules.map((m) => `${m.gb} GB ${m.mhz ? `${m.mhz} MHz` : ''} ${m.maker}`.trim()).join(' + ')}`
          : ''
      }`,
    ],
    ...s.gpus.map((g, i) => [
      s.gpus.length > 1 ? `Graphics ${i + 1}` : 'Graphics',
      `${g.name}${g.shared ? ' · integrated (shares system RAM)' : g.vram_gb ? ` · ${g.vram_gb} GB` : ''}${
        g.resolution ? ` · ${g.resolution} @ ${g.refresh_hz} Hz` : ''
      }`,
    ]),
    ...s.drives.map((d, i) => [
      s.drives.length > 1 ? `Drive ${i + 1}` : 'Drive',
      `${d.name} · ${d.size_gb} GB ${d.type} · ${d.health}`,
    ]),
    ['Volumes', s.volumes.map((v) => `${v.mount} ${v.free_gb} GB free of ${v.total_gb} GB`).join(' · ')],
    ['Motherboard', [s.board?.maker, s.board?.product].filter(Boolean).join(' ')],
    ['BIOS', [s.bios?.maker, s.bios?.version, s.bios?.date].filter(Boolean).join(' · ')],
    ['Audio', s.audio.map((a) => a.name).join(', ')],
    ['Cameras', s.cameras.map((c) => c.name).join(', ') || 'none detected'],
    ['Booted', new Date(s.boot_time).toLocaleString()],
  ].filter(([, v]) => v)
  return (
    <dl className="pi-dl">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  )
}

// ---------------------------------------------------------------- explorer (loaded when opened)
const SECTIONS = [
  ['startup', 'Startup apps', Power, '/api/jarvis/pc/startup'],
  ['apps', 'Installed apps', AppWindow, '/api/jarvis/pc/apps'],
  ['windows', 'Open windows', AppWindow, '/api/jarvis/pc/windows'],
  ['hardware', 'Hardware', Server, ''],
  ['network', 'Network', Wifi, '/api/jarvis/pc/network'],
  ['errors', 'Recent errors', AlertTriangle, '/api/jarvis/pc/errors?hours=24'],
]

function Explorer({ specs }) {
  const [shown, setShown] = useState(false)
  const [open, setOpen] = useState('startup')
  const [cache, setCache] = useState({})
  const [busy, setBusy] = useState('')
  const loading = useRef(new Set())
  const load = useCallback(async (key, url) => {
    if (loading.current.has(key)) return
    loading.current.add(key)
    setBusy(key)
    try {
      const d = await pcGet(url)
      setCache((c) => ({ ...c, [key]: { data: d } }))
    } catch (e) {
      setCache((c) => ({ ...c, [key]: { error: e.message } }))
    } finally {
      loading.current.delete(key)
      setBusy((b) => (b === key ? '' : b))
    }
  }, [])
  const sec = SECTIONS.find((x) => x[0] === open)
  useEffect(() => {
    if (shown && sec[3] && !cache[open]) void load(open, sec[3])
  }, [shown, open, sec, cache, load])
  const hw = open === 'hardware'
  const entry = hw ? (specs.data ? { data: specs.data } : specs.error ? { error: specs.error } : null) : cache[open]
  const loadingNow = hw ? specs.busy : busy === open
  return (
    <section className="jv-panel" aria-labelledby="pi-exp-h">
      <div className="jv-ph pi-more">
        <h3 id="pi-exp-h">
          <button aria-expanded={shown} onClick={() => setShown((v) => !v)}>
            <ChevronDown size={16} aria-hidden="true" className={shown ? 'up' : ''} /> More details
            <small className="jv-dim">startup apps, installed apps, windows, hardware, network, errors</small>
          </button>
        </h3>
        {shown && (
          <button
            className="jv-btn sm ghost"
            onClick={() => void (hw ? specs.load('?refresh=true') : load(open, sec[3]))}
            disabled={loadingNow}
          >
            <RefreshCw size={12} aria-hidden="true" className={loadingNow ? 'pi-spin' : ''} /> Refresh
          </button>
        )}
      </div>
      {shown && (
        <>
          <div className="pi-tabs" role="tablist" aria-label="PC details">
            {SECTIONS.map(([k, label, Icon]) => (
              <button
                key={k}
                role="tab"
                id={`pi-tab-${k}`}
                aria-selected={open === k}
                aria-controls="pi-tabpanel"
                className={open === k ? 'on' : ''}
                onClick={() => setOpen(k)}
              >
                <Icon size={13} aria-hidden="true" /> {label}
              </button>
            ))}
          </div>
          <div className="pi-tabpanel" id="pi-tabpanel" role="tabpanel" aria-labelledby={`pi-tab-${open}`}>
            {!entry ? (
              <div className="jv-empty">Reading…</div>
            ) : entry.error ? (
              <div className="pi-error">{entry.error}</div>
            ) : (
              <SectionBody key={open} k={open} d={entry.data} />
            )}
          </div>
        </>
      )}
    </section>
  )
}

function Table({ cols, rows, empty = 'Nothing to show.' }) {
  if (!rows.length) return <div className="jv-empty">{empty}</div>
  return (
    <div className="pi-table-wrap tall">
      <table className="pi-table">
        <thead>
          <tr>
            {cols.map(([k, l, cls]) => (
              <th key={k} scope="col" className={cls}>
                {l}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.key ?? i}>
              {cols.map(([k, , cls]) => (
                <td key={k} className={cls}>
                  {r[k] ?? ''}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function SectionBody({ k, d }) {
  const [q, setQ] = useState('')
  if (k === 'hardware') return <Specs specs={d} />
  if (d.supported === false) return <div className="jv-empty">Only available on Windows.</div>
  if (k === 'startup') {
    return (
      <>
        <p className="jv-dim jv-small">
          {d.count} programs start with Windows. JARVIS only reads this list; the “Choose startup apps” button under
          What to fix opens the Windows page that switches them off.
        </p>
        <Table
          cols={[
            ['name', 'Name'],
            ['program', 'Program'],
            ['where', 'Registered in'],
          ]}
          rows={d.apps.map((a, i) => ({ ...a, key: `${a.name}-${i}` }))}
        />
      </>
    )
  }
  if (k === 'apps') {
    const rows = d.apps.filter((a) => !q || `${a.name} ${a.publisher}`.toLowerCase().includes(q.toLowerCase()))
    return (
      <>
        <input
          className="pi-search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={`Search ${d.count} installed programs`}
          aria-label="Search installed programs"
        />
        <Table
          cols={[
            ['name', 'Name'],
            ['version', 'Version'],
            ['publisher', 'Publisher'],
            ['installed', 'Installed'],
            ['size', 'Size', 'num'],
          ]}
          rows={rows.map((a) => ({ ...a, key: a.name, size: a.size_mb ? `${a.size_mb.toLocaleString()} MB` : '' }))}
          empty="No program matches."
        />
      </>
    )
  }
  if (k === 'windows') {
    return (
      <Table
        cols={[
          ['title', 'Window'],
          ['program', 'Program'],
          ['state', ''],
        ]}
        rows={d.windows.map((w) => ({ ...w, key: `${w.pid}-${w.title}`, state: w.focused ? 'in front' : '' }))}
        empty="No visible windows."
      />
    )
  }
  if (k === 'network') {
    const w = d.wifi || {}
    return (
      <dl className="pi-dl">
        <div>
          <dt>Internet</dt>
          <dd>{d.online ? 'Online' : 'Offline (1.1.1.1 not reachable)'}</dd>
        </div>
        {w.ssid && (
          <div>
            <dt>Wi-Fi</dt>
            <dd>
              {w.ssid} · signal {w.signal} · {w.radio} · {w.rx_mbps} Mbps link · {w.auth}
            </dd>
          </div>
        )}
        {d.interfaces.map((i) => (
          <div key={i.name}>
            <dt>{i.name}</dt>
            <dd>
              {[...i.ipv4, ...i.ipv6].join(' · ')}
              {i.speed_mbps ? ` · ${i.speed_mbps} Mbps` : ''} · MAC {i.mac}
            </dd>
          </div>
        ))}
      </dl>
    )
  }
  if (k === 'errors') {
    return (
      <>
        <p className="jv-dim jv-small">
          {d.events.length
            ? `${d.events.length} errors in the last ${d.hours} hours. Most from: ${d.by_source
                .slice(0, 4)
                .map((x) => `${x.source} (${x.count})`)
                .join(', ')}.`
            : `No errors logged in the last ${d.hours} hours.`}
        </p>
        <Table
          cols={[
            ['when', 'When'],
            ['level', 'Level'],
            ['source', 'Source'],
            ['message', 'Message'],
          ]}
          rows={d.events.map((e, i) => ({ ...e, key: `${e.at}-${i}`, when: new Date(e.at).toLocaleString() }))}
        />
      </>
    )
  }
  return null
}

// JARVIS PC Intelligence: what this computer is, what it is doing right now, how that changed over time, and what
// slows it down. Everything comes from /api/jarvis/pc/* (read-only, this machine only). Prefix: pi-.
import {
  Activity,
  AlertTriangle,
  AppWindow,
  Battery,
  BatteryCharging,
  Cpu,
  HardDrive,
  ListTree,
  MemoryStick,
  MonitorCog,
  Power,
  RefreshCw,
  Search,
  Server,
  Thermometer,
  Volume2,
  Wifi,
  Wrench,
} from 'lucide-react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { bridgeAnswer, pcGet, probeBridge, setPcBridge } from '../../lib/pcSource'
import { toast } from '../../lib/toast'
import './pcintel.css'

const LINE = '#1fa9d6' // validated against the dark panel (lightness band + 3:1 contrast)
const QUESTIONS = [
  'What is slowing down my computer?',
  'Which application is consuming the most resources?',
  'How much RAM is available?',
  'How much storage is remaining?',
  'Is my GPU being utilized?',
  'What applications start automatically?',
  'What errors have occurred recently?',
  'Am I connected to Wi-Fi?',
]
const LEVEL = { high: 'High', medium: 'Medium', low: 'Low', ok: 'OK' }
const KIND = { fact: 'Measured', estimate: 'Estimate', suggestion: 'Suggestion' }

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
  const load = useCallback(
    async (suffix = '') => {
      setBusy(true)
      try {
        setData(await pcGet(path + suffix))
        setError('')
      } catch (e) {
        setError(e.message)
      } finally {
        setBusy(false)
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

export function PcIntel({ jv }) {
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
    return <Dashboard jv={jv} sampling={st.s.sampling} interval={st.s.interval_s} bridge={st.phase === 'bridge'} />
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

function Dashboard({ jv, sampling, interval, bridge = false }) {
  const overview = useJson('/api/jarvis/pc/overview')
  const specs = useJson('/api/jarvis/pc/specs')
  const analysis = useJson('/api/jarvis/pc/analyze')
  const [hours, setHours] = useState(6)
  const history = useJson(`/api/jarvis/pc/history?hours=${hours}`)
  const live = overview.data?.live
  const sp = specs.data

  // live counters every 10 s while the tab is visible (measuring is itself load on a small laptop); history every minute
  const reloadOverview = overview.load
  const reloadHistory = history.load
  useEffect(() => {
    const tick = () => document.visibilityState === 'visible' && void reloadOverview()
    const a = setInterval(tick, 10000)
    const b = setInterval(() => document.visibilityState === 'visible' && void reloadHistory(), 60000)
    return () => {
      clearInterval(a)
      clearInterval(b)
    }
  }, [reloadOverview, reloadHistory])

  const speakFindings = () => {
    const f = analysis.data?.findings || []
    const bad = f.filter((x) => x.level !== 'ok')
    const text = bad.length
      ? `I found ${bad.length} thing${bad.length === 1 ? '' : 's'}. ${bad
          .slice(0, 3)
          .map((x) => `${x.title}. ${x.text}`)
          .join(' ')}`
      : 'Your PC looks healthy right now. Nothing is overloaded.'
    jv?.speak?.(text)
  }

  return (
    <div className="pi">
      <header className="pi-head">
        <div>
          <h2>
            <MonitorCog size={18} aria-hidden="true" /> PC Intelligence
          </h2>
          <p className="jv-dim jv-small">
            {sp ? `${[sp.manufacturer, sp.model].filter(Boolean).join(' ')} · ${sp.os.name} · ` : ''}
            {live ? `up ${hm(live.uptime_h)} · ${live.processes} processes` : 'reading live counters…'}
            {bridge && ' · via the PC bridge on this computer'}
          </p>
        </div>
        <div className="jv-row">
          <button className="jv-btn sm" onClick={() => void analysis.load()} disabled={analysis.busy}>
            <Activity size={13} aria-hidden="true" /> {analysis.busy ? 'Analyzing…' : 'Analyze now'}
          </button>
          <button className="jv-btn sm" onClick={speakFindings} disabled={!analysis.data || !jv?.speak}>
            <Volume2 size={13} aria-hidden="true" /> Read it to me
          </button>
          <button
            className="jv-btn sm ghost"
            onClick={() => void specs.load('?refresh=true')}
            disabled={specs.busy}
            title="Read the hardware again"
          >
            <RefreshCw size={13} aria-hidden="true" className={specs.busy ? 'pi-spin' : ''} /> Hardware
          </button>
        </div>
      </header>

      {overview.error && <div className="pi-error">{overview.error}</div>}
      <Kpis live={live} specs={sp} />

      <div className="pi-grid">
        <Findings data={analysis.data} busy={analysis.busy} error={analysis.error} />
        <AskPc jv={jv} />
      </div>

      <Trends
        data={history.data}
        hours={hours}
        setHours={setHours}
        sampling={sampling}
        interval={interval}
        error={history.error}
      />

      <div className="pi-grid">
        <TopPrograms procs={overview.data?.processes} />
        <Specs specs={sp} busy={specs.busy} error={specs.error} />
      </div>

      <Explorer />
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

function Tile({ icon: Icon, label, value, pct, t, sub }) {
  return (
    <div className={`pi-tile ${t}`}>
      <div className="pi-tile-top">
        <Icon size={15} aria-hidden="true" />
        <span>{label}</span>
        <em>{toneWord[t]}</em>
      </div>
      <b>{value}</b>
      {pct != null && <Meter pct={pct} t={t} />}
      <small>{sub}</small>
    </div>
  )
}

function Kpis({ live, specs }) {
  if (!live) return <div className="jv-empty">Reading live counters…</div>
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
        sub={`${live.mem.used_gb} of ${live.mem.total_gb} GB · ${live.mem.available_gb} GB free`}
      />
      <Tile
        icon={MonitorCog}
        label="GPU"
        value={g?.util != null ? `${Math.round(g.util)}%` : '—'}
        pct={g?.util}
        t={tone(g?.util)}
        sub={gpuName}
      />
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
        sub={`↑ ${kbps(live.net.tx_kbps)}`}
      />
      <Tile
        icon={b?.plugged ? BatteryCharging : Battery}
        label="Battery"
        value={b ? `${b.percent}%` : '—'}
        pct={b?.percent}
        t={!b ? 'off' : b.plugged || b.percent > 30 ? 'ok' : b.percent > 15 ? 'warn' : 'high'}
        sub={
          !b
            ? 'no battery reported'
            : b.plugged
              ? 'plugged in'
              : b.minutes_left
                ? `${hm(b.minutes_left / 60)} left`
                : 'on battery'
        }
      />
    </section>
  )
}

// ---------------------------------------------------------------- findings + ask
function Findings({ data, busy, error }) {
  return (
    <section className="jv-panel" aria-labelledby="pi-find-h">
      <div className="jv-ph">
        <AlertTriangle size={15} className="jv-dim" aria-hidden="true" />
        <h3 id="pi-find-h">What's slowing it down</h3>
      </div>
      {error && <div className="pi-error">{error}</div>}
      {!data ? (
        <div className="jv-empty">{busy ? 'Measuring CPU, memory, disks and startup apps…' : 'Not analyzed yet.'}</div>
      ) : (
        <ul className="pi-findings">
          {data.findings.map((f) => (
            <li key={f.title} className={f.level}>
              <span className="pi-badge">{LEVEL[f.level]}</span>
              <div>
                <b>{f.title}</b>
                <p>{f.text}</p>
              </div>
              {f.level !== 'ok' && <small className="pi-kind">{KIND[f.kind] || f.kind}</small>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function AskPc({ jv }) {
  const [q, setQ] = useState('')
  const [a, setA] = useState(null)
  const [busy, setBusy] = useState(false)
  const ask = async (text) => {
    const t = (text ?? q).trim()
    if (!t) return
    setBusy(true)
    setQ(t)
    try {
      // through the PC bridge, PC questions are answered from this computer; anything else goes to JARVIS
      const r =
        (await bridgeAnswer(t).catch(() => null)) ||
        (await api('/api/jarvis/ask', { method: 'POST', json: { text: t } }))
      setA({ q: t, reply: r.reply, intent: r.intent })
      jv?.speak?.(r.reply)
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="jv-panel" aria-labelledby="pi-ask-h">
      <div className="jv-ph">
        <Search size={15} className="jv-dim" aria-hidden="true" />
        <h3 id="pi-ask-h">Ask about this PC</h3>
      </div>
      <form
        className="pi-ask"
        onSubmit={(e) => {
          e.preventDefault()
          void ask()
        }}
      >
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="e.g. Is Git installed?"
          aria-label="Question about this PC"
        />
        <button className="jv-btn sm primary" disabled={busy || !q.trim()}>
          {busy ? 'Checking…' : 'Ask'}
        </button>
      </form>
      <div className="pi-chips">
        {QUESTIONS.map((x) => (
          <button key={x} className="jv-btn sm ghost" onClick={() => void ask(x)} disabled={busy}>
            {x}
          </button>
        ))}
      </div>
      {a && (
        <div className="pi-answer" aria-live="polite">
          <small className="jv-dim">{a.q}</small>
          <p>{a.reply}</p>
        </div>
      )}
    </section>
  )
}

// ---------------------------------------------------------------- trends (small multiples, one 0-100% scale)
function TrendChart({ title, points, keyName, showTable }) {
  const id = useId().replace(/:/g, '')
  const [hover, setHover] = useState(null)
  const W = 320
  const H = 110
  const P = { t: 8, r: 6, b: 18, l: 30 }
  const iw = W - P.l - P.r
  const ih = H - P.t - P.b
  const n = points.length
  const x = (i) => P.l + (n > 1 ? (i / (n - 1)) * iw : iw / 2)
  const y = (v) => P.t + ih - (Math.min(100, Math.max(0, v)) / 100) * ih
  const runs = useMemo(() => {
    const out = []
    let cur = []
    points.forEach((p, i) => {
      const gap = i > 0 && new Date(p.at) - new Date(points[i - 1].at) > 5 * 60 * 1000 // sampler was off
      if (p[keyName] == null || gap) {
        if (cur.length) out.push(cur)
        cur = []
      }
      if (p[keyName] != null) cur.push(i)
    })
    if (cur.length) out.push(cur)
    return out
  }, [points, keyName])
  const vals = points.map((p) => p[keyName]).filter((v) => v != null)
  const avg = vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null
  const line = (run) =>
    run.map((i, k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)},${y(points[i][keyName]).toFixed(1)}`).join('')
  const area = (run) => `${line(run)}L${x(run.at(-1)).toFixed(1)},${P.t + ih}L${x(run[0]).toFixed(1)},${P.t + ih}Z`
  const pick = (clientX, rect) => {
    const px = ((clientX - rect.left) / rect.width) * W
    const i = Math.round(((px - P.l) / iw) * (n - 1))
    setHover(Math.max(0, Math.min(n - 1, i)))
  }
  const h = hover != null ? points[hover] : null
  return (
    <figure className="pi-chart">
      <figcaption>
        <b>{title}</b>
        <span className="jv-dim">
          {avg != null ? `avg ${avg.toFixed(0)}% · max ${Math.max(...vals).toFixed(0)}%` : 'no samples'}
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
                    <td>{clock(p.at)}</td>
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
                  {clock(points[0].at)}
                </text>
                <text x={W - P.r} y={H - 4} className="pi-axis" textAnchor="end">
                  {clock(points[n - 1].at)}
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
              <b>{h[keyName].toFixed(0)}%</b> at {clock(h.at)}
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
        <TrendChart title="CPU" keyName="cpu" points={points} showTable={table} />
        <TrendChart title="Memory" keyName="mem" points={points} showTable={table} />
        <TrendChart title="GPU" keyName="gpu" points={points} showTable={table} />
      </div>
      {data?.busiest_apps?.length > 0 && (
        <p className="jv-small pi-busiest">
          <span className="jv-dim">Busiest program most often in this period:</span>{' '}
          {data.busiest_apps.map((a) => `${a.name} (${a.samples} samples)`).join(', ')}
        </p>
      )}
    </section>
  )
}

// ---------------------------------------------------------------- top programs
function TopPrograms({ procs }) {
  const [by, setBy] = useState('cpu')
  const rows = procs ? (by === 'cpu' ? procs.by_cpu : procs.by_mem) : []
  return (
    <section className="jv-panel" aria-labelledby="pi-top-h">
      <div className="jv-ph">
        <ListTree size={15} className="jv-dim" aria-hidden="true" />
        <h3 id="pi-top-h">Running programs</h3>
        <span className="sp" />
        <div className="pi-seg" role="group" aria-label="Sort by">
          <button className={by === 'cpu' ? 'on' : ''} aria-pressed={by === 'cpu'} onClick={() => setBy('cpu')}>
            CPU
          </button>
          <button className={by === 'mem' ? 'on' : ''} aria-pressed={by === 'mem'} onClick={() => setBy('mem')}>
            Memory
          </button>
        </div>
      </div>
      {!procs ? (
        <div className="jv-empty">Measuring…</div>
      ) : (
        <>
          <p className="jv-dim jv-small">
            {procs.programs} programs, {procs.count} processes (grouped by program name)
          </p>
          <table className="pi-table">
            <thead>
              <tr>
                <th scope="col">Program</th>
                <th scope="col" className="num">
                  CPU
                </th>
                <th scope="col" className="num">
                  Memory
                </th>
                <th scope="col" className="num">
                  Processes
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.name}>
                  <td>{r.name}</td>
                  <td className="num">{r.cpu}%</td>
                  <td className="num">{r.mem_mb.toLocaleString()} MB</td>
                  <td className="num">{r.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  )
}

// ---------------------------------------------------------------- hardware
function Specs({ specs: s, busy, error }) {
  if (!s) {
    return (
      <section className="jv-panel">
        <div className="jv-ph">
          <Server size={15} className="jv-dim" aria-hidden="true" />
          <h3>Hardware & system</h3>
        </div>
        {error ? (
          <div className="pi-error">{error}</div>
        ) : (
          <div className="jv-empty">{busy ? 'Reading hardware (takes a few seconds the first time)…' : '—'}</div>
        )}
      </section>
    )
  }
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
    <section className="jv-panel" aria-labelledby="pi-spec-h">
      <div className="jv-ph">
        <Server size={15} className="jv-dim" aria-hidden="true" />
        <h3 id="pi-spec-h">Hardware & system</h3>
        {s.source === 'basic' && <span className="jv-dim jv-small">basic details only</span>}
      </div>
      <dl className="pi-dl">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

// ---------------------------------------------------------------- explorer (loaded when opened)
const SECTIONS = [
  ['startup', 'Startup apps', Power, '/api/jarvis/pc/startup'],
  ['apps', 'Installed apps', AppWindow, '/api/jarvis/pc/apps'],
  ['windows', 'Open windows', AppWindow, '/api/jarvis/pc/windows'],
  ['network', 'Network', Wifi, '/api/jarvis/pc/network'],
  ['errors', 'Recent errors', AlertTriangle, '/api/jarvis/pc/errors?hours=24'],
  ['services', 'Services', Server, '/api/jarvis/pc/services'],
  ['tools', 'Developer tools', Wrench, '/api/jarvis/pc/tools'],
  ['temps', 'Temperatures', Thermometer, '/api/jarvis/pc/temps'],
]

function Explorer() {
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
    if (sec && !cache[open]) void load(open, sec[3])
  }, [open, sec, cache, load])
  const entry = cache[open]
  return (
    <section className="jv-panel" aria-labelledby="pi-exp-h">
      <div className="jv-ph">
        <ListTree size={15} className="jv-dim" aria-hidden="true" />
        <h3 id="pi-exp-h">Explore this PC</h3>
        <span className="sp" />
        <button className="jv-btn sm ghost" onClick={() => void load(open, sec[3])} disabled={busy === open}>
          <RefreshCw size={12} aria-hidden="true" className={busy === open ? 'pi-spin' : ''} /> Refresh
        </button>
      </div>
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
  if (d.supported === false) return <div className="jv-empty">Only available on Windows.</div>
  if (k === 'startup') {
    return (
      <>
        <p className="jv-dim jv-small">
          {d.count} programs start with Windows. Turn off the ones you don't need in Task Manager &gt; Startup apps;
          JARVIS only reads this list.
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
  if (k === 'services') {
    const rows = d.running.filter((s) => !q || `${s.name} ${s.display}`.toLowerCase().includes(q.toLowerCase()))
    return (
      <>
        <p className="jv-dim jv-small">
          {d.counts.running} running, {d.counts.stopped} stopped of {d.counts.total} services.
          {d.stopped_auto.length
            ? ` ${d.stopped_auto.length} are set to Automatic but not running (many of those start only when needed).`
            : ''}
        </p>
        <input
          className="pi-search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search running services"
          aria-label="Search running services"
        />
        <Table
          cols={[
            ['display', 'Service'],
            ['name', 'Name'],
            ['start', 'Start type'],
          ]}
          rows={rows.map((s) => ({ ...s, key: s.name }))}
        />
      </>
    )
  }
  if (k === 'tools') {
    return (
      <>
        <p className="jv-dim jv-small">Autopilot's own backend runs on Python {d.backend_python}.</p>
        <Table
          cols={[
            ['tool', 'Tool'],
            ['state', 'Version'],
            ['path', 'Location'],
          ]}
          rows={Object.entries(d.tools).map(([tool, t]) => ({
            key: tool,
            tool,
            state: t.installed ? t.version || 'installed' : 'not found',
            path: t.path || '',
          }))}
        />
      </>
    )
  }
  if (k === 'temps') {
    return (
      <dl className="pi-dl">
        <div>
          <dt>CPU</dt>
          <dd>{d.cpu_c != null ? `${d.cpu_c} °C` : 'not reported'}</dd>
        </div>
        <div>
          <dt>GPU</dt>
          <dd>{d.gpu_c != null ? `${d.gpu_c} °C` : 'not reported'}</dd>
        </div>
        {d.note && (
          <div>
            <dt>Note</dt>
            <dd>{d.note}</dd>
          </div>
        )}
      </dl>
    )
  }
  return null
}

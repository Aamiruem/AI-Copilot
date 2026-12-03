// Performance Analytics, System Health, Model Management and Settings.
import {
  Activity,
  BarChart3,
  Cpu,
  Database,
  HardDrive,
  MemoryStick,
  Power,
  RefreshCcw,
  Server,
  Settings2,
  ShieldCheck,
  Sparkles,
  Table2,
  Wand2,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../../lib/api'
import { LEVELS, ago, fleetApi, pad2, stamp } from '../../lib/fleet'
import { MODES, getTheme, onThemeChange, setThemeMode } from '../../lib/theme'
import { toast } from '../../lib/toast'
import { DEFAULT_PREFS } from './FleetCenter'
import { ActionButton, AgentAvatar, Empty, ErrorNote, Meter, Section, Skeleton, Tone } from './ui'

function useLoad(loader, deps = []) {
  const [value, setValue] = useState(null)
  const [error, setError] = useState(null)
  const load = useCallback(async () => {
    try {
      setValue(await loader())
      setError(null)
    } catch (e) {
      setError(e)
    }
  }, deps)
  useEffect(() => {
    load()
  }, [load])
  return [value, load, error]
}

const fmt = (v, suffix = '') => (v == null ? '—' : `${v}${suffix}`)
const duration = (s) => {
  if (s == null) return '—'
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${Math.round(s % 60)}s`
  const h = Math.floor(m / 60)
  return h < 48 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d ${h % 24}h`
}

// ------------------------------------------------------------------ analytics
const SERIES = [
  { key: 'completed', label: 'Completed', cls: 's-completed' },
  { key: 'failed', label: 'Failed', cls: 's-failed' },
  { key: 'other', label: 'Queued, running or cancelled', cls: 's-other' },
]
const RANGES = [7, 14, 30]

function DailyChart({ days }) {
  const [hover, setHover] = useState(null)
  const max = Math.max(1, ...days.map((d) => d.completed + d.failed + d.other))
  const top = max <= 4 ? max : Math.ceil(max / 4) * 4
  const ticks = [top, top / 2, 0]
  const label = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  return (
    <div className="mac-chart">
      <div className="mac-legend" aria-label="Legend">
        {SERIES.map((s) => (
          <span key={s.key}>
            <i className={s.cls} aria-hidden="true" />
            {s.label}
          </span>
        ))}
      </div>
      <div className="mac-chart-plot">
        <div className="mac-chart-axis" aria-hidden="true">
          {ticks.map((t) => (
            <span key={t}>{Number.isInteger(t) ? t : t.toFixed(1)}</span>
          ))}
        </div>
        <div className="mac-chart-area" role="img" aria-label="Fleet tasks per day; the table view lists every value">
          {ticks.map((t) => (
            <i key={t} className="mac-grid" style={{ bottom: `${(t / top) * 100}%` }} aria-hidden="true" />
          ))}
          {days.map((d, i) => {
            const total = d.completed + d.failed + d.other
            return (
              <div
                key={d.date}
                className={`mac-col ${hover === i ? 'on' : ''}`}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                tabIndex={0}
                aria-label={`${label(d.date)}: ${d.completed} completed, ${d.failed} failed, ${d.other} other`}
              >
                <div className="mac-stack" style={{ height: `${(total / top) * 100}%` }}>
                  {SERIES.map((s) =>
                    d[s.key] ? <i key={s.key} className={s.cls} style={{ flexGrow: d[s.key] }} /> : null,
                  )}
                </div>
                {hover === i && (
                  <div className={`mac-tip ${i > days.length / 2 ? 'left' : ''}`} role="tooltip">
                    <b>{label(d.date)}</b>
                    {SERIES.map((s) => (
                      <span key={s.key}>
                        <i className={s.cls} aria-hidden="true" />
                        {s.label}
                        <em>{d[s.key]}</em>
                      </span>
                    ))}
                    <span className="mac-tip-total">
                      Total <em>{total}</em>
                    </span>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
      <div className="mac-chart-x" aria-hidden="true">
        {days.map((d, i) => (
          <span key={d.date}>
            {i === 0 || i === days.length - 1 || i % Math.ceil(days.length / 6) === 0 ? label(d.date) : ''}
          </span>
        ))}
      </div>
    </div>
  )
}

const AGENT_COLS = [
  { key: 'number', label: 'Agent', num: false },
  { key: 'tasks_finished', label: 'Finished' },
  { key: 'success_rate', label: 'Success' },
  { key: 'avg_task_seconds', label: 'Avg task' },
  { key: 'steps', label: 'Steps' },
  { key: 'avg_step_ms', label: 'Avg step' },
  { key: 'tokens', label: 'Tokens' },
  { key: 'tool_calls', label: 'Tool calls' },
  { key: 'tool_denied', label: 'Blocked' },
]

export function AnalyticsPage({ go }) {
  const [days, setDays] = useState(14)
  const [data, load, error] = useLoad(() => fleetApi.analytics(days), [days])
  const [table, setTable] = useState(false)
  const [sort, setSort] = useState({ key: 'tasks_finished', dir: -1 })
  const [activeOnly, setActiveOnly] = useState(true)
  const totals = useMemo(() => {
    const t = { completed: 0, failed: 0, other: 0 }
    for (const d of data?.days || []) for (const k in t) t[k] += d[k]
    const finished = t.completed + t.failed
    const agents = data?.agents || []
    return {
      ...t,
      all: t.completed + t.failed + t.other,
      rate: finished ? Math.round((t.completed / finished) * 1000) / 10 : null,
      tokens: agents.reduce((s, a) => s + (a.tokens || 0), 0),
      tools: agents.reduce((s, a) => s + (a.tool_calls || 0), 0),
      denied: agents.reduce((s, a) => s + (a.tool_denied || 0), 0),
    }
  }, [data])
  const rows = useMemo(() => {
    const list = (data?.agents || []).filter((a) => !activeOnly || a.tasks_finished || a.steps || a.tool_calls)
    return [...list].sort((a, b) => {
      const x = a[sort.key] ?? -1
      const y = b[sort.key] ?? -1
      return (x > y ? 1 : x < y ? -1 : a.number - b.number) * sort.dir
    })
  }, [data, sort, activeOnly])
  const sortBy = (key) => setSort((s) => ({ key, dir: s.key === key ? -s.dir : key === 'number' ? 1 : -1 }))
  return (
    <div className="mac-page">
      <div className="mac-page-head">
        <div>
          <h2>Performance analytics</h2>
          <p className="mac-muted">
            Measured from your own control-center tasks, steps and tool calls. Nothing here is estimated.
          </p>
        </div>
        <div className="mac-seg" role="group" aria-label="Time range">
          {RANGES.map((r) => (
            <button key={r} className={r === days ? 'on' : ''} aria-pressed={r === days} onClick={() => setDays(r)}>
              {r} days
            </button>
          ))}
        </div>
      </div>
      <ErrorNote error={error} onRetry={load} />
      {!data ? (
        <Skeleton rows={3} height={120} />
      ) : (
        <>
          <div className="mac-kpis small">
            <div className="mac-kpi">
              <span>Tasks ({days}d)</span>
              <b>{totals.all}</b>
            </div>
            <div className="mac-kpi">
              <span>Completed</span>
              <b>{totals.completed}</b>
            </div>
            <div className="mac-kpi">
              <span>Failed</span>
              <b>{totals.failed}</b>
            </div>
            <div className="mac-kpi">
              <span>Success rate</span>
              <b>{fmt(totals.rate, '%')}</b>
            </div>
            <div className="mac-kpi">
              <span>Tool calls</span>
              <b>{totals.tools}</b>
            </div>
            <div className="mac-kpi">
              <span>Tokens</span>
              <b>{totals.tokens.toLocaleString()}</b>
            </div>
          </div>
          <Section
            title="Tasks per day"
            icon={BarChart3}
            actions={
              <button className="mac-btn sm" onClick={() => setTable((v) => !v)} aria-pressed={table}>
                {table ? <BarChart3 size={14} /> : <Table2 size={14} />}
                {table ? 'Chart view' : 'Table view'}
              </button>
            }
          >
            {totals.all === 0 && (
              <p className="mac-muted mac-note">
                No control-center tasks in the last {days} days. Assign one from an agent or the command bar and it
                appears here.
              </p>
            )}
            {table ? (
              <div className="mac-table-wrap">
                <table className="mac-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      {SERIES.map((s) => (
                        <th key={s.key} className="num">
                          {s.label}
                        </th>
                      ))}
                      <th className="num">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.days.map((d) => (
                      <tr key={d.date}>
                        <td>{d.date}</td>
                        {SERIES.map((s) => (
                          <td key={s.key} className="num">
                            {d[s.key]}
                          </td>
                        ))}
                        <td className="num">{d.completed + d.failed + d.other}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <DailyChart days={data.days} />
            )}
          </Section>
          <Section
            title="Per-agent performance"
            icon={Activity}
            actions={
              <label className="mac-check">
                <input type="checkbox" checked={activeOnly} onChange={(e) => setActiveOnly(e.target.checked)} />
                Only agents with activity
              </label>
            }
          >
            {!rows.length ? (
              <Empty icon={Activity} title="No agent has run yet">
                Metrics fill in as agents finish steps. Untick the filter to see all 27 with empty values.
              </Empty>
            ) : (
              <div className="mac-table-wrap">
                <table className="mac-table">
                  <thead>
                    <tr>
                      {AGENT_COLS.map((c) => (
                        <th
                          key={c.key}
                          className={c.num === false ? '' : 'num'}
                          aria-sort={sort.key === c.key ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}
                        >
                          <button className="mac-th" onClick={() => sortBy(c.key)}>
                            {c.label}
                            {sort.key === c.key ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((a) => (
                      <tr key={a.id}>
                        <td>
                          <button className="mac-link mac-agent-cell" onClick={() => go('agent', a.id)}>
                            <AgentAvatar agent={a} size={24} />
                            {pad2(a.number)} · {a.name}
                          </button>
                        </td>
                        <td className="num">{a.tasks_finished}</td>
                        <td className="num">{fmt(a.success_rate, '%')}</td>
                        <td className="num">{duration(a.avg_task_seconds)}</td>
                        <td className="num">{a.steps}</td>
                        <td className="num">{fmt(a.avg_step_ms, ' ms')}</td>
                        <td className="num">{(a.tokens || 0).toLocaleString()}</td>
                        <td className="num">{a.tool_calls}</td>
                        <td className="num">{a.tool_denied}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ system health
const WORKER_TONE = { running: 'green', halted: 'orange', stalled: 'red', 'not started': 'gray', disabled: 'slate' }
const BREAKER_TONE = { closed: 'green', half_open: 'orange', open: 'red' }

export function HealthPage({ prefs, confirm, reload }) {
  const [h, load, error] = useLoad(() => api('/api/control/health'))
  useEffect(() => {
    const id = setInterval(() => document.visibilityState === 'visible' && load(), Math.max(5, prefs.refresh) * 1000)
    return () => clearInterval(id)
  }, [load, prefs.refresh])
  const r = h?.resources || {}
  const halted = h?.status === 'halted'
  const stop = async () => {
    const ok = await confirm({
      title: 'Emergency stop?',
      body: 'Every running background task is cancelled now and nothing new starts until you resume. Queued work stays queued.',
      confirm: 'Stop everything',
      danger: true,
    })
    if (!ok) return
    try {
      const out = await api('/api/control/emergency-stop', {
        method: 'POST',
        json: { reason: 'Emergency stop from the Multi-Agent Control Center' },
      })
      toast.ok(`Stopped. ${out.cancelled_running ?? 0} running task(s) cancelled.`)
      load()
      reload()
    } catch (e) {
      toast.err(e)
    }
  }
  return (
    <div className="mac-page">
      <div className="mac-page-head">
        <div>
          <h2>System health</h2>
          <p className="mac-muted">
            Live readings from the server, refreshed every {Math.max(5, prefs.refresh)} seconds.
            {h && ` Last check ${stamp(h.checked_at)}.`}
          </p>
        </div>
        <div className="mac-row">
          <ActionButton icon={RefreshCcw} onAction={load}>
            Check now
          </ActionButton>
          {h?.can_control &&
            (halted ? (
              <ActionButton
                className="primary"
                icon={Power}
                ok="Background work resumed"
                onAction={async () => {
                  await api('/api/control/resume', { method: 'POST' })
                  load()
                  reload()
                }}
              >
                Resume operations
              </ActionButton>
            ) : (
              <button className="mac-btn danger" onClick={stop}>
                <Power size={15} aria-hidden="true" />
                Emergency stop
              </button>
            ))}
        </div>
      </div>
      <ErrorNote error={error} onRetry={load} />
      {!h ? (
        <Skeleton rows={4} />
      ) : (
        <>
          {halted && (
            <div className="mac-banner t-orange" role="status">
              <Power size={16} aria-hidden="true" />
              Operations are halted{h.halt?.by ? ` by ${h.halt.by}` : ''}
              {h.halt?.reason ? `: ${h.halt.reason}` : ''}. No task starts until someone with system control resumes.
            </div>
          )}
          <div className="mac-health-grid">
            <Section title="Server" icon={Server}>
              <dl className="mac-dl">
                <dt>Status</dt>
                <dd>
                  <Tone tone={h.status === 'ok' ? 'green' : halted ? 'orange' : 'red'}>
                    {h.status === 'ok' ? 'Healthy' : halted ? 'Halted' : 'Degraded'}
                  </Tone>
                </dd>
                <dt>Uptime</dt>
                <dd>{duration(h.uptime_seconds)}</dd>
                <dt>Python</dt>
                <dd>{h.python}</dd>
                <dt>Backend link</dt>
                <dd>
                  <Tone tone="green">Connected</Tone>
                </dd>
              </dl>
            </Section>
            <Section title="Database" icon={Database}>
              <dl className="mac-dl">
                <dt>State</dt>
                <dd>
                  <Tone tone={h.database.ok ? 'green' : 'red'}>{h.database.ok ? 'Reachable' : 'Unreachable'}</Tone>
                </dd>
                <dt>Engine</dt>
                <dd>{h.database.engine || '—'}</dd>
                <dt>Latency</dt>
                <dd>{h.database.ok ? `${h.database.latency_ms} ms` : String(h.database.latency_ms)}</dd>
              </dl>
            </Section>
            <Section title="Language model" icon={Sparkles}>
              <dl className="mac-dl">
                <dt>State</dt>
                <dd>
                  <Tone tone={h.llm.available ? 'green' : 'orange'}>
                    {h.llm.available ? 'Configured' : 'Demo mode (no model)'}
                  </Tone>
                </dd>
                <dt>Provider</dt>
                <dd>{h.llm.provider}</dd>
                <dt>Model</dt>
                <dd>{h.llm.model || '—'}</dd>
              </dl>
            </Section>
          </div>
          <Section title="Resources" icon={Cpu}>
            {r.available ? (
              <div className="mac-meters">
                <Meter label={`CPU (${r.cpu_count} cores)`} value={r.cpu_percent} />
                <Meter
                  label={`Memory · ${(r.memory_used_mb / 1024).toFixed(1)} of ${(r.memory_total_mb / 1024).toFixed(1)} GB`}
                  value={r.memory_percent}
                />
                <Meter label={`Disk · ${r.disk_free_gb} GB free`} value={r.disk_percent} />
                <div className="mac-meter-note">
                  <MemoryStick size={14} aria-hidden="true" /> This server process uses {r.process_memory_mb} MB.
                  <HardDrive size={14} aria-hidden="true" /> GPU is not measured: the server has no GPU probe.
                </div>
              </div>
            ) : (
              <p className="mac-muted">
                {r.reason || 'Resource metrics are unavailable on this server.'} Install psutil on the backend to see
                CPU, memory and disk.
              </p>
            )}
          </Section>
          <div className="mac-health-grid two">
            <Section title="Background workers" icon={Activity}>
              <div className="mac-table-wrap">
                <table className="mac-table">
                  <thead>
                    <tr>
                      <th>Worker</th>
                      <th>State</th>
                      <th>Last beat</th>
                      <th className="num">Errors</th>
                    </tr>
                  </thead>
                  <tbody>
                    {h.workers.map((w) => (
                      <tr key={w.name}>
                        <td>{w.label}</td>
                        <td>
                          <Tone tone={WORKER_TONE[w.state] || 'gray'} title={w.last_error || undefined}>
                            {w.state}
                          </Tone>
                        </td>
                        <td>{w.last_beat ? ago(w.last_beat) : '—'}</td>
                        <td className="num">{w.errors}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
            <Section title="Circuit breakers" icon={ShieldCheck}>
              {!h.breakers.length ? (
                <p className="mac-muted">No external dependency has been called yet, so no breaker exists.</p>
              ) : (
                <div className="mac-table-wrap">
                  <table className="mac-table">
                    <thead>
                      <tr>
                        <th>Dependency</th>
                        <th>State</th>
                        <th className="num">Calls</th>
                        <th className="num">Failures</th>
                        {h.can_control && <th />}
                      </tr>
                    </thead>
                    <tbody>
                      {h.breakers.map((b) => (
                        <tr key={b.name}>
                          <td>{b.name}</td>
                          <td>
                            <Tone tone={BREAKER_TONE[b.state] || 'gray'} title={b.last_error || undefined}>
                              {b.state === 'open' ? `open · retry in ${b.retry_in_seconds}s` : b.state}
                            </Tone>
                          </td>
                          <td className="num">{b.calls}</td>
                          <td className="num">{b.total_failures}</td>
                          {h.can_control && (
                            <td>
                              {b.state !== 'closed' && (
                                <ActionButton
                                  className="sm"
                                  ok={`${b.name} reset`}
                                  onAction={async () => {
                                    await api(`/api/control/breakers/${encodeURIComponent(b.name)}/reset`, {
                                      method: 'POST',
                                    })
                                    load()
                                  }}
                                >
                                  Reset
                                </ActionButton>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>
          </div>
        </>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ models
export function ModelsPage({ me, go, reload }) {
  const [m, load, error] = useLoad(() => fleetApi.models())
  const [check, setCheck] = useState(null)
  const canEdit = Boolean(m?.can_manage)
  const setModel = async (a, model) => {
    try {
      await fleetApi.configure(a.id, { model })
      toast.ok(`${a.name}: ${model || 'server default'}`)
      load()
      reload()
    } catch (e) {
      toast.err(e)
    }
  }
  const runCheck = async () => {
    setCheck({ busy: true })
    try {
      setCheck(await api('/api/admin/llm-health', { method: 'POST' }))
    } catch (e) {
      setCheck({ error: e.message || String(e) })
    }
  }
  const kinds = useMemo(() => {
    const out = {}
    for (const a of m?.assignments || []) out[a.model_kind] = (out[a.model_kind] || 0) + 1
    return out
  }, [m])
  return (
    <div className="mac-page">
      <div className="mac-page-head">
        <div>
          <h2>Model management</h2>
          <p className="mac-muted">
            Which model each agent thinks with. An agent left on the server default uses whatever the server is
            configured with; only models this server actually offers can be chosen.
          </p>
        </div>
        <div className="mac-row">
          {me.can_models && (
            <button className="mac-btn" onClick={runCheck} disabled={check?.busy}>
              <Activity size={15} aria-hidden="true" />
              {check?.busy ? 'Checking…' : 'Test connection'}
            </button>
          )}
          {canEdit && m?.models?.length > 0 && (
            <ActionButton
              className="primary"
              icon={Wand2}
              ok={(out) => `${out.changed} agent(s) updated by preferred kind`}
              onAction={async () => {
                const out = await fleetApi.autoAssign()
                load()
                reload()
                return out
              }}
            >
              Auto-assign by kind
            </ActionButton>
          )}
        </div>
      </div>
      <ErrorNote error={error} onRetry={load} />
      {check && !check.busy && (
        <div className="mac-health-grid two">
          {check.error ? (
            <div className="mac-banner t-red">{check.error}</div>
          ) : (
            ['chat', 'embeddings'].map((k) =>
              check[k] ? (
                <div key={k} className={`mac-banner t-${check[k].ok ? 'green' : 'orange'}`} role="status">
                  <b>{k === 'chat' ? 'Chat model' : 'Embeddings'}:</b>{' '}
                  {check[k].ok
                    ? `responded${check[k].model ? ` (${check[k].model})` : ''}${check[k].latency_ms != null ? ` in ${check[k].latency_ms} ms` : ''}`
                    : check[k].detail}
                </div>
              ) : null,
            )
          )}
        </div>
      )}
      {!m ? (
        <Skeleton rows={4} />
      ) : (
        <>
          <Section title="Available on this server" icon={Sparkles}>
            {m.note && <p className="mac-muted">{m.note}</p>}
            {m.models?.length > 0 && (
              <div className="mac-model-list">
                {m.models.map((x) => (
                  <div key={x.id} className="mac-model">
                    <b>{x.id}</b>
                    <span className="mac-muted">
                      {x.source} · {x.kind}
                    </span>
                    {x.id === m.default && <Tone tone="purple">default</Tone>}
                  </div>
                ))}
              </div>
            )}
            <p className="mac-muted mac-note">
              Preferred kinds across the 27 agents:{' '}
              {Object.entries(kinds)
                .map(([k, n]) => `${k} ${n}`)
                .join(' · ')}
              . “Advanced” agents always stay on the server default.
            </p>
          </Section>
          <Section title="Assignments" icon={Settings2}>
            {!canEdit && (
              <p className="mac-muted mac-note">
                Your role can view assignments. Changing them needs both the models.manage and agents.manage
                permissions.
              </p>
            )}
            <div className="mac-table-wrap">
              <table className="mac-table">
                <thead>
                  <tr>
                    <th>Agent</th>
                    <th>Prefers</th>
                    <th>Model</th>
                  </tr>
                </thead>
                <tbody>
                  {m.assignments.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <button className="mac-link mac-agent-cell" onClick={() => go('agent', a.id)}>
                          <AgentAvatar agent={a} size={24} />
                          {pad2(a.number)} · {a.name}
                        </button>
                      </td>
                      <td>{a.model_kind}</td>
                      <td>
                        {canEdit && m.models?.length ? (
                          <select
                            value={a.model}
                            onChange={(e) => setModel(a, e.target.value)}
                            aria-label={`Model for ${a.name}`}
                          >
                            <option value="">Server default{m.default ? ` (${m.default})` : ''}</option>
                            {m.models.map((x) => (
                              <option key={x.id} value={x.id}>
                                {x.id}
                              </option>
                            ))}
                            {a.model && !m.models.some((x) => x.id === a.model) && (
                              <option value={a.model}>{a.model} (no longer offered)</option>
                            )}
                          </select>
                        ) : (
                          a.model || `Server default${m.default ? ` (${m.default})` : ''}`
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        </>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ settings
const REFRESH = [3, 5, 10, 30, 60]

export function SettingsPage({ prefs, setPrefs, me, data, reload, confirm }) {
  const [theme, setTheme] = useState(() => getTheme().mode)
  useEffect(() => onThemeChange((t) => setTheme(t.mode)), [])
  const [limits, loadLimits, limitsError] = useLoad(() => api('/api/control/settings'))
  const [form, setForm] = useState(null)
  useEffect(() => {
    if (limits) setForm({ max_active_jobs: limits.max_active_jobs, daily_job_limit: limits.daily_job_limit })
  }, [limits])
  const saveLimits = async (e) => {
    e.preventDefault()
    try {
      await api('/api/control/settings', {
        method: 'PUT',
        json: { max_active_jobs: Number(form.max_active_jobs), daily_job_limit: Number(form.daily_job_limit) },
      })
      toast.ok('Task limits saved')
      loadLimits()
    } catch (err) {
      toast.err(err)
    }
  }
  const setAllLevels = async (level) => {
    const agents = data?.agents || []
    const ok = await confirm({
      title: `Set all agents to ${LEVELS[level].label}?`,
      body: `${LEVELS[level].hint}. This changes the permission level of all ${agents.length} agents and is written to the audit log.`,
      confirm: 'Apply to all',
      danger: level === 'standard',
    })
    if (!ok) return
    let done = 0
    for (const a of agents) {
      if (a.level === level) continue
      try {
        await fleetApi.configure(a.id, { level })
        done += 1
      } catch (e) {
        toast.err(e)
        break
      }
    }
    toast.ok(`${done} agent(s) changed to ${LEVELS[level].label}`)
    reload()
  }
  const toggle = (key, label, hint) => (
    <label className="mac-switch-row">
      <span>
        <b>{label}</b>
        <small className="mac-muted">{hint}</small>
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={Boolean(prefs[key])}
        onChange={(e) => setPrefs({ [key]: e.target.checked })}
      />
    </label>
  )
  return (
    <div className="mac-page">
      <div className="mac-page-head">
        <div>
          <h2>Settings</h2>
          <p className="mac-muted">
            Display preferences are saved in this browser. Limits and agent levels are saved on the server.
          </p>
        </div>
        <button
          className="mac-btn"
          onClick={() => {
            setPrefs(DEFAULT_PREFS)
            toast.ok('Display preferences reset')
          }}
        >
          Reset display
        </button>
      </div>
      <div className="mac-health-grid two">
        <Section title="Display" icon={Settings2}>
          <div className="mac-field">
            <span>Theme</span>
            <div className="mac-seg" role="radiogroup" aria-label="Theme">
              {MODES.map((x) => (
                <button
                  key={x.id}
                  role="radio"
                  aria-checked={theme === x.id}
                  className={theme === x.id ? 'on' : ''}
                  onClick={() => setThemeMode(x.id)}
                >
                  {x.label}
                </button>
              ))}
            </div>
          </div>
          <div className="mac-field">
            <span>Live refresh</span>
            <div className="mac-seg" role="radiogroup" aria-label="Refresh interval">
              {REFRESH.map((s) => (
                <button
                  key={s}
                  role="radio"
                  aria-checked={prefs.refresh === s}
                  className={prefs.refresh === s ? 'on' : ''}
                  onClick={() => setPrefs({ refresh: s })}
                >
                  {s}s
                </button>
              ))}
            </div>
          </div>
          {toggle('side', 'Right panel', 'Pending approvals and recent activity beside every page')}
          {toggle('dock', 'Event monitor', 'The live system activity strip at the bottom')}
          {toggle('compact', 'Compact density', 'Tighter cards and tables')}
          {toggle('navCollapsed', 'Collapsed sidebar', 'Icons only in the left navigation')}
        </Section>
        <Section title="Task limits" icon={Activity}>
          <ErrorNote error={limitsError} onRetry={loadLimits} />
          {!form ? (
            <Skeleton rows={2} height={40} />
          ) : (
            <form className="mac-form" onSubmit={saveLimits}>
              <label>
                Tasks running at once (your account)
                <input
                  type="number"
                  min={1}
                  max={200}
                  required
                  value={form.max_active_jobs}
                  onChange={(e) => setForm({ ...form, max_active_jobs: e.target.value })}
                />
              </label>
              <label>
                Tasks per day
                <input
                  type="number"
                  min={1}
                  max={1000}
                  required
                  value={form.daily_job_limit}
                  onChange={(e) => setForm({ ...form, daily_job_limit: e.target.value })}
                />
              </label>
              <p className="mac-muted mac-note">
                The server runs at most {limits.server_max_concurrency} tasks at once for everyone.
                {limits.updated_at && ` Last changed ${ago(limits.updated_at)}.`}
              </p>
              <button className="mac-btn primary" type="submit">
                Save limits
              </button>
            </form>
          )}
        </Section>
      </div>
      <Section title="Fleet permission level" icon={ShieldCheck}>
        <p className="mac-muted">
          Apply one level to every agent at once. Individual agents can still be changed in the Permission Manager.
        </p>
        {me.can_manage ? (
          <div className="mac-row wrap">
            {Object.entries(LEVELS).map(([id, l]) => (
              <button key={id} className="mac-btn" onClick={() => setAllLevels(id)} title={l.hint}>
                All agents: {l.label}
              </button>
            ))}
          </div>
        ) : (
          <p className="mac-muted mac-note">Your role cannot change agent permissions (agents.manage).</p>
        )}
      </Section>
    </div>
  )
}

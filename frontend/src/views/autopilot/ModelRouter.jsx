import {
  Activity,
  AlertTriangle,
  Bug,
  CheckCircle2,
  ClipboardCopy,
  Code2,
  Coins,
  Cpu,
  FileText,
  Gauge,
  Info,
  KeyRound,
  Layers,
  Lightbulb,
  Loader2,
  Palette,
  RefreshCw,
  RotateCcw,
  Route,
  Save,
  Shield,
  Sparkles,
  Timer,
  XCircle,
  Zap,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { autopilot, timeAgo } from '../../lib/autopilot'
import { toast } from '../../lib/toast'
import './autopilot.css'

const TASK_ICON = {
  reasoning: Lightbulb,
  coding: Code2,
  design: Palette,
  debugging: Bug,
  docs: FileText,
  review: Shield,
}
const KIND_HUE = { reasoning: 258, advanced: 205, custom: 190, vision: 320, fast: 160, local: 38 }
const PERIODS = [7, 30, 90]
const PRESETS = {
  quality: {
    label: 'Quality first',
    icon: Sparkles,
    order: ['reasoning', 'advanced', 'custom', 'local', 'vision', 'fast'],
    hint: 'Strongest model for every task',
  },
  speed: {
    label: 'Speed first',
    icon: Zap,
    order: ['fast', 'local', 'custom', 'advanced', 'vision', 'reasoning'],
    hint: 'Quickest model for every task',
  },
}

const PROVIDERS = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    tag: 'Free tier',
    key: 'aistudio.google.com → Get API key',
    env: [
      ['LLM_PROVIDER', 'openai'],
      ['LLM_BASE_URL', 'https://generativelanguage.googleapis.com/v1beta/openai/'],
      ['LLM_API_KEY', '<your AI Studio key>'],
      ['LLM_MODEL', 'gemini-2.5-flash'],
      ['LLM_MODEL_CHOICES', 'gemini-flash-latest'],
      ['LLM_MAX_TOKENS', '8192'],
    ],
  },
  {
    id: 'groq',
    name: 'Groq',
    tag: 'Free tier, very fast',
    key: 'console.groq.com → API Keys',
    env: [
      ['LLM_PROVIDER', 'openai'],
      ['LLM_BASE_URL', 'https://api.groq.com/openai/v1'],
      ['LLM_API_KEY', '<your Groq key>'],
      ['LLM_MODEL', 'llama-3.3-70b-versatile'],
    ],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    tag: 'Many models, some free',
    key: 'openrouter.ai → Keys (pick a model id on openrouter.ai/models)',
    env: [
      ['LLM_PROVIDER', 'openai'],
      ['LLM_BASE_URL', 'https://openrouter.ai/api/v1'],
      ['LLM_API_KEY', '<your OpenRouter key>'],
      ['LLM_MODEL', '<model id from openrouter.ai/models>'],
    ],
  },
  {
    id: 'ollama',
    name: 'Ollama',
    tag: 'Local, private, no key',
    key: 'ollama.com → install, then: ollama pull llama3.1',
    env: [
      ['LLM_PROVIDER', 'openai'],
      ['LLM_BASE_URL', 'http://localhost:11434/v1'],
      ['LLM_API_KEY', 'ollama'],
      ['LLM_MODEL', 'llama3.1'],
    ],
  },
]

const fmtMs = (ms) => (!ms ? '–' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`)
const fmtNum = (n) =>
  n == null ? '–' : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${(n / 1e3).toFixed(1)}k` : n.toLocaleString()

async function copy(text, what) {
  try {
    await navigator.clipboard.writeText(text)
    toast.ok(`${what} copied`)
  } catch {
    toast.err('Copy failed: your browser blocked the clipboard.')
  }
}

/** Model router: which connected model serves each Autopilot task, real usage analytics, advice and setup. */
export function ModelRouter() {
  const [data, setData] = useState(null)
  const [routes, setRoutes] = useState({})
  const [days, setDays] = useState(30)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [health, setHealth] = useState(null)

  const apply = (d) => {
    setData(d)
    setRoutes(Object.fromEntries(d.tasks.map((t) => [t.task, t.route || ''])))
    setError('')
  }
  const load = useCallback(
    () =>
      autopilot
        .router(days)
        .then(apply)
        .catch((e) => setError(e.message)),
    [days],
  )
  useEffect(() => {
    load()
  }, [load])

  const models = useMemo(() => data?.models || [], [data])
  const connected = models.length > 0
  const changed = data?.tasks.some((t) => (routes[t.task] || '') !== (t.route || ''))

  async function save() {
    setBusy('save')
    try {
      apply(await autopilot.saveRoutes(routes))
      toast.ok('Routing saved')
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }

  async function check() {
    setBusy('check')
    try {
      setHealth(await autopilot.checkModel())
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }

  async function refresh() {
    setBusy('refresh')
    await load()
    setBusy('')
  }

  function preset(id) {
    if (id === 'auto') {
      setRoutes(Object.fromEntries(data.tasks.map((t) => [t.task, ''])))
      return
    }
    const order = PRESETS[id].order
    const best = [...models].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))[0]
    if (best) setRoutes(Object.fromEntries(data.tasks.map((t) => [t.task, best.id])))
  }

  if (error && !data)
    return (
      <div className="ap">
        <div className="ap-alert" role="alert">
          <AlertTriangle size={16} /> {error}
        </div>
      </div>
    )
  if (!data)
    return (
      <div className="ap">
        <p className="muted">Loading the model router…</p>
      </div>
    )

  const a = data.analytics
  const t = a?.totals
  const taskUse = Object.fromEntries((a?.by_task || []).map((x) => [x.task, x]))
  const perModel = Object.fromEntries((data.stats || []).map((s) => [s.model, s]))
  const routed = data.tasks.filter((x) => x.route).length

  return (
    <div className="ap">
      <header className="ap-pagehead">
        <div>
          <div className="ap-eyebrow">
            <Route size={14} /> AI Autopilot
          </div>
          <h1>Model router</h1>
          <p className="muted">
            Sends each kind of work to the best connected model, falls back to the server default on errors, and
            measures every call: latency, tokens, cost and failures. Only models this server really offers are listed.
          </p>
        </div>
        <div className="ap-row">
          <div className="ap-seg ap-seg-text" role="group" aria-label="Period">
            {PERIODS.map((d) => (
              <button key={d} aria-pressed={days === d} onClick={() => setDays(d)}>
                {d}d
              </button>
            ))}
          </div>
          <button className="btn" onClick={refresh} disabled={busy === 'refresh'} aria-label="Refresh">
            <RefreshCw size={15} className={busy === 'refresh' ? 'ap-spin' : ''} /> Refresh
          </button>
        </div>
      </header>

      <section className={`ap-conn2 ${connected ? 'ok' : 'off'}`}>
        <span className="ap-conn-ic" aria-hidden="true">
          <Cpu size={24} />
        </span>
        <div className="ap-conn-main">
          <div className="ap-conn-title">
            <span className={`ap-dot-live ${connected ? 'on' : ''}`} aria-hidden="true" />
            <b>{connected ? `Connected to ${data.provider}` : 'No AI model connected (demo mode)'}</b>
          </div>
          <p>
            {connected
              ? 'The Autopilot writes custom code from your descriptions with these models.'
              : data.note || 'Model choice is unavailable until a language model is configured on the server.'}{' '}
            {!connected && 'Projects still build as tested starter templates. Follow the setup guide below.'}
          </p>
          <dl className="ap-conn-facts">
            <div>
              <dt>Default</dt>
              <dd>{data.default || '—'}</dd>
            </div>
            <div>
              <dt>Fallback</dt>
              <dd>
                {data.fallback
                  ? `${data.fallback}${data.fallback_provider ? ` (${data.fallback_provider})` : ''}`
                  : 'None'}
              </dd>
            </div>
            <div>
              <dt>Models</dt>
              <dd>{models.length}</dd>
            </div>
            <div>
              <dt>Embeddings</dt>
              <dd>{data.embeddings || 'Off'}</dd>
            </div>
            <div>
              <dt>Pinned tasks</dt>
              <dd>
                {routed}/{data.tasks.length}
              </dd>
            </div>
          </dl>
        </div>
        {data.can_check && (
          <button className="btn" onClick={check} disabled={busy === 'check'}>
            {busy === 'check' ? <Loader2 size={15} className="ap-spin" /> : <Activity size={15} />} Test connection
          </button>
        )}
      </section>
      {health && (
        <div className={`ap-note ${health.chat?.ok ? 'ok' : ''}`} role="status">
          {health.chat?.ok ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
          <div>
            {health.chat?.ok
              ? `${health.chat.model} answered in ${health.chat.latency_ms} ms.`
              : `Model check failed: ${health.chat?.detail}`}{' '}
            {health.embeddings && `Embeddings: ${health.embeddings.ok ? 'ok' : health.embeddings.detail}`}
          </div>
        </div>
      )}

      {t && (
        <section className="ap-kpis" aria-label={`Usage in the last ${a.days} days`}>
          <Kpi icon={Layers} label={`Model calls · ${a.days}d`} value={fmtNum(t.calls)} />
          <Kpi
            icon={CheckCircle2}
            label={`Success rate · ${t.errors} failed`}
            value={t.success_rate == null ? '–' : `${t.success_rate}%`}
            tone={t.success_rate == null ? '' : t.success_rate >= 95 ? 'green' : t.success_rate >= 80 ? 'amber' : 'red'}
          />
          <Kpi
            icon={Timer}
            label={`Avg latency · p95 ${fmtMs(t.p95_latency_ms)}`}
            value={fmtMs(t.avg_latency_ms)}
            tone="blue"
          />
          <Kpi
            icon={Gauge}
            label={`Tokens · ${fmtNum(t.tokens_in)} in / ${fmtNum(t.tokens_out)} out`}
            value={fmtNum(t.tokens_in + t.tokens_out)}
            tone="violet"
          />
          <Kpi icon={Coins} label="Model cost" value={t.cost ? `$${t.cost.toFixed(4)}` : '$0'} tone="amber" />
        </section>
      )}

      <div className="ap-cols">
        {a && (
          <section className="panel">
            <div className="panel-head">
              <h3>
                <Activity size={14} /> Calls per day
              </h3>
              <span className="ap-legend" aria-hidden="true">
                <span>
                  <i className="ok" /> Answered
                </span>
                <span>
                  <i className="bad" /> Failed
                </span>
              </span>
            </div>
            <CallsChart series={a.series} />
          </section>
        )}
        <section className="panel">
          <div className="panel-head">
            <h3>
              <Lightbulb size={14} /> Recommendations
            </h3>
          </div>
          {data.insights?.length ? (
            <ul className="ap-insights">
              {data.insights.map((i) => {
                const Icon =
                  i.level === 'ok'
                    ? CheckCircle2
                    : i.level === 'bad'
                      ? XCircle
                      : i.level === 'warn'
                        ? AlertTriangle
                        : Info
                return (
                  <li key={i.title} className={`lv-${i.level}`}>
                    <Icon size={16} aria-hidden="true" />
                    <div>
                      <b>{i.title}</b>
                      <p>{i.detail}</p>
                    </div>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="muted small">No recommendations.</p>
          )}
        </section>
      </div>

      <section className="panel">
        <div className="panel-head ap-route-head">
          <h3>
            <Route size={14} /> Task routing
          </h3>
          <div className="ap-row">
            <div className="ap-presets" role="group" aria-label="Routing presets">
              <button onClick={() => preset('auto')} disabled={!connected} title="Let the router decide per task">
                <RotateCcw size={13} /> Automatic
              </button>
              {Object.entries(PRESETS).map(([id, p]) => (
                <button key={id} onClick={() => preset(id)} disabled={!connected} title={p.hint}>
                  <p.icon size={13} /> {p.label}
                </button>
              ))}
            </div>
            {changed && (
              <button className="btn sm ghost" onClick={() => apply(data)}>
                Discard
              </button>
            )}
            <button className="btn sm primary" onClick={save} disabled={!changed || busy === 'save'}>
              {busy === 'save' ? <Loader2 size={13} className="ap-spin" /> : <Save size={13} />} Save
              {changed ? ' changes' : ''}
            </button>
          </div>
        </div>
        {!connected && (
          <p className="ap-fine ap-route-note">
            Routing unlocks once a model is connected. Until then every task runs in demo mode.
          </p>
        )}
        <div className="ap-routes">
          {data.tasks.map((x) => {
            const Icon = TASK_ICON[x.task] || Cpu
            const use = taskUse[x.task]
            const dirty = (routes[x.task] || '') !== (x.route || '')
            return (
              <article key={x.task} className={`ap-route${dirty ? ' dirty' : ''}`}>
                <div className="ap-route-top">
                  <span className="ap-route-ic" aria-hidden="true">
                    <Icon size={18} />
                  </span>
                  <div>
                    <b>{x.label}</b>
                    <span className="ap-route-prefers">
                      Prefers{' '}
                      {x.prefers.slice(0, 3).map((k) => (
                        <span key={k} className="ap-kind" style={{ '--h': KIND_HUE[k] ?? 220 }}>
                          {k}
                        </span>
                      ))}
                    </span>
                  </div>
                </div>
                <select
                  value={routes[x.task] || ''}
                  disabled={!connected}
                  aria-label={`Model for ${x.label}`}
                  onChange={(e) => setRoutes((r) => ({ ...r, [x.task]: e.target.value }))}
                >
                  <option value="">Automatic (router decides)</option>
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id} · {m.kind}
                    </option>
                  ))}
                </select>
                <div className="ap-route-use">
                  <span>In use: {x.model ? <code>{x.model}</code> : <span className="muted">demo mode</span>}</span>
                  <small>{dirty ? 'Unsaved change' : x.reason}</small>
                </div>
                <div className="ap-route-stats">
                  <span>{use ? `${use.calls} calls` : 'No calls yet'}</span>
                  {use && <span>{fmtMs(use.avg_latency_ms)} avg</span>}
                  {use?.errors > 0 && <span className="ap-bad">{use.errors} failed</span>}
                </div>
              </article>
            )
          })}
        </div>
      </section>

      <div className="ap-cols">
        <section className="panel">
          <div className="panel-head">
            <h3>
              <Cpu size={14} /> Available models
            </h3>
            <span className="muted small">{models.length} offered</span>
          </div>
          {connected ? (
            <ul className="ap-model-cards">
              {models.map((m) => {
                const s = perModel[m.id]
                return (
                  <li key={m.id} style={{ '--h': KIND_HUE[m.kind] ?? 220 }}>
                    <span className="ap-model-ic" aria-hidden="true">
                      <Cpu size={16} />
                    </span>
                    <div>
                      <code>{m.id}</code>
                      <small>
                        <span className="ap-kind" style={{ '--h': KIND_HUE[m.kind] ?? 220 }}>
                          {m.kind}
                        </span>{' '}
                        {m.source}
                        {m.id === data.default && m.source !== 'default' && ' · default'}
                      </small>
                    </div>
                    <span className="ap-model-use">
                      {s ? (
                        <>
                          <b>{s.success_rate ?? '–'}%</b>
                          <small>{s.calls} calls</small>
                        </>
                      ) : (
                        <small>unused</small>
                      )}
                    </span>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="muted small">None yet. The Autopilot builds starter templates until a model is connected.</p>
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <h3>
              <XCircle size={14} /> Recent failures
            </h3>
          </div>
          {a?.errors?.length ? (
            <ul className="ap-errors">
              {a.errors.map((e, i) => (
                <li key={i}>
                  <div className="ap-err-head">
                    <code>{e.model}</code>
                    <span className="muted">{taskUse[e.task]?.label || e.task}</span>
                    <time dateTime={e.at}>{timeAgo(e.at)}</time>
                  </div>
                  <p>{e.error || 'No error text.'}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted small">No failed model calls in this period.</p>
          )}
        </section>
      </div>

      <section className="panel">
        <div className="panel-head">
          <h3>
            <Gauge size={14} /> Usage by model ({a?.days || 30} days)
          </h3>
        </div>
        {data.stats.length ? (
          <div className="ap-table-wrap">
            <table className="ap-table">
              <thead>
                <tr>
                  <th>Model</th>
                  <th>Calls</th>
                  <th>Share</th>
                  <th>Success</th>
                  <th>Avg latency</th>
                  <th>p95</th>
                  <th>Tokens</th>
                  <th>Cost</th>
                </tr>
              </thead>
              <tbody>
                {data.stats.map((s) => {
                  const share = t?.calls ? Math.round((s.calls / t.calls) * 100) : 0
                  const rate =
                    s.success_rate ?? (s.calls ? Math.round(((s.calls - s.errors) / s.calls) * 1000) / 10 : 0)
                  return (
                    <tr key={s.model}>
                      <td>
                        <code>{s.model}</code>
                      </td>
                      <td>{s.calls}</td>
                      <td>
                        <span className="ap-share" title={`${share}% of calls`}>
                          <span style={{ width: `${share}%` }} />
                        </span>{' '}
                        {share}%
                      </td>
                      <td className={s.errors ? 'ap-bad' : ''}>
                        {rate}%{s.errors ? ` (${s.errors} failed)` : ''}
                      </td>
                      <td>{fmtMs(s.avg_latency_ms)}</td>
                      <td>{fmtMs(s.p95_latency_ms)}</td>
                      <td>{fmtNum(s.tokens_in + s.tokens_out)}</td>
                      <td>{s.cost ? `$${s.cost.toFixed(4)}` : '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted small">No Autopilot model calls yet. Start a project and its calls show up here.</p>
        )}
      </section>

      <SetupGuide open={!connected} />
    </div>
  )
}

function Kpi({ icon: Icon, label, value, tone = '' }) {
  return (
    <div className={`ap-kpi${tone ? ` t-${tone}` : ''}`}>
      <span className="ap-kpi-ic" aria-hidden="true">
        <Icon size={18} />
      </span>
      <b>{value}</b>
      <span>{label}</span>
    </div>
  )
}

/** Daily calls as thin bars: answered stacked under failed, one hover tooltip per day. */
function CallsChart({ series }) {
  const [hover, setHover] = useState(null)
  const max = Math.max(1, ...series.map((d) => d.calls))
  const W = 600
  const H = 150
  const step = W / series.length
  const bw = Math.max(2, Math.min(18, step - 2))
  const total = series.reduce((n, d) => n + d.calls, 0)
  const label = (d) => new Date(`${d.day}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  if (!total) return <p className="muted small ap-chart-empty">No model calls in this period yet.</p>
  const h = hover != null ? series[hover] : null
  return (
    <div className="ap-chart">
      <svg viewBox={`0 0 ${W} ${H + 18}`} role="img" aria-label={`Model calls per day, ${total} in total`}>
        {[0.5, 1].map((f) => (
          <line key={f} x1="0" x2={W} y1={H - H * f} y2={H - H * f} className="ap-grid-line" />
        ))}
        <line x1="0" x2={W} y1={H} y2={H} className="ap-axis-line" />
        {series.map((d, i) => {
          const x = i * step + (step - bw) / 2
          const okH = ((d.calls - d.errors) / max) * (H - 6)
          const badH = (d.errors / max) * (H - 6)
          return (
            <g key={d.day} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={i * step} y="0" width={step} height={H} fill="transparent" />
              {okH > 0 && <rect x={x} y={H - okH} width={bw} height={okH} rx="2" className="ap-bar-ok" />}
              {badH > 0 && (
                <rect x={x} y={H - okH - badH - (okH ? 2 : 0)} width={bw} height={badH} rx="2" className="ap-bar-bad" />
              )}
            </g>
          )
        })}
        <text x="0" y={H + 14} className="ap-axis-text">
          {label(series[0])}
        </text>
        <text x={W} y={H + 14} textAnchor="end" className="ap-axis-text">
          {label(series[series.length - 1])}
        </text>
        <text x="4" y="12" className="ap-axis-text">
          {max}
        </text>
      </svg>
      {h && (
        <div className="ap-chart-tip" style={{ left: `${((hover + 0.5) / series.length) * 100}%` }}>
          <b>{label(h)}</b>
          <span>
            {h.calls} calls · {h.errors} failed
          </span>
          <span>{fmtNum(h.tokens)} tokens</span>
        </div>
      )}
    </div>
  )
}

/** How to connect a provider: the exact environment variables, ready to copy into the server's settings. */
function SetupGuide({ open }) {
  const [pick, setPick] = useState('gemini')
  const p = PROVIDERS.find((x) => x.id === pick)
  const text = p.env.map(([k, v]) => `${k}=${v}`).join('\n')
  return (
    <details className="panel ap-setup" open={open}>
      <summary>
        <KeyRound size={15} aria-hidden="true" /> {open ? 'Connect an AI model' : 'Connect another provider'}
        <span className="muted small">Environment variables for the backend server</span>
      </summary>
      <div className="ap-tabs small" role="tablist" aria-label="Provider">
        {PROVIDERS.map((x) => (
          <button key={x.id} role="tab" aria-selected={pick === x.id} onClick={() => setPick(x.id)}>
            {x.name}
          </button>
        ))}
      </div>
      <div className="ap-setup-body">
        <div className="ap-setup-meta">
          <span className="ap-tpl-style">{p.tag}</span>
          <span className="muted small">Key: {p.key}</span>
        </div>
        <div className="ap-env">
          <pre>{text}</pre>
          <button className="btn sm" onClick={() => copy(text, `${p.name} settings`)}>
            <ClipboardCopy size={13} /> Copy
          </button>
        </div>
        <ol className="ap-setup-steps">
          <li>Create the API key at the address above.</li>
          <li>
            Hosted on Render: open the API service → <b>Environment</b>, add these variables, save, and redeploy.
            Running locally: put them in <code>backend/.env</code> and restart the server.
          </li>
          <li>Come back here and press Test connection. Keys stay on the server and are never sent to the browser.</li>
        </ol>
      </div>
    </details>
  )
}

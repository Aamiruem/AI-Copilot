import {
  Activity,
  CheckCircle2,
  FileText,
  Globe,
  KeyRound,
  Loader2,
  MessageSquareQuote,
  Pencil,
  Play,
  Plug,
  Plus,
  Power,
  RefreshCw,
  ScrollText,
  ShieldCheck,
  Terminal,
  Trash2,
  Wrench,
  X,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../lib/api'
import { timeAgo } from '../lib/agents'
import { toast } from '../lib/toast'

// Official reference servers from the MCP project; they need Node (npx) or uv (uvx) on the backend host.
const TEMPLATES = [
  {
    label: 'Filesystem',
    hint: 'Read/write files in one folder',
    value: {
      name: 'filesystem',
      transport: 'stdio',
      command: 'npx',
      args: '-y\n@modelcontextprotocol/server-filesystem\nC:/path/to/allowed/folder',
      description: 'Files and documents in an allowed folder (official reference server).',
    },
  },
  {
    label: 'Fetch',
    hint: 'Fetch web pages as markdown',
    value: {
      name: 'fetch',
      transport: 'stdio',
      command: 'uvx',
      args: 'mcp-server-fetch',
      description: 'Web content fetching (official reference server).',
    },
  },
  {
    label: 'Memory',
    hint: 'Knowledge-graph memory',
    value: {
      name: 'memory',
      transport: 'stdio',
      command: 'npx',
      args: '-y\n@modelcontextprotocol/server-memory',
      description: 'Knowledge-graph based persistent memory (official reference server).',
    },
  },
  {
    label: 'Remote (HTTP)',
    hint: 'Any Streamable HTTP server',
    value: {
      name: 'remote-server',
      transport: 'http',
      url: 'https://example.com/mcp',
      headers: [['Authorization', '']],
      description: 'Remote MCP server over Streamable HTTP.',
    },
  },
]

const EMPTY_FORM = {
  name: '',
  description: '',
  transport: 'stdio',
  command: '',
  args: '',
  url: '',
  env: [],
  headers: [],
  enabled: true,
  visibility: 'all',
  timeout_seconds: 30,
  max_retries: 1,
  rate_limit_per_minute: 60,
}

function StatusLabel({ status }) {
  const text = { online: 'Online', offline: 'Offline', error: 'Error', unknown: 'Not checked' }[status] || status
  return (
    <span className="row" style={{ gap: 6 }}>
      <span className={`status-dot ${status}`} /> <small className="muted">{text}</small>
    </span>
  )
}

function Modal({ title, icon: Icon, onClose, children, footer }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return createPortal(
    <div className="modal-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          {Icon && <Icon size={18} />}
          <h2>{title}</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

export function Mcp({ isAdmin }) {
  const [config, setConfig] = useState(null)
  const [servers, setServers] = useState(null)
  const [tab, setTab] = useState('servers')
  const [error, setError] = useState('')
  const [detailId, setDetailId] = useState(null)
  const [form, setForm] = useState(null) // {mode:'create'|'edit', server?}
  const [checking, setChecking] = useState(false)

  const load = useCallback(async () => {
    try {
      const [cfg, list] = await Promise.all([api('/api/mcp/config'), api('/api/mcp/servers')])
      setConfig(cfg)
      setServers(list)
      setError('')
    } catch (e) {
      setError(e.message)
      setServers((s) => s ?? [])
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  async function checkAll() {
    setChecking(true)
    try {
      const r = await api('/api/mcp/health-check', { method: 'POST' })
      toast.ok(`Checked ${r.checked} server${r.checked === 1 ? '' : 's'}`)
      await load()
    } catch (e) {
      toast.err(e)
    } finally {
      setChecking(false)
    }
  }

  const online = servers?.filter((s) => s.status === 'online').length ?? 0
  const toolCount = servers?.reduce((n, s) => n + s.enabled_tool_count, 0) ?? 0

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Model Context Protocol</div>
          <h1>MCP Servers</h1>
          <p className="sub">
            Connect external MCP servers so agents can use their tools, resources and prompts. Every call is
            permission-checked, rate-limited and logged; new tools need human approval until an admin relaxes them.
          </p>
        </div>
        {isAdmin && (
          <div className="row">
            <button className="btn ghost" onClick={() => void checkAll()} disabled={checking || !servers?.length}>
              {checking ? <Loader2 size={15} className="spin" /> : <Activity size={15} />} Check health
            </button>
            <button className="btn primary" onClick={() => setForm({ mode: 'create' })}>
              <Plus size={15} /> Add server
            </button>
          </div>
        )}
      </header>
      {error && <div className="alert">{error}</div>}

      <section className="kpis three">
        <Kpi label="Servers" value={servers?.length} foot={`${online} online`} />
        <Kpi label="Enabled tools" value={servers ? toolCount : undefined} foot="available to agents" />
        <Kpi
          label="Transports"
          value={config ? config.transports.join(' + ') : undefined}
          foot={config?.stdio_allowed ? `launchers: ${config.allowed_commands.join(', ')}` : 'stdio disabled here'}
        />
      </section>

      <div className="tabbar" role="tablist">
        {[
          ['servers', 'Servers', servers?.length],
          ['tools', 'Tools', toolCount],
          ['logs', 'Call log'],
        ].map(([id, label, n]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'on' : ''}
            onClick={() => setTab(id)}
          >
            {label}
            {n != null && <em>{n}</em>}
          </button>
        ))}
      </div>

      {tab === 'servers' && (
        <ServerGrid
          servers={servers}
          isAdmin={isAdmin}
          onOpen={setDetailId}
          onAdd={() => setForm({ mode: 'create' })}
        />
      )}
      {tab === 'tools' && <AllTools />}
      {tab === 'logs' && <Logs servers={servers || []} />}

      {detailId && (
        <ServerDetail
          id={detailId}
          isAdmin={isAdmin}
          onClose={() => setDetailId(null)}
          onEdit={(server) => setForm({ mode: 'edit', server })}
          onChanged={load}
          onDeleted={() => {
            setDetailId(null)
            void load()
          }}
        />
      )}
      {form && (
        <ServerForm
          mode={form.mode}
          server={form.server}
          config={config}
          onClose={() => setForm(null)}
          onSaved={(server, created) => {
            setForm(null)
            void load()
            if (created) setDetailId(server.id)
          }}
        />
      )}
    </div>
  )
}

function Kpi({ label, value, foot }) {
  return (
    <div className="kpi">
      <div className="kpi-top">
        <span className="muted small">{label}</span>
      </div>
      <div className="kpi-val">
        {value ?? <span className="skeleton" style={{ display: 'block', height: 26, width: 70 }} />}
      </div>
      <div className="kpi-foot">{foot}</div>
    </div>
  )
}

function ServerGrid({ servers, isAdmin, onOpen, onAdd }) {
  if (servers === null) {
    return (
      <div className="card-grid">
        {[0, 1, 2].map((i) => (
          <div key={i} className="skeleton" style={{ height: 150 }} />
        ))}
      </div>
    )
  }
  if (servers.length === 0) {
    return (
      <div className="panel empty">
        <Plug size={28} />
        <b>No MCP servers connected yet</b>
        <span>
          {isAdmin
            ? 'Add a server to give agents new tools: files, GitHub, databases, browsers, calendars and more.'
            : 'An administrator can connect MCP servers here. You will see them once they are added.'}
        </span>
        {isAdmin && (
          <button className="btn primary" onClick={onAdd}>
            <Plus size={15} /> Add your first server
          </button>
        )}
      </div>
    )
  }
  return (
    <div className="card-grid">
      {servers.map((s) => (
        <button key={s.id} className="panel server-card lift" onClick={() => onOpen(s.id)}>
          <div className="server-card-head">
            {s.transport === 'http' ? <Globe size={17} /> : <Terminal size={17} />}
            <b>{s.name}</b>
            <span className="spacer" />
            <StatusLabel status={s.status} />
          </div>
          {s.description && <small className="muted">{s.description}</small>}
          <div className="server-meta">
            <span>
              <Wrench size={12} /> {s.enabled_tool_count}/{s.tool_count} tools
            </span>
            <span>
              <FileText size={12} /> {s.resource_count} resources
            </span>
            <span>
              <MessageSquareQuote size={12} /> {s.prompt_count} prompts
            </span>
            {s.status === 'online' && s.latency_ms > 0 && <span>ping {s.latency_ms} ms</span>}
            {!s.enabled && <span className="amber-t">disabled</span>}
            {s.visibility === 'admin' && (
              <span>
                <ShieldCheck size={12} /> admins only
              </span>
            )}
          </div>
          {s.last_error && s.status !== 'online' && <div className="err-text">{s.last_error.slice(0, 180)}</div>}
          <small className="muted">
            {s.last_checked_at ? `Checked ${timeAgo(s.last_checked_at)}` : 'Never checked'}
            {s.server_name && ` · ${s.server_name} ${s.server_version}`}
          </small>
        </button>
      ))}
    </div>
  )
}

function ServerDetail({ id, isAdmin, onClose, onEdit, onChanged, onDeleted }) {
  const [server, setServer] = useState(null)
  const [tab, setTab] = useState('tools')
  const [busy, setBusy] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [runTool, setRunTool] = useState(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      setServer(await api(`/api/mcp/servers/${id}`))
    } catch (e) {
      setError(e.message)
    }
  }, [id])
  useEffect(() => {
    void load()
  }, [load])

  async function action(name, fn) {
    setBusy(name)
    try {
      await fn()
      await load()
      onChanged()
    } catch (e) {
      toast.err(e)
      await load()
    } finally {
      setBusy('')
    }
  }

  const refresh = () =>
    action('refresh', async () => {
      const r = await api(`/api/mcp/servers/${id}/refresh`, { method: 'POST', json: {} })
      const s = r.summary
      toast.ok(`Discovered ${s.tools} tools, ${s.resources} resources, ${s.prompts} prompts (${s.ms} ms)`)
    })
  const ping = () =>
    action('ping', async () => {
      const r = await api(`/api/mcp/servers/${id}/ping`, { method: 'POST', json: {} })
      if (r.status === 'online') toast.ok(`Online · ${r.latency_ms} ms`)
      else toast.err(r.error || `Server is ${r.status}`)
    })
  const toggleEnabled = () =>
    action('enable', async () => {
      await api(`/api/mcp/servers/${id}`, { method: 'PATCH', json: { enabled: !server.enabled } })
      toast.ok(server.enabled ? 'Server disabled' : 'Server enabled')
    })
  async function remove() {
    setBusy('delete')
    try {
      await api(`/api/mcp/servers/${id}`, { method: 'DELETE' })
      toast.ok(`Deleted ${server.name}`)
      onDeleted()
    } catch (e) {
      toast.err(e)
      setBusy('')
    }
  }
  async function setToolFlag(tool, patch) {
    try {
      const updated = await api(`/api/mcp/tools/${tool.id}`, { method: 'PATCH', json: patch })
      setServer((s) => ({ ...s, tools: s.tools.map((t) => (t.id === tool.id ? updated : t)) }))
      onChanged()
    } catch (e) {
      toast.err(e)
    }
  }

  const footer = isAdmin && server && (
    <>
      {confirmDelete ? (
        <>
          <span className="muted small" style={{ alignSelf: 'center' }}>
            Delete {server.name} and its tool settings?
          </span>
          <button className="btn ghost" onClick={() => setConfirmDelete(false)}>
            Keep
          </button>
          <button className="btn danger" onClick={() => void remove()} disabled={busy === 'delete'}>
            {busy === 'delete' ? <Loader2 size={15} className="spin" /> : <Trash2 size={15} />} Delete
          </button>
        </>
      ) : (
        <>
          <button className="btn ghost" onClick={() => setConfirmDelete(true)}>
            <Trash2 size={15} /> Delete
          </button>
          <span className="spacer" />
          <button className="btn ghost" onClick={() => void toggleEnabled()} disabled={!!busy}>
            <Power size={15} /> {server.enabled ? 'Disable' : 'Enable'}
          </button>
          <button className="btn ghost" onClick={() => onEdit(server)}>
            <Pencil size={15} /> Edit
          </button>
          <button className="btn primary" onClick={() => void refresh()} disabled={!!busy || !server.enabled}>
            {busy === 'refresh' ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />} Discover tools
          </button>
        </>
      )}
    </>
  )

  return (
    <Modal title={server?.name || 'MCP server'} icon={Plug} onClose={onClose} footer={footer}>
      {error && <div className="alert">{error}</div>}
      {!server ? (
        <div className="skeleton" style={{ height: 160 }} />
      ) : (
        <>
          <div className="row between">
            <StatusLabel status={server.status} />
            <button className="btn ghost sm" onClick={() => void ping()} disabled={!!busy || !server.enabled}>
              {busy === 'ping' ? <Loader2 size={14} className="spin" /> : <Activity size={14} />} Test connection
            </button>
          </div>
          {server.last_error && server.status !== 'online' && <pre className="pre err-text">{server.last_error}</pre>}
          {server.secrets_error && <div className="alert">{server.secrets_error}</div>}
          <dl className="kv">
            <dt>Transport</dt>
            <dd>{server.transport === 'http' ? `Streamable HTTP · ${server.url ?? ''}` : 'stdio (local process)'}</dd>
            {isAdmin && server.transport === 'stdio' && (
              <>
                <dt>Command</dt>
                <dd className="mono">{[server.command, ...(server.args || [])].join(' ')}</dd>
              </>
            )}
            {isAdmin && (server.env_keys?.length > 0 || server.header_keys?.length > 0) && (
              <>
                <dt>Secrets</dt>
                <dd>
                  <KeyRound size={12} /> {[...server.env_keys, ...server.header_keys].join(', ')} (encrypted)
                </dd>
              </>
            )}
            {server.server_name && (
              <>
                <dt>Server</dt>
                <dd>
                  {server.server_name} {server.server_version} · protocol {server.protocol}
                </dd>
              </>
            )}
            <dt>Limits</dt>
            <dd>
              timeout {server.timeout_seconds}s · {server.max_retries} retries · {server.rate_limit_per_minute}/min
            </dd>
            <dt>Access</dt>
            <dd>{server.visibility === 'admin' ? 'Administrators only' : 'All signed-in users'}</dd>
          </dl>
          {server.instructions && (
            <details>
              <summary className="muted small">Server instructions</summary>
              <pre className="pre">{server.instructions}</pre>
            </details>
          )}
          <div className="tabbar">
            {[
              ['tools', 'Tools', server.tools.length],
              ['resources', 'Resources', server.resources.length],
              ['prompts', 'Prompts', server.prompts.length],
              ['logs', 'Logs'],
            ].map(([t, label, n]) => (
              <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
                {label}
                {n != null && <em>{n}</em>}
              </button>
            ))}
          </div>
          {tab === 'tools' &&
            (server.tools.length === 0 ? (
              <p className="muted small">
                No tools discovered yet.{' '}
                {isAdmin ? 'Use “Discover tools” to connect and list them.' : 'An admin needs to run discovery.'}
              </p>
            ) : (
              <div className="panel" style={{ padding: 0 }}>
                {server.tools.map((t) => (
                  <div key={t.id} className="list-row">
                    <Wrench size={15} className="muted" style={{ marginTop: 3 }} />
                    <div className="grow">
                      <b className="mono">{t.name}</b>
                      <small className="muted">{t.description || t.title || 'No description'}</small>
                      {t.annotations?.readOnlyHint && <small className="muted"> · server says: read-only</small>}
                      {t.annotations?.destructiveHint && <small className="amber-t"> · server says: destructive</small>}
                      {isAdmin && (
                        <div className="row" style={{ marginTop: 8, gap: 16 }}>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={t.enabled}
                              onChange={(e) => void setToolFlag(t, { enabled: e.target.checked })}
                            />
                            Enabled
                          </label>
                          <label className="toggle" title="When agents call this tool, a person must approve first">
                            <input
                              type="checkbox"
                              checked={t.requires_approval}
                              onChange={(e) => void setToolFlag(t, { requires_approval: e.target.checked })}
                            />
                            Agents need approval
                          </label>
                        </div>
                      )}
                    </div>
                    <button
                      className="btn ghost sm"
                      disabled={!t.enabled || !server.enabled}
                      onClick={() => setRunTool(t)}
                      title={t.enabled ? 'Run this tool now' : 'Tool is disabled'}
                    >
                      <Play size={14} /> Run
                    </button>
                  </div>
                ))}
              </div>
            ))}
          {tab === 'resources' && <Resources server={server} />}
          {tab === 'prompts' && <Prompts server={server} />}
          {tab === 'logs' && <Logs serverId={server.id} compact />}
        </>
      )}
      {runTool && <ToolRunner server={server} tool={runTool} onClose={() => setRunTool(null)} />}
    </Modal>
  )
}

function fieldDefault(prop) {
  if (prop.default !== undefined)
    return prop.type === 'object' || prop.type === 'array' ? JSON.stringify(prop.default) : prop.default
  if (prop.type === 'boolean') return false
  return ''
}

function ToolRunner({ server, tool, onClose }) {
  const schema = tool.input_schema || {}
  const props = schema.properties || {}
  const required = new Set(schema.required || [])
  const [values, setValues] = useState(() =>
    Object.fromEntries(Object.entries(props).map(([k, p]) => [k, fieldDefault(p)])),
  )
  const [raw, setRaw] = useState(false)
  const [rawText, setRawText] = useState('{}')
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')

  function build() {
    if (raw) return JSON.parse(rawText || '{}')
    const out = {}
    for (const [k, p] of Object.entries(props)) {
      const v = values[k]
      if (v === '' || v === undefined) {
        if (required.has(k)) throw new Error(`“${k}” is required`)
        continue
      }
      if (p.type === 'integer') out[k] = parseInt(v, 10)
      else if (p.type === 'number') out[k] = Number(v)
      else if (p.type === 'object' || p.type === 'array') out[k] = JSON.parse(v)
      else out[k] = v
    }
    return out
  }

  async function run(e) {
    e.preventDefault()
    setError('')
    let args
    try {
      args = build()
    } catch (err) {
      setError(err instanceof SyntaxError ? `Invalid JSON: ${err.message}` : err.message)
      return
    }
    setRunning(true)
    setResult(null)
    try {
      const r = await api(`/api/mcp/servers/${server.id}/tools/${encodeURIComponent(tool.name)}/call`, {
        method: 'POST',
        json: { arguments: args },
      })
      setResult(r)
    } catch (err) {
      setError(err.message)
    } finally {
      setRunning(false)
    }
  }

  return (
    <Modal
      title={`Run ${tool.name}`}
      icon={Play}
      onClose={onClose}
      footer={
        <>
          <label className="toggle" style={{ marginRight: 'auto' }}>
            <input
              type="checkbox"
              checked={raw}
              onChange={(e) => {
                if (e.target.checked) {
                  try {
                    setRawText(JSON.stringify(build(), null, 2))
                  } catch {
                    setRawText('{}')
                  }
                }
                setRaw(e.target.checked)
              }}
            />
            Raw JSON
          </label>
          <button className="btn ghost" onClick={onClose}>
            Close
          </button>
          <button className="btn primary" form="tool-run" disabled={running}>
            {running ? <Loader2 size={15} className="spin" /> : <Play size={15} />} Run tool
          </button>
        </>
      }
    >
      {tool.description && (
        <p className="muted small" style={{ margin: 0 }}>
          {tool.description}
        </p>
      )}
      <form id="tool-run" className="form-grid" onSubmit={run}>
        {raw ? (
          <label className="field full">
            <span>Arguments (JSON)</span>
            <textarea rows={8} className="mono" value={rawText} onChange={(e) => setRawText(e.target.value)} />
          </label>
        ) : Object.keys(props).length === 0 ? (
          <p className="muted small full">This tool takes no arguments.</p>
        ) : (
          Object.entries(props).map(([k, p]) => (
            <label
              key={k}
              className={`field ${p.type === 'object' || p.type === 'array' || (p.type === 'string' && !p.enum) ? 'full' : ''}`}
            >
              <span>
                {p.title || k}
                {required.has(k) && <b className="amber-t">*</b>}
                <small className="muted"> {p.type || 'any'}</small>
              </span>
              {p.enum ? (
                <select value={values[k]} onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))}>
                  <option value="">—</option>
                  {p.enum.map((o) => (
                    <option key={String(o)} value={o}>
                      {String(o)}
                    </option>
                  ))}
                </select>
              ) : p.type === 'boolean' ? (
                <span className="toggle">
                  <input
                    type="checkbox"
                    checked={!!values[k]}
                    onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.checked }))}
                  />
                  {values[k] ? 'true' : 'false'}
                </span>
              ) : p.type === 'integer' || p.type === 'number' ? (
                <input
                  type="number"
                  step={p.type === 'integer' ? 1 : 'any'}
                  value={values[k]}
                  onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))}
                />
              ) : p.type === 'object' || p.type === 'array' ? (
                <textarea
                  rows={3}
                  className="mono"
                  placeholder={p.type === 'array' ? '[ ]' : '{ }'}
                  value={values[k]}
                  onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))}
                />
              ) : (
                <input value={values[k]} onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))} />
              )}
              {p.description && <small className="muted">{p.description}</small>}
            </label>
          ))
        )}
      </form>
      {error && <div className="alert">{error}</div>}
      {result && <ToolResult result={result} />}
    </Modal>
  )
}

function ToolResult({ result }) {
  return (
    <div className="stack">
      <div className="row">
        {result.is_error ? (
          <span className="row red-t" style={{ gap: 6, color: 'var(--red)' }}>
            <XCircle size={15} /> The tool reported an error
          </span>
        ) : (
          <span className="row" style={{ gap: 6, color: 'var(--green)' }}>
            <CheckCircle2 size={15} /> Success
          </span>
        )}
        <small className="muted">{result.ms} ms</small>
      </div>
      {result.content.map((c, i) =>
        c.type === 'image' ? (
          <img key={i} src={`data:${c.mime_type};base64,${c.data}`} alt={`Image returned by the tool (${i + 1})`} />
        ) : c.type === 'text' ? (
          <pre key={i} className="pre">
            {c.text}
          </pre>
        ) : (
          <pre key={i} className="pre">
            {JSON.stringify(c, null, 2)}
          </pre>
        ),
      )}
      {result.structured != null && (
        <details>
          <summary className="muted small">Structured output</summary>
          <pre className="pre">{JSON.stringify(result.structured, null, 2)}</pre>
        </details>
      )}
    </div>
  )
}

function Resources({ server }) {
  const [open, setOpen] = useState(null)
  const [content, setContent] = useState({})
  const [busy, setBusy] = useState('')
  async function read(uri) {
    setOpen(uri)
    if (content[uri]) return
    setBusy(uri)
    try {
      const r = await api(`/api/mcp/servers/${server.id}/resources/read`, { method: 'POST', json: { uri } })
      setContent((c) => ({ ...c, [uri]: r }))
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  if (!server.resources.length) return <p className="muted small">This server publishes no resources.</p>
  return (
    <div className="panel" style={{ padding: 0 }}>
      {server.resources.map((r) => (
        <div key={r.uri} className="list-row">
          <FileText size={15} className="muted" style={{ marginTop: 3 }} />
          <div className="grow">
            <b>{r.title || r.name}</b>
            <small className="muted mono">{r.uri}</small>
            {r.description && <small className="muted"> · {r.description}</small>}
            {open === r.uri &&
              content[r.uri]?.contents.map((c, i) => (
                <pre key={i} className="pre" style={{ marginTop: 8 }}>
                  {c.text ?? `[binary ${c.mime_type || 'content'}, ${c.blob?.length ?? 0} base64 chars]`}
                </pre>
              ))}
          </div>
          <button className="btn ghost sm" onClick={() => void read(r.uri)} disabled={busy === r.uri}>
            {busy === r.uri ? <Loader2 size={14} className="spin" /> : <FileText size={14} />} Read
          </button>
        </div>
      ))}
    </div>
  )
}

function Prompts({ server }) {
  const [active, setActive] = useState(null)
  const [args, setArgs] = useState({})
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  async function get(e) {
    e.preventDefault()
    setBusy(true)
    setResult(null)
    try {
      setResult(
        await api(`/api/mcp/servers/${server.id}/prompts/get`, {
          method: 'POST',
          json: { name: active.name, arguments: args },
        }),
      )
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy(false)
    }
  }
  if (!server.prompts.length) return <p className="muted small">This server publishes no prompt templates.</p>
  return (
    <div className="stack">
      <div className="row">
        {server.prompts.map((p) => (
          <button
            key={p.name}
            className={`pill-btn ${active?.name === p.name ? 'on' : ''}`}
            onClick={() => {
              setActive(p)
              setArgs({})
              setResult(null)
            }}
          >
            {p.title || p.name}
          </button>
        ))}
      </div>
      {active && (
        <form className="form-grid" onSubmit={get}>
          {active.description && (
            <p className="muted small full" style={{ margin: 0 }}>
              {active.description}
            </p>
          )}
          {active.arguments.map((a) => (
            <label key={a.name} className="field">
              <span>
                {a.name}
                {a.required && <b className="amber-t">*</b>}
              </span>
              <input
                required={a.required}
                value={args[a.name] || ''}
                onChange={(e) => setArgs((v) => ({ ...v, [a.name]: e.target.value }))}
              />
              {a.description && <small className="muted">{a.description}</small>}
            </label>
          ))}
          <div className="full">
            <button className="btn primary sm" disabled={busy}>
              {busy ? <Loader2 size={14} className="spin" /> : <MessageSquareQuote size={14} />} Get prompt
            </button>
          </div>
        </form>
      )}
      {result?.messages.map((m, i) => (
        <pre key={i} className="pre">
          <b>{m.role}:</b> {m.content.text ?? JSON.stringify(m.content)}
        </pre>
      ))}
    </div>
  )
}

function AllTools() {
  const [tools, setTools] = useState(null)
  const [run, setRun] = useState(null)
  const [q, setQ] = useState('')
  useEffect(() => {
    api('/api/mcp/tools')
      .then(setTools)
      .catch((e) => {
        toast.err(e)
        setTools([])
      })
  }, [])
  const shown = useMemo(
    () =>
      (tools || []).filter((t) =>
        `${t.name} ${t.server_name} ${t.description}`.toLowerCase().includes(q.trim().toLowerCase()),
      ),
    [tools, q],
  )
  if (tools === null) return <div className="skeleton" style={{ height: 180 }} />
  return (
    <div className="stack">
      <input placeholder="Filter tools…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter tools" />
      {shown.length === 0 ? (
        <div className="panel empty">
          <Wrench size={24} />
          <b>No tools available</b>
          <span>Connect a server and run discovery to see its tools here.</span>
        </div>
      ) : (
        <div className="panel" style={{ padding: 0 }}>
          {shown.map((t) => (
            <div key={t.id} className="list-row">
              <span className={`status-dot ${t.server_status}`} style={{ marginTop: 6 }} />
              <div className="grow">
                <b className="mono">
                  {t.name} <small className="muted">· {t.server_name}</small>
                </b>
                <small className="muted">{t.description || 'No description'}</small>
                {t.requires_approval && <small className="amber-t"> · agents need approval</small>}
              </div>
              <button className="btn ghost sm" onClick={() => setRun(t)}>
                <Play size={14} /> Run
              </button>
            </div>
          ))}
        </div>
      )}
      {run && <ToolRunner server={{ id: run.server_id }} tool={run} onClose={() => setRun(null)} />}
    </div>
  )
}

function Logs({ serverId, servers = [], compact = false }) {
  const [logs, setLogs] = useState(null)
  const [status, setStatus] = useState('')
  const [server, setServer] = useState(serverId || '')
  const [open, setOpen] = useState(null)
  const load = useCallback(() => {
    const params = new URLSearchParams({ limit: compact ? '30' : '200' })
    if (status) params.set('status', status)
    if (server) params.set('server_id', server)
    api(`/api/mcp/logs?${params}`)
      .then(setLogs)
      .catch((e) => {
        toast.err(e)
        setLogs([])
      })
  }, [status, server, compact])
  useEffect(load, [load])
  return (
    <div className="stack">
      <div className="row">
        {!compact && (
          <select value={server} onChange={(e) => setServer(e.target.value)} aria-label="Server">
            <option value="">All servers</option>
            {servers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">Any status</option>
          {['ok', 'error', 'denied', 'timeout', 'rate_limited', 'unreachable'].map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <button className="btn ghost sm" onClick={load}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>
      {logs === null ? (
        <div className="skeleton" style={{ height: 120 }} />
      ) : logs.length === 0 ? (
        <div className="panel empty">
          <ScrollText size={22} />
          <span>No calls logged yet.</span>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>When</th>
                {!compact && <th>Server</th>}
                <th>Operation</th>
                <th>By</th>
                <th>Status</th>
                <th>Time</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id} onClick={() => setOpen(open === l.id ? null : l.id)} style={{ cursor: 'pointer' }}>
                  <td className="nowrap">{timeAgo(l.created_at)}</td>
                  {!compact && <td>{l.server_name}</td>}
                  <td>
                    <span className="mono">
                      {l.operation}: {l.target}
                    </span>
                    {open === l.id && (
                      <div className="stack" style={{ marginTop: 8 }}>
                        {l.arguments && <pre className="pre">args: {l.arguments}</pre>}
                        {l.output && <pre className="pre">{l.output}</pre>}
                        {l.error && <pre className="pre err-text">{l.error}</pre>}
                      </div>
                    )}
                  </td>
                  <td>{l.actor}</td>
                  <td>
                    <span className={`state ${l.status === 'ok' ? 'on' : 'bad'}`} style={{ marginLeft: 0 }}>
                      {l.status}
                    </span>
                  </td>
                  <td className="nowrap">{l.duration_ms} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function pairs(list) {
  return Object.fromEntries(list.filter(([k]) => k.trim()).map(([k, v]) => [k.trim(), v]))
}

function ServerForm({ mode, server, config, onClose, onSaved }) {
  const editing = mode === 'edit'
  const [form, setForm] = useState(() =>
    editing
      ? {
          ...EMPTY_FORM,
          ...server,
          args: (server.args || []).join('\n'),
          url: server.url || '',
          command: server.command || '',
          env: (server.env_keys || []).map((k) => [k, '']),
          headers: (server.header_keys || []).map((k) => [k, '']),
        }
      : { ...EMPTY_FORM, transport: config?.stdio_allowed ? 'stdio' : 'http' },
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))
  const transports = config?.transports || ['stdio', 'http']

  async function submit(e) {
    e.preventDefault()
    setSaving(true)
    setError('')
    const body = {
      name: form.name.trim(),
      description: form.description,
      transport: form.transport,
      command: form.transport === 'stdio' ? form.command.trim() : '',
      args:
        form.transport === 'stdio'
          ? form.args
              .split('\n')
              .map((a) => a.trim())
              .filter(Boolean)
          : [],
      url: form.transport === 'http' ? form.url.trim() : '',
      env: pairs(form.env),
      headers: pairs(form.headers),
      enabled: form.enabled,
      visibility: form.visibility,
      timeout_seconds: Number(form.timeout_seconds),
      max_retries: Number(form.max_retries),
      rate_limit_per_minute: Number(form.rate_limit_per_minute),
    }
    try {
      const saved = editing
        ? await api(`/api/mcp/servers/${server.id}`, { method: 'PATCH', json: body })
        : await api('/api/mcp/servers', { method: 'POST', json: body })
      toast.ok(editing ? 'Server updated' : `Added ${saved.name}`)
      if (!editing && saved.enabled) {
        try {
          const r = await api(`/api/mcp/servers/${saved.id}/refresh`, { method: 'POST', json: {} })
          toast.ok(`Connected · ${r.summary.tools} tools discovered`)
        } catch (err) {
          toast.err(`Saved, but connecting failed: ${err.message}`)
        }
      }
      onSaved(saved, !editing)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title={editing ? `Edit ${server.name}` : 'Add MCP server'}
      icon={Plug}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" form="mcp-form" disabled={saving}>
            {saving ? <Loader2 size={15} className="spin" /> : <CheckCircle2 size={15} />}{' '}
            {editing ? 'Save changes' : 'Add & connect'}
          </button>
        </>
      }
    >
      {!editing && (
        <div className="stack">
          <small className="muted">Start from a template (official MCP servers; needs Node or uv on the server):</small>
          <div className="row">
            {TEMPLATES.filter((t) => transports.includes(t.value.transport)).map((t) => (
              <button
                key={t.label}
                type="button"
                className="pill-btn"
                title={t.hint}
                onClick={() =>
                  set({ ...EMPTY_FORM, ...t.value, env: t.value.env || [], headers: t.value.headers || [] })
                }
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      )}
      <form id="mcp-form" className="form-grid" onSubmit={submit}>
        <label className="field">
          <span>Name *</span>
          <input required value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="github" />
        </label>
        <div className="field">
          <span id="mcp-transport-label">Transport</span>
          <div className="seg" role="radiogroup" aria-labelledby="mcp-transport-label">
            {transports.map((t) => (
              <button
                type="button"
                key={t}
                role="radio"
                aria-checked={form.transport === t}
                className={form.transport === t ? 'on' : ''}
                onClick={() => set({ transport: t })}
              >
                {t === 'stdio' ? 'stdio (local)' : 'HTTP (remote)'}
              </button>
            ))}
          </div>
        </div>
        <label className="field full">
          <span>Description</span>
          <input value={form.description} onChange={(e) => set({ description: e.target.value })} />
        </label>
        {form.transport === 'stdio' ? (
          <>
            <label className="field">
              <span>Command *</span>
              <input
                required
                value={form.command}
                onChange={(e) => set({ command: e.target.value })}
                placeholder="npx"
              />
              <small className="muted">Allowed: {config?.allowed_commands?.join(', ')}</small>
            </label>
            <label className="field">
              <span>Arguments (one per line)</span>
              <textarea rows={3} className="mono" value={form.args} onChange={(e) => set({ args: e.target.value })} />
            </label>
            <PairEditor
              label="Environment variables (encrypted)"
              list={form.env}
              onChange={(env) => set({ env })}
              editing={editing}
              keyPlaceholder="GITHUB_TOKEN"
            />
          </>
        ) : (
          <>
            <label className="field full">
              <span>Server URL *</span>
              <input
                required
                type="url"
                value={form.url}
                onChange={(e) => set({ url: e.target.value })}
                placeholder="https://example.com/mcp"
              />
            </label>
            <PairEditor
              label="HTTP headers (encrypted)"
              list={form.headers}
              onChange={(headers) => set({ headers })}
              editing={editing}
              keyPlaceholder="Authorization"
            />
          </>
        )}
        <label className="field">
          <span>Timeout (seconds)</span>
          <input
            type="number"
            min={1}
            max={300}
            value={form.timeout_seconds}
            onChange={(e) => set({ timeout_seconds: e.target.value })}
          />
        </label>
        <label className="field">
          <span>Retries on connection failure</span>
          <input
            type="number"
            min={0}
            max={5}
            value={form.max_retries}
            onChange={(e) => set({ max_retries: e.target.value })}
          />
        </label>
        <label className="field">
          <span>Rate limit (calls / minute)</span>
          <input
            type="number"
            min={1}
            max={1000}
            value={form.rate_limit_per_minute}
            onChange={(e) => set({ rate_limit_per_minute: e.target.value })}
          />
        </label>
        <label className="field">
          <span>Who can use it</span>
          <select value={form.visibility} onChange={(e) => set({ visibility: e.target.value })}>
            <option value="all">All signed-in users</option>
            <option value="admin">Administrators only</option>
          </select>
        </label>
        <label className="toggle full">
          <input type="checkbox" checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
          Enabled
        </label>
      </form>
      {error && <div className="alert">{error}</div>}
    </Modal>
  )
}

function PairEditor({ label, list, onChange, editing, keyPlaceholder }) {
  const update = (i, j, v) => onChange(list.map((row, n) => (n === i ? (j === 0 ? [v, row[1]] : [row[0], v]) : row)))
  return (
    <div className="field full">
      <span>{label}</span>
      {list.map(([k, v], i) => (
        <div key={i} className="pair-row">
          <input
            value={k}
            onChange={(e) => update(i, 0, e.target.value)}
            placeholder={keyPlaceholder}
            aria-label="Name"
          />
          <input
            type="password"
            autoComplete="new-password"
            value={v}
            onChange={(e) => update(i, 1, e.target.value)}
            placeholder={editing && k ? '•••• stored — leave blank to keep' : 'value'}
            aria-label={`Value for ${k || 'entry'}`}
          />
          <button
            type="button"
            className="icon-btn"
            aria-label="Remove"
            onClick={() => onChange(list.filter((_, n) => n !== i))}
          >
            <X size={15} />
          </button>
        </div>
      ))}
      <div>
        <button type="button" className="btn ghost sm" onClick={() => onChange([...list, ['', '']])}>
          <Plus size={14} /> Add
        </button>
      </div>
    </div>
  )
}

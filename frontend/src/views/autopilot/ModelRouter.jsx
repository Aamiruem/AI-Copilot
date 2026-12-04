import { Activity, AlertTriangle, CheckCircle2, Cpu, Loader2, Route, Save, XCircle } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { autopilot } from '../../lib/autopilot'
import { toast } from '../../lib/toast'
import './autopilot.css'

/** Model router: which connected model serves each Autopilot task, with real usage and a live health check. */
export function ModelRouter() {
  const [data, setData] = useState(null)
  const [routes, setRoutes] = useState({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [health, setHealth] = useState(null)

  const load = useCallback(
    () =>
      autopilot
        .router()
        .then((d) => {
          setData(d)
          setRoutes(Object.fromEntries(d.tasks.map((t) => [t.task, t.route])))
          setError('')
        })
        .catch((e) => setError(e.message)),
    [],
  )
  useEffect(() => {
    load()
  }, [load])

  async function save() {
    setBusy('save')
    try {
      const d = await autopilot.saveRoutes(routes)
      setData(d)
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

  if (error)
    return (
      <div className="ap-alert" role="alert">
        <AlertTriangle size={16} /> {error}
      </div>
    )
  if (!data) return <p className="muted">Loading the model router…</p>
  const connected = data.models.length > 0
  const changed = data.tasks.some((t) => (routes[t.task] || '') !== (t.route || ''))
  return (
    <div className="ap">
      <header className="ap-pagehead">
        <div>
          <h1>Model router</h1>
          <p className="muted">
            Picks the best connected model for each kind of work, falls back to the server default on errors, and
            records latency, tokens and cost. Only models this server really offers are listed.
          </p>
        </div>
      </header>

      <section className={`ap-conn ${connected ? 'ok' : 'off'}`}>
        <Cpu size={22} aria-hidden="true" />
        <div>
          <b>{connected ? `Connected: ${data.provider}` : 'No AI model connected (demo mode)'}</b>
          <p>
            {connected
              ? `Default model ${data.default}${data.fallback ? `, fallback ${data.fallback}` : ''}. ${data.models.length} model(s) offered.`
              : data.note ||
                'Set LLM_PROVIDER, LLM_BASE_URL, LLM_API_KEY and LLM_MODEL on the server (free options: Groq, Google Gemini, OpenRouter, or a local Ollama).'}
          </p>
        </div>
        {data.can_check && (
          <button className="btn" onClick={check} disabled={busy === 'check'}>
            {busy === 'check' ? <Loader2 size={15} className="ap-spin" /> : <Activity size={15} />} Test connection
          </button>
        )}
      </section>
      {health && (
        <div className={`ap-note ${health.chat?.ok ? 'ok' : ''}`}>
          {health.chat?.ok ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
          <div>
            {health.chat?.ok
              ? `${health.chat.model} answered in ${health.chat.latency_ms} ms.`
              : `Model check failed: ${health.chat?.detail}`}{' '}
            {health.embeddings && `Embeddings: ${health.embeddings.ok ? 'ok' : health.embeddings.detail}`}
          </div>
        </div>
      )}

      <section className="panel">
        <div className="panel-head">
          <h3>
            <Route size={14} /> Task routing
          </h3>
          <button className="btn sm primary" onClick={save} disabled={!changed || busy === 'save'}>
            {busy === 'save' ? <Loader2 size={13} className="ap-spin" /> : <Save size={13} />} Save
          </button>
        </div>
        <div className="ap-table-wrap">
          <table className="ap-table">
            <thead>
              <tr>
                <th>Task</th>
                <th>Prefers</th>
                <th>Your choice</th>
                <th>Model in use</th>
              </tr>
            </thead>
            <tbody>
              {data.tasks.map((t) => (
                <tr key={t.task}>
                  <td>
                    <b>{t.label}</b>
                  </td>
                  <td className="muted small">{t.prefers.slice(0, 3).join(' → ')}</td>
                  <td>
                    <select
                      value={routes[t.task] || ''}
                      disabled={!connected}
                      aria-label={`Model for ${t.label}`}
                      onChange={(e) => setRoutes((r) => ({ ...r, [t.task]: e.target.value }))}
                    >
                      <option value="">Automatic</option>
                      {data.models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.id}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    {t.model ? <code>{t.model}</code> : <span className="muted">demo mode</span>}
                    <small className="ap-why">{t.reason}</small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="ap-cols">
        <section className="panel">
          <div className="panel-head">
            <h3>Available models</h3>
          </div>
          {connected ? (
            <ul className="ap-models">
              {data.models.map((m) => (
                <li key={m.id}>
                  <code>{m.id}</code>
                  <span className="ap-kind">{m.kind}</span>
                  <small className="muted">{m.source}</small>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted small">None. The Autopilot builds starter templates until a model is connected.</p>
          )}
        </section>
        <section className="panel">
          <div className="panel-head">
            <h3>Usage (last 30 days)</h3>
          </div>
          {data.stats.length ? (
            <div className="ap-table-wrap">
              <table className="ap-table">
                <thead>
                  <tr>
                    <th>Model</th>
                    <th>Calls</th>
                    <th>Errors</th>
                    <th>Avg latency</th>
                    <th>Tokens</th>
                    <th>Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {data.stats.map((s) => (
                    <tr key={s.model}>
                      <td>
                        <code>{s.model}</code>
                      </td>
                      <td>{s.calls}</td>
                      <td className={s.errors ? 'ap-bad' : ''}>{s.errors}</td>
                      <td>{(s.avg_latency_ms / 1000).toFixed(1)} s</td>
                      <td>{(s.tokens_in + s.tokens_out).toLocaleString()}</td>
                      <td>{s.cost ? `$${s.cost.toFixed(4)}` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted small">No Autopilot model calls yet.</p>
          )}
        </section>
      </div>
    </div>
  )
}

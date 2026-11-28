import { Activity, BrainCircuit, CheckCircle2, Cpu, Layers, Loader2, Save, XCircle } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { toast } from '../lib/toast'

const SETUP = `# backend/.env — pick one provider, then restart the backend

# Local and free (Ollama):  ollama pull llama3.1
LLM_PROVIDER=openai
LLM_BASE_URL=http://localhost:11434/v1
LLM_API_KEY=ollama
LLM_MODEL=llama3.1

# OpenAI-compatible cloud (OpenAI, Groq, OpenRouter, ...):
# LLM_PROVIDER=openai
# LLM_BASE_URL=https://api.openai.com/v1
# LLM_API_KEY=sk-...
# LLM_MODEL=gpt-4o-mini

# Anthropic:
# LLM_PROVIDER=anthropic
# LLM_BASE_URL=https://api.anthropic.com/v1
# LLM_API_KEY=sk-ant-...
# LLM_MODEL=claude-sonnet-5-5

# Optional fallback when the primary fails, and embeddings for semantic search:
# LLM_FALLBACK_PROVIDER=openai
# LLM_FALLBACK_BASE_URL=http://localhost:11434/v1
# LLM_FALLBACK_MODEL=llama3.1
# EMBEDDING_MODEL=nomic-embed-text`

export function Models({ system, isAdmin }) {
  const [agents, setAgents] = useState(null)
  const [health, setHealth] = useState(null)
  const [testing, setTesting] = useState(false)
  const [drafts, setDrafts] = useState({})
  const [saving, setSaving] = useState('')
  const ms = system?.model_settings || {}

  const load = useCallback(() => {
    api('/api/agent-center')
      .then(setAgents)
      .catch((e) => {
        toast.err(e)
        setAgents([])
      })
  }, [])
  useEffect(load, [load])

  async function test() {
    setTesting(true)
    try {
      const r = await api('/api/admin/llm-health', { method: 'POST' })
      setHealth(r)
      if (r.chat?.ok) toast.ok(`Model replied in ${r.chat.latency_ms} ms`)
      else toast.err(r.chat?.detail || 'Model check failed')
    } catch (e) {
      toast.err(e)
    } finally {
      setTesting(false)
    }
  }

  async function saveModel(agent) {
    setSaving(agent.id)
    try {
      await api(`/api/admin/agents/${agent.id}`, { method: 'PATCH', json: { model: drafts[agent.id] ?? '' } })
      toast.ok(`${agent.name}: ${drafts[agent.id] ? `uses ${drafts[agent.id]}` : 'uses the default model'}`)
      setDrafts((d) => {
        const next = { ...d }
        delete next[agent.id]
        return next
      })
      load()
    } catch (e) {
      toast.err(e)
    } finally {
      setSaving('')
    }
  }

  const demo = system && !system.model_available

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Configuration</div>
          <h1>AI Models</h1>
          <p className="sub">
            The language models behind every agent: primary and fallback chat models, embeddings for semantic search,
            and per-agent model overrides.
          </p>
        </div>
        {isAdmin && (
          <button className="btn primary" onClick={() => void test()} disabled={testing}>
            {testing ? <Loader2 size={15} className="spin" /> : <Activity size={15} />} Test models
          </button>
        )}
      </header>

      {demo && (
        <div className="banner">
          Demo mode: no language model is configured, so agents return transparent placeholder output. Add a provider in
          <code>backend/.env</code> (see the setup guide below) and restart the backend.
        </div>
      )}

      <section className="card-grid">
        <ModelCard
          icon={BrainCircuit}
          title="Primary chat model"
          ok={system?.model_available}
          value={system ? (system.model_available ? `${system.provider} · ${system.model}` : 'Not configured') : null}
          rows={[
            ['Temperature', ms.temperature],
            ['Max tokens', ms.max_tokens],
            ['Timeout', ms.timeout_seconds != null ? `${ms.timeout_seconds}s` : null],
            ['Retries', ms.max_retries],
            ...(ms.base_url ? [['Endpoint', ms.base_url]] : []),
          ]}
          check={health?.chat}
        />
        <ModelCard
          icon={Layers}
          title="Fallback model"
          ok={!!ms.fallback_provider}
          value={
            system ? (ms.fallback_provider ? `${ms.fallback_provider} · ${ms.fallback_model}` : 'Not configured') : null
          }
          rows={[['Used when', 'the primary provider fails after retries']]}
        />
        <ModelCard
          icon={Cpu}
          title="Embeddings"
          ok={!!ms.embedding_model}
          value={system ? ms.embedding_model || 'Keyword search only' : null}
          rows={[['Powers', 'semantic + hybrid document search']]}
          check={health?.embeddings}
        />
      </section>

      <section className="panel">
        <div className="panel-head">
          <h3>Per-agent models</h3>
          <small className="muted">
            {isAdmin ? 'Leave empty to use the default model.' : 'Only administrators can change these.'}
          </small>
        </div>
        {agents === null ? (
          <div className="skeleton" style={{ height: 200 }} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Model</th>
                  <th>Runs</th>
                  <th>Success</th>
                  <th>Tokens</th>
                </tr>
              </thead>
              <tbody>
                {agents.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <b>{a.name}</b>
                      {!a.enabled && <small className="amber-t"> · disabled</small>}
                    </td>
                    <td>
                      {isAdmin && !demo ? (
                        <div className="row" style={{ flexWrap: 'nowrap' }}>
                          <input
                            style={{ minWidth: 140 }}
                            value={drafts[a.id] ?? a.model_override}
                            placeholder={system?.model || 'default'}
                            onChange={(e) => setDrafts((d) => ({ ...d, [a.id]: e.target.value }))}
                            aria-label={`Model for ${a.name}`}
                          />
                          {drafts[a.id] !== undefined && drafts[a.id] !== a.model_override && (
                            <button
                              className="btn ghost sm"
                              onClick={() => void saveModel(a)}
                              disabled={saving === a.id}
                            >
                              {saving === a.id ? <Loader2 size={14} className="spin" /> : <Save size={14} />} Save
                            </button>
                          )}
                        </div>
                      ) : (
                        <span className="mono">{a.model}</span>
                      )}
                    </td>
                    <td>{a.runs}</td>
                    <td>{a.success_rate == null ? '—' : `${a.success_rate}%`}</td>
                    <td>{a.tokens.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-head">
          <h3>Setup guide</h3>
          <small className="muted">
            API keys stay on the server in backend/.env and are never sent to the browser.
          </small>
        </div>
        <pre className="pre">{SETUP}</pre>
      </section>
    </div>
  )
}

function ModelCard({ icon: Icon, title, ok, value, rows, check }) {
  return (
    <div className="panel int-card">
      <div className="int-card-head">
        <span className="int-ico">
          <Icon size={18} />
        </span>
        <b>{title}</b>
        {value != null && <span className={`state ${ok ? 'on' : 'off'}`}>{ok ? 'Configured' : 'Not set'}</span>}
      </div>
      {value == null ? (
        <div className="skeleton" style={{ height: 50 }} />
      ) : (
        <>
          <div className="mono">{value}</div>
          <dl className="kv">
            {rows
              .filter(([, v]) => v != null && v !== '')
              .map(([k, v]) => (
                <div key={k} style={{ display: 'contents' }}>
                  <dt>{k}</dt>
                  <dd>{String(v)}</dd>
                </div>
              ))}
          </dl>
        </>
      )}
      {check && (
        <div className="row" style={{ gap: 6, color: check.ok ? 'var(--green)' : 'var(--red)', fontSize: 12.5 }}>
          {check.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
          {check.ok
            ? `Responded in ${check.latency_ms} ms${check.dimensions ? ` · ${check.dimensions} dimensions` : ''}`
            : check.detail}
        </div>
      )}
    </div>
  )
}

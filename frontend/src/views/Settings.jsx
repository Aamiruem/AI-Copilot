import { CheckCircle2, PlugZap, XCircle } from 'lucide-react'
import { useState } from 'react'
import { checkHealth, getApiBase, setApiBase } from '../lib/api'
export function Settings({ system, onSaved }) {
  const [base, setBase] = useState(getApiBase())
  const [result, setResult] = useState(null)
  async function save(e) {
    e.preventDefault()
    setApiBase(base)
    const info = await checkHealth()
    if (info) {
      setResult({ ok: true, text: `Connected to ${info.service} v${info.version} · provider ${info.provider}` })
      onSaved()
    } else {
      setResult({ ok: false, text: `No Aamir AI Copilot server answered at ${getApiBase()}.` })
    }
  }
  return (
    <div className="page narrow">
      <header className="page-head">
        <div>
          <div className="eyebrow">Configuration</div>
          <h1>Settings</h1>
          <p className="sub">
            The server URL is stored only in this browser / desktop app. If you point it at a different server you will
            need to sign in there.
          </p>
        </div>
      </header>

      <form className="panel stack" onSubmit={save}>
        <div className="panel-head">
          <h3>
            <PlugZap size={16} /> Backend connection
          </h3>
        </div>
        <label className="field">
          API base URL
          <input value={base} onChange={(e) => setBase(e.target.value)} placeholder="http://127.0.0.1:8000" />
        </label>
        <button className="btn primary">Save & test connection</button>
        {result && (
          <div className={`result-line ${result.ok ? 'ok' : 'bad'}`}>
            {result.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />} {result.text}
          </div>
        )}
      </form>

      <div className="panel stack">
        <div className="panel-head">
          <h3>Language model</h3>
          <span className={`chip ${system?.model_available ? 'green' : 'amber'}`}>
            {system?.model_available ? 'connected' : 'demo mode'}
          </span>
        </div>
        <p className="muted">
          Models are configured on the server (never in the browser) in <code>backend/.env</code>, then restart the API:
        </p>
        <pre className="args">{`# Local & free — Ollama (ollama pull llama3.1)
LLM_PROVIDER=openai
LLM_BASE_URL=http://localhost:11434/v1
LLM_API_KEY=ollama
LLM_MODEL=llama3.1

# Anthropic
LLM_PROVIDER=anthropic
LLM_API_KEY=sk-ant-...
LLM_MODEL=claude-sonnet-5-5

# OpenAI or any OpenAI-compatible API
LLM_PROVIDER=openai
LLM_BASE_URL=https://api.openai.com/v1
LLM_API_KEY=sk-...
LLM_MODEL=gpt-4o-mini`}</pre>
        {system && (
          <dl className="sys">
            <dt>Current provider</dt>
            <dd>{system.provider}</dd>
            <dt>Current model</dt>
            <dd>{system.model}</dd>
            <dt>Max plan steps</dt>
            <dd>{system.max_plan_steps}</dd>
            <dt>Max tool iterations</dt>
            <dd>{system.max_tool_iterations}</dd>
          </dl>
        )}
      </div>
    </div>
  )
}

import { BrainCircuit, CheckCircle2, ExternalLink, Loader2, Unplug, XCircle } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { toast } from '../lib/toast'
import './connect-gemini.css'

const URL = '/api/admin/ai-brains'
const ABOUT = {
  claude: {
    text: 'Anthropic’s models. Needs an API key with credit.',
    keys: 'https://platform.claude.com/settings/keys',
  },
  openai: {
    text: 'OpenAI’s models. Needs an API key with credit; a ChatGPT subscription does not include one.',
    keys: 'https://platform.openai.com/api-keys',
  },
  gateway: {
    text: 'Any service with an OpenAI-style address, such as CanTrustAI.',
    warn: 'A gateway is an outside company that can read everything JARVIS sends through it. JARVIS uses it only when you make it the main brain, ask for it by name or double check, or when no other online AI is connected.',
  },
}

function Brain({ brain, main, save, busy }) {
  const [key, setKey] = useState('')
  const [model, setModel] = useState(brain.model)
  const [base, setBase] = useState(brain.base_url)
  const [error, setError] = useState('')
  const about = ABOUT[brain.id]
  const id = `cb-${brain.id}`
  const changed = key.trim() || (brain.connected && (model !== brain.model || base !== brain.base_url))
  const run = async (path, options, done) => {
    setError('')
    const problem = await save(brain.id, path, options, done)
    if (problem) setError(problem)
    else setKey('')
  }
  const submit = (e) => {
    e.preventDefault()
    const json = { key: key.trim(), model: model.trim(), ...(brain.id === 'gateway' && { base_url: base.trim() }) }
    void run(`/${brain.id}`, { method: 'PUT', json, timeout: 90000 }, `${brain.name} is connected`)
  }
  return (
    <form className="cb-item" onSubmit={submit} aria-label={brain.name}>
      <div className="cb-top">
        <b>{brain.name}</b>
        {brain.connected && (
          <span className="state on">
            <CheckCircle2 size={13} /> Connected
          </span>
        )}
      </div>
      <p className="muted">
        {about.text}{' '}
        {about.keys && (
          <a href={about.keys} target="_blank" rel="noreferrer">
            Get a key <ExternalLink size={12} />
          </a>
        )}
      </p>
      {about.warn && <p className="cg-note">{about.warn}</p>}
      {brain.needs_reconnect && (
        <p className="cg-note" role="alert">
          The saved key can no longer be read. Paste it again.
        </p>
      )}
      {brain.id === 'gateway' && (
        <label htmlFor={`${id}-url`}>
          Address
          <input id={`${id}-url`} value={base} onChange={(e) => setBase(e.target.value)} spellCheck="false" />
        </label>
      )}
      <label htmlFor={`${id}-key`}>
        {brain.name} key
        <input
          id={`${id}-key`}
          type="password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder={brain.key_hint ? `Saved, ends in ${brain.key_hint}` : 'Paste the key'}
          autoComplete="off"
          spellCheck="false"
        />
      </label>
      <label htmlFor={`${id}-model`}>
        Model
        <input
          id={`${id}-model`}
          value={model}
          onChange={(e) => setModel(e.target.value)}
          list={`${id}-models`}
          placeholder="Newest one for your key"
          spellCheck="false"
        />
        <datalist id={`${id}-models`}>
          {brain.models.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </label>
      {error && (
        <div className="result-line bad" role="alert">
          <XCircle size={15} /> {error}
        </div>
      )}
      <div className="cg-actions">
        <button className="btn primary sm" disabled={!changed || Boolean(busy)}>
          {busy === brain.id ? <Loader2 size={14} className="spin" /> : <CheckCircle2 size={14} />}
          {busy === brain.id ? 'Checking…' : 'Check and save'}
        </button>
        {brain.connected && (
          <button
            type="button"
            className="btn ghost sm"
            aria-pressed={main}
            disabled={Boolean(busy)}
            onClick={() =>
              void run(
                '',
                { method: 'PUT', json: { main: main ? '' : brain.id } },
                main ? 'Main brain reset' : `${brain.name} is the main brain`,
              )
            }
          >
            <BrainCircuit size={14} /> {main ? 'Main brain (stop using)' : 'Use as main brain'}
          </button>
        )}
        {(brain.connected || brain.needs_reconnect) && (
          <button
            type="button"
            className="btn ghost sm"
            disabled={Boolean(busy)}
            onClick={() =>
              window.confirm(`Remove the saved ${brain.name} key from this server?`) &&
              void run(`/${brain.id}`, { method: 'DELETE' }, 'The saved key was removed')
            }
          >
            <Unplug size={14} /> Remove
          </button>
        )}
      </div>
    </form>
  )
}

/** Extra AI brains for JARVIS: Claude, ChatGPT and a gateway, each with its own key. */
export function ConnectBrains() {
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState('')
  const load = useCallback(() => {
    api(URL)
      .then(setData)
      .catch(() => setData(null)) // an older server without this feature: show nothing
  }, [])
  useEffect(load, [load])
  const save = async (id, path, options, done) => {
    setBusy(id)
    try {
      setData(await api(URL + path, options))
      toast.ok(done)
      return ''
    } catch (e) {
      return e.status === 422 ? 'That does not look like a complete key, model or address.' : e.message
    } finally {
      setBusy('')
    }
  }
  if (!data?.brains) return null
  return (
    <section className="panel cg" aria-labelledby="cb-title">
      <div className="cg-head">
        <span className="cg-ico" aria-hidden="true">
          <BrainCircuit size={20} />
        </span>
        <div>
          <h3 id="cb-title">More brains for JARVIS</h3>
          <p className="muted">
            Say “ask Claude …” or “ask ChatGPT …” to use one, or “double check …” to let every connected AI answer and
            compare them. Keys are tried first, stored encrypted and never shown again.
          </p>
        </div>
      </div>
      <div className="cb-grid">
        {data.brains.map((b) => (
          <Brain key={`${b.id}-${b.updated_at}`} brain={b} main={data.main === b.id} save={save} busy={busy} />
        ))}
      </div>
    </section>
  )
}

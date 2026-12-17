import { useEffect, useState } from 'react'
import { api } from '../../lib/api'

const STYLES = [
  ['', 'Default'],
  ['balanced', 'Balanced'],
  ['professional', 'Professional'],
  ['friendly', 'Friendly'],
  ['technical', 'Technical'],
  ['simple', 'Simple words'],
]
const LENGTHS = [
  ['', 'Default'],
  ['short', 'Short'],
  ['medium', 'Medium'],
  ['detailed', 'Detailed'],
]

function Switch({ label, hint, checked, onChange }) {
  return (
    <button type="button" role="switch" aria-checked={checked} className="nv-switch" onClick={() => onChange(!checked)}>
      <span>
        <b>{label}</b>
        <small>{hint}</small>
      </span>
      <i aria-hidden="true" />
    </button>
  )
}

export function NovaSettings({ preferences, update, onClearHistory, conversations, go }) {
  const [models, setModels] = useState(null)
  useEffect(() => {
    let active = true
    api('/api/chat/models')
      .then((r) => active && setModels(r))
      .catch((e) => active && setModels({ models: [], note: e.message }))
    return () => {
      active = false
    }
  }, [])
  const select = (name, options) => (
    <select value={preferences[name] || ''} onChange={(e) => update(name, e.target.value)} id={`nv-${name}`}>
      {options.map(([id, label]) => (
        <option key={id} value={id}>
          {label}
        </option>
      ))}
    </select>
  )
  return (
    <div className="nv-page narrow">
      <header className="nv-page-head">
        <div>
          <h2>Nova settings</h2>
          <p>Saved in this browser for your account.</p>
        </div>
      </header>
      <section className="nv-card nv-form">
        <h3>Answers</h3>
        <label htmlFor="nv-model">
          AI model
          {select('model', [
            ['', `Default${models?.default ? ` (${models.default})` : ''}`],
            ...(models?.models || []).filter((m) => m.id !== models.default).map((m) => [m.id, m.id]),
          ])}
          {models?.note && <small>{models.note}</small>}
        </label>
        <div className="nv-two">
          <label htmlFor="nv-style">Tone {select('style', STYLES)}</label>
          <label htmlFor="nv-length">Length {select('length', LENGTHS)}</label>
        </div>
      </section>
      <section className="nv-card">
        <h3>Behaviour</h3>
        <Switch
          label="Use my documents"
          hint="Search your knowledge base before answering"
          checked={preferences.useKnowledge !== false}
          onChange={(v) => update('useKnowledge', v)}
        />
        <Switch
          label="Agentic by default"
          hint="Plan, use tools and verify when the specialist is Auto"
          checked={preferences.agentic !== false}
          onChange={(v) => update('agentic', v)}
        />
        <Switch
          label="Read answers aloud"
          hint="Speak each new answer with your browser's voice"
          checked={Boolean(preferences.readAloud)}
          onChange={(v) => update('readAloud', v)}
        />
      </section>
      <section className="nv-card nv-data">
        <div>
          <h3>Your data</h3>
          <p className="nv-muted">
            {conversations} Nova conversation{conversations === 1 ? '' : 's'}. Deleting removes them from the server
            too.
          </p>
        </div>
        <div>
          <button type="button" className="nv-btn" onClick={() => go('settings')}>
            Account settings
          </button>
          <button type="button" className="nv-btn danger" disabled={!conversations} onClick={onClearHistory}>
            Delete all Nova chats
          </button>
        </div>
      </section>
    </div>
  )
}

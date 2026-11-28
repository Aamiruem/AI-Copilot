import { ArrowRight, BrainCircuit, Globe, Layers, Mail, Plug, RefreshCw, Search } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { toast } from '../lib/toast'

const ICONS = { llm: BrainCircuit, llm_fallback: Layers, embeddings: Search, web_search: Globe, email: Mail, mcp: Plug }

// Integrations that are planned for later phases. Shown honestly as not available yet.
const PLANNED = [
  ['Social media', 'Instagram, Facebook, WhatsApp Business, LinkedIn, YouTube, X, Telegram, TikTok (official APIs)'],
  ['Google', 'Analytics 4, Search Console, Tag Manager, Google sign-in'],
  ['Voice & telephony', 'Speech, call workflows and transcription via a telephony provider (e.g. Twilio)'],
]

export function Integrations({ go }) {
  const [items, setItems] = useState(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setItems(await api('/api/integrations'))
    } catch (e) {
      toast.err(e)
      setItems((x) => x ?? [])
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const connected = items?.filter((i) => i.connected).length ?? 0

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Connections</div>
          <h1>Integrations</h1>
          <p className="sub">
            Live status of every external service the platform uses. Credentials live in <code>backend/.env</code> on
            the server and are never shown here.
          </p>
        </div>
        <button className="btn ghost" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={15} className={loading ? 'spin' : ''} /> Refresh
        </button>
      </header>

      {items && (
        <p className="muted small" style={{ margin: 0 }}>
          {connected} of {items.length} integrations connected.
        </p>
      )}

      <section className="card-grid">
        {items === null
          ? [0, 1, 2, 3].map((i) => <div key={i} className="skeleton" style={{ height: 140 }} />)
          : items.map((it) => {
              const Icon = ICONS[it.key] || Plug
              return (
                <div key={it.key} className="panel int-card lift">
                  <div className="int-card-head">
                    <span className="int-ico">
                      <Icon size={18} />
                    </span>
                    <b>{it.name}</b>
                    <span className={`state ${it.connected ? 'on' : 'off'}`}>
                      {it.connected ? 'Connected' : 'Not set up'}
                    </span>
                  </div>
                  <small className="muted">{it.category}</small>
                  <div className="mono small">{it.detail}</div>
                  {!it.connected && <small className="muted">{it.setup}</small>}
                  {it.view && (
                    <div>
                      <button className="btn ghost sm" onClick={() => go(it.view)}>
                        Open <ArrowRight size={14} />
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
      </section>

      <section className="panel">
        <div className="panel-head">
          <h3>Coming in later phases</h3>
          <small className="muted">Not built yet: no buttons here pretend otherwise.</small>
        </div>
        {PLANNED.map(([name, detail]) => (
          <div key={name} className="list-row">
            <div className="grow">
              <b>{name}</b>
              <small className="muted">{detail}</small>
            </div>
            <span className="state">Planned</span>
          </div>
        ))}
      </section>
    </div>
  )
}

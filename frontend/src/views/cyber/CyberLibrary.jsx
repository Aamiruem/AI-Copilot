// Professional command library — reference only; nothing here is executed by the platform.
import { BookOpen, Copy, ExternalLink, Search } from 'lucide-react'
import { useState } from 'react'
import { toast } from '../../lib/toast'
import { CyberFrame, Panel, useCyberData } from './shared'

export function CyberLibrary({ go }) {
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const { data } = useCyberData(`/api/cyber/library?q=${encodeURIComponent(q)}&category=${encodeURIComponent(cat)}`, {
    events: false,
  })
  return (
    <CyberFrame view="cyber-library" go={go} title="Command library" sub="Reference only — examples are never executed">
      <div className="cy-panel" style={{ marginBottom: 14 }}>
        <div className="cy-row">
          <Search size={15} className="cy-dim" />
          <input
            className="cy-input"
            style={{ flex: 1 }}
            placeholder="Search commands, flags, examples…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div className="cy-row" style={{ marginTop: 10 }}>
          <button className={`cy-btn sm ${!cat ? 'primary' : 'ghost'}`} onClick={() => setCat('')}>
            All ({data?.total ?? 0})
          </button>
          {(data?.categories || []).map((c) => (
            <button key={c} className={`cy-btn sm ${cat === c ? 'primary' : 'ghost'}`} onClick={() => setCat(c)}>
              {c}
            </button>
          ))}
        </div>
      </div>
      <Panel title={`${data?.items.length ?? 0} command(s)`} icon={BookOpen}>
        <div className="cy-grid two">
          {(data?.items || []).map((c) => (
            <div className="lib-card" key={c.name}>
              <div className="cy-row">
                <h4 style={{ flex: 1 }}>{c.name}</h4>
                <span className={`risk ${c.risk}`}>{c.risk}</span>
                <span className="tag">{c.category}</span>
              </div>
              <p className="cy-small" style={{ margin: '6px 0' }}>
                {c.description}
              </p>
              <dl className="kv cy-small" style={{ gridTemplateColumns: '110px 1fr' }}>
                <dt>Syntax</dt>
                <dd className="mono">{c.syntax}</dd>
                {c.params.length > 0 && (
                  <>
                    <dt>Parameters</dt>
                    <dd>
                      {c.params.map((p) => (
                        <div key={p.flag}>
                          <code className="mono" style={{ color: 'var(--cy-sky)' }}>
                            {p.flag}
                          </code>{' '}
                          {p.meaning}
                        </div>
                      ))}
                    </dd>
                  </>
                )}
                <dt>Works on</dt>
                <dd>{c.os.join(', ')}</dd>
                <dt>Permission</dt>
                <dd>{c.permission}</dd>
              </dl>
              <b className="cy-small">Example</b>
              <div className="cy-row" style={{ alignItems: 'flex-start' }}>
                <pre className="cy-console" style={{ height: 'auto', flex: 1, margin: '4px 0' }}>
                  {c.example}
                </pre>
                <button
                  className="cy-btn sm ghost"
                  title="Copy"
                  onClick={() => navigator.clipboard?.writeText(c.example).then(() => toast.ok('Copied'))}
                >
                  <Copy size={12} />
                </button>
              </div>
              <b className="cy-small">Expected output</b>
              <pre className="cy-console l-dim" style={{ height: 'auto', margin: '4px 0', color: '#8a9bb8' }}>
                {c.expected}
              </pre>
              <a href={c.docs} target="_blank" rel="noreferrer" className="cy-small">
                <ExternalLink size={11} /> Documentation
              </a>
            </div>
          ))}
        </div>
        {data?.items.length === 0 && <div className="cy-empty">No commands match.</div>}
      </Panel>
    </CyberFrame>
  )
}

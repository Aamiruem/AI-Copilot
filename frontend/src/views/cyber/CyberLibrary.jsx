// Professional command library — reference only; nothing here is executed by the platform.
import { AlertTriangle, BookOpen, Calculator, Copy, ExternalLink, Search, ShieldAlert } from 'lucide-react'
import { useState } from 'react'
import { toast } from '../../lib/toast'
import { CyberFrame, Panel, useCyberData } from './shared'
import { split, subnet } from './subnet'
import { ink } from '../../lib/ink'

const LEVEL_COLOR = { beginner: '#22e58b', intermediate: '#facc15', advanced: '#f43f5e' }

export function CyberLibrary({ go }) {
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const [level, setLevel] = useState('')
  const { data } = useCyberData(
    `/api/cyber/library?q=${encodeURIComponent(q)}&category=${encodeURIComponent(cat)}&level=${encodeURIComponent(level)}`,
    { events: false },
  )
  return (
    <CyberFrame view="cyber-library" go={go} title="Command library" sub="Reference only — examples are never executed">
      <div className="cy-panel" style={{ marginBottom: 14 }}>
        <div className="cy-row">
          <Search size={15} className="cy-dim" />
          <input
            className="cy-input"
            style={{ flex: 1 }}
            placeholder="Search commands, flags, examples, security notes…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <select
            aria-label="Difficulty"
            value={level}
            onChange={(e) => setLevel(e.target.value)}
            style={{ width: 'auto' }}
          >
            <option value="">All levels</option>
            {(data?.levels || []).map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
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
      <div style={{ marginBottom: 14 }}>
        <SubnetCalculator />
      </div>
      <Panel title={`${data?.items.length ?? 0} command(s)`} icon={BookOpen}>
        <div className="cy-grid two">
          {(data?.items || []).map((c) => (
            <div className="lib-card" key={c.name}>
              <div className="cy-row">
                <h4 style={{ flex: 1 }}>{c.name}</h4>
                {c.level && (
                  <span
                    className="tag"
                    style={{ color: ink(LEVEL_COLOR[c.level]), borderColor: `${LEVEL_COLOR[c.level]}66` }}
                  >
                    {c.level}
                  </span>
                )}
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
                    <dt>Options</dt>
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
              {c.errors && (
                <p className="cy-small" style={{ margin: '6px 0' }}>
                  <AlertTriangle size={11} color="#facc15" /> <b>Common errors:</b> {c.errors}
                </p>
              )}
              {c.security && (
                <p className="cy-small" style={{ margin: '6px 0' }}>
                  <ShieldAlert size={11} color="#f43f5e" /> <b>Security:</b> {c.security}
                </p>
              )}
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

const ROWS = [
  ['Network', 'cidr'],
  ['Subnet mask', 'mask'],
  ['Wildcard mask', 'wildcard'],
  ['Broadcast', 'broadcast'],
  ['First host', 'first'],
  ['Last host', 'last'],
  ['Addresses', 'addresses'],
  ['Usable hosts', 'usable'],
  ['Class', 'cls'],
  ['Scope', 'scope'],
  ['Mask in binary', 'binaryMask'],
]

export function SubnetCalculator() {
  const [input, setInput] = useState('192.168.10.37/27')
  const [bits, setBits] = useState(2)
  const r = subnet(input)
  const parts = r.error ? null : split(r.cidr, bits)
  return (
    <Panel title="Subnet calculator (IPv4 / CIDR)" icon={Calculator} className="glow-cyan">
      <div className="cy-row">
        <input
          className="cy-input mono"
          aria-label="IPv4 address with prefix or mask"
          style={{ flex: 1, minWidth: 220 }}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="192.168.1.10/24 or 10.0.0.1 255.255.0.0"
        />
      </div>
      {r.error ? (
        <div className="cy-empty">{r.error}</div>
      ) : (
        <div className="cy-grid two" style={{ marginTop: 10 }}>
          <dl className="kv cy-small" style={{ gridTemplateColumns: '130px 1fr' }}>
            {ROWS.map(([label, key]) => (
              <span key={key} style={{ display: 'contents' }}>
                <dt>{label}</dt>
                <dd className="mono" data-testid={`subnet-${key}`}>
                  {r[key] ?? '— (none: point-to-point or single host)'}
                </dd>
              </span>
            ))}
          </dl>
          <div>
            <label className="cy-row cy-small">
              Split into
              <select value={bits} onChange={(e) => setBits(Number(e.target.value))} style={{ width: 'auto' }}>
                {[1, 2, 3, 4, 5, 6].map((b) => (
                  <option key={b} value={b}>
                    {2 ** b} subnets
                  </option>
                ))}
              </select>
            </label>
            {parts?.error ? (
              <div className="cy-empty">{parts.error}</div>
            ) : (
              <table className="cy-table cy-small" style={{ marginTop: 6 }}>
                <thead>
                  <tr>
                    <th>Subnet</th>
                    <th>Hosts</th>
                    <th>Range</th>
                  </tr>
                </thead>
                <tbody>
                  {parts.subnets.map((s) => (
                    <tr key={s.cidr}>
                      <td className="mono">{s.cidr}</td>
                      <td>{s.usable}</td>
                      <td className="mono">
                        {s.first} – {s.last}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </Panel>
  )
}

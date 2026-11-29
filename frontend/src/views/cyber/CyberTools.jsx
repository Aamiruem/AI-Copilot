// Tool Center: the categorized security tool library with REAL installation status read from this server.
import { BookOpen, CheckCircle2, CircleDashed, Loader2, RefreshCw, Search, Wrench } from 'lucide-react'
import { Fragment, useMemo, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { CyberFrame, Panel, useCyberData } from './shared'

export function CyberTools({ go }) {
  const { data, setData } = useCyberData('/api/cyber/tools', { events: false })
  const [q, setQ] = useState('')
  const [only, setOnly] = useState('all')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(null)
  const os = (data?.platform?.system || '').toLowerCase().startsWith('win')
    ? 'windows'
    : (data?.platform?.system || '').toLowerCase() === 'darwin'
      ? 'mac'
      : 'linux'
  const groups = useMemo(() => {
    const out = {}
    for (const t of data?.tools || []) {
      if (only === 'installed' && !t.installed) continue
      if (only === 'missing' && t.installed) continue
      if (q && !`${t.name} ${t.purpose} ${t.category}`.toLowerCase().includes(q.toLowerCase())) continue
      ;(out[t.category] ||= []).push(t)
    }
    return out
  }, [data, q, only])
  const refresh = async () => {
    setBusy(true)
    try {
      setData(await api('/api/cyber/tools?refresh=true'))
      toast.ok('Re-detected installed tools')
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  const installed = data?.tools.filter((t) => t.installed).length ?? 0
  return (
    <CyberFrame
      view="cyber-tools"
      go={go}
      title="Advanced cybersecurity tool center"
      sub={
        data ? `${installed}/${data.tools.length} installed on ${data.platform.system} ${data.platform.release}` : ''
      }
      actions={
        <button className="cy-btn sm" onClick={refresh} disabled={busy}>
          {busy ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />} Re-detect
        </button>
      }
    >
      <div className="cy-panel" style={{ marginBottom: 14 }}>
        <div className="cy-row">
          <Search size={15} className="cy-dim" />
          <input
            className="cy-input"
            style={{ flex: 1 }}
            placeholder="Search tools…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          {['all', 'installed', 'missing'].map((k) => (
            <button key={k} className={`cy-btn sm ${only === k ? 'primary' : 'ghost'}`} onClick={() => setOnly(k)}>
              {k}
            </button>
          ))}
        </div>
        <p className="cy-small cy-dim" style={{ margin: '8px 0 0' }}>
          Status is detected on the server by locating each executable and asking it for its version — nothing is
          assumed. <b>Integrated</b> tools are executed by assessments when present (always against approved scope);
          others are inventoried with install instructions and safe configuration.
        </p>
      </div>
      {!data ? (
        <div className="cy-empty">Detecting tools…</div>
      ) : (
        Object.entries(groups).map(([cat, list]) => (
          <Panel
            key={cat}
            title={cat}
            icon={Wrench}
            className="glow-cyan"
            right={<small className="cy-dim">{list.length}</small>}
          >
            <div className="cy-xscroll">
              <table className="cy-table">
                <thead>
                  <tr>
                    <th>Tool</th>
                    <th>Purpose</th>
                    <th>Status</th>
                    <th>Version</th>
                    <th>Execution</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.map((t) => (
                    <Fragment key={t.id}>
                      <tr>
                        <td>
                          <b>{t.name}</b>
                        </td>
                        <td className="cy-dim">{t.purpose}</td>
                        <td>
                          {t.installed ? (
                            <span className="st installed">
                              <CheckCircle2 size={11} /> {t.status}
                            </span>
                          ) : (
                            <span className="st">
                              <CircleDashed size={11} /> not installed
                            </span>
                          )}
                        </td>
                        <td className="mono">{t.version || '—'}</td>
                        <td>
                          <span className={`tag`}>{t.runs_here === 'integrated' ? 'integrated' : 'inventory'}</span>
                        </td>
                        <td>
                          <button className="cy-btn sm ghost" onClick={() => setOpen(open === t.id ? null : t.id)}>
                            {open === t.id ? 'Hide' : 'Details'}
                          </button>
                        </td>
                      </tr>
                      {open === t.id && (
                        <tr>
                          <td colSpan={6}>
                            <dl className="kv">
                              <dt>Path</dt>
                              <dd className="mono">{t.path || '—'}</dd>
                              <dt>Install ({os})</dt>
                              <dd>
                                <code>{t.install?.[os]}</code>
                              </dd>
                              <dt>Other platforms</dt>
                              <dd className="cy-small">
                                {Object.entries(t.install || {})
                                  .filter(([k]) => k !== os)
                                  .map(([k, v]) => (
                                    <div key={k}>
                                      <b>{k}:</b> <code>{v}</code>
                                    </div>
                                  ))}
                              </dd>
                              <dt>Safe configuration</dt>
                              <dd>{t.safe}</dd>
                              <dt>Documentation</dt>
                              <dd>
                                <a href={t.docs} target="_blank" rel="noreferrer">
                                  <BookOpen size={12} /> {t.docs}
                                </a>
                              </dd>
                              {t.error && (
                                <>
                                  <dt>Last error</dt>
                                  <dd className="mono">{t.error}</dd>
                                </>
                              )}
                            </dl>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        ))
      )}
    </CyberFrame>
  )
}

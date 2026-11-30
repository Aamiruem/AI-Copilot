// Vulnerability management: tracked findings prioritised by severity + linked CVEs, live NVD CVE/CVSS lookup,
// keyword search and the CISA Known Exploited Vulnerabilities catalogue.
import { Bug, ExternalLink, Flame, Link2, Loader2, Search, ShieldAlert, Siren } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { CyberFrame, FindingCard, Panel, Sev, useCyberData } from './shared'

const sevOf = (c) => c.severity || (c.cvss >= 9 ? 'critical' : c.cvss >= 7 ? 'high' : c.cvss >= 4 ? 'medium' : 'low')

export function CyberVulns({ go }) {
  const { data: sum, reload } = useCyberData('/api/cyber/vulns/summary')
  const [status, setStatus] = useState('open')
  const [cve, setCve] = useState(null)
  const items = (sum?.items || []).filter((r) => !status || r.status === status)
  return (
    <CyberFrame view="cyber-vulns" go={go} title="Vulnerability management — NVD & CISA KEV intelligence">
      <div className="cy-grid four" style={{ marginBottom: 14 }}>
        {['critical', 'high', 'medium', 'low'].map((s) => (
          <div className="cy-panel" key={s}>
            <small className="cy-dim" style={{ textTransform: 'uppercase', letterSpacing: '.08em' }}>
              open {s}
            </small>
            <div className="cy-big">{sum?.by_severity?.[s] ?? 0}</div>
          </div>
        ))}
      </div>
      <div className="cy-grid wide">
        <Panel
          title="Tracked vulnerabilities"
          icon={Bug}
          className="glow-cyan"
          right={
            <span className="cy-row">
              {['open', 'accepted', 'fixed', 'false_positive', ''].map((s) => (
                <button
                  key={s || 'all'}
                  className={`cy-btn sm ${status === s ? 'primary' : 'ghost'}`}
                  onClick={() => setStatus(s)}
                >
                  {(s || 'all').replace('_', ' ')} {s ? `(${sum?.by_status?.[s] ?? 0})` : ''}
                </button>
              ))}
            </span>
          }
        >
          <p className="cy-small cy-dim" style={{ marginTop: 0 }}>
            Prioritised by severity, then linked CVEs (known-exploited first), then age. Change status to track
            remediation; mark false positives so they stop counting.
          </p>
          {!sum ? (
            <div className="cy-empty">Loading…</div>
          ) : items.length === 0 ? (
            <div className="cy-empty">Nothing here. Findings from assessments appear automatically.</div>
          ) : (
            <div className="cy-scroll" style={{ maxHeight: 900 }}>
              {items.map((f) => (
                <TrackedRow key={f.id} f={f} onChange={reload} onCve={setCve} go={go} />
              ))}
            </div>
          )}
        </Panel>
        <div className="cy-col">
          <CveLookup cve={cve} setCve={setCve} />
          <KevBrowser />
        </div>
      </div>
    </CyberFrame>
  )
}

function TrackedRow({ f, onChange, onCve, go }) {
  const [edit, setEdit] = useState(false)
  const [val, setVal] = useState(f.cves.join(', '))
  const setStatus = async (_, status) => {
    try {
      await api(`/api/cyber/findings/${f.id}`, { method: 'PATCH', json: { status } })
      onChange()
    } catch (e) {
      toast.err(e)
    }
  }
  const save = async () => {
    try {
      await api(`/api/cyber/findings/${f.id}/cves`, {
        method: 'PUT',
        json: { cves: val.split(/[\s,]+/).filter(Boolean) },
      })
      setEdit(false)
      toast.ok('CVE links saved')
      onChange()
    } catch (e) {
      toast.err(e)
    }
  }
  const incident = async () => {
    try {
      const i = await api(`/api/cyber/incidents/from-finding/${f.id}`, { method: 'POST' })
      toast.ok('Incident opened')
      go('cyber-incidents', i.id)
    } catch (e) {
      toast.err(e)
    }
  }
  return (
    <div>
      <FindingCard f={f} onStatus={setStatus} />
      <div className="cy-row cy-small" style={{ margin: '-4px 0 10px 4px' }}>
        <span className="cy-dim">{f.age_days} d old</span>
        {f.cves.map((c) => (
          <button key={c} className="tag" style={{ cursor: 'pointer', background: 'none' }} onClick={() => onCve(c)}>
            {c}
          </button>
        ))}
        {edit ? (
          <>
            <input
              className="cy-input mono"
              style={{ width: 220 }}
              value={val}
              onChange={(e) => setVal(e.target.value)}
              placeholder="CVE-2024-6387, …"
            />
            <button className="cy-btn sm primary" onClick={save}>
              Save
            </button>
          </>
        ) : (
          <button className="cy-btn sm ghost" onClick={() => setEdit(true)}>
            <Link2 size={12} /> Link CVE
          </button>
        )}
        <button className="cy-btn sm ghost" onClick={incident}>
          <Siren size={12} /> Open incident
        </button>
      </div>
    </div>
  )
}

function CveLookup({ cve, setCve }) {
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [detail, setDetail] = useState(null)
  const [results, setResults] = useState(null)
  const run = async (value) => {
    const v = (value ?? q).trim()
    if (!v) return
    setBusy(true)
    try {
      if (/^cve-\d{4}-\d+$/i.test(v)) {
        setDetail(await api(`/api/cyber/vulns/cve/${encodeURIComponent(v)}`))
        setResults(null)
      } else {
        setResults(await api(`/api/cyber/vulns/search?q=${encodeURIComponent(v)}`))
        setDetail(null)
      }
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    if (!cve) return
    setQ(cve)
    setCve(null)
    void run(cve)
  }, [cve]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Panel title="CVE intelligence (NVD)" icon={Search} className="glow">
      <form
        className="cy-row"
        onSubmit={(e) => {
          e.preventDefault()
          void run()
        }}
      >
        <input
          className="cy-input mono"
          style={{ flex: 1 }}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="CVE-2024-6387  or  openssh 9.6"
        />
        <button className="cy-btn primary" disabled={busy || q.trim().length < 3}>
          {busy ? <Loader2 size={14} className="spin" /> : <Search size={14} />}
        </button>
      </form>
      {detail && (
        <div className="finding" style={{ marginTop: 10 }}>
          <div className="cy-row">
            <b style={{ flex: 1 }}>{detail.id}</b>
            {detail.kev && (
              <span className="sev critical">
                <Flame size={11} /> known exploited
              </span>
            )}
            <Sev s={sevOf(detail)} />
          </div>
          <div className="cy-row cy-small" style={{ margin: '6px 0' }}>
            <span className="cy-big" style={{ fontSize: 24 }}>
              {detail.cvss ?? '—'}
            </span>
            <span className="cy-dim mono">
              CVSS {detail.cvss_version} {detail.vector}
            </span>
            <span className="pill-badge">priority {detail.priority}</span>
          </div>
          <p>{detail.description}</p>
          <div className="cy-small cy-dim">
            Published {detail.published?.slice(0, 10)} · {detail.status} · {detail.cwes?.join(', ')}
            {detail.stale && ' · (cached; NVD unreachable)'}
          </div>
          {detail.kev_entry && (
            <div className="cy-note warn" style={{ marginTop: 8 }}>
              CISA KEV: {detail.kev_entry.name} — added {detail.kev_entry.added}, due {detail.kev_entry.due}. Required
              action: {detail.kev_entry.action} Ransomware use: {detail.kev_entry.ransomware}.
            </div>
          )}
          <div style={{ marginTop: 6 }}>
            {detail.references?.slice(0, 6).map((r) => (
              <a key={r} href={r} target="_blank" rel="noreferrer" className="cy-small" style={{ display: 'block' }}>
                <ExternalLink size={11} /> {r}
              </a>
            ))}
          </div>
        </div>
      )}
      {results && (
        <div className="cy-scroll" style={{ marginTop: 10, maxHeight: 420 }}>
          {results.length === 0 && <div className="cy-empty">No CVEs found.</div>}
          {results.map((c) => (
            <div
              key={c.id}
              className="cy-item click"
              onClick={() => {
                setQ(c.id)
                void run(c.id)
              }}
            >
              <Sev s={sevOf(c)} />
              <div className="grow">
                <div className="t mono">
                  {c.id} {c.kev && <Flame size={12} color="#f43f5e" />}
                </div>
                <div className="s">{c.description.slice(0, 140)}…</div>
              </div>
              <b className="mono">{c.cvss ?? '—'}</b>
            </div>
          ))}
        </div>
      )}
      <small className="cy-dim">
        Data: NIST National Vulnerability Database (set NVD_API_KEY on the server for higher rate limits).
      </small>
    </Panel>
  )
}

function KevBrowser() {
  const [q, setQ] = useState('')
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(false)
  const load = async () => {
    setBusy(true)
    try {
      setData(await api(`/api/cyber/vulns/kev?q=${encodeURIComponent(q)}&limit=40`))
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Panel title="CISA known exploited vulnerabilities" icon={ShieldAlert}>
      <form
        className="cy-row"
        onSubmit={(e) => {
          e.preventDefault()
          void load()
        }}
      >
        <input
          className="cy-input"
          style={{ flex: 1 }}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="vendor, product or CVE (blank = newest)"
        />
        <button className="cy-btn" disabled={busy}>
          {busy ? <Loader2 size={14} className="spin" /> : 'Search'}
        </button>
      </form>
      {data && (
        <>
          <small className="cy-dim">
            {data.matches} of {data.total} catalogue entries
          </small>
          <div className="cy-scroll" style={{ marginTop: 6 }}>
            {data.items.map((k) => (
              <div key={k.id} className="cy-item" style={{ alignItems: 'flex-start' }}>
                <div className="grow">
                  <div className="t mono">{k.id}</div>
                  <div className="s">
                    {k.vendor} {k.product} — {k.name}
                  </div>
                  <div className="s">
                    added {k.added} · due {k.due}
                    {k.ransomware === 'Known' && <span style={{ color: '#f43f5e' }}> · used by ransomware</span>}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {!data && <div className="cy-empty">Search the live catalogue (refreshed from CISA every 12 h).</div>}
    </Panel>
  )
}

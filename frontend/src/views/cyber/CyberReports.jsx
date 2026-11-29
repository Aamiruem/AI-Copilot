// Security Report Center: every assessment, its findings with evidence, status tracking and exports.
import { FileDown, FileJson, FileText, Filter, Printer } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, download } from '../../lib/api'
import { toast } from '../../lib/toast'
import { openReportHtml } from './HackCenter'
import { CyberFrame, FindingCard, Panel, SEVS, Sev, St, ago, useCyberData } from './shared'

export function CyberReports({ go, initialAssessment }) {
  const { data: runs } = useCyberData('/api/cyber/assessments?limit=200')
  const [sel, setSel] = useState(initialAssessment || null)
  const [detail, setDetail] = useState(null)
  const [sev, setSev] = useState('')
  useEffect(() => {
    if (!sel && runs?.length)
      setSel(runs.find((r) => !['queued', 'running', 'paused'].includes(r.status))?.id || runs[0].id)
  }, [runs, sel])
  useEffect(() => {
    if (!sel) return
    let off = false
    api(`/api/cyber/assessments/${sel}`)
      .then((d) => !off && setDetail(d))
      .catch((e) => toast.err(e))
    return () => {
      off = true
    }
  }, [sel])
  const setStatus = async (f, status) => {
    try {
      const nf = await api(`/api/cyber/findings/${f.id}`, { method: 'PATCH', json: { status } })
      setDetail((d) => ({ ...d, findings: d.findings.map((x) => (x.id === f.id ? nf : x)) }))
    } catch (e) {
      toast.err(e)
    }
  }
  const findings = (detail?.findings || []).filter((f) => !sev || f.severity === sev)
  const exp = (fmt) =>
    download(`/api/cyber/reports/${sel}?format=${fmt}`, `security-report-${sel.slice(0, 8)}.${fmt}`).catch(toast.err)
  return (
    <CyberFrame view="cyber-reports" go={go} title="Security report center">
      <div className="cy-grid main">
        <div className="cy-col">
          {!detail ? (
            <Panel title="Report">
              <div className="cy-empty">
                {runs?.length === 0 ? 'No assessments yet — start one from ⚡ HACK.' : 'Loading…'}
              </div>
            </Panel>
          ) : (
            <Panel
              title="Report"
              icon={FileText}
              className="glow-cyan"
              right={
                <span className="cy-row">
                  <button className="cy-btn sm" onClick={() => openReportHtml(sel).catch(toast.err)}>
                    <Printer size={13} /> HTML / PDF
                  </button>
                  {detail.target_id && (
                    <button
                      className="cy-btn sm ghost"
                      title="All assessments of this target in one report"
                      onClick={() => openReportHtml(sel, true).catch(toast.err)}
                    >
                      Whole target
                    </button>
                  )}
                  <button className="cy-btn sm ghost" onClick={() => exp('csv')}>
                    <FileDown size={13} /> CSV
                  </button>
                  <button className="cy-btn sm ghost" onClick={() => exp('json')}>
                    <FileJson size={13} /> JSON
                  </button>
                </span>
              }
            >
              <h2 style={{ fontSize: 18 }}>{detail.title}</h2>
              <div className="cy-row cy-small cy-dim" style={{ margin: '6px 0 10px' }}>
                <St s={detail.status} />
                <span>risk {detail.risk_score}/100</span>
                <span>· {detail.intensity}</span>
                <span>· {detail.started_at ? new Date(detail.started_at).toLocaleString() : 'not started'}</span>
                <span>· tools: {detail.tools_used.join(', ') || '—'}</span>
              </div>
              <dl className="kv" style={{ marginBottom: 12 }}>
                <dt>Scope</dt>
                <dd className="mono">{detail.target ? detail.target.hosts.join(', ') : 'local evidence'}</dd>
                <dt>Authorization</dt>
                <dd>
                  {detail.target
                    ? `${detail.target.verified_by}${detail.target.approved_by ? ` · approved by ${detail.target.approved_by}` : ''} · owner ${detail.target.owner}`
                    : 'not required (local analysis)'}
                </dd>
                <dt>Methodology</dt>
                <dd>{detail.steps.map((s) => s.name).join(' → ')}</dd>
                {detail.error && (
                  <>
                    <dt>Note</dt>
                    <dd>{detail.error}</dd>
                  </>
                )}
              </dl>
              <div className="cy-row" style={{ marginBottom: 8 }}>
                <Filter size={14} className="cy-dim" />
                <button className={`cy-btn sm ${!sev ? 'primary' : 'ghost'}`} onClick={() => setSev('')}>
                  all ({detail.findings.length})
                </button>
                {SEVS.map((s) => {
                  const n = detail.findings.filter((f) => f.severity === s).length
                  return n ? (
                    <button
                      key={s}
                      className={`cy-btn sm ${sev === s ? 'primary' : 'ghost'}`}
                      onClick={() => setSev(s)}
                    >
                      {s} ({n})
                    </button>
                  ) : null
                })}
              </div>
              {findings.length === 0 ? (
                <div className="cy-empty">No findings.</div>
              ) : (
                findings.map((f) => <FindingCard key={f.id} f={f} onStatus={setStatus} />)
              )}
            </Panel>
          )}
        </div>
        <Panel title="Assessments" icon={FileText}>
          <div className="cy-list cy-scroll" style={{ maxHeight: 760 }}>
            {(runs || []).map((a) => (
              <div
                className="cy-item click"
                key={a.id}
                onClick={() => setSel(a.id)}
                style={sel === a.id ? { background: 'rgba(34,211,238,.08)' } : undefined}
              >
                <div className="grow">
                  <div className="t">{a.title}</div>
                  <div className="s">
                    {ago(a.created_at)} · risk {a.risk_score}
                  </div>
                  <div className="cy-row" style={{ gap: 4, marginTop: 3 }}>
                    {SEVS.filter((s) => a.counts?.[s]).map((s) => (
                      <span key={s} className="cy-row cy-small" style={{ gap: 2 }}>
                        <Sev s={s} />
                        {a.counts[s]}
                      </span>
                    ))}
                  </div>
                </div>
                <St s={a.status} />
              </div>
            ))}
          </div>
        </Panel>
      </div>
    </CyberFrame>
  )
}

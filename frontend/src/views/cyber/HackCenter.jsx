// ⚡ HACK — Cybersecurity Execution Center. Pick an assessment, configure it, review the authorized scope,
// confirm authorization, then run it with live progress and full controls. Nothing starts automatically.
import {
  Ban,
  CheckCircle2,
  Circle,
  FileDown,
  FileText,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Siren,
  Square,
  Upload,
  XCircle,
  Zap,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, download } from '../../lib/api'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import { CyberFrame, FindingCard, Panel, Sev, St, ago, useCyberData } from './shared'

const ACTIVE = ['queued', 'running', 'paused']
const POLICY_DEFAULT = {
  min_length: 8,
  max_length: 64,
  rotation_days: 90,
  lockout_threshold: 5,
  blocklist: false,
  rate_limit: true,
  mfa: false,
  complexity_rules: true,
  storage: 'bcrypt',
}

export async function openReportHtml(id, scopeTarget = false) {
  const html = await api(`/api/cyber/reports/${id}?format=html${scopeTarget ? '&scope_target=true' : ''}`)
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
  window.open(url, '_blank', 'noopener')
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

export function HackCenter({ go, initialAssessment }) {
  const { data: catalog } = useCyberData('/api/cyber/catalog', { events: false })
  const { data: tg } = useCyberData('/api/cyber/targets')
  const { data: runs, reload: reloadRuns } = useCyberData('/api/cyber/assessments?limit=25')
  const [choice, setChoice] = useState(null)
  const [current, setCurrent] = useState(initialAssessment || null)

  useEffect(() => {
    if (initialAssessment) setCurrent(initialAssessment)
  }, [initialAssessment])

  const option = catalog?.assessments.find((a) => a.id === choice)
  const actions = (
    <EmergencyButton
      onDone={() => {
        void reloadRuns()
      }}
    />
  )
  return (
    <CyberFrame
      view="cyber-hack"
      go={go}
      title="Cybersecurity Execution Center"
      sub="Authorized testing only · every action is scope-checked and audited"
      actions={actions}
    >
      <div className="cy-grid wide">
        <div className="cy-col">
          <Panel title="Choose an operation" icon={Zap} className="glow">
            {!catalog ? (
              <div className="cy-empty">Loading…</div>
            ) : (
              <div className="hack-options">
                {catalog.assessments.map((a, i) => (
                  <button
                    key={a.id}
                    className={`hack-opt ${choice === a.id ? 'on' : ''}`}
                    onClick={() => (a.view ? go(a.view) : setChoice(a.id))}
                  >
                    <span className="n">{String(i + 1).padStart(2, '0')}</span>
                    <span>
                      <b>{a.label}</b>
                      <small>{a.desc}</small>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </Panel>
          {option && (
            <Configure
              key={option.id}
              option={option}
              targets={(tg?.targets || []).filter((t) => t.active)}
              allTargets={tg?.targets || []}
              policy={catalog.policy}
              go={go}
              onStarted={(a) => {
                setCurrent(a.id)
                void reloadRuns()
              }}
            />
          )}
        </div>
        <div className="cy-col">
          {current ? (
            <Console
              key={current}
              id={current}
              onRetry={(a) => {
                setCurrent(a.id)
                void reloadRuns()
              }}
              go={go}
            />
          ) : (
            <Panel title="Live console" icon={ShieldCheck}>
              <div className="cy-empty">
                Select an operation, review the scope and confirm authorization to start. Progress, logs and findings
                stream here in real time.
              </div>
            </Panel>
          )}
          <Panel title="Scan history" icon={FileText} action="Reports" onAction={() => go('cyber-reports')}>
            {!runs?.length ? (
              <div className="cy-empty">No assessments yet.</div>
            ) : (
              <div className="cy-list cy-scroll">
                {runs.map((a) => (
                  <div
                    className={`cy-item click ${current === a.id ? 'on' : ''}`}
                    key={a.id}
                    onClick={() => setCurrent(a.id)}
                  >
                    <div className="grow">
                      <div className="t">{a.title}</div>
                      <div className="s">
                        {ago(a.created_at)} · risk {a.risk_score} ·{' '}
                        {Object.entries(a.counts || {})
                          .map(([k, v]) => `${v} ${k}`)
                          .join(', ') || 'no findings'}
                      </div>
                    </div>
                    <St s={a.status} />
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      </div>
    </CyberFrame>
  )
}

function EmergencyButton({ onDone }) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 4000)
    return () => clearTimeout(t)
  }, [armed])
  return (
    <button
      className={`cy-btn ${armed ? 'danger-solid' : 'red'}`}
      onClick={async () => {
        if (!armed) return setArmed(true)
        setArmed(false)
        try {
          const r = await api('/api/cyber/emergency-stop', { method: 'POST', json: {} })
          toast.ok(`Emergency stop: ${r.halted} assessment(s) halted.`)
          onDone?.()
        } catch (e) {
          toast.err(e)
        }
      }}
    >
      <Siren size={15} /> {armed ? 'Click again to STOP ALL' : 'Emergency Stop'}
    </button>
  )
}

function Configure({ option, targets, allTargets, policy, go, onStarted }) {
  const [targetId, setTargetId] = useState(targets[0]?.id || '')
  const target = targets.find((t) => t.id === targetId)
  const [host, setHost] = useState('')
  const [url, setUrl] = useState('')
  const [ports, setPorts] = useState('')
  const [intensity, setIntensity] = useState('normal')
  const [timeLimit, setTimeLimit] = useState(300)
  const [text, setText] = useState('')
  const [file, setFile] = useState(null)
  const [pol, setPol] = useState(POLICY_DEFAULT)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const needs = option.needs

  useEffect(() => {
    if (!target) return
    const first = target.hosts.find((h) => !h.includes('/')) || target.hosts[0]
    setHost(option.id === 'discovery' ? target.hosts.find((h) => h.includes('/')) || target.hosts[0] : first)
    const order = ['light', 'normal', 'deep']
    if (order.indexOf(intensity) > order.indexOf(target.max_intensity)) setIntensity(target.max_intensity)
  }, [targetId]) // eslint-disable-line react-hooks/exhaustive-deps

  const permittedLevels = ['light', 'normal', 'deep'].filter(
    (l, i) => !target || i <= ['light', 'normal', 'deep'].indexOf(target.max_intensity),
  )
  const ready =
    confirm &&
    ((needs === 'target' && target && host) ||
      (needs === 'file' && file) ||
      (needs === 'text' && text.trim()) ||
      needs === 'policy')

  const start = async () => {
    setBusy(true)
    try {
      let a
      if (needs === 'file') {
        const form = new FormData()
        form.append('kind', option.id)
        form.append('file', file)
        a = await api('/api/cyber/assessments/upload', { method: 'POST', form })
      } else {
        const params = {}
        if (url.trim()) params.url = url.trim()
        if (ports.trim())
          params.ports = ports
            .split(/[\s,]+/)
            .map(Number)
            .filter((p) => p > 0 && p < 65536)
        if (needs === 'policy') params.policy = pol
        if (needs === 'text') params.text = text
        a = await api('/api/cyber/assessments', {
          method: 'POST',
          json: {
            kind: needs === 'text' && option.id === 'forensics' ? 'logs' : option.id,
            host: needs === 'target' ? host : '',
            intensity,
            time_limit: Number(timeLimit),
            params,
            confirm_authorized: confirm,
          },
        })
      }
      toast.ok(`Started: ${a.title}`)
      setConfirm(false)
      onStarted(a)
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Panel title={`Configure · ${option.label}`} icon={ShieldCheck} className="glow-cyan">
      <div className="cy-grid two">
        <div className="cy-form">
          {needs === 'target' &&
            (targets.length === 0 ? (
              <div className="cy-note warn">
                No approved target yet. {allTargets.length ? 'Your targets still need verification or approval. ' : ''}
                <button className="cy-btn sm" onClick={() => go('cyber-targets')}>
                  Add / verify a target
                </button>
              </div>
            ) : (
              <>
                <label className="cy-field">
                  1 · Authorized target or local lab
                  <select value={targetId} onChange={(e) => setTargetId(e.target.value)}>
                    {targets.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} — {t.hosts.join(', ')}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="cy-field">
                  Host {option.id === 'discovery' ? '(range)' : '(one host inside the scope)'}
                  <select value={host} onChange={(e) => setHost(e.target.value)}>
                    {(target?.hosts || [])
                      .filter((h) => (option.id === 'discovery' ? true : !h.includes('/')))
                      .map((h) => (
                        <option key={h}>{h}</option>
                      ))}
                  </select>
                </label>
                {target?.hosts.some((h) => h.includes('/')) && option.id !== 'discovery' && (
                  <label className="cy-field">
                    …or type an address inside the range
                    <input className="cy-input mono" value={host} onChange={(e) => setHost(e.target.value)} />
                  </label>
                )}
                {['web', 'api', 'full'].includes(option.id) && (
                  <label className="cy-field">
                    URL (optional, must be in scope — e.g. http://127.0.0.1:3000/search?q=x)
                    <input className="cy-input mono" value={url} onChange={(e) => setUrl(e.target.value)} />
                  </label>
                )}
                {['ports', 'full', 'vuln'].includes(option.id) && (
                  <label className="cy-field">
                    Ports (optional; default = common ports for the intensity)
                    <input
                      className="cy-input mono"
                      value={ports}
                      onChange={(e) => setPorts(e.target.value)}
                      placeholder="22, 80, 443, 3000"
                    />
                  </label>
                )}
                <div className="cy-row">
                  <label className="cy-field" style={{ flex: 1 }}>
                    Scan intensity
                    <select value={intensity} onChange={(e) => setIntensity(e.target.value)}>
                      {permittedLevels.map((l) => (
                        <option key={l}>{l}</option>
                      ))}
                    </select>
                  </label>
                  <label className="cy-field" style={{ flex: 1 }}>
                    Time limit (s)
                    <input
                      className="cy-input"
                      type="number"
                      min={30}
                      max={policy?.max_time_limit || 1800}
                      value={timeLimit}
                      onChange={(e) => setTimeLimit(e.target.value)}
                    />
                  </label>
                </div>
              </>
            ))}
          {needs === 'file' && (
            <label className="cy-field">
              Sample or evidence file (max 25 MB — analysed statically, never executed)
              <input className="cy-input" type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} />
            </label>
          )}
          {option.id === 'forensics' && (
            <label className="cy-field">
              …or paste logs to build a forensic timeline instead
              <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="auth.log, access.log…" />
            </label>
          )}
          {needs === 'text' && option.id !== 'forensics' && (
            <label className="cy-field">
              Indicators or text (IPs, domains, URLs, hashes, a threat report…)
              <textarea value={text} onChange={(e) => setText(e.target.value)} />
            </label>
          )}
          {needs === 'policy' && <PolicyForm pol={pol} setPol={setPol} />}
        </div>
        <ScopeReview
          option={option}
          target={needs === 'target' ? target : null}
          host={host}
          intensity={intensity}
          timeLimit={timeLimit}
          needs={needs}
          file={file}
        />
      </div>
      <div className="cy-row" style={{ marginTop: 12, justifyContent: 'space-between' }}>
        <label className="cy-check">
          <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
          <span>
            I confirm I own this {needs === 'target' ? 'target' : 'material'} or have written permission to test it, and
            I accept that this action is logged.
          </span>
        </label>
        <button
          className="cy-btn primary"
          disabled={!ready || busy || (option.id === 'forensics' && !file && !text.trim())}
          onClick={start}
        >
          {busy ? <Loader2 size={15} className="spin" /> : <Play size={15} />} Start
        </button>
      </div>
    </Panel>
  )
}

function ScopeReview({ option, target, host, intensity, timeLimit, needs, file }) {
  return (
    <div className="cy-panel" style={{ background: 'var(--cy-well-2)' }}>
      <div className="cy-ph">
        <h3>Scope review</h3>
      </div>
      <dl className="kv">
        <dt>Target</dt>
        <dd className="mono">
          {needs === 'target' ? host || '—' : needs === 'file' ? file?.name || 'no file selected' : 'local input'}
        </dd>
        <dt>Target owner</dt>
        <dd>{target?.owner || (needs === 'target' ? '—' : 'you')}</dd>
        <dt>Authorization</dt>
        <dd>
          {needs !== 'target' ? (
            <span className="st approved">local analysis</span>
          ) : target ? (
            <>
              <St s={target.status} /> <small className="cy-dim">via {target.verified_by || '—'}</small>
              {target.approved_by && <small className="cy-dim"> · approved by {target.approved_by}</small>}
            </>
          ) : (
            <span className="st revoked">no approved target</span>
          )}
        </dd>
        <dt>Allowed hosts</dt>
        <dd className="mono">{target ? target.hosts.join(', ') : '—'}</dd>
        <dt>Testing scope</dt>
        <dd>{option.desc}</dd>
        <dt>Permitted tools</dt>
        <dd>
          {option.tools.map((t) => (
            <span className="tag" key={t} title={t.endsWith('?') ? 'used only if installed' : ''}>
              {t}
            </span>
          ))}
        </dd>
        <dt>Scan intensity</dt>
        <dd>
          {needs === 'target' ? intensity : 'n/a'}{' '}
          {target && <small className="cy-dim">(max approved: {target.max_intensity})</small>}
        </dd>
        <dt>Time limit</dt>
        <dd>{needs === 'target' ? `${timeLimit} s` : '120 s'}</dd>
        <dt>Expires</dt>
        <dd>{target?.expires_at ? new Date(target.expires_at).toLocaleDateString() : '—'}</dd>
        <dt>Execution status</dt>
        <dd>
          <span className="st">not started</span>
        </dd>
      </dl>
    </div>
  )
}

function PolicyForm({ pol, setPol }) {
  const set = (k, v) => setPol((p) => ({ ...p, [k]: v }))
  return (
    <div className="cy-form">
      <div className="cy-row">
        {[
          ['min_length', 'Min length'],
          ['max_length', 'Max length'],
          ['rotation_days', 'Forced change (days, 0 = never)'],
          ['lockout_threshold', 'Lockout after N failures (0 = none)'],
        ].map(([k, l]) => (
          <label className="cy-field" key={k} style={{ flex: '1 1 140px' }}>
            {l}
            <input
              className="cy-input"
              type="number"
              min={0}
              value={pol[k]}
              onChange={(e) => set(k, Number(e.target.value))}
            />
          </label>
        ))}
      </div>
      <label className="cy-field">
        Password storage
        <select value={pol.storage} onChange={(e) => set('storage', e.target.value)}>
          {['argon2id', 'bcrypt', 'scrypt', 'pbkdf2', 'sha256', 'sha1', 'md5', 'plaintext'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
      {[
        ['blocklist', 'Breached / common password blocklist'],
        ['rate_limit', 'Rate limiting on failed logins'],
        ['mfa', 'Multi-factor authentication required'],
        ['complexity_rules', 'Composition rules (upper/digit/symbol)'],
      ].map(([k, l]) => (
        <label className="cy-check" key={k}>
          <input type="checkbox" checked={pol[k]} onChange={(e) => set(k, e.target.checked)} /> {l}
        </label>
      ))}
    </div>
  )
}

function Console({ id, onRetry, go }) {
  const [a, setA] = useState(null)
  const [err, setErr] = useState('')
  const logRef = useRef(null)
  const load = useCallback(async () => {
    try {
      setA(await api(`/api/cyber/assessments/${id}`))
    } catch (e) {
      setErr(e.message)
    }
  }, [id])
  useEffect(() => {
    void load()
    return live.on('cyber', ({ data }) => {
      if (data.id !== id) return
      setA((prev) => {
        if (!prev) return prev
        const merged = { ...prev, ...data, log: mergeLog(prev.log, data.log_tail) }
        return merged
      })
      if (!ACTIVE.includes(data.status)) void load() // final state: fetch findings
    })
  }, [id, load])
  useEffect(() => {
    if (!a || !ACTIVE.includes(a.status)) return
    const t = setInterval(() => !document.hidden && load(), 5000) // fallback if the WebSocket is down
    return () => clearInterval(t)
  }, [a?.status, load]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [a?.log?.length])

  const control = async (op) => {
    try {
      const r = await api(`/api/cyber/assessments/${id}/${op}`, { method: 'POST' })
      if (op === 'retry') {
        toast.ok('Retest started')
        onRetry(r)
      } else {
        toast.ok(`${op} sent`)
        void load()
      }
    } catch (e) {
      toast.err(e)
    }
  }
  const findings = a?.findings || []
  const counts = useMemo(() => {
    const c = {}
    findings.forEach((f) => (c[f.severity] = (c[f.severity] || 0) + 1))
    return c
  }, [findings])
  if (err) return <div className="cy-note warn">{err}</div>
  if (!a) return <div className="cy-empty">Loading assessment…</div>
  const active = ACTIVE.includes(a.status)
  return (
    <Panel
      title="Live console"
      icon={Zap}
      className="glow"
      right={
        <span className="cy-row">
          <St s={a.status} /> <small className="cy-dim mono">{a.id.slice(0, 8)}</small>
        </span>
      }
    >
      <div className="t" style={{ fontWeight: 700, marginBottom: 6 }}>
        {a.title}
      </div>
      <div className="cy-row cy-small cy-dim" style={{ marginBottom: 6 }}>
        <span>agent: {a.agent || '—'}</span>
        <span>· intensity {a.intensity}</span>
        <span>· limit {a.time_limit}s</span>
        {a.started_at && <span>· started {ago(a.started_at)}</span>}
      </div>
      <div className="cy-bar" style={{ height: 9 }}>
        <i style={{ width: `${a.progress}%` }} />
      </div>
      <div className="cy-row cy-small" style={{ justifyContent: 'space-between', margin: '4px 0 10px' }}>
        <span className="cy-dim">{active ? a.step : a.error || 'Finished'}</span>
        <b className="mono">{Math.round(a.progress)}%</b>
      </div>
      <div className="cy-row" style={{ marginBottom: 10 }}>
        {a.status === 'paused' ? (
          <button className="cy-btn green sm" onClick={() => control('resume')}>
            <Play size={13} /> Resume
          </button>
        ) : (
          <button className="cy-btn amber sm" disabled={a.status !== 'running'} onClick={() => control('pause')}>
            <Pause size={13} /> Pause
          </button>
        )}
        <button
          className="cy-btn sm"
          disabled={!active}
          onClick={() => control('stop')}
          title="Finish now, keep results"
        >
          <Square size={13} /> Stop
        </button>
        <button className="cy-btn red sm" disabled={!active} onClick={() => control('cancel')}>
          <Ban size={13} /> Cancel
        </button>
        <button className="cy-btn sm" disabled={active} onClick={() => control('retry')} title="Run again (retest)">
          <RotateCcw size={13} /> Retry
        </button>
        <span style={{ flex: 1 }} />
        <button className="cy-btn sm ghost" disabled={active} onClick={() => openReportHtml(a.id).catch(toast.err)}>
          <FileText size={13} /> Report
        </button>
        <button
          className="cy-btn sm ghost"
          disabled={active}
          onClick={() =>
            download(`/api/cyber/reports/${a.id}?format=csv`, `findings-${a.id.slice(0, 8)}.csv`).catch(toast.err)
          }
        >
          <FileDown size={13} /> CSV
        </button>
      </div>
      <div className="steps" style={{ marginBottom: 10 }}>
        {a.steps.map((s, i) => (
          <div className={`step ${s.status}`} key={i}>
            <span className="dot">
              {s.status === 'done' ? (
                <CheckCircle2 size={12} />
              ) : s.status === 'running' ? (
                <Loader2 size={11} className="spin" />
              ) : s.status === 'halted' ? (
                <XCircle size={12} />
              ) : (
                <Circle size={8} />
              )}
            </span>
            {s.name}
            {s.detail && <small title={s.detail}>{s.detail}</small>}
          </div>
        ))}
      </div>
      <div className="cy-console" ref={logRef} aria-live="polite">
        {(a.log || []).map((l, i) => (
          <div key={i} className={`l-${l.level}`}>
            <span className="l-dim">[{l.t}]</span> {l.msg}
          </div>
        ))}
        {active && <span className="cy-pulse">▌</span>}
      </div>
      {!active && (
        <div style={{ marginTop: 12 }}>
          <div className="cy-row" style={{ marginBottom: 8 }}>
            <b>Discovered findings ({findings.length})</b>
            {Object.entries(counts).map(([s, n]) => (
              <span key={s} className="cy-row cy-small" style={{ gap: 3 }}>
                <Sev s={s} /> {n}
              </span>
            ))}
            <span style={{ flex: 1 }} />
            <span className="cy-small cy-dim">risk {a.risk_score}/100</span>
          </div>
          {findings.length === 0 ? (
            <div className="cy-empty">No findings recorded.</div>
          ) : (
            <div className="cy-scroll" style={{ maxHeight: 420 }}>
              {findings.map((f) => (
                <FindingCard key={f.id} f={f} />
              ))}
            </div>
          )}
          <button className="cy-btn sm" style={{ marginTop: 8 }} onClick={() => go('cyber-reports', a.id)}>
            <Upload size={13} /> Open in Report Center
          </button>
        </div>
      )}
    </Panel>
  )
}

function mergeLog(prev = [], tail = []) {
  if (!tail?.length) return prev
  const key = (l) => `${l.t}|${l.msg}`
  const seen = new Set(prev.slice(-60).map(key))
  return [...prev, ...tail.filter((l) => !seen.has(key(l)))].slice(-600)
}

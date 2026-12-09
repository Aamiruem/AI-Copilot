// Creator command center overview: every number here is counted from this account's own packages, approvals,
// reports and Social drafts (GET /api/creator/overview). Nothing is estimated or invented.
import {
  ArrowRight,
  BadgeCheck,
  CheckCircle2,
  Clapperboard,
  Gauge,
  Loader2,
  Radar,
  Rocket,
  ShieldAlert,
  Sparkles,
  Timer,
  Volume2,
  XCircle,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { timeAgo } from '../../lib/agents'
import { api } from '../../lib/api'
import { CommandCenter } from './CommandCenter'
import { LABELS } from './shared'

export function Overview({ status, refreshKey, onTab, onStart, starting, go }) {
  const [o, setO] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    api('/api/creator/overview')
      .then((d) => alive && setO(d))
      .catch((e) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [refreshKey])
  if (error) return <div className="alert">{error}</div>
  if (!o) return <p className="cs-dim">Loading overview…</p>

  const speak = () => {
    if (!window.speechSynthesis || !o.report) return
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(o.report.text))
  }
  const kpis = [
    ['Packages', o.packages, 'all time', Clapperboard, 'pipeline'],
    ['In production', o.in_progress, 'agents working now', Timer, 'pipeline'],
    ['Waiting for you', o.waiting, 'ready to approve', BadgeCheck, 'approvals'],
    ['Needs revision', o.needs_revision, 'QA found critical issues', ShieldAlert, 'approvals'],
    ['Approved', o.approved, `${o.published} published`, CheckCircle2, 'approvals'],
    ['Average QA score', o.avg_quality ?? '—', o.avg_quality == null ? 'no checked packages' : 'out of 100', Gauge],
  ]
  const draftTotal = Object.values(o.drafts).reduce((a, b) => a + b, 0)
  return (
    <div className="cs-ov">
      <section className="cs-card cs-brief" aria-label="Briefing">
        <div>
          <p className="cs-eyebrow">Creator Intelligence</p>
          <h2>
            {o.report
              ? o.report.text.split('\n')[0]
              : 'No opportunity scan yet. Run one to get your first content report.'}
          </h2>
          {o.report && (
            <p className="cs-dim">
              {o.report.niche} · scanned {timeAgo(o.report.at)}
            </p>
          )}
        </div>
        <div className="cs-row">
          {o.report && 'speechSynthesis' in window && (
            <button className="btn ghost sm" onClick={speak}>
              <Volume2 size={14} aria-hidden="true" /> Read aloud
            </button>
          )}
          <button className="btn primary sm" onClick={() => onTab('opps')}>
            <Radar size={14} aria-hidden="true" /> {o.report ? 'Open opportunities' : 'Find opportunities'}
          </button>
        </div>
      </section>

      <div className="cs-kpis">
        {kpis.map(([label, value, sub, Icon, tab]) => {
          const body = (
            <>
              <span className="cs-kpi-icon" aria-hidden="true">
                <Icon size={16} />
              </span>
              <span className="cs-kpi-label">{label}</span>
              <b className="cs-kpi-value">{value}</b>
              <small>{sub}</small>
            </>
          )
          return tab ? (
            <button key={label} className="cs-card cs-kpi" onClick={() => onTab(tab)}>
              {body}
            </button>
          ) : (
            <div key={label} className="cs-card cs-kpi">
              {body}
            </div>
          )
        })}
      </div>

      <div className="cs-ov-grid">
        <section className="cs-card cs-chart-card" aria-label="Packages started per day">
          <h3>Packages started per day · last 14 days</h3>
          <DayBars rows={o.per_day} />
        </section>

        <section className="cs-card" aria-label="Top opportunities">
          <h3>Top opportunities</h3>
          {o.report?.top?.length ? (
            <ol className="cs-top">
              {o.report.top.map((t) => (
                <li key={t.topic}>
                  <div className="cs-top-main">
                    <b>{t.topic}</b>
                    <small>
                      {t.format} · {t.confidence} confidence
                    </small>
                    <span className="cs-meter" aria-hidden="true">
                      <i style={{ width: `${t.score}%` }} />
                    </span>
                  </div>
                  <span className="cs-top-score">{t.score}</span>
                  <button
                    className="btn ghost sm"
                    disabled={Boolean(starting) || !status.llm.available}
                    title={status.llm.available ? 'Start the agents on this topic' : 'Needs a language model'}
                    onClick={() => onStart({ topic: t.topic, report_id: o.report.id })}
                  >
                    {starting === t.topic ? (
                      <Loader2 size={14} className="cs-spin" aria-hidden="true" />
                    ) : (
                      <Rocket size={14} aria-hidden="true" />
                    )}
                    Start
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p className="cs-dim">Scan your niche to see scored opportunities here.</p>
          )}
        </section>
      </div>

      <section className="cs-card" aria-label="Content workflow">
        <h3>Content workflow · live counts</h3>
        <Workflow o={o} onTab={onTab} />
      </section>

      <CommandCenter refreshKey={refreshKey} onTab={onTab} go={go} />

      <div className="cs-ov-grid">
        <section className="cs-card" aria-label="Drafts in Social">
          <h3>Drafts created in Social</h3>
          {draftTotal ? (
            <ul className="cs-mini-list">
              {Object.entries(o.drafts).map(([k, v]) => (
                <li key={k}>
                  <span>{k.replace(/_/g, ' ')}</span>
                  <b>{v}</b>
                </li>
              ))}
            </ul>
          ) : (
            <p className="cs-dim">None yet. Approving a package creates YouTube and Instagram drafts there.</p>
          )}
          <p className="cs-dim">
            {o.approvals} approval decision{o.approvals === 1 ? '' : 's'} recorded, each tied to a content version.
          </p>
        </section>
        <Systems status={status} />
      </div>
    </div>
  )
}

/** Single-series column chart: thin rounded columns on one baseline, value tooltip on hover/focus, table view. */
function DayBars({ rows }) {
  const [hover, setHover] = useState(null)
  const W = 560
  const H = 170
  const pad = { l: 26, r: 6, t: 14, b: 24 }
  const max = Math.max(1, ...rows.map((r) => r.packages))
  const slot = (W - pad.l - pad.r) / rows.length
  const bw = Math.min(18, slot - 6)
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / max)
  const day = (d) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  const total = rows.reduce((a, r) => a + r.packages, 0)
  return (
    <div className="cs-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${total} packages started in the last 14 days`}>
        <text x={pad.l - 6} y={pad.t + 4} textAnchor="end" className="cs-axis">
          {max}
        </text>
        <text x={pad.l - 6} y={H - pad.b} textAnchor="end" className="cs-axis">
          0
        </text>
        <line x1={pad.l} x2={W - pad.r} y1={H - pad.b} y2={H - pad.b} className="cs-baseline" />
        {rows.map((r, i) => {
          const cx = pad.l + slot * i + slot / 2
          const top = y(r.packages)
          const h = H - pad.b - top
          const rad = Math.min(4, h / 2, bw / 2)
          return (
            <g
              key={r.day}
              tabIndex={0}
              role="img"
              aria-label={`${day(r.day)}: ${r.packages} packages`}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
            >
              <rect x={cx - slot / 2} y={pad.t} width={slot} height={H - pad.t - pad.b} fill="transparent" />
              {r.packages > 0 && (
                <path
                  className={`cs-colbar${hover === i ? ' on' : ''}`}
                  d={`M${cx - bw / 2},${H - pad.b} V${top + rad} Q${cx - bw / 2},${top} ${cx - bw / 2 + rad},${top}
                     H${cx + bw / 2 - rad} Q${cx + bw / 2},${top} ${cx + bw / 2},${top + rad} V${H - pad.b} Z`}
                />
              )}
              {(rows.length - 1 - i) % 2 === 0 && (
                <text x={cx} y={H - 6} textAnchor="middle" className="cs-axis">
                  {day(r.day)}
                </text>
              )}
            </g>
          )
        })}
      </svg>
      {hover != null && (
        <div className="cs-tip" style={{ left: `${((pad.l + slot * hover + slot / 2) / W) * 100}%` }} role="status">
          <b>{rows[hover].packages}</b> package{rows[hover].packages === 1 ? '' : 's'}
          <small>{day(rows[hover].day)}</small>
        </div>
      )}
      <details className="cs-table-view">
        <summary>Table view</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">Packages started</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.day}>
                <td>{day(r.day)}</td>
                <td className="num">{r.packages}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  )
}

function Workflow({ o, onTab }) {
  const s = o.stages
  const sum = (...k) => k.reduce((a, x) => a + (s[x] || 0), 0)
  const nodes = [
    ['Opportunities', o.report ? `${o.report.count ?? o.report.top.length} scored` : 'no scan', Radar, 'opps'],
    [
      'Agents working',
      sum('understanding', 'researching', 'planning', 'generating', 'editing', 'producing', 'validating', 'paused'),
      Sparkles,
      'pipeline',
    ],
    ['Needs revision', sum('needs_revision'), ShieldAlert, 'approvals'],
    ['Waiting for approval', sum('waiting_for_approval'), BadgeCheck, 'approvals'],
    ['Approved → drafts', sum('approved'), CheckCircle2, 'approvals'],
    ['Published', sum('published'), Rocket, 'approvals'],
  ]
  const stopped = sum('failed', 'cancelled', 'rejected')
  return (
    <>
      <ol className="cs-flow">
        {nodes.map(([label, n, Icon, tab], i) => (
          <li key={label}>
            <button className="cs-flow-node" onClick={() => onTab(tab)}>
              <Icon size={16} aria-hidden="true" />
              <b>{n}</b>
              <small>{label}</small>
            </button>
            {i < nodes.length - 1 && <ArrowRight className="cs-flow-arrow" size={16} aria-hidden="true" />}
          </li>
        ))}
      </ol>
      {stopped > 0 && (
        <p className="cs-dim">
          <XCircle size={13} aria-hidden="true" /> {stopped} stopped (
          {['failed', 'cancelled', 'rejected']
            .filter((k) => s[k])
            .map((k) => `${s[k]} ${LABELS[k].toLowerCase()}`)
            .join(', ')}
          ). Open the pipeline to retry.
        </p>
      )}
    </>
  )
}

export function Systems({ status }) {
  const items = [
    ...status.sources.map((x) => ({ label: x.label, ok: x.connected, detail: x.setup || x.measures })),
    {
      label: 'Language model',
      ok: status.llm.available,
      detail: status.llm.available ? status.llm.model : 'not configured: scripts need LLM_PROVIDER',
    },
    { label: 'Neural voice', ok: status.voice, detail: 'voiceover MP3 + timed subtitles' },
    {
      label: 'Video rendering',
      ok: Boolean(status.video_render),
      detail: status.video_detail || 'FFmpeg not available',
    },
  ]
  return (
    <section className="cs-card" aria-label="Systems">
      <h3>Systems</h3>
      <ul className="cs-sys">
        {items.map((i) => (
          <li key={i.label} className={i.ok ? 'ok' : 'off'}>
            {i.ok ? (
              <CheckCircle2 size={14} aria-label="Connected" />
            ) : (
              <XCircle size={14} aria-label="Not connected" />
            )}
            <span>
              <b>{i.label}</b>
              <small>{i.detail}</small>
            </span>
          </li>
        ))}
      </ul>
      <p className="cs-dim">Publishing: {status.publishing}.</p>
    </section>
  )
}

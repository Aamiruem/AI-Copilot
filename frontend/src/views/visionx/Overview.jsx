// Overview & reports: measured totals for the chosen period, objects per day, categories, verification outcomes,
// recent results, and downloads (CSV, or print to PDF).
import {
  AlertTriangle,
  BarChart3,
  Boxes,
  Camera,
  CheckCircle2,
  Download,
  FileVideo,
  Gauge,
  Image as ImageIcon,
  Printer,
  ShieldCheck,
  Timer,
  XCircle,
  Zap,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { nice, pct, vx } from '../../lib/visionx'
import { CategoryBars, DayChart, Panel, Stat } from './parts'

const PERIODS = [
  [1, 'Today'],
  [7, '7 days'],
  [30, '30 days'],
  [90, '90 days'],
]
function printReport() {
  document.body.classList.add('print-vx')
  window.addEventListener('afterprint', () => document.body.classList.remove('print-vx'), { once: true })
  window.print()
}

export const SOURCE_ICON = { image: ImageIcon, video: FileVideo, camera: Camera }

export default function Overview({ go, refresh }) {
  const [days, setDays] = useState(7)
  const [st, setSt] = useState(null)
  const [recent, setRecent] = useState([])
  const [err, setErr] = useState('')

  useEffect(() => {
    let live = true
    Promise.all([vx.stats(days), vx.records({ days, limit: 6 })])
      .then(([s, r]) => {
        if (!live) return
        setSt(s)
        setRecent(r.items)
        setErr('')
      })
      .catch((e) => live && setErr(e.message || 'Could not load the numbers.'))
    return () => {
      live = false
    }
  }, [days, refresh])

  const c = st?.checks || {}
  return (
    <div className="vx-overview">
      <div className="vx-toolbar">
        <div className="vx-seg" role="tablist" aria-label="Period">
          {PERIODS.map(([d, l]) => (
            <button key={d} className={days === d ? 'on' : ''} onClick={() => setDays(d)}>
              {l}
            </button>
          ))}
        </div>
        <div className="vx-actions">
          <button className="vx-btn sm" onClick={() => vx.exportCsv('records', days)}>
            <Download size={14} /> Results CSV
          </button>
          <button className="vx-btn sm" onClick={() => vx.exportCsv('checks', days)}>
            <Download size={14} /> Verifications CSV
          </button>
          <button className="vx-btn sm" onClick={printReport}>
            <Printer size={14} /> Print / PDF
          </button>
        </div>
      </div>
      {err && <p className="vx-error">{err}</p>}

      <div className="vx-stats wide">
        <Stat
          icon={Boxes}
          label="Objects detected"
          value={st?.objects ?? '–'}
          sub={`${st?.results ?? 0} result${st?.results === 1 ? '' : 's'} saved`}
        />
        <Stat icon={CheckCircle2} label="Verified" value={c.verified ?? '–'} tone="ok" />
        <Stat icon={XCircle} label="Not verified" value={c.not_verified ?? '–'} tone="bad" />
        <Stat
          icon={AlertTriangle}
          label="Needs review"
          value={c.needs_review ?? '–'}
          sub={`${c.pending ?? 0} waiting for you`}
          tone="warn"
        />
        <Stat icon={Gauge} label="Avg confidence" value={st ? pct(st.avg_confidence) : '–'} />
        <Stat
          icon={Timer}
          label="Avg detection time"
          value={st ? `${Math.round(st.avg_detect_ms)} ms` : '–'}
          sub={st?.avg_fps ? `${st.avg_fps.toFixed(1)} FPS live` : 'measured on your device'}
        />
      </div>

      {st && !st.results && !c.total && (
        <div className="vx-start">
          <h3>Start detecting</h3>
          <div className="vx-start-grid">
            {[
              ['live', Camera, 'Live camera', 'Webcam or USB cameras, with tracking'],
              ['image', ImageIcon, 'Pictures', 'Boxes, positions, text and QR codes'],
              ['video', FileVideo, 'Video file', 'Counts each object once'],
              ['verify', ShieldCheck, 'Verify', 'Is the right thing there?'],
            ].map(([id, Icon, t, h]) => (
              <button key={id} onClick={() => go(id)}>
                <Icon size={20} />
                <b>{t}</b>
                <span>{h}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="vx-grid-2">
        <Panel title="Objects per day" icon={BarChart3}>
          <DayChart days={st?.per_day} period={days} />
        </Panel>
        <Panel title="By category" icon={Boxes}>
          <CategoryBars data={st?.categories} />
        </Panel>
      </div>

      <div className="vx-grid-2">
        <Panel
          title="Recent results"
          icon={Zap}
          actions={
            <button className="vx-link" onClick={() => go('history')}>
              All history
            </button>
          }
        >
          {recent.length ? (
            <ul className="vx-recent">
              {recent.map((r) => {
                const Icon = SOURCE_ICON[r.source] || ImageIcon
                return (
                  <li key={r.id}>
                    <Icon size={16} />
                    <div>
                      <b>{r.name || r.source}</b>
                      <small>
                        {new Date(r.created_at).toLocaleString()} ·{' '}
                        {Object.entries(r.counts)
                          .slice(0, 4)
                          .map(([l, n]) => `${n} ${nice(l)}`)
                          .join(', ') || 'nothing found'}
                      </small>
                    </div>
                    <span className="vx-pill">{pct(r.avg_confidence)}</span>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="vx-empty">No results in this period.</p>
          )}
        </Panel>
        <Panel title="Where results came from" icon={Camera}>
          <ul className="vx-sources">
            {['camera', 'image', 'video'].map((s) => {
              const Icon = SOURCE_ICON[s]
              return (
                <li key={s}>
                  <Icon size={16} /> {s === 'camera' ? 'Camera sessions' : s === 'image' ? 'Pictures' : 'Videos'}
                  <b>{st?.sources?.[s] || 0}</b>
                </li>
              )
            })}
          </ul>
          {c.pending > 0 && (
            <button className="vx-btn sm warn" onClick={() => go('verify')}>
              <AlertTriangle size={14} /> Review {c.pending} waiting check{c.pending === 1 ? '' : 's'}
            </button>
          )}
        </Panel>
      </div>
    </div>
  )
}

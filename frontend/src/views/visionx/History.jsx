// Detection and verification history with filters, search, snapshots (when kept) and review.
import { Eye, Search, ShieldCheck, Trash2, X, Boxes } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from '../../lib/toast'
import { COCO, drawBoxes, nice, pct, vx } from '../../lib/visionx'
import { SOURCE_ICON } from './Overview'
import { Panel, StatusBadge } from './parts'
import { CheckResult } from './Verify'

export default function History({ refresh, onChanged }) {
  const [tab, setTab] = useState('results')
  return (
    <div className="vx-history">
      <div className="vx-seg" role="tablist">
        <button className={tab === 'results' ? 'on' : ''} onClick={() => setTab('results')}>
          <Boxes size={14} /> Detection results
        </button>
        <button className={tab === 'checks' ? 'on' : ''} onClick={() => setTab('checks')}>
          <ShieldCheck size={14} /> Verifications
        </button>
      </div>
      {tab === 'results' ? (
        <Results refresh={refresh} onChanged={onChanged} />
      ) : (
        <Checks refresh={refresh} onChanged={onChanged} />
      )}
    </div>
  )
}

function Results({ refresh, onChanged }) {
  const [f, setF] = useState({ source: '', label: '', q: '', days: 30 })
  const [data, setData] = useState({ total: 0, items: [] })
  const [open, setOpen] = useState(null)

  const load = useCallback(() => {
    vx.records({ ...f, limit: 100 })
      .then(setData)
      .catch((e) => toast.err(e.message))
  }, [f])
  useEffect(() => {
    const t = setTimeout(load, 250)
    return () => clearTimeout(t)
  }, [load, refresh])

  const remove = async (id) => {
    await vx.deleteRecord(id).catch((e) => toast.err(e.message))
    load()
    onChanged?.()
  }

  return (
    <Panel title={`${data.total} result${data.total === 1 ? '' : 's'}`} icon={Boxes}>
      <div className="vx-filters">
        <label className="vx-search">
          <Search size={14} />
          <input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Search by name" />
        </label>
        <select value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} aria-label="Source">
          <option value="">All sources</option>
          <option value="camera">Camera</option>
          <option value="image">Pictures</option>
          <option value="video">Videos</option>
        </select>
        <select value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} aria-label="Object">
          <option value="">Any object</option>
          {COCO.map((l) => (
            <option key={l} value={l}>
              {nice(l)}
            </option>
          ))}
        </select>
        <select value={f.days} onChange={(e) => setF({ ...f, days: +e.target.value })} aria-label="Period">
          {[1, 7, 30, 90, 365].map((d) => (
            <option key={d} value={d}>
              {d === 1 ? 'Today' : `Last ${d} days`}
            </option>
          ))}
        </select>
      </div>
      {data.items.length ? (
        <div className="vx-scroll">
          <table className="vx-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Source</th>
                <th>Name</th>
                <th>Objects</th>
                <th>Confidence</th>
                <th>Speed</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.items.map((r) => {
                const Icon = SOURCE_ICON[r.source]
                return (
                  <tr key={r.id}>
                    <td>{new Date(r.created_at).toLocaleString()}</td>
                    <td>
                      <Icon size={14} /> {r.source}
                    </td>
                    <td className="vx-name">{r.name}</td>
                    <td>
                      {Object.entries(r.counts)
                        .map(([l, n]) => `${n} ${nice(l)}`)
                        .join(', ') || '—'}
                    </td>
                    <td>{pct(r.avg_confidence)}</td>
                    <td>
                      {Math.round(r.detect_ms)} ms{r.fps ? ` · ${r.fps.toFixed(1)} FPS` : ''}
                    </td>
                    <td className="vx-row-actions">
                      <button className="vx-icon-btn" onClick={() => setOpen(r.id)} aria-label="Open">
                        <Eye size={14} />
                      </button>
                      <button className="vx-icon-btn" onClick={() => remove(r.id)} aria-label="Delete">
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="vx-empty">No results match.</p>
      )}
      {open && <RecordModal id={open} onClose={() => setOpen(null)} />}
    </Panel>
  )
}

function RecordModal({ id, onClose }) {
  const [r, setR] = useState(null)
  const canvas = useRef(null)
  const img = useRef(null)
  useEffect(() => {
    vx.record(id)
      .then(setR)
      .catch((e) => toast.err(e.message))
  }, [id])
  const draw = () => {
    const i = img.current
    const c = canvas.current
    if (!i || !c || !r) return
    c.width = i.naturalWidth
    c.height = i.naturalHeight
    drawBoxes(
      c,
      r.objects
        .filter((o) => o.box?.length === 4)
        .map((o) => ({ ...o, box: { x: o.box[0], y: o.box[1], w: o.box[2], h: o.box[3] } })),
    )
  }
  return (
    <div className="vx-modal" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="vx-modal-card" onClick={(e) => e.stopPropagation()}>
        <header>
          <h3>{r?.name || 'Result'}</h3>
          <button className="vx-icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </header>
        {!r ? (
          <p className="vx-empty">Loading…</p>
        ) : (
          <>
            {r.snapshot ? (
              <div className="vx-media still">
                <img ref={img} src={r.snapshot} alt={r.name} onLoad={draw} />
                <canvas ref={canvas} />
              </div>
            ) : (
              <p className="vx-note">
                No picture kept for this result. Turn on “Keep snapshots” in Settings to keep them.
              </p>
            )}
            <p className="vx-fine">
              {new Date(r.created_at).toLocaleString()} · {r.source} · {r.model} · {r.width}×{r.height} · {r.frames}{' '}
              frame
              {r.frames === 1 ? '' : 's'} · {Math.round(r.detect_ms)} ms
            </p>
            <ul className="vx-chip-list">
              {Object.entries(r.counts).map(([l, n]) => (
                <li key={l}>
                  {n} × {nice(l)}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  )
}

function Checks({ refresh, onChanged }) {
  const [status, setStatus] = useState('')
  const [items, setItems] = useState([])
  const [open, setOpen] = useState(null)
  const load = useCallback(
    () =>
      vx
        .checks({ status, days: 365, limit: 200 })
        .then(setItems)
        .catch((e) => toast.err(e.message)),
    [status],
  )
  useEffect(() => {
    load()
  }, [load, refresh])
  const review = async (c, decision, note) => {
    try {
      await vx.review(c.id, decision, note)
      load()
      onChanged?.()
    } catch (e) {
      toast.err(e.message)
    }
  }
  const cur = items.find((c) => c.id === open)
  return (
    <Panel title={`${items.length} verification${items.length === 1 ? '' : 's'}`} icon={ShieldCheck}>
      <div className="vx-filters">
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">Every status</option>
          <option value="VERIFIED">Verified</option>
          <option value="NOT_VERIFIED">Not verified</option>
          <option value="NEEDS_REVIEW">Needs review</option>
        </select>
      </div>
      {items.length ? (
        <ul className="vx-queue">
          {items.map((c) => (
            <li key={c.id} className={open === c.id ? 'on' : ''}>
              <StatusBadge status={c.status} />
              <div>
                <b>{c.name}</b>
                <small>
                  {new Date(c.created_at).toLocaleString()} · {pct(c.confidence)} ·{' '}
                  {c.review ? `${c.review} by ${c.reviewed_by}` : 'not reviewed'}
                </small>
              </div>
              <button className="vx-btn sm" onClick={() => setOpen(open === c.id ? null : c.id)}>
                {open === c.id ? 'Close' : 'Details'}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="vx-empty">No verifications yet.</p>
      )}
      {cur && <CheckResult key={cur.id + cur.review} check={cur} onReview={review} />}
    </Panel>
  )
}

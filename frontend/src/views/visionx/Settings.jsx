// Settings: detection model and confidence limit (this device), data retention and snapshots (stored on the server),
// clear everything, and an honest list of what this phase does and does not do.
import { Cpu, Database, Info, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from '../../lib/toast'
import { MODELS, pct, vx } from '../../lib/visionx'
import { Panel } from './parts'

export default function Settings({ prefs, setPrefs, delegate, onChanged }) {
  const [srv, setSrv] = useState(null)
  useEffect(() => {
    vx.settings()
      .then(setSrv)
      .catch(() => {})
  }, [])

  const saveSrv = async (patch) => {
    const next = { ...srv, ...patch }
    setSrv(next)
    try {
      const out = await vx.saveSettings({ retention_days: next.retention_days, keep_snapshots: next.keep_snapshots })
      toast.ok(out.removed ? `Saved. ${out.removed} older results removed.` : 'Saved.')
      onChanged?.()
    } catch (e) {
      toast.err(e.message)
    }
  }

  const clear = async () => {
    if (!window.confirm('Delete every VisionX result and verification you have saved? This cannot be undone.')) return
    try {
      const out = await vx.clear()
      toast.ok(`${out.removed} items deleted.`)
      onChanged?.()
    } catch (e) {
      toast.err(e.message)
    }
  }

  return (
    <div className="vx-grid-2">
      <Panel title="Detection on this device" icon={Cpu}>
        <div className="vx-options">
          {Object.entries(MODELS).map(([id, m]) => (
            <label key={id} className={`vx-option${prefs.model === id ? ' on' : ''}`}>
              <input
                type="radio"
                name="vx-model"
                checked={prefs.model === id}
                onChange={() => setPrefs({ ...prefs, model: id })}
              />
              <b>{m.name}</b>
              <span>{m.hint}</span>
            </label>
          ))}
        </div>
        <label className="vx-field">
          <span>Minimum confidence: {pct(prefs.minScore)}</span>
          <input
            type="range"
            min="0.2"
            max="0.95"
            step="0.05"
            value={prefs.minScore}
            onChange={(e) => setPrefs({ ...prefs, minScore: +e.target.value })}
          />
        </label>
        <label className="vx-check">
          <input
            type="checkbox"
            checked={prefs.trails}
            onChange={(e) => setPrefs({ ...prefs, trails: e.target.checked })}
          />{' '}
          Show movement trails
        </label>
        <p className="vx-fine">
          Running on: {delegate || 'not loaded yet'} (GPU through WebGL when the browser allows it).
        </p>
      </Panel>

      <Panel title="Your data" icon={Database}>
        {srv ? (
          <>
            <label className="vx-field">
              <span>Keep results for</span>
              <select value={srv.retention_days} onChange={(e) => saveSrv({ retention_days: +e.target.value })}>
                {[7, 30, 90, 180, 365].map((d) => (
                  <option key={d} value={d}>
                    {d} days
                  </option>
                ))}
              </select>
            </label>
            <label className="vx-check">
              <input
                type="checkbox"
                checked={srv.keep_snapshots}
                onChange={(e) => saveSrv({ keep_snapshots: e.target.checked })}
              />{' '}
              Keep snapshots (a small picture with each result). Off by default: then no picture leaves this device.
            </label>
          </>
        ) : (
          <p className="vx-empty">Loading…</p>
        )}
        <button className="vx-btn danger" onClick={clear}>
          <Trash2 size={15} /> Delete all my VisionX data
        </button>
      </Panel>

      <Panel title="What this version does" icon={Info} className="vx-span">
        <ul className="vx-facts">
          <li>
            <b>Detection:</b> EfficientDet (MediaPipe) on your device, 80 everyday object types (people, vehicles,
            animals, bottles, phones, laptops, furniture…). Boxes, labels, confidence and X/Y/width/height.
          </li>
          <li>
            <b>Tracking:</b> IDs per object, movement direction, trails, entry and exit, objects left still with nobody
            near, removed objects, and unique counts that do not double-count.
          </li>
          <li>
            <b>Verification:</b> presence, absence, too many (duplicates), unexpected objects, reference-picture
            similarity (colour and layout), blur and lighting checks. The server decides and explains; you review.
          </li>
          <li>
            <b>Also:</b> text reading (OCR) and QR codes on pictures, plain-language answers, CSV export, print to PDF.
          </li>
          <li>
            <b>Not in this version:</b> RTSP/IP cameras (browsers cannot open RTSP; a small bridge on a PC is needed),
            training your own models (needs a GPU machine), segmentation, damage detection, and speed in km/h (needs
            camera calibration). Unknown object types are not recognised; they are simply not boxed.
          </li>
        </ul>
      </Panel>
    </div>
  )
}

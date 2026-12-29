import { Loader2, Scissors } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { fmtSeconds } from './videoShared'

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2]

/** Trim, reshape, speed, sound, text and logo for an uploaded video. Always works from the original upload, so an
 *  edit can be changed or undone later. `playhead` returns the player's current time in seconds. */
export function ClipEditor({ video, options, playhead, onChanged }) {
  const total = video.source_seconds || video.seconds || 1
  const saved = video.edit || {}
  const [e, setE] = useState({
    start: saved.start ?? 0,
    end: saved.end ?? total,
    format: saved.format || 'original',
    fit: saved.fit || 'blur',
    speed: saved.speed || 1,
    mute: !!saved.mute,
    text: saved.text || '',
    logo: !!saved.logo,
  })
  const [busy, setBusy] = useState(false)
  const set = (patch) => setE((old) => ({ ...old, ...patch }))
  // the player shows the edited video: turn its time back into a time in the original
  const here = () => Math.min(total, (saved.start || 0) + (playhead() || 0) * (saved.speed || 1))
  const setStart = (v) => set({ start: Math.max(0, Math.min(v, e.end - 1)) })
  const setEnd = (v) => set({ end: Math.min(total, Math.max(v, e.start + 1)) })

  const apply = async () => {
    setBusy(true)
    try {
      await api(`/api/social/videos/${video.id}/edit`, { method: 'POST', json: e })
      toast.ok('Applying your edit')
      onChanged()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="stack">
      <div className="clip-trim">
        <label className="field">
          Start: {fmtSeconds(e.start)}
          <input
            type="range"
            min={0}
            max={total}
            step={0.1}
            value={e.start}
            onChange={(x) => setStart(Number(x.target.value))}
          />
        </label>
        <button className="btn sm ghost" onClick={() => setStart(here())}>
          Start here
        </button>
        <label className="field">
          End: {fmtSeconds(e.end)}
          <input
            type="range"
            min={0}
            max={total}
            step={0.1}
            value={e.end}
            onChange={(x) => setEnd(Number(x.target.value))}
          />
        </label>
        <button className="btn sm ghost" onClick={() => setEnd(here())}>
          End here
        </button>
      </div>
      <p className="small muted">
        Keeps {fmtSeconds((e.end - e.start) / e.speed)} of {fmtSeconds(total)}. Pause the video where you want the cut,
        then press “Start here” or “End here”.
      </p>
      <div className="form-grid">
        <label className="field">
          Shape
          <select value={e.format} onChange={(x) => set({ format: x.target.value })}>
            <option value="original">Keep the original shape</option>
            {(options?.formats || []).map((f) => (
              <option key={f.id} value={f.id}>
                {f.label} ({f.use})
              </option>
            ))}
          </select>
        </label>
        {e.format !== 'original' && (
          <label className="field">
            Empty space
            <select value={e.fit} onChange={(x) => set({ fit: x.target.value })}>
              <option value="blur">Blurred background</option>
              <option value="crop">Crop to fill</option>
            </select>
          </label>
        )}
        <label className="field">
          Speed
          <select value={e.speed} onChange={(x) => set({ speed: Number(x.target.value) })}>
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}×
              </option>
            ))}
          </select>
        </label>
        <label className="field full">
          Text on the video (optional)
          <input maxLength={120} value={e.text} onChange={(x) => set({ text: x.target.value })} />
        </label>
        <label className="switch">
          <input type="checkbox" checked={e.mute} onChange={(x) => set({ mute: x.target.checked })} /> Remove the sound
        </label>
        <label className="switch">
          <input type="checkbox" checked={e.logo} onChange={(x) => set({ logo: x.target.checked })} /> Add my logo
        </label>
      </div>
      <button className="btn primary" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={apply}>
        {busy ? <Loader2 size={15} className="spin" /> : <Scissors size={15} />} Apply edit
      </button>
    </div>
  )
}

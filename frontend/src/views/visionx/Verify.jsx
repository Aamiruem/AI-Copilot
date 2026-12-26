// Object verification. The page collects evidence (what the detector saw in each frame, picture quality, similarity to
// an optional reference picture); the server decides VERIFIED / NOT VERIFIED / NEEDS REVIEW and explains why; a person
// can confirm or overrule any decision, and that review is written to the audit log.
import { Camera, Check, ImagePlus, ListChecks, Plus, ShieldCheck, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from '../../lib/toast'
import { COCO, detectFrame, nice, pct, quality, signature, similarity, vx } from '../../lib/visionx'
import { checkImage, loadImage } from './Media'
import { Panel, StatusBadge } from './parts'

const CAMERA_FRAMES = 15
const FRAME_GAP_MS = 200

const bestBox = (dets, label) =>
  dets.filter((d) => d.label === label).reduce((b, d) => (!b || d.score > b.score ? d : b), null)?.box

export default function Verify({ prefs, detector, incoming, onDone }) {
  const [name, setName] = useState('')
  const [expected, setExpected] = useState([{ label: 'bottle', min: 1, max: '' }])
  const [strict, setStrict] = useState(false)
  const [source, setSource] = useState('image')
  const [image, setImage] = useState(null) // {file, img, url, W, H}
  const [ref, setRef] = useState(null) // {url, sig}
  const [busy, setBusy] = useState('')
  const [result, setResult] = useState(null)
  const [queue, setQueue] = useState([])
  const video = useRef(null)
  const stream = useRef(null)

  const loadQueue = useCallback(
    () =>
      vx
        .checks({ pending: true, days: 90 })
        .then(setQueue)
        .catch(() => {}),
    [],
  )
  useEffect(() => {
    loadQueue()
  }, [loadQueue])

  const takeImage = async (file) => {
    const problem = checkImage(file)
    if (problem) return toast.err(problem)
    try {
      const { img, url } = await loadImage(file)
      setImage({ file, img, url, W: img.naturalWidth, H: img.naturalHeight })
      setSource('image')
      setResult(null)
      if (!name) setName(file.name.replace(/\.[^.]+$/, ''))
    } catch (e) {
      toast.err(e.message)
    }
  }
  useEffect(() => {
    if (incoming) takeImage(incoming)
  }, [incoming]) // eslint-disable-line react-hooks/exhaustive-deps

  const takeRef = async (file) => {
    const problem = checkImage(file)
    if (problem) return toast.err(problem)
    const { img, url } = await loadImage(file)
    setRef({ url, sig: signature(img, img.naturalWidth, img.naturalHeight) })
  }

  // camera for verification
  useEffect(() => {
    if (source !== 'camera') return undefined
    let gone = false
    navigator.mediaDevices
      ?.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
      .then((s) => {
        if (gone) return s.getTracks().forEach((t) => t.stop())
        stream.current = s
        video.current.srcObject = s
        video.current.play()
      })
      .catch(() => toast.err('The camera could not start. Allow camera access and try again.'))
    return () => {
      gone = true
      stream.current?.getTracks().forEach((t) => t.stop())
      stream.current = null
    }
  }, [source])

  const setRow = (i, patch) => setExpected((rows) => rows.map((r, k) => (k === i ? { ...r, ...patch } : r)))

  const run = async () => {
    if (!detector) return toast.err('The detection model is still loading.')
    const rows = expected.filter((r) => r.label)
    if (!rows.length && !ref) return toast.err('Add at least one expected object, or a reference picture.')
    const frames = []
    const sims = []
    const qs = []
    const look = (src, W, H) => {
      const { dets } = detectFrame(detector, src, W, H)
      frames.push(dets.slice(0, 60).map((d) => ({ label: d.label, score: +d.score.toFixed(4) })))
      qs.push(quality(src, W, H))
      if (ref) {
        const box = rows[0]
          ? bestBox(
              dets.filter((d) => d.score >= prefs.minScore),
              rows[0].label,
            )
          : null
        sims.push(similarity(ref.sig, signature(src, W, H, box)))
      }
    }
    try {
      if (source === 'image') {
        if (!image) return toast.err('Choose a picture to verify.')
        setBusy('Checking the picture…')
        look(image.img, image.W, image.H)
      } else {
        const v = video.current
        if (!v?.videoWidth) return toast.err('The camera is not ready yet.')
        for (let i = 0; i < CAMERA_FRAMES; i++) {
          setBusy(`Looking… frame ${i + 1} of ${CAMERA_FRAMES}`)
          look(v, v.videoWidth, v.videoHeight)
          await new Promise((r) => setTimeout(r, FRAME_GAP_MS))
        }
      }
      setBusy('Deciding…')
      const avg = (k) => +(qs.reduce((a, q) => a + q[k], 0) / qs.length).toFixed(3)
      const out = await vx.check({
        name: name.trim() || 'Verification',
        source,
        strict,
        min_score: prefs.minScore,
        expected: rows.map((r) => ({ label: r.label, min: +r.min || 0, max: r.max === '' ? null : +r.max })),
        frames,
        similarity: sims.length ? +(sims.reduce((a, b) => a + b, 0) / sims.length).toFixed(3) : null,
        quality: { sharpness: avg('sharpness'), brightness: avg('brightness') },
      })
      setResult(out)
      loadQueue()
      onDone?.()
    } catch (e) {
      toast.err(e.message || 'The check failed.')
    } finally {
      setBusy('')
    }
  }

  const review = async (check, decision, note = '') => {
    try {
      const out = await vx.review(check.id, decision, note)
      if (result?.id === out.id) setResult(out)
      toast.ok(decision === 'approved' ? 'Marked as verified by you.' : 'Marked as rejected by you.')
      loadQueue()
      onDone?.()
    } catch (e) {
      toast.err(e.message)
    }
  }

  return (
    <div className="vx-verify">
      <div className="vx-grid-main">
        <Panel title="What should be there?" icon={ListChecks}>
          <label className="vx-field">
            <span>Name of this check</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Shelf 3 – two bottles"
              maxLength={160}
            />
          </label>
          <div className="vx-expect">
            {expected.map((r, i) => (
              <div key={i} className="vx-expect-row">
                <select value={r.label} onChange={(e) => setRow(i, { label: e.target.value })} aria-label="Object">
                  {COCO.map((l) => (
                    <option key={l} value={l}>
                      {nice(l)}
                    </option>
                  ))}
                </select>
                <label>
                  at least
                  <input
                    type="number"
                    min="0"
                    max="500"
                    value={r.min}
                    onChange={(e) => setRow(i, { min: e.target.value })}
                  />
                </label>
                <label>
                  at most
                  <input
                    type="number"
                    min="0"
                    max="500"
                    value={r.max}
                    placeholder="any"
                    onChange={(e) => setRow(i, { max: e.target.value })}
                  />
                </label>
                <button
                  className="vx-icon-btn"
                  onClick={() => setExpected((rows) => rows.filter((_, k) => k !== i))}
                  aria-label="Remove"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
            <button
              className="vx-link"
              onClick={() => setExpected((rows) => [...rows, { label: 'person', min: 1, max: '' }].slice(0, 20))}
            >
              <Plus size={14} /> Add object
            </button>
          </div>
          <label className="vx-check">
            <input type="checkbox" checked={strict} onChange={(e) => setStrict(e.target.checked)} /> Fail if other
            objects are in view
          </label>
          <div className="vx-ref">
            {ref ? (
              <>
                <img src={ref.url} alt="Reference" />
                <span>Reference picture: the first expected object (or the whole frame) is compared with it.</span>
                <button className="vx-icon-btn" onClick={() => setRef(null)} aria-label="Remove reference">
                  <X size={14} />
                </button>
              </>
            ) : (
              <label className="vx-link">
                <ImagePlus size={14} /> Add a reference picture (optional)
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  hidden
                  onChange={(e) => e.target.files[0] && takeRef(e.target.files[0])}
                />
              </label>
            )}
          </div>
          <p className="vx-fine">
            Confidence is not proof. A result is only VERIFIED when the objects are found in most frames with good
            confidence, the picture is clear, and the reference (if any) matches closely. Everything else goes to a
            person.
          </p>
        </Panel>

        <Panel
          title="Evidence"
          icon={ShieldCheck}
          actions={
            <div className="vx-seg" role="tablist">
              <button className={source === 'image' ? 'on' : ''} onClick={() => setSource('image')}>
                <ImagePlus size={14} /> Picture
              </button>
              <button className={source === 'camera' ? 'on' : ''} onClick={() => setSource('camera')}>
                <Camera size={14} /> Camera ({CAMERA_FRAMES} frames)
              </button>
            </div>
          }
        >
          {source === 'image' ? (
            image ? (
              <div className="vx-media still small">
                <img src={image.url} alt={image.file.name} />
              </div>
            ) : (
              <label className="vx-drop">
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  hidden
                  onChange={(e) => e.target.files[0] && takeImage(e.target.files[0])}
                />
                <ImagePlus size={26} />
                <b>Choose the picture to verify</b>
                <span>JPG, PNG or WEBP up to 15 MB</span>
              </label>
            )
          ) : (
            <div className="vx-media small">
              <video ref={video} muted playsInline />
            </div>
          )}
          <div className="vx-run">
            {source === 'image' && image && (
              <label className="vx-link">
                Other picture
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  hidden
                  onChange={(e) => e.target.files[0] && takeImage(e.target.files[0])}
                />
              </label>
            )}
            <button className="vx-btn primary" onClick={run} disabled={Boolean(busy)}>
              <ShieldCheck size={15} /> {busy || 'Verify'}
            </button>
          </div>
        </Panel>
      </div>

      {result && <CheckResult check={result} onReview={review} />}

      <Panel title={`Waiting for your review (${queue.length})`} icon={ListChecks}>
        {queue.length ? (
          <ul className="vx-queue">
            {queue.map((c) => (
              <li key={c.id}>
                <StatusBadge status={c.status} />
                <div>
                  <b>{c.name}</b>
                  <small>
                    {new Date(c.created_at).toLocaleString()} · {c.reasons.find((r) => r.level !== 'pass')?.text}
                  </small>
                </div>
                <button className="vx-btn sm ok" onClick={() => review(c, 'approved')}>
                  <Check size={14} /> Approve
                </button>
                <button className="vx-btn sm danger" onClick={() => review(c, 'rejected')}>
                  <X size={14} /> Reject
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="vx-empty">Nothing is waiting. Checks marked Needs review appear here.</p>
        )}
      </Panel>
    </div>
  )
}

export function CheckResult({ check, onReview }) {
  const [note, setNote] = useState('')
  const labels = Object.entries(check.evidence?.labels || {})
  return (
    <Panel
      title={`Result: ${check.name}`}
      icon={ShieldCheck}
      className={`vx-result ${check.status.toLowerCase()}`}
      actions={<StatusBadge status={check.status} big />}
    >
      <div className="vx-result-body">
        <div>
          <p className="vx-result-conf">
            Evidence strength <b>{pct(check.confidence)}</b> from {check.evidence?.frames} frame
            {check.evidence?.frames === 1 ? '' : 's'}
            {check.evidence?.similarity != null && <> · reference match {pct(check.evidence.similarity)}</>}
          </p>
          <ul className="vx-reasons">
            {check.reasons.map((r, i) => (
              <li key={i} className={r.level}>
                {r.text}
              </li>
            ))}
          </ul>
          {labels.length > 0 && (
            <table className="vx-table">
              <thead>
                <tr>
                  <th>Object</th>
                  <th>Expected</th>
                  <th>Usually seen</th>
                  <th>Frames OK</th>
                  <th>Confidence</th>
                </tr>
              </thead>
              <tbody>
                {labels.map(([l, e]) => (
                  <tr key={l}>
                    <td>{nice(l)}</td>
                    <td>{e.max == null ? `${e.min}+` : e.min === e.max ? e.min : `${e.min}–${e.max}`}</td>
                    <td>{e.typical}</td>
                    <td>{pct(e.within)}</td>
                    <td>{pct(e.confidence)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="vx-review">
          <h4>Human review</h4>
          {check.review ? (
            <p>
              <b>{check.review === 'approved' ? 'Approved' : 'Rejected'}</b> by {check.reviewed_by}
              {check.reviewed_at && <> on {new Date(check.reviewed_at).toLocaleString()}</>}
              {check.review_note && <> — “{check.review_note}”</>}
            </p>
          ) : (
            <>
              <p className="vx-fine">
                Look at the picture yourself, then confirm or overrule. Your decision is logged.
              </p>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={500}
                placeholder="Note (optional)"
              />
              <div className="vx-run">
                <button className="vx-btn ok" onClick={() => onReview(check, 'approved', note)}>
                  <Check size={15} /> Approve
                </button>
                <button className="vx-btn danger" onClick={() => onReview(check, 'rejected', note)}>
                  <X size={15} /> Reject
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </Panel>
  )
}

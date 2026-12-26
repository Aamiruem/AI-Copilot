// Image and video detection. Images: boxes, positions, picture quality, text (OCR), QR codes, saved to the history.
// Videos: played through the tracker so each object is counted once, with an objects-per-second timeline.
import {
  Boxes,
  FileVideo,
  Focus,
  Gauge,
  Image as ImageIcon,
  QrCode,
  Save,
  ScanText,
  ShieldCheck,
  Sparkles,
  Sun,
  Timer,
  Upload,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from '../../lib/toast'
import { ocrCanvas, readText, scanQr } from '../../lib/vision/ocr'
import { boxArr, detectFrame, drawBoxes, nice, pct, quality, snapshotOf, summarise, vx } from '../../lib/visionx'
import { AskBox, CategoryBars, ObjectsTable, Panel, Stat } from './parts'
import { recordOf, summary, useDetectLoop } from './useDetectLoop'

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const IMAGE_MAX = 15 * 1024 * 1024
const VIDEO_MAX = 500 * 1024 * 1024

export function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => resolve({ img, url })
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('This picture could not be opened.'))
    }
    img.src = url
  })
}

export function checkImage(file) {
  if (!IMAGE_TYPES.includes(file.type)) return 'Use a JPG, PNG or WEBP picture.'
  if (file.size > IMAGE_MAX) return 'Pictures up to 15 MB.'
  return ''
}

function Drop({ accept, multiple, onFiles, icon: Icon, title, hint }) {
  const [over, setOver] = useState(false)
  return (
    <label
      className={`vx-drop${over ? ' over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        onFiles([...e.dataTransfer.files])
      }}
    >
      <input type="file" accept={accept} multiple={multiple} onChange={(e) => onFiles([...e.target.files])} hidden />
      <Icon size={26} />
      <b>{title}</b>
      <span>{hint}</span>
    </label>
  )
}

export function ImageScan({ prefs, detector, model, onSaved, onVerify }) {
  const [items, setItems] = useState([])
  const [sel, setSel] = useState(0)
  const [busy, setBusy] = useState(false)
  const [autoSave, setAutoSave] = useState(true)

  useEffect(() => () => items.forEach((i) => URL.revokeObjectURL(i.url)), []) // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (files) => {
    if (!detector) return toast.err('The detection model is still loading.')
    setBusy(true)
    const added = []
    for (const file of files.slice(0, 20)) {
      const problem = checkImage(file)
      if (problem) {
        toast.err(`${file.name}: ${problem}`)
        continue
      }
      try {
        const { img, url } = await loadImage(file)
        const W = img.naturalWidth
        const H = img.naturalHeight
        const { dets, ms } = detectFrame(detector, img, W, H)
        const item = { file, url, img, W, H, all: dets, ms, quality: quality(img, W, H), saved: false }
        if (autoSave) {
          const objs = dets.filter((d) => d.score >= prefs.minScore)
          const s = summarise(objs)
          try {
            await vx.saveRecord({
              source: 'image',
              name: file.name,
              model,
              objects: objs.map((o) => ({ label: o.label, score: +o.score.toFixed(4), box: boxArr(o.box) })),
              counts: s.counts,
              avg_confidence: +s.avg.toFixed(4),
              detect_ms: +ms.toFixed(2),
              width: W,
              height: H,
              snapshot: snapshotOf(img, W, H),
            })
            item.saved = true
          } catch {
            /* shown as "not saved" on the card */
          }
        }
        added.push(item)
      } catch (e) {
        toast.err(`${file.name}: ${e.message}`)
      }
    }
    setItems((old) => {
      setSel(old.length)
      return [...old, ...added]
    })
    setBusy(false)
    if (added.some((a) => a.saved)) onSaved?.()
  }

  const cur = items[sel]
  return (
    <div className="vx-media-page">
      <div className="vx-toolbar">
        <label className="vx-check">
          <input type="checkbox" checked={autoSave} onChange={(e) => setAutoSave(e.target.checked)} /> Save results to
          the history
        </label>
        {busy && <span className="muted">Detecting…</span>}
      </div>
      {!cur ? (
        <Drop
          accept={IMAGE_TYPES.join(',')}
          multiple
          onFiles={run}
          icon={ImageIcon}
          title="Drop pictures here or click to choose"
          hint="JPG, PNG or WEBP, up to 15 MB each, up to 20 at a time. Detection runs on this device."
        />
      ) : (
        <ImageResult
          key={cur.url}
          item={cur}
          prefs={prefs}
          onVerify={() => onVerify?.(cur.file)}
          more={
            <Drop
              accept={IMAGE_TYPES.join(',')}
              multiple
              onFiles={run}
              icon={Upload}
              title="Add more pictures"
              hint="JPG, PNG, WEBP"
            />
          }
        />
      )}
      {items.length > 1 && (
        <div className="vx-thumbs">
          {items.map((it, i) => (
            <button key={it.url} className={i === sel ? 'on' : ''} onClick={() => setSel(i)} title={it.file.name}>
              <img src={it.url} alt={it.file.name} />
              <span>{it.all.filter((d) => d.score >= prefs.minScore).length} objects</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function ImageResult({ item, prefs, onVerify, more }) {
  const canvas = useRef(null)
  const [ocr, setOcr] = useState(null)
  const [qr, setQr] = useState(null)
  const objects = useMemo(() => item.all.filter((d) => d.score >= prefs.minScore), [item, prefs.minScore])
  const s = summarise(objects)

  useEffect(() => {
    const c = canvas.current
    c.width = item.W
    c.height = item.H
    drawBoxes(c, objects)
  }, [item, objects])

  const readTextNow = async () => {
    setOcr({ busy: true })
    try {
      setOcr(await readText(ocrCanvas(item.img, item.W, item.H)))
    } catch {
      setOcr({ error: 'Text reading could not start (it downloads its language data on first use).' })
    }
  }

  return (
    <>
      <div className="vx-stats">
        <Stat icon={Boxes} label="Objects" value={s.total} sub={`${Object.keys(s.counts).length} kinds`} />
        <Stat
          icon={Gauge}
          label="Avg confidence"
          value={pct(s.avg)}
          sub={s.top ? `best: ${nice(s.top.label)} ${pct(s.top.score)}` : 'nothing found'}
        />
        <Stat icon={Timer} label="Detection time" value={`${item.ms.toFixed(0)} ms`} sub={`${item.W} × ${item.H}`} />
        <Stat
          icon={Sun}
          label="Brightness"
          value={pct(item.quality.brightness)}
          tone={item.quality.brightness < 0.12 || item.quality.brightness > 0.92 ? 'warn' : ''}
        />
        <Stat
          icon={Focus}
          label="Sharpness"
          value={pct(item.quality.sharpness)}
          sub={item.quality.sharpness < 0.15 ? 'blurry' : 'clear'}
          tone={item.quality.sharpness < 0.15 ? 'warn' : ''}
        />
      </div>
      <div className="vx-grid-main">
        <Panel
          title={item.file.name}
          icon={ImageIcon}
          className="vx-feed-panel"
          actions={
            <div className="vx-actions">
              <span className={`vx-saved ${item.saved ? 'ok' : ''}`}>{item.saved ? 'Saved' : 'Not saved'}</span>
              <button className="vx-btn sm" onClick={readTextNow} disabled={ocr?.busy}>
                <ScanText size={14} /> {ocr?.busy ? 'Reading…' : 'Read text'}
              </button>
              <button className="vx-btn sm" onClick={() => setQr(scanQr(item.img, item.W, item.H) || { none: true })}>
                <QrCode size={14} /> QR code
              </button>
              <button className="vx-btn sm primary" onClick={onVerify}>
                <ShieldCheck size={14} /> Verify
              </button>
            </div>
          }
        >
          <div className="vx-media still">
            <img src={item.url} alt={item.file.name} />
            <canvas ref={canvas} />
          </div>
          {ocr && !ocr.busy && (
            <div className="vx-note">
              {ocr.error ? (
                ocr.error
              ) : ocr.text ? (
                <>
                  <b>Text ({ocr.confidence}% sure):</b>
                  <pre>{ocr.text}</pre>
                </>
              ) : (
                'No readable text found.'
              )}
            </div>
          )}
          {qr && (
            <div className="vx-note">
              {qr.none ? (
                'No QR code found.'
              ) : (
                <>
                  <b>QR code:</b>{' '}
                  {qr.isUrl ? (
                    <a href={qr.text} target="_blank" rel="noreferrer noopener">
                      {qr.text}
                    </a>
                  ) : (
                    qr.text
                  )}
                </>
              )}
            </div>
          )}
        </Panel>
        <div className="vx-side">
          <Panel title="By category" icon={Sparkles}>
            <CategoryBars data={s.counts} />
          </Panel>
          <Panel title="Ask about this picture" icon={Sparkles}>
            <AskBox objects={objects} />
          </Panel>
          {more}
        </div>
      </div>
      <Panel title="Detected objects and positions (pixels)" icon={Boxes}>
        <ObjectsTable objects={objects} W={item.W} H={item.H} />
      </Panel>
    </>
  )
}

export function VideoScan({ prefs, detector, model, onSaved }) {
  const video = useRef(null)
  const canvas = useRef(null)
  const [file, setFile] = useState(null)
  const [url, setUrl] = useState('')
  const [playing, setPlaying] = useState(false)
  const [rate, setRate] = useState(1)
  const [saved, setSaved] = useState(false)
  const loop = useDetectLoop({
    mediaRef: video,
    canvasRef: canvas,
    detector,
    active: playing,
    minScore: prefs.minScore,
    trails: prefs.trails,
  })
  const st = loop.stats

  useEffect(() => () => url && URL.revokeObjectURL(url), [url])
  useEffect(() => {
    if (video.current) video.current.playbackRate = rate
  }, [rate, url])

  const pick = (files) => {
    const f = files[0]
    if (!f) return
    if (!/^video\//.test(f.type) && !/\.(mp4|mov|avi|webm|m4v)$/i.test(f.name))
      return toast.err('Use an MP4, MOV, WEBM or AVI video.')
    if (f.size > VIDEO_MAX) return toast.err('Videos up to 500 MB.')
    loop.reset()
    setSaved(false)
    setFile(f)
    setUrl(URL.createObjectURL(f))
  }

  const save = async () => {
    const s = loop.S.current
    if (!s.frames) return toast.err('Play the video first so there is something to save.')
    try {
      const v = video.current
      await vx.saveRecord(
        recordOf(summary(loop.S.current), {
          source: 'video',
          name: file.name,
          model,
          snapshot: snapshotOf(v, v.videoWidth, v.videoHeight),
        }),
      )
      setSaved(true)
      toast.ok('Video result saved to the history.')
      onSaved?.()
    } catch (e) {
      toast.err(e.message || 'Not saved.')
    }
  }

  if (!file)
    return (
      <Drop
        accept="video/mp4,video/quicktime,video/webm,video/x-msvideo,.avi,.mov,.mp4,.webm"
        onFiles={pick}
        icon={FileVideo}
        title="Drop a video here or click to choose"
        hint="MP4, MOV or WEBM up to 500 MB (AVI only if this browser can play it). Each object is counted once, using tracking."
      />
    )

  const timeline = st?.timeline || []
  const tmax = Math.max(1, ...timeline)
  return (
    <div className="vx-media-page">
      <div className="vx-stats">
        <Stat icon={Boxes} label="Unique objects" value={st?.uniqueTotal ?? 0} sub="each counted once" />
        <Stat icon={Boxes} label="In view now" value={st?.objects.length ?? 0} />
        <Stat icon={Gauge} label="Avg confidence" value={pct(st?.avg)} />
        <Stat
          icon={Timer}
          label="Detection FPS"
          value={(st?.fps ?? 0).toFixed(1)}
          sub={`${(st?.ms ?? 0).toFixed(0)} ms each`}
        />
        <Stat icon={FileVideo} label="Frames analysed" value={st?.frames ?? 0} />
      </div>
      <div className="vx-grid-main">
        <Panel
          title={file.name}
          icon={FileVideo}
          className="vx-feed-panel"
          actions={
            <div className="vx-actions">
              <select value={rate} onChange={(e) => setRate(+e.target.value)} aria-label="Speed">
                {[0.5, 1, 1.5, 2].map((r) => (
                  <option key={r} value={r}>
                    {r}× speed
                  </option>
                ))}
              </select>
              <button className="vx-btn sm" onClick={save}>
                <Save size={14} /> {saved ? 'Saved' : 'Save result'}
              </button>
              <label className="vx-btn sm">
                <Upload size={14} /> Other video
                <input type="file" accept="video/*,.avi,.mov" hidden onChange={(e) => pick([...e.target.files])} />
              </label>
            </div>
          }
        >
          <div className="vx-media">
            <video
              ref={video}
              src={url}
              controls
              muted
              playsInline
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => {
                setPlaying(false)
                if (!saved) save()
              }}
              onSeeked={() => loop.S.current.tracker.reset()}
              onError={() =>
                toast.err('This browser cannot play this video. Convert it to MP4 (H.264) and try again.')
              }
            />
            <canvas ref={canvas} />
          </div>
          {timeline.length > 1 && (
            <div className="vx-timeline" aria-label="Objects in view per second">
              {timeline.map((n, i) => (
                <span key={i} style={{ height: `${(n / tmax) * 100}%` }} title={`${i} s: ${n} objects`} />
              ))}
            </div>
          )}
        </Panel>
        <div className="vx-side">
          <Panel title="Unique objects" icon={Sparkles}>
            <CategoryBars data={st?.unique} empty="Press play: objects are counted as the video runs." />
          </Panel>
          <Panel title="Events" icon={Sparkles}>
            {st?.log.length ? (
              <ul className="vx-log">
                {[...st.log].reverse().map((e, i) => (
                  <li key={i} className={e.kind}>
                    <time>{e.at}</time> {e.text}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="vx-empty">Entries and exits appear here with the video time.</p>
            )}
          </Panel>
        </div>
      </div>
      <div className="vx-grid-2">
        <Panel title="Objects in view" icon={Boxes}>
          <ObjectsTable objects={st?.objects || []} W={st?.W || 0} H={st?.H || 0} />
        </Panel>
        <Panel title="Ask about the video" icon={Sparkles}>
          <AskBox objects={st?.objects || []} />
        </Panel>
      </div>
    </div>
  )
}

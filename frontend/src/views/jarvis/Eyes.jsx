// JARVIS EYES — Vision & Gesture Intelligence dashboard. The engine (lib/vision/engine.js) lives in the JARVIS root
// so the camera keeps working on every JARVIS tab and voice questions can use what it sees.
import {
  Bell,
  Camera,
  Check,
  CircleDot,
  Copy,
  Crosshair,
  Hand,
  History,
  Languages,
  Loader2,
  Maximize,
  Pause,
  PersonStanding,
  Play,
  Power,
  QrCode,
  ScanEye,
  ScanText,
  SlidersHorizontal,
  SquareDashed,
  Trash2,
  Video,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { ALERT_TYPES } from '../../lib/vision/alerts'
import { GESTURE_LABELS } from '../../lib/vision/gestures'
import { UNSURE, friendly } from '../../lib/vision/scene'
import { clearHistory, loadHistory } from '../../lib/vision/engine'
import { toast } from '../../lib/toast'

export const DEFAULT_VISION = {
  detect_objects: true,
  detect_hands: true,
  detect_pose: true,
  detect_face: false,
  model: 'lite0',
  min_confidence: 0.5,
  max_objects: 20,
  resolution: '1280x720',
  fps: 30,
  mirror: true,
  gestures_enabled: true,
  gesture_hold_ms: 600,
  gesture_cooldown_ms: 1500,
  gesture_min_score: 0.6,
  gesture_map: {
    open_palm: 'listen',
    fist: 'stop',
    thumbs_up: 'confirm',
    thumbs_down: 'cancel',
    point_up: 'select',
    point_left: 'none',
    point_right: 'none',
    point_down: 'none',
    victory: 'next_tab',
    three_fingers: 'prev_tab',
    four_fingers: 'none',
    i_love_you: 'describe',
    pinch: 'zoom_in',
    spread: 'zoom_out',
    wave: 'greet',
    swipe_left: 'prev_tab',
    swipe_right: 'next_tab',
    swipe_up: 'scroll_up',
    swipe_down: 'scroll_down',
    open_close: 'toggle_detection',
    circle: 'scroll_down',
    hand_raised: 'listen',
    both_hands_raised: 'command_center',
    nod: 'none',
    head_shake: 'none',
  },
  announce: true,
  alerts: [
    {
      id: 'person-enter',
      type: 'person_enter',
      target: '',
      enabled: true,
      voice: false,
      toast: true,
      sound: false,
      notify: false,
    },
    {
      id: 'camera-blocked',
      type: 'camera_blocked',
      target: '',
      enabled: true,
      voice: true,
      toast: true,
      sound: true,
      notify: false,
    },
    {
      id: 'camera-lost',
      type: 'camera_lost',
      target: '',
      enabled: true,
      voice: true,
      toast: true,
      sound: true,
      notify: false,
    },
  ],
  checklist: [],
  ocr_langs: 'eng',
  keep_history: false,
}
export const COMMANDS = {
  none: '— nothing —',
  listen: 'Start listening (voice)',
  stop: 'Stop speaking / pause',
  confirm: 'Confirm pending action',
  cancel: 'Cancel pending action',
  select: 'Select / track pointed object',
  describe: 'Describe the scene',
  describe_detail: 'Detailed AI description',
  read_text: 'Read text (OCR)',
  next_tab: 'Next JARVIS tab',
  prev_tab: 'Previous JARVIS tab',
  scroll_down: 'Scroll down',
  scroll_up: 'Scroll up',
  zoom_in: 'Zoom camera in',
  zoom_out: 'Zoom camera out',
  greet: 'Greeting',
  snapshot: 'Take snapshot',
  toggle_detection: 'Detection on / off',
  pause_camera: 'Pause / resume camera',
  volume_up: 'JARVIS volume up',
  volume_down: 'JARVIS volume down',
  command_center: 'Open the JARVIS dashboard',
}
const COCO = [
  'person',
  'bicycle',
  'car',
  'motorcycle',
  'airplane',
  'bus',
  'train',
  'truck',
  'boat',
  'traffic light',
  'fire hydrant',
  'stop sign',
  'parking meter',
  'bench',
  'bird',
  'cat',
  'dog',
  'horse',
  'sheep',
  'cow',
  'elephant',
  'bear',
  'zebra',
  'giraffe',
  'backpack',
  'umbrella',
  'handbag',
  'tie',
  'suitcase',
  'frisbee',
  'skis',
  'snowboard',
  'sports ball',
  'kite',
  'baseball bat',
  'baseball glove',
  'skateboard',
  'surfboard',
  'tennis racket',
  'bottle',
  'wine glass',
  'cup',
  'fork',
  'knife',
  'spoon',
  'bowl',
  'banana',
  'apple',
  'sandwich',
  'orange',
  'broccoli',
  'carrot',
  'hot dog',
  'pizza',
  'donut',
  'cake',
  'chair',
  'couch',
  'potted plant',
  'bed',
  'dining table',
  'toilet',
  'tv',
  'laptop',
  'mouse',
  'remote',
  'keyboard',
  'cell phone',
  'microwave',
  'oven',
  'toaster',
  'sink',
  'refrigerator',
  'book',
  'clock',
  'vase',
  'scissors',
  'teddy bear',
  'hair drier',
  'toothbrush',
]

/** Short alert tone (Web Audio). */
export function beep() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext
    const ctx = new AC()
    const g = ctx.createGain()
    g.gain.value = 0.18
    g.connect(ctx.destination)
    ;[880, 1320].forEach((f, i) => {
      const o = ctx.createOscillator()
      o.frequency.value = f
      o.connect(g)
      o.start(ctx.currentTime + i * 0.16)
      o.stop(ctx.currentTime + i * 0.16 + 0.12)
    })
    setTimeout(() => ctx.close().catch(() => {}), 600)
  } catch {
    /* no audio */
  }
}

/** Live camera canvas with overlays; click selects an object, drag draws the monitored zone in zone mode. */
export function EyesCanvas({ eyes, height = 420, interactive = false, zoneMode = false, onZoneDone, opts }) {
  const ref = useRef(null)
  const geo = useRef(null)
  const drag = useRef(null)
  const [, force] = useState(0)
  useEffect(() => {
    let raf = 0
    const draw = () => {
      const cv = ref.current
      if (cv) {
        const dpr = window.devicePixelRatio || 1
        const w = Math.round(cv.clientWidth * dpr)
        const h = Math.round(cv.clientHeight * dpr)
        if (cv.width !== w || cv.height !== h) {
          cv.width = w
          cv.height = h
        }
        const g = cv.getContext('2d')
        geo.current = eyes.render(g, w, h, { ...opts, dpr })
        if (drag.current?.cur) {
          const { a, cur } = drag.current
          g.save()
          g.setLineDash([8, 6])
          g.strokeStyle = '#ffb547'
          g.lineWidth = 2 * dpr
          g.strokeRect(a.px, a.py, cur.px - a.px, cur.py - a.py)
          g.restore()
        }
      }
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [eyes, opts])
  const point = (e) => {
    const cv = ref.current
    const r = cv.getBoundingClientRect()
    const dpr = window.devicePixelRatio || 1
    const px = (e.clientX - r.left) * dpr
    const py = (e.clientY - r.top) * dpr
    return { px, py, n: geo.current?.toNorm(px, py) }
  }
  return (
    <canvas
      ref={ref}
      className={`jv-eyes-canvas ${zoneMode ? 'zone' : ''}`}
      style={{ height }}
      aria-label="Live camera view with detections"
      onPointerDown={(e) => {
        if (!interactive || !geo.current) return
        drag.current = { a: point(e), cur: null }
      }}
      onPointerMove={(e) => {
        if (drag.current && zoneMode) {
          drag.current.cur = point(e)
          force((x) => x + 1)
        }
      }}
      onPointerUp={(e) => {
        const d = drag.current
        drag.current = null
        if (!interactive || !d?.a.n) return
        const b = point(e)
        if (zoneMode && b.n) {
          const x = Math.max(0, Math.min(d.a.n.x, b.n.x))
          const y = Math.max(0, Math.min(d.a.n.y, b.n.y))
          onZoneDone?.({
            x,
            y,
            w: Math.min(1, Math.max(d.a.n.x, b.n.x)) - x,
            h: Math.min(1, Math.max(d.a.n.y, b.n.y)) - y,
          })
          return
        }
        const n = d.a.n
        const hit = eyes
          .lastFrameObjects()
          .filter((o) => n.x >= o.box.x && n.x <= o.box.x + o.box.w && n.y >= o.box.y && n.y <= o.box.y + o.box.h)
          .sort((a, b) => a.box.w * a.box.h - b.box.w * b.box.h)[0]
        eyes.select(hit ? hit.id : null)
      }}
    />
  )
}

const TABS = [
  ['scene', 'Scene', ScanEye],
  ['objects', 'Objects', Crosshair],
  ['gestures', 'Gestures', Hand],
  ['body', 'Body & face', PersonStanding],
  ['text', 'Text & QR', ScanText],
  ['alerts', 'Alerts', Bell],
  ['events', 'Events', History],
  ['settings', 'Vision settings', SlidersHorizontal],
]

export function Eyes({ eyes, vision, updateVision, ask, pending, confirmPending, cancelPending, flash, speak }) {
  const ui = eyes.ui
  const [panel, setPanel] = useState('scene')
  const [zoneMode, setZoneMode] = useState(false)
  const [source, setSource] = useState('camera:')
  const [url, setUrl] = useState('')
  const [q, setQ] = useState('')
  const [detail, setDetail] = useState({ busy: false, text: '', meta: '' })
  const fileRef = useRef(null)
  const wrapRef = useRef(null)
  const live = ui.status === 'live' || ui.status === 'paused'

  const startSel = async () => {
    const [kind, id] = source.split(':')
    if (kind === 'image') return fileRef.current?.click()
    if (kind === 'url') return eyes.start({ kind: 'url', url })
    return eyes.start({ kind, deviceId: id || undefined })
  }
  const describeDetail = async () => {
    setDetail({ busy: true, text: '', meta: '' })
    try {
      const r = await eyes.describeDetail(q)
      setDetail({ busy: false, text: r.text, meta: `${r.model} · ${r.engine} · ${r.latency_ms} ms` })
      speak(r.text)
    } catch (e) {
      setDetail({ busy: false, text: '', meta: e.message })
    }
  }
  const counts = {}
  for (const o of ui.objects || []) counts[o.label] = (counts[o.label] || 0) + 1
  const m = ui.metrics || {}

  return (
    <div className="jv-eyes">
      <section className="jv-panel">
        <div className="jv-ph">
          <ScanEye size={15} className="jv-dim" />
          <h3>JARVIS EYES · Vision &amp; gesture intelligence</h3>
          <span className="sp" />
          {live && (
            <span className="jv-live" title="The camera is on. Frames are processed on this device.">
              <i /> {ui.kind === 'screen' ? 'SCREEN' : ui.kind === 'image' ? 'IMAGE' : 'CAMERA'}{' '}
              {ui.status === 'paused' ? 'PAUSED' : 'LIVE'}
            </span>
          )}
          {ui.recording && (
            <span className="jv-rec">
              <CircleDot size={12} /> REC
            </span>
          )}
        </div>
        <div className="jv-row jv-eyes-bar">
          <select
            value={source}
            onChange={(e) => setSource(e.target.value)}
            aria-label="Camera source"
            style={{ maxWidth: 260 }}
          >
            <option value="camera:">Default camera</option>
            {(ui.cameras || []).map((c) => (
              <option key={c.id} value={`camera:${c.id}`}>
                {c.label}
              </option>
            ))}
            <option value="screen:">Screen / window (share)</option>
            <option value="image:">Analyse an image file…</option>
            <option value="url:">IP camera / stream URL…</option>
          </select>
          {source === 'url:' && (
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="http://camera-ip:port/video (MJPEG, CORS)"
              style={{ maxWidth: 280 }}
            />
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => e.target.files?.[0] && eyes.start({ kind: 'image', file: e.target.files[0] })}
          />
          {!live ? (
            <button className="jv-btn primary" onClick={startSel} disabled={ui.status === 'starting'}>
              {ui.status === 'starting' ? <Loader2 size={14} className="spin" /> : <Power size={14} />} Start
            </button>
          ) : (
            <>
              <button className="jv-btn red" onClick={eyes.stop}>
                <Power size={14} /> Stop
              </button>
              <button className="jv-btn" onClick={startSel} title="Switch to the selected source">
                <Camera size={14} /> Switch
              </button>
              <button className="jv-btn" onClick={ui.status === 'paused' ? eyes.resume : eyes.pause}>
                {ui.status === 'paused' ? <Play size={14} /> : <Pause size={14} />}{' '}
                {ui.status === 'paused' ? 'Resume' : 'Pause'}
              </button>
              <button className={`jv-btn ${ui.detectionOn ? 'on' : ''}`} onClick={() => eyes.toggleDetection()}>
                <ScanEye size={14} /> Detection {ui.detectionOn ? 'on' : 'off'}
              </button>
              <button className="jv-btn" onClick={() => eyes.snapshot(true)} title="Snapshot with overlays">
                <Camera size={14} /> Snapshot
              </button>
              {ui.kind !== 'image' && ui.kind !== 'url' && (
                <button
                  className={`jv-btn ${ui.recording ? 'on' : ''}`}
                  onClick={ui.recording ? eyes.stopRecording : eyes.startRecording}
                >
                  <Video size={14} /> {ui.recording ? 'Stop recording' : 'Record'}
                </button>
              )}
              <button className="jv-btn sm" onClick={() => eyes.zoomBy(0.8)} aria-label="Zoom out">
                <ZoomOut size={14} />
              </button>
              <span className="jv-small jv-dim">{ui.zoom?.toFixed(1)}×</span>
              <button className="jv-btn sm" onClick={() => eyes.zoomBy(1.25)} aria-label="Zoom in">
                <ZoomIn size={14} />
              </button>
              <button
                className={`jv-btn sm ${zoneMode ? 'on' : ''}`}
                onClick={() => setZoneMode((z) => !z)}
                title="Drag on the video to draw a monitored zone"
              >
                <SquareDashed size={14} /> {ui.zone ? 'Zone ✓' : 'Zone'}
              </button>
              {ui.zone && (
                <button className="jv-btn sm ghost" onClick={() => eyes.setZone(null)}>
                  Clear zone
                </button>
              )}
              <button
                className="jv-btn sm"
                onClick={() => wrapRef.current?.requestFullscreen?.()}
                aria-label="Full screen"
              >
                <Maximize size={14} />
              </button>
            </>
          )}
        </div>
        {ui.error && (
          <div className="jv-small" style={{ color: 'var(--jv-red)', margin: '6px 0' }}>
            {ui.error}
          </div>
        )}
        {pending && (
          <div className="jv-pending">
            <b>Waiting for your confirmation:</b> {pending.label}
            <span className="sp" />
            <button className="jv-btn sm primary" onClick={confirmPending}>
              <Check size={13} /> Confirm (👍 / “yes”)
            </button>
            <button className="jv-btn sm" onClick={cancelPending}>
              <X size={13} /> Cancel (👎 / “no”)
            </button>
          </div>
        )}
      </section>

      <div className="jv-eyes-grid">
        <section className="jv-panel jv-eyes-feed" ref={wrapRef}>
          {live ? (
            <EyesCanvas
              eyes={eyes}
              height="min(62vh, 560px)"
              interactive
              zoneMode={zoneMode}
              onZoneDone={(z) => {
                eyes.setZone(z)
                setZoneMode(false)
              }}
            />
          ) : (
            <div className="jv-eyes-off">
              <ScanEye size={42} />
              <b>Eyes are closed</b>
              <span>
                Press Start, or say “Jarvis, open your eyes”. Video is analysed on this device; nothing is uploaded or
                stored unless you take a snapshot, record, or ask for a detailed AI description.
              </span>
            </div>
          )}
          {flash && (
            <div className="jv-flash" key={flash.t}>
              <Hand size={16} /> {GESTURE_LABELS[flash.gesture] || flash.gesture} →{' '}
              {COMMANDS[flash.command] || flash.command}
            </div>
          )}
          <div className="jv-metrics">
            <span>
              Camera <b>{m.camFps || 0}</b> fps
            </span>
            <span>
              AI <b>{m.procFps || 0}</b> fps
            </span>
            <span>
              Latency <b>{m.ms?.total ?? '–'}</b> ms
            </span>
            {['objects', 'hands', 'pose', 'face'].map((k) =>
              m.ms?.[k] != null ? (
                <span key={k}>
                  {k} <b>{m.ms[k]}</b> ms
                </span>
              ) : null,
            )}
            {m.size?.[0] ? (
              <span>
                {m.size[0]}×{m.size[1]}
              </span>
            ) : null}
            <span>
              Status{' '}
              <b style={{ color: ui.camera === 'ok' ? 'var(--jv-green)' : 'var(--jv-amber)' }}>
                {ui.camera === 'ok' ? 'connected' : ui.camera}
              </b>
            </span>
          </div>
        </section>

        <section className="jv-panel jv-eyes-side">
          <div className="jv-subtabs" role="tablist" aria-label="Vision panels">
            {TABS.map(([id, label, Icon]) => (
              <button
                key={id}
                role="tab"
                aria-selected={panel === id}
                className={panel === id ? 'on' : ''}
                onClick={() => setPanel(id)}
              >
                <Icon size={13} /> {label}
              </button>
            ))}
          </div>

          {panel === 'scene' && (
            <div className="jv-form">
              <div className="jv-stat-row">
                <div className="jv-big">
                  <b>{ui.people || 0}</b>
                  <small>people</small>
                </div>
                <div className="jv-big">
                  <b>{(ui.objects || []).filter((o) => o.label !== 'person').length}</b>
                  <small>objects</small>
                </div>
                <div className="jv-big">
                  <b>{(ui.hands || []).length}</b>
                  <small>hands</small>
                </div>
                <div className="jv-big">
                  <b>{ui.lastGesture ? (GESTURE_LABELS[ui.lastGesture.gesture] || '').split(' ')[0] : '–'}</b>
                  <small>last gesture</small>
                </div>
              </div>
              <div className="jv-row">
                <button className="jv-btn" disabled={!live} onClick={() => speak(eyes.describeNow())}>
                  <ScanEye size={14} /> What do you see?
                </button>
                <button className="jv-btn" disabled={!live || detail.busy} onClick={describeDetail}>
                  {detail.busy ? <Loader2 size={14} className="spin" /> : <ScanEye size={14} />} Describe in detail (AI)
                </button>
              </div>
              <form
                className="jv-ask"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (q.trim()) ask(q.trim())
                  setQ('')
                }}
              >
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Ask about the view — “where is my phone?”"
                  aria-label="Ask JARVIS about the camera view"
                />
                <button className="jv-btn primary" disabled={!q.trim()}>
                  Ask
                </button>
              </form>
              {(detail.text || detail.meta) && (
                <div className="jv-item">
                  <div className="g">
                    {detail.text && <div style={{ whiteSpace: 'pre-wrap', fontSize: 13.5 }}>{detail.text}</div>}
                    <small className="jv-dim">{detail.meta}</small>
                  </div>
                </div>
              )}
              <p className="jv-small jv-dim">
                On-device answers come from the detectors (80 everyday object classes, hands, pose, face). “Describe in
                detail” sends one still frame to a vision-language model — a local Ollama model such as moondream or
                llava when installed, otherwise your cloud model — for anything the detectors do not know.
              </p>
            </div>
          )}

          {panel === 'objects' && (
            <div>
              <div className="jv-row" style={{ marginBottom: 8 }}>
                {Object.entries(counts).map(([l, n]) => (
                  <span key={l} className="jv-chip">
                    {friendly(l)} × {n}
                  </span>
                ))}
                {!Object.keys(counts).length && <span className="jv-dim jv-small">No objects detected.</span>}
              </div>
              <div className="jv-list">
                {(ui.objects || []).map((o) => (
                  <button
                    key={o.id}
                    className={`jv-obj ${ui.selectedId === o.id ? 'on' : ''}`}
                    onClick={() => eyes.select(ui.selectedId === o.id ? null : o.id)}
                  >
                    <b>#{o.id}</b> {friendly(o.label)} <span className="jv-dim">{Math.round(o.score * 100)}%</span>
                    {o.score < UNSURE && <span className="jv-obj-unsure">possible</span>}
                    <small>
                      {o.where} · {o.size ? `~${o.size}% of the frame · ` : ''}
                      {o.motion}
                    </small>
                  </button>
                ))}
              </div>
              <p className="jv-small jv-dim">
                Click an object here or on the video to track it. Tracking IDs are temporary and anonymous.
              </p>
            </div>
          )}

          {panel === 'gestures' && (
            <div className="jv-form">
              <label className="jv-row jv-small">
                <input
                  type="checkbox"
                  checked={vision.gestures_enabled}
                  onChange={(e) => updateVision({ gestures_enabled: e.target.checked })}
                  style={{ width: 'auto' }}
                />
                Gesture control on
              </label>
              <div className="jv-row">
                {(ui.hands || []).map((h) => (
                  <span key={h.key} className="jv-chip">
                    {h.handed}:{' '}
                    {h.gesture
                      ? `${GESTURE_LABELS[h.gesture] || h.gesture} ${Math.round(h.score * 100)}% (${h.source})`
                      : 'no gesture'}
                  </span>
                ))}
                {!(ui.hands || []).length && <span className="jv-dim jv-small">No hands in view.</span>}
              </div>
              <p className="jv-small jv-dim">
                Hold a gesture steady for {vision.gesture_hold_ms} ms to trigger it; each gesture then rests for{' '}
                {vision.gesture_cooldown_ms} ms. Consequential actions always wait for a 👍, “yes” or the Confirm
                button.
              </p>
              <div className="jv-map">
                {Object.entries(GESTURE_LABELS).map(([g, label]) => (
                  <label key={g} className="jv-map-row">
                    <span>{label}</span>
                    <select
                      value={vision.gesture_map?.[g] || 'none'}
                      onChange={(e) => updateVision({ gesture_map: { ...vision.gesture_map, [g]: e.target.value } })}
                    >
                      {Object.entries(COMMANDS).map(([c, l]) => (
                        <option key={c} value={c}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </div>
          )}

          {panel === 'body' && (
            <div className="jv-form">
              {(ui.poses || []).map((p, i) => (
                <div key={i} className="jv-item">
                  <div className="g">
                    <b>Person {i + 1}</b>
                    <div className="jv-small">
                      Posture: {p.posture} · {p.facing} · {p.motion}
                      {p.activities?.length ? ` · ${p.activities.join(', ')}` : ''}
                    </div>
                  </div>
                </div>
              ))}
              {!(ui.poses || []).length && (
                <div className="jv-dim jv-small">
                  {vision.detect_pose ? 'No body in view.' : 'Pose tracking is off (Settings).'}
                </div>
              )}
              <label className="jv-row jv-small">
                <input
                  type="checkbox"
                  checked={vision.detect_face}
                  onChange={(e) => updateVision({ detect_face: e.target.checked })}
                  style={{ width: 'auto' }}
                />
                Face, eye, head &amp; expression tracking (opt-in)
              </label>
              {(ui.faces || []).map((f, i) => (
                <div key={i} className="jv-item">
                  <div className="g">
                    <b>Face {i + 1}</b>
                    <div className="jv-small">
                      Head {f.head} · {f.gaze} · eyes {f.eyesClosed ? 'closed' : 'open'}
                      {i === 0 && f.expression ? ` · looks ${f.expression}` : ''}
                      {i === 0 && ui.blinksPerMin != null ? ` · ${ui.blinksPerMin} blinks in the last minute` : ''}
                    </div>
                  </div>
                </div>
              ))}
              <p className="jv-small jv-dim">
                Posture, movement, head direction and expression are estimates from body and face landmarks. An
                expression is only what a face shows, not what someone feels. JARVIS does not identify people or judge
                health or other personal traits; people get anonymous track numbers.
              </p>
            </div>
          )}

          {panel === 'text' && (
            <div className="jv-form">
              <div className="jv-row">
                <button className="jv-btn" disabled={!live || ui.ocr?.busy} onClick={() => eyes.runOcr()}>
                  {ui.ocr?.busy ? <Loader2 size={14} className="spin" /> : <ScanText size={14} />} Read text (OCR)
                </button>
                <button className="jv-btn" disabled={!live} onClick={() => eyes.scanQr()}>
                  <QrCode size={14} /> Scan QR code
                </button>
                <select
                  value={vision.ocr_langs}
                  onChange={(e) => updateVision({ ocr_langs: e.target.value })}
                  aria-label="OCR language"
                  style={{ width: 'auto' }}
                >
                  <option value="eng">English</option>
                  <option value="hin">Hindi</option>
                  <option value="eng+hin">English + Hindi</option>
                </select>
              </div>
              {ui.ocr?.text ? (
                <>
                  <textarea value={ui.ocr.text} readOnly rows={8} aria-label="Recognised text" />
                  <small className="jv-dim">
                    {ui.ocr.lines} line(s) · {ui.ocr.confidence}% confidence · {ui.ocr.region} · {ui.ocr.ms} ms
                  </small>
                  <div className="jv-row">
                    <button
                      className="jv-btn sm"
                      onClick={() => navigator.clipboard?.writeText(ui.ocr.text).then(() => toast.ok('Copied'))}
                    >
                      <Copy size={13} /> Copy
                    </button>
                    <button
                      className="jv-btn sm"
                      onClick={() => ask(`Summarise this text I scanned:\n${ui.ocr.text.slice(0, 3000)}`)}
                    >
                      Summarise
                    </button>
                    <button
                      className="jv-btn sm"
                      onClick={() =>
                        ask(
                          `Translate this scanned text into ${/[ऀ-ॿ]/.test(ui.ocr.text) ? 'English' : 'Hindi'}:\n${ui.ocr.text.slice(0, 3000)}`,
                        )
                      }
                    >
                      <Languages size={13} /> Translate
                    </button>
                    <button className="jv-btn sm" onClick={() => ask('save the scanned text to my knowledge base')}>
                      Save to knowledge base…
                    </button>
                  </div>
                </>
              ) : (
                <div className="jv-dim jv-small">
                  {ui.ocr?.busy
                    ? 'Reading text… (the first read downloads the language data, so it takes longer)'
                    : ui.ocr?.error ||
                      (ui.ocr
                        ? 'No readable text found — hold the page closer and flatter, with good light.'
                        : 'Hold a document, label or screen in view and press Read text.')}
                </div>
              )}
              {ui.qr && (
                <div className="jv-item">
                  <div className="g">
                    <b>QR code</b>
                    <code style={{ wordBreak: 'break-all' }}>{ui.qr.text}</code>
                    {ui.qr.isUrl && (
                      <small className="jv-dim">
                        Links are never opened automatically — say “open this” or press Open, then confirm.
                      </small>
                    )}
                    {ui.qr.isUrl && (
                      <button className="jv-btn sm" style={{ justifySelf: 'start' }} onClick={() => ask('open this')}>
                        Open…
                      </button>
                    )}
                  </div>
                </div>
              )}
              <p className="jv-small jv-dim">
                Text is read in the browser (Tesseract). Handwriting and tables are recognised only partly.
              </p>
            </div>
          )}

          {panel === 'alerts' && <AlertsPanel vision={vision} updateVision={updateVision} zone={ui.zone} />}

          {panel === 'events' && (
            <div>
              <VisionHistory vision={vision} updateVision={updateVision} />
              <div className="jv-row" style={{ marginBottom: 6 }}>
                <span className="jv-dim jv-small">This session</span>
                <span className="sp" style={{ flex: 1 }} />
                <button className="jv-btn sm ghost" onClick={eyes.clearEvents}>
                  <Trash2 size={13} /> Clear
                </button>
              </div>
              <div className="jv-events">
                {[...(ui.events || [])].reverse().map((e, i) => (
                  <div key={i} className={`jv-ev ${e.kind}`}>
                    <time>{new Date(e.t).toLocaleTimeString()}</time>
                    <span className="k">{e.kind}</span> {e.text}
                  </div>
                ))}
              </div>
            </div>
          )}

          {panel === 'settings' && <VisionSettings vision={vision} updateVision={updateVision} ui={ui} />}
        </section>
      </div>
    </div>
  )
}

/** Opt-in vision history kept on this device: text events only (never images or video), with export and clear. */
export function VisionHistory({ vision, updateVision }) {
  const [saved, setSaved] = useState(() => loadHistory())
  useEffect(() => {
    if (!vision.keep_history) return undefined
    const t = setInterval(() => setSaved(loadHistory()), 3000)
    return () => clearInterval(t)
  }, [vision.keep_history])
  const exportIt = () => {
    const blob = new Blob([JSON.stringify(saved, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'jarvis-vision-history.json'
    a.click()
    URL.revokeObjectURL(a.href)
  }
  return (
    <div className="jv-vhist">
      <label className="jv-row jv-small">
        <input
          type="checkbox"
          checked={Boolean(vision.keep_history)}
          onChange={(e) => updateVision({ keep_history: e.target.checked })}
          style={{ width: 'auto' }}
        />{' '}
        Keep vision history on this device (text only — no images or video)
      </label>
      <div className="jv-row">
        <span className="jv-dim jv-small">
          {saved.length} saved event{saved.length === 1 ? '' : 's'}
        </span>
        <span className="sp" style={{ flex: 1 }} />
        <button className="jv-btn sm ghost" onClick={exportIt} disabled={!saved.length}>
          Export
        </button>
        <button
          className="jv-btn sm ghost"
          onClick={() => {
            clearHistory()
            setSaved([])
          }}
          disabled={!saved.length}
        >
          <Trash2 size={13} /> Delete saved history
        </button>
      </div>
    </div>
  )
}

function AlertsPanel({ vision, updateVision, zone }) {
  const [type, setType] = useState('appears')
  const [target, setTarget] = useState('')
  const [item, setItem] = useState('cell phone')
  const rules = vision.alerts || []
  const setRule = (id, patch) => updateVision({ alerts: rules.map((r) => (r.id === id ? { ...r, ...patch } : r)) })
  const needsTarget = ['appears', 'disappears', 'zone_enter', 'zone_exit', 'gesture', 'activity'].includes(type)
  return (
    <div className="jv-form">
      <label className="jv-row jv-small">
        <input
          type="checkbox"
          checked={vision.announce}
          onChange={(e) => updateVision({ announce: e.target.checked })}
          style={{ width: 'auto' }}
        />
        JARVIS announces alerts by voice (for rules with 🔊)
      </label>
      {rules.map((r) => (
        <div key={r.id} className="jv-rule">
          <label className="jv-row">
            <input
              type="checkbox"
              checked={r.enabled}
              onChange={(e) => setRule(r.id, { enabled: e.target.checked })}
              style={{ width: 'auto' }}
            />
            <b>{ALERT_TYPES[r.type]}</b>
            {r.target && (
              <span className="jv-chip">
                {r.type === 'gesture' ? GESTURE_LABELS[r.target] || r.target : friendly(r.target)}
              </span>
            )}
          </label>
          <div className="jv-row jv-small">
            {[
              ['voice', '🔊 voice'],
              ['toast', '💬 dashboard'],
              ['sound', '🔔 sound'],
              ['notify', '📱 notification'],
            ].map(([k, l]) => (
              <label key={k} className="jv-row">
                <input
                  type="checkbox"
                  checked={r[k]}
                  style={{ width: 'auto' }}
                  onChange={(e) => {
                    if (
                      k === 'notify' &&
                      e.target.checked &&
                      'Notification' in window &&
                      Notification.permission === 'default'
                    )
                      void Notification.requestPermission()
                    setRule(r.id, { [k]: e.target.checked })
                  }}
                />
                {l}
              </label>
            ))}
            <button
              className="jv-btn sm ghost"
              onClick={() => updateVision({ alerts: rules.filter((x) => x.id !== r.id) })}
              aria-label="Delete rule"
            >
              <Trash2 size={12} />
            </button>
          </div>
        </div>
      ))}
      <div className="jv-row">
        <select value={type} onChange={(e) => setType(e.target.value)} style={{ flex: 1 }}>
          {Object.entries(ALERT_TYPES).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        {needsTarget &&
          (type === 'gesture' ? (
            <select value={target} onChange={(e) => setTarget(e.target.value)} style={{ flex: 1 }}>
              <option value="">choose gesture</option>
              {Object.entries(GESTURE_LABELS).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          ) : type === 'activity' ? (
            <select value={target} onChange={(e) => setTarget(e.target.value)} style={{ flex: 1 }}>
              <option value="">choose activity</option>
              {[
                'sitting',
                'standing',
                'bending',
                'walking',
                'running',
                'jumping',
                'hand raised',
                'both hands raised',
                'pointing',
                'turned around',
                'approaching',
                'moving away',
              ].map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          ) : (
            <select value={target} onChange={(e) => setTarget(e.target.value)} style={{ flex: 1 }}>
              <option value="">{type.startsWith('zone') ? 'the selected object' : 'any object'}</option>
              {COCO.map((c) => (
                <option key={c} value={c}>
                  {friendly(c)}
                </option>
              ))}
            </select>
          ))}
        <button
          className="jv-btn sm primary"
          disabled={(type === 'gesture' || type === 'activity') && !target}
          onClick={() => {
            if (rules.length >= 30) return toast.err('Up to 30 alert rules.')
            updateVision({
              alerts: [
                ...rules,
                {
                  id: `r${Date.now().toString(36)}`,
                  type,
                  target,
                  enabled: true,
                  voice: true,
                  toast: true,
                  sound: false,
                  notify: false,
                },
              ],
            })
            setTarget('')
          }}
        >
          Add rule
        </button>
      </div>
      {(type.startsWith('zone') || type.startsWith('person')) && !zone && (
        <small className="jv-dim">Tip: draw a zone on the video (Zone button) to monitor only part of the view.</small>
      )}
      <div className="jv-ph" style={{ marginTop: 10 }}>
        <h3>Visual checklist</h3>
      </div>
      <small className="jv-dim">
        Items that should stay in view — JARVIS alerts after 5 s without them (add a “Checklist item missing” rule).
      </small>
      <div className="jv-row">
        {(vision.checklist || []).map((c) => (
          <span key={c} className="jv-chip">
            {friendly(c)}{' '}
            <button
              className="jv-x"
              aria-label={`Remove ${c}`}
              onClick={() => updateVision({ checklist: vision.checklist.filter((x) => x !== c) })}
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <div className="jv-row">
        <select value={item} onChange={(e) => setItem(e.target.value)} style={{ flex: 1 }}>
          {COCO.map((c) => (
            <option key={c} value={c}>
              {friendly(c)}
            </option>
          ))}
        </select>
        <button
          className="jv-btn sm"
          onClick={() =>
            !vision.checklist.includes(item) &&
            vision.checklist.length < 20 &&
            updateVision({ checklist: [...vision.checklist, item] })
          }
        >
          Add to checklist
        </button>
      </div>
    </div>
  )
}

function VisionSettings({ vision, updateVision, ui }) {
  const set = (k) => (e) =>
    updateVision({
      [k]:
        e.target.type === 'checkbox'
          ? e.target.checked
          : e.target.type === 'range' || e.target.type === 'number'
            ? Number(e.target.value)
            : e.target.value,
    })
  const model = (k) => {
    const st = ui.models?.[k]
    if (!st) return ''
    return st === 'ready' ? `ready · ${ui.models.delegate?.[k] || ''}` : st
  }
  return (
    <div className="jv-form">
      {[
        ['detect_objects', 'Object detection', 'objects'],
        ['detect_hands', 'Hands & gestures', 'hands'],
        ['detect_pose', 'Body pose & activity', 'pose'],
        ['detect_face', 'Face, eyes & head (opt-in)', 'face'],
      ].map(([k, l, mk]) => (
        <label key={k} className="jv-row jv-small">
          <input type="checkbox" checked={vision[k]} onChange={set(k)} style={{ width: 'auto' }} /> {l}
          <span className="jv-dim">{model(mk)}</span>
        </label>
      ))}
      <div className="jv-row">
        <label className="f" style={{ flex: 1 }}>
          Object model
          <select value={vision.model} onChange={set('model')}>
            <option value="lite0">Fast — EfficientDet-Lite0</option>
            <option value="lite2">Accurate — EfficientDet-Lite2</option>
          </select>
        </label>
        <label className="f" style={{ flex: 1 }}>
          Max objects
          <input type="number" min="1" max="50" value={vision.max_objects} onChange={set('max_objects')} />
        </label>
      </div>
      <label className="f">
        Detection confidence ≥ {Math.round(vision.min_confidence * 100)}%
        <input
          type="range"
          min="0.2"
          max="0.95"
          step="0.05"
          value={vision.min_confidence}
          onChange={set('min_confidence')}
        />
      </label>
      <div className="jv-row">
        <label className="f" style={{ flex: 1 }}>
          Resolution
          <select value={vision.resolution} onChange={set('resolution')}>
            <option>640x480</option>
            <option>1280x720</option>
            <option>1920x1080</option>
          </select>
        </label>
        <label className="f" style={{ flex: 1 }}>
          Camera FPS
          <select value={vision.fps} onChange={(e) => updateVision({ fps: Number(e.target.value) })}>
            {[15, 24, 30, 60].map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
      </div>
      <small className="jv-dim">Resolution and FPS apply the next time the camera starts (Switch).</small>
      <label className="jv-row jv-small">
        <input type="checkbox" checked={vision.mirror} onChange={set('mirror')} style={{ width: 'auto' }} /> Mirror
        camera (selfie view; left/right follow what you see)
      </label>
      <label className="f">
        Gesture hold time — {vision.gesture_hold_ms} ms
        <input
          type="range"
          min="200"
          max="2000"
          step="100"
          value={vision.gesture_hold_ms}
          onChange={set('gesture_hold_ms')}
        />
      </label>
      <label className="f">
        Gesture cooldown — {vision.gesture_cooldown_ms} ms
        <input
          type="range"
          min="300"
          max="5000"
          step="100"
          value={vision.gesture_cooldown_ms}
          onChange={set('gesture_cooldown_ms')}
        />
      </label>
      <label className="f">
        Gesture confidence ≥ {Math.round(vision.gesture_min_score * 100)}%
        <input
          type="range"
          min="0.3"
          max="0.95"
          step="0.05"
          value={vision.gesture_min_score}
          onChange={set('gesture_min_score')}
        />
      </label>
      <div className="jv-item">
        <div className="g jv-small">
          <b>Performance (measured on this device)</b>
          <span>
            Frame skipping now: objects every {ui.metrics?.skip?.objects ?? '–'} frame(s), pose every{' '}
            {ui.metrics?.skip?.pose ?? '–'}, face every {ui.metrics?.skip?.face ?? '–'} — adjusts automatically to keep
            the loop responsive.
          </span>
          <span className="jv-dim">
            Models run with the GPU (WebGL) when the browser allows it, otherwise on the CPU.
          </span>
        </div>
      </div>
      <p className="jv-small jv-dim">
        Privacy: video never leaves this device during detection. Snapshots and recordings are saved only to your
        downloads. The camera turns off when you leave JARVIS.
      </p>
    </div>
  )
}

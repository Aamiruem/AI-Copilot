// Live detection: one or more cameras (laptop webcam, USB cameras), tracking IDs, movement trails, entry/exit and
// left-behind events, measured speed, snapshots, and each session saved to the history when it stops.
import {
  Boxes,
  Camera,
  Car,
  Gauge,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Square,
  Timer,
  Users,
  Video as CamIcon,
} from 'lucide-react'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { toast } from '../../lib/toast'
import { MODELS, PEOPLE, VEHICLES, boxArr, pct, snapshotOf, vx } from '../../lib/visionx'
import { AskBox, CategoryBars, ObjectsTable, Panel, Stat } from './parts'
import { recordOf, useDetectLoop } from './useDetectLoop'

const RES = { '640x480': [640, 480], '1280x720': [1280, 720], '1920x1080': [1920, 1080] }

export default function Live({ prefs, detector, model, onSaved }) {
  const [devices, setDevices] = useState([])
  const [picked, setPicked] = useState([])
  const [res, setRes] = useState('1280x720')
  const [running, setRunning] = useState(false)
  const [paused, setPaused] = useState(false)
  const [tiles, setTiles] = useState({})
  const [errors, setErrors] = useState({})
  const refs = useRef({})

  const listCameras = useCallback(async () => {
    try {
      const all = await navigator.mediaDevices.enumerateDevices()
      const cams = all.filter((d) => d.kind === 'videoinput')
      setDevices(cams)
      setPicked((p) =>
        p.length ? p.filter((id) => cams.some((c) => c.deviceId === id)) : cams[0] ? [cams[0].deviceId] : [],
      )
    } catch {
      setDevices([])
    }
  }, [])

  useEffect(() => {
    if (!navigator.mediaDevices?.enumerateDevices) return undefined
    listCameras()
    navigator.mediaDevices.addEventListener?.('devicechange', listCameras)
    return () => navigator.mediaDevices.removeEventListener?.('devicechange', listCameras)
  }, [listCameras])

  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia) return toast.err('This browser cannot open cameras.')
    setErrors({})
    setTiles({})
    setPaused(false)
    setRunning(true)
  }
  const stop = () => setRunning(false)

  const onStats = useCallback((id, st) => setTiles((t) => ({ ...t, [id]: st })), [])
  const onError = useCallback((id, msg) => setErrors((e) => ({ ...e, [id]: msg })), [])
  const onOpened = useCallback(() => listCameras(), [listCameras]) // labels appear once permission is given

  const ids = running ? (picked.length ? picked : ['default']) : []
  const all = Object.values(tiles)
  const objects = all.flatMap((t) => t.objects || [])
  const unique = {}
  for (const t of all) for (const [k, n] of Object.entries(t.unique || {})) unique[k] = (unique[k] || 0) + n
  const uniqueOf = (set) => Object.entries(unique).reduce((a, [k, n]) => a + (set.has(k) ? n : 0), 0)
  const fps = all.reduce((a, t) => a + (t.fps || 0), 0)
  const ms = all.length ? all.reduce((a, t) => a + (t.ms || 0), 0) / all.length : 0
  const avg = objects.length ? objects.reduce((a, o) => a + o.score, 0) / objects.length : 0
  const log = all
    .flatMap((t, i) => (t.log || []).map((e) => ({ ...e, cam: all.length > 1 ? i + 1 : null })))
    .slice(-60)
    .reverse()
  const camName = (id) => devices.find((d) => d.deviceId === id)?.label || 'Camera'

  return (
    <div className="vx-live">
      <div className="vx-toolbar">
        <div className="vx-cams" role="group" aria-label="Cameras">
          {devices.length === 0 && (
            <span className="muted">No camera found yet. Allow camera access, then refresh.</span>
          )}
          {devices.map((d, i) => (
            <label key={d.deviceId || i} className={`vx-cam${picked.includes(d.deviceId) ? ' on' : ''}`}>
              <input
                type="checkbox"
                disabled={running}
                checked={picked.includes(d.deviceId)}
                onChange={(e) =>
                  setPicked((p) =>
                    e.target.checked ? [...p, d.deviceId].slice(-4) : p.filter((x) => x !== d.deviceId),
                  )
                }
              />
              <CamIcon size={14} /> {d.label || `Camera ${i + 1}`}
            </label>
          ))}
          <button
            className="vx-icon-btn"
            onClick={listCameras}
            title="Find cameras again"
            aria-label="Find cameras again"
          >
            <RefreshCw size={14} />
          </button>
        </div>
        <select value={res} onChange={(e) => setRes(e.target.value)} disabled={running} aria-label="Resolution">
          {Object.keys(RES).map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
        {!running ? (
          <button className="vx-btn primary" onClick={start} disabled={!detector}>
            <Play size={15} /> {detector ? 'Start' : 'Loading model…'}
          </button>
        ) : (
          <>
            <button className="vx-btn" onClick={() => setPaused(!paused)}>
              {paused ? <Play size={15} /> : <Pause size={15} />} {paused ? 'Resume' : 'Pause'}
            </button>
            <button
              className="vx-btn"
              onClick={() => Object.values(refs.current).forEach((r) => r?.snapshot())}
              title="Save what is in view now"
            >
              <Camera size={15} /> Snapshot
            </button>
            <button className="vx-btn danger" onClick={stop}>
              <Square size={15} /> Stop &amp; save
            </button>
          </>
        )}
      </div>

      <div className="vx-stats">
        <Stat
          icon={Boxes}
          label="Objects in view"
          value={objects.length}
          sub={`${Object.values(unique).reduce((a, b) => a + b, 0)} unique this session`}
        />
        <Stat
          icon={Users}
          label="People"
          value={objects.filter((o) => PEOPLE.has(o.label)).length}
          sub={`${uniqueOf(PEOPLE)} unique`}
        />
        <Stat
          icon={Car}
          label="Vehicles"
          value={objects.filter((o) => VEHICLES.has(o.label)).length}
          sub={`${uniqueOf(VEHICLES)} unique`}
        />
        <Stat icon={Gauge} label="Avg confidence" value={pct(avg)} sub={`limit ${pct(prefs.minScore)}`} />
        <Stat icon={Timer} label="Detection FPS" value={fps.toFixed(1)} sub={`${ms.toFixed(0)} ms per detection`} />
      </div>

      <div className="vx-grid-main">
        <Panel title={running ? (paused ? 'Paused' : 'Live') : 'Camera'} icon={Radio} className="vx-feed-panel">
          {!running ? (
            <div className="vx-placeholder">
              <CamIcon size={34} />
              <p>
                Pick one or more cameras and press Start. Detection runs on this device with {MODELS[model]?.name}; the
                picture is not uploaded.
              </p>
            </div>
          ) : (
            <div className={`vx-tiles n${ids.length}`}>
              {ids.map((id) => (
                <CameraTile
                  key={id}
                  ref={(r) => (refs.current[id] = r)}
                  id={id}
                  name={camName(id)}
                  res={RES[res]}
                  detector={detector}
                  model={model}
                  active={!paused}
                  prefs={prefs}
                  scale={ids.length}
                  onStats={onStats}
                  onError={onError}
                  onOpened={onOpened}
                  onSaved={onSaved}
                  error={errors[id]}
                />
              ))}
            </div>
          )}
        </Panel>

        <div className="vx-side">
          <Panel title="Unique objects this session" icon={Boxes}>
            <CategoryBars data={unique} empty="Objects appear here once they have been seen for a few frames." />
          </Panel>
          <Panel title="Events" icon={Radio}>
            {log.length ? (
              <ul className="vx-log">
                {log.map((e, i) => (
                  <li key={i} className={e.kind}>
                    <time>{e.at}</time> {e.cam && <em>Cam {e.cam}</em>} {e.text}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="vx-empty">Objects entering and leaving the view are listed here.</p>
            )}
          </Panel>
        </div>
      </div>

      <div className="vx-grid-2">
        <Panel title="Objects in view" icon={Boxes}>
          <ObjectsTable objects={objects} W={all[0]?.W || 0} H={all[0]?.H || 0} />
        </Panel>
        <Panel title="Ask about the view" icon={Radio}>
          <AskBox objects={objects} />
        </Panel>
      </div>
    </div>
  )
}

const CameraTile = forwardRef(function CameraTile(
  { id, name, res, detector, model, active, prefs, scale, onStats, onError, onOpened, onSaved, error },
  ref,
) {
  const video = useRef(null)
  const canvas = useRef(null)
  const [ready, setReady] = useState(false)
  const loop = useDetectLoop({
    mediaRef: video,
    canvasRef: canvas,
    detector,
    active: ready && active,
    minScore: prefs.minScore,
    trails: prefs.trails,
    scale,
  })
  const statsRef = useRef(null)
  statsRef.current = loop.stats

  useEffect(() => {
    if (loop.stats) onStats(id, loop.stats)
  }, [loop.stats, id, onStats])

  useEffect(() => {
    let stream = null
    let gone = false
    const constraints = {
      video: {
        width: { ideal: res[0] },
        height: { ideal: res[1] },
        ...(id !== 'default' ? { deviceId: { exact: id } } : {}),
      },
      audio: false,
    }
    navigator.mediaDevices
      .getUserMedia(constraints)
      .then((s) => {
        if (gone) return s.getTracks().forEach((t) => t.stop())
        stream = s
        video.current.srcObject = s
        return video.current.play().then(() => {
          setReady(true)
          onOpened()
        })
      })
      .catch((e) => {
        const msg =
          e?.name === 'NotAllowedError'
            ? 'Camera access was refused. Allow it in the browser address bar.'
            : e?.name === 'NotReadableError'
              ? 'This camera is busy in another app.'
              : e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError'
                ? 'This camera is not available.'
                : 'The camera could not start.'
        onError(id, msg)
      })
    return () => {
      gone = true
      stream?.getTracks().forEach((t) => t.stop())
      const st = statsRef.current
      if (st?.frames) {
        vx.saveRecord(recordOf(st, { source: 'camera', name: `${name} session`, model }))
          .then(() => onSaved?.())
          .catch(() => toast.err('The camera session could not be saved to the history.'))
      }
    }
    // the stream opens once per tile; changing resolution needs a restart (the picker is locked while running)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useImperativeHandle(ref, () => ({
    snapshot: async () => {
      const v = video.current
      const st = statsRef.current
      if (!v?.videoWidth || !st) return
      try {
        await vx.saveRecord({
          ...recordOf(st, { source: 'camera', name: `${name} snapshot`, model }),
          counts: Object.fromEntries(
            Object.entries(st.objects.reduce((c, o) => ({ ...c, [o.label]: (c[o.label] || 0) + 1 }), {})),
          ),
          objects: st.objects.map((o) => ({
            label: o.label,
            score: +o.score.toFixed(4),
            box: boxArr(o.box),
            id: o.id,
          })),
          snapshot: snapshotOf(v, v.videoWidth, v.videoHeight),
        })
        toast.ok(`Saved what ${name} sees now.`)
        onSaved?.()
      } catch (e) {
        toast.err(e.message || 'Snapshot not saved.')
      }
    },
  }))

  return (
    <div className="vx-tile">
      <div className="vx-media">
        <video ref={video} muted playsInline />
        <canvas ref={canvas} />
        {loop.stats && (
          <div className="vx-hud">
            <span>{loop.stats.fps.toFixed(1)} FPS</span>
            <span>{loop.stats.ms.toFixed(0)} ms</span>
          </div>
        )}
        <span className="vx-live-tag">
          <i /> {active ? 'LIVE' : 'PAUSED'}
        </span>
      </div>
      <div className="vx-tile-name">{name}</div>
      {error && <p className="vx-error">{error}</p>}
    </div>
  )
})

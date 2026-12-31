// JARVIS EYES engine: camera / screen / image / IP-stream sources, the real-time perception loop (objects, hands &
// gestures, pose, face), tracking, health monitoring, alerts, OCR, QR, snapshots, recording and overlay rendering.
//
// Everything runs in this browser tab. Frames are never uploaded, except one still image when the user explicitly
// asks for a detailed description (vision-language model). Coordinates are normalised to the DISPLAY: when the
// camera view is mirrored (selfie view), left/right in every description matches what the user sees.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { AlertEngine } from './alerts'
import { FaceMotion, analyzeFace, analyzePose } from './body'
import { GestureEngine, classifyHand } from './gestures'
import * as scene from './scene'
import { Tracker } from './tracker'

const HAND_EDGES = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  [5, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [9, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  [13, 17],
  [17, 18],
  [18, 19],
  [19, 20],
  [0, 17],
]
const POSE_EDGES = [
  [11, 12],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
  [11, 23],
  [12, 24],
  [23, 24],
  [23, 25],
  [25, 27],
  [24, 26],
  [26, 28],
  [27, 31],
  [28, 32],
  [0, 11],
  [0, 12],
]
const COLORS = ['#3fd0ff', '#2ef2a0', '#ffb547', '#c084fc', '#ff7aa8', '#7dd3fc', '#fde047', '#86efac']
const colorFor = (id) => COLORS[id % COLORS.length]
const RES = { '640x480': [640, 480], '1280x720': [1280, 720], '1920x1080': [1920, 1080] }

function download(blob, name) {
  const url = URL.createObjectURL(blob)
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 3000)
}
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')

// ---- vision history: kept on this device only when the user turns it on (text events, no images or video)
export const HISTORY_KEY = 'jarvis.vision.history'
const HISTORY_MAX = 500
export function loadHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]')
  } catch {
    return []
  }
}
export function saveHistory(ev) {
  try {
    const all = [...loadHistory(), ev].slice(-HISTORY_MAX)
    localStorage.setItem(HISTORY_KEY, JSON.stringify(all))
  } catch {
    /* storage full or blocked: history is optional */
  }
}
export function clearHistory() {
  try {
    localStorage.removeItem(HISTORY_KEY)
  } catch {
    /* ignore */
  }
}

export function useVisionEngine({ prefs, onCommand, onAlert }) {
  const P = useRef(prefs)
  P.current = prefs
  const cb = useRef({ onCommand, onAlert })
  cb.current = { onCommand, onAlert }
  const [ui, setUi] = useState({
    status: 'off',
    cameras: [],
    events: [],
    objects: [],
    hands: [],
    poses: [],
    faces: [],
    metrics: {},
    models: {},
    camera: 'ok',
    zoom: 1,
    detectionOn: true,
  })
  const S = useRef(null)
  if (!S.current) {
    S.current = {
      live: false,
      paused: false,
      detectionOn: true,
      kind: '',
      deviceId: '',
      stream: null,
      el: null,
      canvas: null,
      tasks: {},
      delegate: {},
      loading: new Set(),
      tracker: new Tracker(),
      gestures: new GestureEngine(),
      faceMotion: new FaceMotion(),
      alerts: new AlertEngine(),
      poseHist: [],
      lastTs: {},
      frame: 0,
      lastVideoTime: -1,
      latest: { tracks: [], hands: [], poses: [], faces: [], pointing: null, dets: [] },
      events: [],
      ocr: null,
      qr: null,
      selectedId: null,
      zone: null,
      zoom: 1,
      ms: {},
      skip: { objects: 1, pose: 2, face: 3 },
      camFrames: [],
      procFrames: [],
      camera: 'ok',
      darkSince: 0,
      frozenSince: 0,
      lastPublish: 0,
      recorder: null,
      reconnect: null,
      lastGesture: null,
      models: {},
      blinks: 0,
      wanted: false,
      gen: 0,
    }
  }

  const log = useCallback((kind, text) => {
    const s = S.current
    const ev = { t: Date.now(), kind, text }
    s.events.push(ev)
    if (s.events.length > 200) s.events.shift()
    if (P.current?.keep_history) saveHistory(ev) // opt-in, text only: never images or video
  }, [])

  // ---------------------------------------------------------------- models
  const ensureModels = useCallback(async () => {
    const s = S.current
    const p = P.current
    const want = { objects: p.detect_objects, hands: p.detect_hands, pose: p.detect_pose, face: p.detect_face }
    const m = await import('./models')
    const loaders = {
      objects: () => m.loadObjects(p.model, p.min_confidence, p.max_objects),
      hands: m.loadHands,
      pose: m.loadPose,
      face: m.loadFace,
    }
    if (s.tasks.objects && s.models.objectsModel !== p.model) {
      s.tasks.objects.close()
      delete s.tasks.objects
    }
    await Promise.all(
      Object.entries(want).map(async ([k, on]) => {
        if (!on || s.tasks[k] || s.loading.has(k)) return
        s.loading.add(k)
        s.models[k] = 'loading'
        try {
          const { task, delegate } = await loaders[k]()
          s.tasks[k] = task
          s.delegate[k] = delegate
          s.models[k] = 'ready'
          if (k === 'objects') s.models.objectsModel = p.model
          log(
            'vision',
            `${k === 'objects' ? 'Object detector' : k === 'hands' ? 'Hand & gesture model' : k === 'pose' ? 'Pose model' : 'Face model'} loaded (${delegate}).`,
          )
        } catch (e) {
          s.models[k] = `error: ${e?.message || e}`
          log('vision', `Could not load the ${k} model: ${e?.message || e}`)
        } finally {
          s.loading.delete(k)
        }
      }),
    )
  }, [log])

  // live option changes
  useEffect(() => {
    const s = S.current
    s.gestures.set({
      holdMs: prefs.gesture_hold_ms,
      cooldownMs: prefs.gesture_cooldown_ms,
      minScore: prefs.gesture_min_score,
    })
    s.tasks.objects?.setOptions?.({ scoreThreshold: prefs.min_confidence, maxResults: prefs.max_objects })
    if (s.live) void ensureModels()
  }, [
    prefs.gesture_hold_ms,
    prefs.gesture_cooldown_ms,
    prefs.gesture_min_score,
    prefs.min_confidence,
    prefs.max_objects,
    prefs.detect_objects,
    prefs.detect_hands,
    prefs.detect_pose,
    prefs.detect_face,
    prefs.model,
    ensureModels,
  ])

  // ---------------------------------------------------------------- helpers
  const srcSize = () => {
    const el = S.current.el
    if (!el) return [0, 0]
    if (el instanceof HTMLVideoElement) return [el.videoWidth, el.videoHeight]
    if (el instanceof HTMLImageElement) return [el.naturalWidth, el.naturalHeight]
    return [el.width, el.height]
  }
  const mirrored = () => S.current.kind === 'camera' && P.current.mirror
  const nextTs = (key) => {
    const s = S.current
    let ts = performance.now()
    if (ts <= (s.lastTs[key] || 0)) ts = s.lastTs[key] + 1
    s.lastTs[key] = ts
    return ts
  }

  const refreshCameras = useCallback(async () => {
    try {
      const devs = await navigator.mediaDevices.enumerateDevices()
      const cams = devs
        .filter((d) => d.kind === 'videoinput')
        .map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` }))
      S.current.cameras = cams
      setUi((u) => ({ ...u, cameras: cams }))
      return cams
    } catch {
      return []
    }
  }, [])
  useEffect(() => {
    void refreshCameras()
    const onChange = () => void refreshCameras()
    navigator.mediaDevices?.addEventListener?.('devicechange', onChange)
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', onChange)
  }, [refreshCameras])

  // ---------------------------------------------------------------- scene state for answers / context
  const sceneState = useCallback(() => {
    const s = S.current
    const L = s.latest
    return {
      live: s.live,
      objects: L.tracks.map((t) => ({ id: t.id, label: t.label, score: t.score, box: t.box, motion: t.motion })),
      hands: L.hands.map((h) => ({
        gesture: h.static?.score >= P.current.gesture_min_score ? h.static.gesture : null,
        box: h.box,
        lm: h.lm,
      })),
      pointing: L.pointing,
      poses: L.poses,
      faces: L.faces,
      ocr: s.ocr,
      qr: s.qr,
      events: s.events.slice(-10),
      selectedId: s.selectedId,
      checklist: P.current.checklist || [],
    }
  }, [])

  // ---------------------------------------------------------------- publish UI state (throttled)
  const publish = useCallback((force = false) => {
    const s = S.current
    const now = performance.now()
    if (!force && now - s.lastPublish < 150) return
    s.lastPublish = now
    const fps = (arr) => {
      const recent = arr.filter((t) => now - t < 2000)
      return recent.length > 1 ? Math.round(((recent.length - 1) * 1000) / (recent[recent.length - 1] - recent[0])) : 0
    }
    s.camFrames = s.camFrames.filter((t) => now - t < 2000)
    s.procFrames = s.procFrames.filter((t) => now - t < 2000)
    const L = s.latest
    setUi((u) => ({
      ...u,
      status: !s.live ? (s.wanted ? u.status : 'off') : s.paused ? 'paused' : 'live',
      kind: s.kind,
      deviceId: s.deviceId,
      camera: s.camera,
      detectionOn: s.detectionOn,
      zoom: s.zoom,
      selectedId: s.selectedId,
      zone: s.zone,
      recording: Boolean(s.recorder),
      models: { ...s.models, delegate: { ...s.delegate } },
      metrics: {
        camFps: fps(s.camFrames),
        procFps: fps(s.procFrames),
        ms: Object.fromEntries(Object.entries(s.ms).map(([k, v]) => [k, Math.round(v)])),
        skip: { ...s.skip },
        size: srcSize(),
      },
      objects: L.tracks.map((t) => ({
        id: t.id,
        label: t.label,
        score: t.score,
        motion: t.motion,
        where: scene.where(t.box),
        size: Math.max(1, Math.round(t.box.w * t.box.h * 100)), // % of the frame
      })),
      people: scene.peopleCount({ objects: L.tracks, poses: L.poses }),
      hands: L.hands.map((h) => ({
        key: h.key,
        gesture: h.static?.gesture,
        score: h.static?.score,
        source: h.static?.source,
        handed: h.handed,
      })),
      poses: L.poses.map(({ sample, ...p }) => p), // eslint-disable-line no-unused-vars
      faces: L.faces,
      blinksPerMin: s.blinks,
      lastGesture: s.lastGesture,
      ocr: s.ocr,
      qr: s.qr,
      events: s.events.slice(-120),
    }))
  }, [])

  // ---------------------------------------------------------------- the perception loop
  const processFrame = useCallback(() => {
    const s = S.current
    const p = P.current
    const el = s.el
    const [W, H] = srcSize()
    if (!W || !H) return
    const t = performance.now()
    const mir = mirrored()
    const mx = (x) => (mir ? 1 - x : x)
    s.frame += 1
    const t0 = performance.now()
    const ema = (k, v) => (s.ms[k] = s.ms[k] == null ? v : s.ms[k] * 0.8 + v * 0.2)
    let trackerEvents = []

    if (s.detectionOn) {
      // objects
      if (p.detect_objects && s.tasks.objects && s.frame % s.skip.objects === 0) {
        const a = performance.now()
        const res = s.tasks.objects.detectForVideo(el, nextTs('objects'))
        ema('objects', performance.now() - a)
        const dets = (res.detections || []).map((d) => {
          const b = d.boundingBox
          const c = d.categories[0]
          const x = b.originX / W
          const w = b.width / W
          return {
            label: c.categoryName,
            score: c.score,
            box: { x: mir ? 1 - x - w : x, y: b.originY / H, w, h: b.height / H },
          }
        })
        s.latest.dets = dets
        const r = s.tracker.update(dets, t)
        s.latest.tracks = r.tracks
        trackerEvents = r.events
        for (const e of r.events) {
          const name = scene.friendly(e.track.label)
          log(
            e.track.label === 'person' ? 'person' : 'object',
            `${name[0].toUpperCase()}${name.slice(1)} #${e.track.id} ${e.type === 'enter' ? 'appeared' : 'left the view'}.`,
          )
          if (e.type === 'leave' && e.track.id === s.selectedId) {
            log('object', `Lost track of the selected ${name}.`)
          }
        }
      } else if (!p.detect_objects) {
        s.latest.tracks = []
      }
      // hands + gestures
      let hands = []
      if (p.detect_hands && s.tasks.hands) {
        const a = performance.now()
        const res = s.tasks.hands.recognizeForVideo(el, nextTs('hands'))
        ema('hands', performance.now() - a)
        hands = (res.landmarks || []).map((lm0, i) => {
          const lm = lm0.map((q) => ({ x: mx(q.x), y: q.y, z: q.z }))
          const handed = res.handedness?.[i]?.[0]?.categoryName || 'Hand'
          const xs = lm.map((q) => q.x)
          const ys = lm.map((q) => q.y)
          const box = {
            x: Math.min(...xs),
            y: Math.min(...ys),
            w: Math.max(...xs) - Math.min(...xs),
            h: Math.max(...ys) - Math.min(...ys),
          }
          return { key: `${handed}${i}`, handed, lm, box, static: classifyHand(lm, res.gestures?.[i]?.[0]) }
        })
      }
      s.latest.hands = hands
      const pointer = hands.find((h) => h.static?.gesture?.startsWith('point_'))
      s.latest.pointing = pointer
        ? {
            x: pointer.lm[8].x,
            y: pointer.lm[8].y,
            dx: pointer.lm[8].x - pointer.lm[5].x,
            dy: pointer.lm[8].y - pointer.lm[5].y,
          }
        : null
      // pose
      if (p.detect_pose && s.tasks.pose && s.frame % s.skip.pose === 0) {
        const a = performance.now()
        const res = s.tasks.pose.detectForVideo(el, nextTs('pose'))
        ema('pose', performance.now() - a)
        const people = (res.landmarks || []).map((lm0) =>
          lm0.map((q) => ({ x: mx(q.x), y: q.y, z: q.z, visibility: q.visibility })),
        )
        s.latest.poseLm = people
        s.latest.poses = people.map((lm, i) => {
          const hist = (s.poseHist[i] = (s.poseHist[i] || []).filter((e) => t - e.t < 1500))
          const out = analyzePose(lm, hist, t)
          if (out.sample) hist.push(out.sample)
          return out
        })
        s.poseHist.length = people.length
      } else if (!p.detect_pose) {
        s.latest.poses = []
        s.latest.poseLm = []
      }
      // face
      let headEvents = []
      if (p.detect_face && s.tasks.face && s.frame % s.skip.face === 0) {
        const a = performance.now()
        const res = s.tasks.face.detectForVideo(el, nextTs('face'))
        ema('face', performance.now() - a)
        const faces = (res.faceLandmarks || []).map((lm0) => lm0.map((q) => ({ x: mx(q.x), y: q.y, z: q.z })))
        s.latest.faceLm = faces
        s.latest.faces = faces.map((lm, i) => analyzeFace(lm, res.faceBlendshapes?.[i]?.categories || []))
        if (s.latest.faces[0]) {
          const fm = s.faceMotion.feed(t, s.latest.faces[0])
          headEvents = fm.events
          s.blinks = fm.blinksPerMin
          s.latest.faces[0].expression = fm.expression
        }
      } else if (!p.detect_face) {
        s.latest.faces = []
        s.latest.faceLm = []
      }
      // gestures -> commands
      let fired = []
      if (p.gestures_enabled) {
        const raised = s.latest.poses.length ? Math.max(...s.latest.poses.map((q) => q.raised)) : undefined
        fired = s.gestures.feed(t, hands, { raised, head: headEvents })
        for (const g of fired) {
          const command = (p.gesture_map || {})[g.gesture] || 'none'
          s.lastGesture = { gesture: g.gesture, command, t: Date.now() }
          log(
            'gesture',
            `Gesture: ${g.gesture.replace(/_/g, ' ')}${command !== 'none' ? ` → ${command.replace(/_/g, ' ')}` : ''}.`,
          )
          if (command !== 'none') cb.current.onCommand?.(command, g.gesture)
        }
      }
      // follow the hand when asked
      if (s.selectedId === 'hand' && !hands.length && s.frame % 30 === 0) log('object', 'Your hand is out of view.')
      // alerts
      const alerts = s.alerts.check({
        t,
        rules: p.alerts || [],
        events: trackerEvents,
        objects: s.latest.tracks,
        zone: s.zone,
        selectedId: s.selectedId,
        checklist: p.checklist || [],
        camera: s.camera,
        gestures: fired.map((g) => g.gesture),
        activities: s.latest.poses.flatMap((q) => [q.posture, q.motion, ...q.activities]),
      })
      for (const a of alerts) {
        log('alert', a.text)
        cb.current.onAlert?.(a)
      }
    }
    const total = performance.now() - t0
    ema('total', total)
    // adaptive frame skipping: keep the loop responsive on slower machines
    if (s.ms.total > 55) {
      s.skip.objects = Math.min(4, s.skip.objects + (s.frame % 20 === 0 ? 1 : 0))
      s.skip.pose = Math.min(6, s.skip.pose + (s.frame % 20 === 0 ? 1 : 0))
      s.skip.face = Math.min(6, s.skip.face + (s.frame % 20 === 0 ? 1 : 0))
    } else if (s.ms.total < 22 && s.frame % 60 === 0) {
      s.skip.objects = Math.max(1, s.skip.objects - 1)
      s.skip.pose = Math.max(2, s.skip.pose - 1)
      s.skip.face = Math.max(2, s.skip.face - 1)
    }
    s.procFrames.push(performance.now())
    s.frameCount = (s.frameCount || 0) + 1
  }, [log]) // eslint-disable-line react-hooks/exhaustive-deps

  // health: frozen frames, covered / dark lens
  const healthCheck = useCallback(() => {
    const s = S.current
    const el = s.el
    if (!(el instanceof HTMLVideoElement)) return
    const now = performance.now()
    if (!s.hc) {
      s.hc = document.createElement('canvas')
      s.hc.width = 32
      s.hc.height = 18
    }
    const g = s.hc.getContext('2d', { willReadFrequently: true })
    try {
      g.drawImage(el, 0, 0, 32, 18)
      const d = g.getImageData(0, 0, 32, 18).data
      let sum = 0
      let sq = 0
      for (let i = 0; i < d.length; i += 4) {
        const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
        sum += y
        sq += y * y
      }
      const n = d.length / 4
      const mean = sum / n
      const std = Math.sqrt(Math.max(0, sq / n - mean * mean))
      const dark = mean < 18 && std < 10
      if (dark) s.darkSince = s.darkSince || now
      else s.darkSince = 0
      const blocked = s.darkSince && now - s.darkSince > 2000
      if (blocked && s.camera === 'ok') {
        s.camera = 'blocked'
        log('camera', 'Camera view is dark or covered.')
      } else if (!blocked && s.camera === 'blocked') {
        s.camera = 'ok'
        log('camera', 'Camera view is clear again.')
      }
    } catch {
      /* tainted source: health check not possible */
    }
  }, [log])

  const loop = useCallback(() => {
    const s = S.current
    if (!s.live) return
    const gen = s.gen
    const el = s.el
    const again = () => {
      if (!s.live || gen !== s.gen) return
      const next = () => gen === s.gen && loop() // stale callbacks (after pause / restart) end here
      if (el instanceof HTMLVideoElement && el.requestVideoFrameCallback) el.requestVideoFrameCallback(next)
      else if (el instanceof HTMLVideoElement) requestAnimationFrame(next)
      else setTimeout(next, s.kind === 'url' ? 100 : 250)
    }
    try {
      if (!s.paused) {
        const now = performance.now()
        if (el instanceof HTMLVideoElement) {
          if (el.readyState >= 2 && el.currentTime !== s.lastVideoTime) {
            s.lastVideoTime = el.currentTime
            s.camFrames.push(now)
            s.frozenSince = 0
            processFrame()
          } else if (s.kind === 'camera' && el.readyState >= 2) {
            s.frozenSince = s.frozenSince || now
          }
          if (s.frame % 15 === 0) healthCheck()
        } else {
          s.camFrames.push(now)
          processFrame()
        }
      }
    } catch (e) {
      if (String(e?.name) === 'SecurityError') {
        s.error = 'This stream does not allow cross-origin access (CORS), so it can be shown but not analysed.'
        log('camera', s.error)
        setUi((u) => ({ ...u, error: s.error }))
        s.detectionOn = false
      } else {
        log('vision', `Processing error: ${e?.message || e}`)
      }
    }
    publish()
    again()
  }, [processFrame, healthCheck, publish, log])

  // ---------------------------------------------------------------- sources
  const release = useCallback(() => {
    const s = S.current
    s.gen += 1
    s.live = false
    clearInterval(s.reconnect)
    s.reconnect = null
    if (s.recorder) {
      try {
        s.recorder.stop()
      } catch {
        /* already stopped */
      }
    }
    s.stream?.getTracks().forEach((tr) => tr.stop())
    s.stream = null
    if (s.el instanceof HTMLVideoElement) s.el.srcObject = null
    s.el = null
  }, [])

  const openCamera = async (deviceId) => {
    const p = P.current
    const [w, h] = RES[p.resolution] || RES['1280x720']
    return navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        width: { ideal: w },
        height: { ideal: h },
        frameRate: { ideal: p.fps },
      },
    })
  }

  const attachStream = useCallback(
    async (stream) => {
      const s = S.current
      const v = document.createElement('video')
      v.muted = true
      v.playsInline = true
      v.srcObject = stream
      await v.play()
      s.el = v
      s.stream = stream
      s.lastVideoTime = -1
      const track = stream.getVideoTracks()[0]
      s.trackLabel = track?.label || ''
      track?.addEventListener('ended', () => {
        if (!S.current.wanted || S.current.stream !== stream) return
        s.camera = 'lost'
        log('camera', `${s.kind === 'screen' ? 'Screen sharing' : 'Camera'} stopped or was disconnected.`)
        publish(true)
        if (s.kind === 'camera') {
          clearInterval(s.reconnect)
          s.reconnect = setInterval(async () => {
            try {
              const st = await openCamera(s.deviceId)
              clearInterval(s.reconnect)
              s.reconnect = null
              await attachStream(st)
              s.camera = 'ok'
              log('camera', 'Camera reconnected.')
              s.live = true
              s.gen += 1
              loop()
            } catch {
              /* keep trying while the user wants the camera on */
            }
          }, 3000)
        } else {
          s.live = false
          s.wanted = false
          publish(true)
        }
      })
    },
    [log, publish, loop],
  ) // eslint-disable-line react-hooks/exhaustive-deps

  /** source: {kind: 'camera'|'screen'|'image'|'url', deviceId?, file?, url?} */
  const start = useCallback(
    async (source = { kind: 'camera' }) => {
      const s = S.current
      release()
      s.wanted = true
      s.kind = source.kind
      s.deviceId = source.deviceId || ''
      s.camera = 'ok'
      s.error = ''
      s.tracker.reset()
      s.latest = { tracks: [], hands: [], poses: [], faces: [], pointing: null, dets: [] }
      s.selectedId = null
      setUi((u) => ({ ...u, status: 'starting', error: '' }))
      try {
        if (source.kind === 'camera') {
          await attachStream(await openCamera(source.deviceId))
          const settings = s.stream.getVideoTracks()[0]?.getSettings?.() || {}
          s.deviceId = settings.deviceId || s.deviceId
          await refreshCameras()
        } else if (source.kind === 'screen') {
          await attachStream(
            await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 10 } }, audio: false }),
          )
        } else if (source.kind === 'image') {
          const img = new Image()
          img.src = URL.createObjectURL(source.file)
          await img.decode()
          const c = document.createElement('canvas')
          const scale = Math.min(1, 1920 / Math.max(img.naturalWidth, img.naturalHeight))
          c.width = Math.round(img.naturalWidth * scale)
          c.height = Math.round(img.naturalHeight * scale)
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
          URL.revokeObjectURL(img.src)
          s.el = c
          s.trackLabel = source.file.name
        } else if (source.kind === 'url') {
          if (!/^https?:\/\//i.test(source.url || '')) throw new Error('Use an http(s) camera stream or snapshot URL.')
          if (/\.(mp4|webm|m3u8|ogg)(\?|$)/i.test(source.url)) {
            const v = document.createElement('video')
            v.crossOrigin = 'anonymous'
            v.muted = true
            v.playsInline = true
            v.src = source.url
            await v.play()
            s.el = v
          } else {
            const img = new Image()
            img.crossOrigin = 'anonymous'
            img.src = source.url
            await new Promise((ok, bad) => {
              img.onload = ok
              img.onerror = () =>
                bad(new Error('The stream did not load (wrong URL, not reachable, or blocked by CORS).'))
            })
            s.el = img
          }
          s.trackLabel = source.url
        }
        s.live = true
        s.paused = false
        log(
          'camera',
          `${source.kind === 'camera' ? `Camera on: ${s.trackLabel || 'default camera'}` : source.kind === 'screen' ? 'Screen sharing on' : source.kind === 'image' ? `Analysing image ${s.trackLabel}` : `Stream on: ${s.trackLabel}`}.`,
        )
        publish(true)
        loop()
        void ensureModels().then(() => publish(true))
        return true
      } catch (e) {
        s.wanted = false
        const msg =
          e?.name === 'NotAllowedError'
            ? 'Camera permission was denied. Allow camera access for this site in the browser, then try again.'
            : e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError'
              ? 'No camera found (or it does not support this resolution). Connect one or pick another.'
              : e?.name === 'NotReadableError'
                ? 'The camera is in use by another application. Close it there and try again.'
                : e?.message || String(e)
        setUi((u) => ({ ...u, status: 'error', error: msg }))
        log('camera', msg)
        return false
      }
    },
    [release, attachStream, refreshCameras, publish, loop, ensureModels, log],
  )

  const stop = useCallback(() => {
    const s = S.current
    s.wanted = false
    release()
    s.latest = { tracks: [], hands: [], poses: [], faces: [], pointing: null, dets: [] }
    log('camera', 'Camera off.')
    setUi((u) => ({ ...u, status: 'off', objects: [], hands: [], poses: [], faces: [], people: 0, recording: false }))
  }, [release, log])

  const pause = useCallback(() => {
    const s = S.current
    s.paused = true
    s.gen += 1 // ends the running loop; resume() starts a new one
    if (s.el instanceof HTMLVideoElement) s.el.pause()
    log('camera', 'Paused.')
    publish(true)
  }, [log, publish])
  const resume = useCallback(() => {
    const s = S.current
    s.paused = false
    if (s.el instanceof HTMLVideoElement) void s.el.play()
    log('camera', 'Resumed.')
    publish(true)
    loop()
  }, [log, publish, loop])
  const toggleDetection = useCallback(
    (on) => {
      const s = S.current
      s.detectionOn = on ?? !s.detectionOn
      if (!s.detectionOn) s.latest = { ...s.latest, tracks: [], hands: [], poses: [], faces: [], pointing: null }
      log('vision', `Detection ${s.detectionOn ? 'on' : 'off'}.`)
      publish(true)
    },
    [log, publish],
  )

  // ---------------------------------------------------------------- frames out
  /** The current frame, un-mirrored (text reads correctly), optionally scaled down. */
  const frameCanvas = useCallback((maxSide = 0) => {
    const el = S.current.el
    const [W, H] = srcSize()
    if (!el || !W) return null
    const scale = maxSide ? Math.min(1, maxSide / Math.max(W, H)) : 1
    const c = document.createElement('canvas')
    c.width = Math.round(W * scale)
    c.height = Math.round(H * scale)
    c.getContext('2d').drawImage(el, 0, 0, c.width, c.height)
    return c
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const render = useCallback((ctx, CW, CH, opts = {}) => {
    const s = S.current
    const el = s.el
    const [W, H] = srcSize()
    ctx.clearRect(0, 0, CW, CH)
    if (!el || !W) return null
    const z = s.zoom
    const scale = Math.min(CW / W, CH / H)
    const rw = W * scale
    const rh = H * scale
    const rx = (CW - rw) / 2
    const ry = (CH - rh) / 2
    const mir = mirrored()
    // source crop for zoom (centre)
    const cw = W / z
    const ch = H / z
    const cx0 = (W - cw) / 2
    const cy0 = (H - ch) / 2
    ctx.save()
    if (mir) {
      ctx.translate(rx + rw, ry)
      ctx.scale(-1, 1)
      ctx.drawImage(el, cx0, cy0, cw, ch, 0, 0, rw, rh)
    } else ctx.drawImage(el, cx0, cy0, cw, ch, rx, ry, rw, rh)
    ctx.restore()
    const off = (1 - 1 / z) / 2
    const X = (nx) => rx + (nx - off) * z * rw
    const Y = (ny) => ry + (ny - off) * z * rh
    const L = s.latest
    const dpr = opts.dpr || 1
    ctx.lineWidth = 2 * dpr
    ctx.font = `${600} ${12 * dpr}px Inter, system-ui, sans-serif`
    if (s.zone) {
      ctx.save()
      ctx.setLineDash([8 * dpr, 6 * dpr])
      ctx.strokeStyle = '#ffb547'
      ctx.strokeRect(X(s.zone.x), Y(s.zone.y), s.zone.w * z * rw, s.zone.h * z * rh)
      ctx.fillStyle = 'rgba(255,181,71,.08)'
      ctx.fillRect(X(s.zone.x), Y(s.zone.y), s.zone.w * z * rw, s.zone.h * z * rh)
      ctx.restore()
    }
    if (opts.boxes !== false) {
      for (const tr of L.tracks) {
        const sel = tr.id === s.selectedId
        const col = sel ? '#ff5470' : colorFor(tr.id)
        const x = X(tr.box.x)
        const y = Y(tr.box.y)
        const w = tr.box.w * z * rw
        const h = tr.box.h * z * rh
        ctx.strokeStyle = col
        ctx.lineWidth = (sel ? 3 : 2) * dpr
        ctx.shadowColor = col
        ctx.shadowBlur = 8 * dpr
        ctx.strokeRect(x, y, w, h)
        ctx.shadowBlur = 0
        const label = `#${tr.id} ${scene.friendly(tr.label)} ${Math.round(tr.score * 100)}%${tr.motion && tr.motion !== 'still' ? ` · ${tr.motion}` : ''}`
        const tw = ctx.measureText(label).width + 10 * dpr
        ctx.fillStyle = col
        ctx.fillRect(x, Math.max(0, y - 18 * dpr), tw, 18 * dpr)
        ctx.fillStyle = '#031019'
        ctx.fillText(label, x + 5 * dpr, Math.max(13 * dpr, y - 5 * dpr))
        if (sel && tr.trail?.length > 1) {
          ctx.beginPath()
          tr.trail.forEach((c, i) => (i ? ctx.lineTo(X(c.x), Y(c.y)) : ctx.moveTo(X(c.x), Y(c.y))))
          ctx.strokeStyle = 'rgba(255,84,112,.6)'
          ctx.stroke()
        }
      }
    }
    if (opts.skeleton !== false) {
      for (const lm of L.poseLm || []) {
        ctx.strokeStyle = 'rgba(46,242,160,.85)'
        ctx.lineWidth = 3 * dpr
        for (const [a, b] of POSE_EDGES) {
          if ((lm[a].visibility ?? 1) < 0.5 || (lm[b].visibility ?? 1) < 0.5) continue
          ctx.beginPath()
          ctx.moveTo(X(lm[a].x), Y(lm[a].y))
          ctx.lineTo(X(lm[b].x), Y(lm[b].y))
          ctx.stroke()
        }
        ctx.fillStyle = '#2ef2a0'
        for (const q of lm)
          if ((q.visibility ?? 1) >= 0.5) ctx.fillRect(X(q.x) - 2 * dpr, Y(q.y) - 2 * dpr, 4 * dpr, 4 * dpr)
      }
    }
    if (opts.hands !== false) {
      for (const hd of L.hands) {
        ctx.strokeStyle = s.selectedId === 'hand' ? '#ff5470' : '#ffd166'
        ctx.lineWidth = 2 * dpr
        for (const [a, b] of HAND_EDGES) {
          ctx.beginPath()
          ctx.moveTo(X(hd.lm[a].x), Y(hd.lm[a].y))
          ctx.lineTo(X(hd.lm[b].x), Y(hd.lm[b].y))
          ctx.stroke()
        }
        ctx.fillStyle = '#fff'
        for (const q of hd.lm) {
          ctx.beginPath()
          ctx.arc(X(q.x), Y(q.y), 2.5 * dpr, 0, Math.PI * 2)
          ctx.fill()
        }
        const g = hd.static?.gesture
        if (g) {
          const text = `${g.replace(/_/g, ' ')} ${Math.round((hd.static.score || 0) * 100)}%`
          ctx.fillStyle = 'rgba(3,16,25,.8)'
          const tw = ctx.measureText(text).width + 10 * dpr
          ctx.fillRect(X(hd.box.x), Y(hd.box.y + hd.box.h) + 4 * dpr, tw, 18 * dpr)
          ctx.fillStyle = '#ffd166'
          ctx.fillText(text, X(hd.box.x) + 5 * dpr, Y(hd.box.y + hd.box.h) + 17 * dpr)
        }
      }
      if (L.pointing) {
        const { x, y, dx, dy } = L.pointing
        const len = Math.hypot(dx, dy) || 1
        ctx.save()
        ctx.setLineDash([6 * dpr, 6 * dpr])
        ctx.strokeStyle = 'rgba(255,209,102,.8)'
        ctx.beginPath()
        ctx.moveTo(X(x), Y(y))
        ctx.lineTo(X(x + (dx / len) * 0.6), Y(y + (dy / len) * 0.6))
        ctx.stroke()
        ctx.restore()
      }
    }
    if (opts.face !== false) {
      ctx.fillStyle = 'rgba(63,208,255,.7)'
      for (const lm of L.faceLm || []) {
        for (let i = 0; i < lm.length; i += 7) ctx.fillRect(X(lm[i].x) - dpr, Y(lm[i].y) - dpr, 2 * dpr, 2 * dpr)
        for (const i of [468, 473])
          if (lm[i]) {
            ctx.beginPath()
            ctx.arc(X(lm[i].x), Y(lm[i].y), 3 * dpr, 0, Math.PI * 2)
            ctx.fillStyle = '#2ef2a0'
            ctx.fill()
            ctx.fillStyle = 'rgba(63,208,255,.7)'
          }
      }
    }
    return { rx, ry, rw, rh, toNorm: (px, py) => ({ x: (px - rx) / (z * rw) + off, y: (py - ry) / (z * rh) + off }) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const snapshot = useCallback(
    (withOverlay = true) => {
      const [W, H] = srcSize()
      if (!W) return false
      const c = document.createElement('canvas')
      c.width = W
      c.height = H
      render(
        c.getContext('2d'),
        W,
        H,
        withOverlay ? { dpr: Math.max(1, W / 900) } : { boxes: false, skeleton: false, hands: false, face: false },
      )
      c.toBlob((b) => b && download(b, `jarvis-snapshot-${stamp()}.png`), 'image/png')
      log('camera', 'Snapshot saved to your downloads.')
      return true
    },
    [render, log],
  ) // eslint-disable-line react-hooks/exhaustive-deps

  const startRecording = useCallback(() => {
    const s = S.current
    if (!s.stream || s.recorder) return false
    const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((t) =>
      window.MediaRecorder?.isTypeSupported?.(t),
    )
    const rec = new MediaRecorder(s.stream, type ? { mimeType: type } : undefined)
    const chunks = []
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data)
    rec.onstop = () => {
      download(
        new Blob(chunks, { type: rec.mimeType }),
        `jarvis-recording-${stamp()}.${rec.mimeType.includes('mp4') ? 'mp4' : 'webm'}`,
      )
      s.recorder = null
      log('camera', 'Recording stopped and saved to your downloads (nothing was uploaded).')
      publish(true)
    }
    rec.start(1000)
    s.recorder = rec
    log('camera', 'Recording started (saved only on this device).')
    publish(true)
    return true
  }, [log, publish])
  const stopRecording = useCallback(() => {
    const s = S.current
    if (s.recorder?.state === 'recording') s.recorder.stop()
  }, [])

  // ---------------------------------------------------------------- OCR / QR / detail
  const runOcr = useCallback(async () => {
    const s = S.current
    const [W, H] = srcSize()
    if (!s.el || !W) return null
    s.ocr = { ...(s.ocr || {}), busy: true }
    publish(true)
    try {
      const { readText, ocrCanvas } = await import('./ocr')
      // read from a document-like object when one is visible (books, screens, phones), else the whole frame
      const doc =
        s.latest.tracks.find((tr) => tr.id === s.selectedId && tr.label !== 'person') ||
        s.latest.tracks.find(
          (tr) => ['book', 'laptop', 'tv', 'cell phone'].includes(tr.label) && tr.box.w * tr.box.h > 0.05,
        )
      let crop = null
      if (doc) {
        const b = doc.box
        const raw = mirrored() ? { ...b, x: 1 - b.x - b.w } : b
        const m = 0.03
        crop = {
          x: Math.max(0, raw.x - m),
          y: Math.max(0, raw.y - m),
          w: Math.min(1, raw.w + 2 * m),
          h: Math.min(1, raw.h + 2 * m),
        }
      }
      const a = performance.now()
      const r = await readText(ocrCanvas(s.el, W, H, crop), P.current.ocr_langs || 'eng')
      s.ocr = {
        ...r,
        busy: false,
        at: Date.now(),
        ms: Math.round(performance.now() - a),
        region: doc ? scene.friendly(doc.label) : 'whole view',
      }
      log('ocr', r.text ? `Read ${r.lines} line(s) of text (${r.confidence}% confidence).` : 'No readable text found.')
      publish(true)
      return s.ocr
    } catch (e) {
      s.ocr = { busy: false, text: '', error: e?.message || String(e), at: Date.now() }
      log('ocr', `OCR failed: ${s.ocr.error}`)
      publish(true)
      return s.ocr
    }
  }, [log, publish]) // eslint-disable-line react-hooks/exhaustive-deps

  const scanQr = useCallback(async () => {
    const s = S.current
    const [W, H] = srcSize()
    if (!s.el || !W) return null
    const { scanQr: scan } = await import('./ocr')
    const r = scan(s.el, W, H)
    s.qr = r ? { ...r, at: Date.now() } : null
    log('ocr', r ? `QR code: ${r.text.slice(0, 120)}` : 'No QR code found.')
    publish(true)
    return r
  }, [log, publish]) // eslint-disable-line react-hooks/exhaustive-deps

  const describeDetail = useCallback(
    async (question = '') => {
      const c = frameCanvas(1024)
      if (!c) throw new Error('The camera is off.')
      const image = c.toDataURL('image/jpeg', 0.82)
      log('vision', 'Sent one still frame to the vision-language model.')
      const r = await api('/api/jarvis/vision/describe', {
        method: 'POST',
        json: { image, question, context: scene.contextText(sceneState()).slice(0, 2000) },
        timeout: 120000,
      })
      log('vision', `Detailed description by ${r.model} (${r.engine}, ${r.latency_ms} ms).`)
      return r
    },
    [frameCanvas, sceneState, log],
  )

  /** "Look this up": one still frame -> name of the object -> web search (words only) -> answer with sources. */
  const lookUp = useCallback(
    async (question) => {
      const c = frameCanvas(1024)
      if (!c) throw new Error('The camera is off.')
      log('vision', 'Sent one still frame to look the object up.')
      const r = await api('/api/jarvis/vision/lookup', {
        method: 'POST',
        json: {
          image: c.toDataURL('image/jpeg', 0.82),
          question,
          context: scene.contextText(sceneState()).slice(0, 2000),
        },
        timeout: 120000,
      })
      log('vision', r.object ? `Looked up ${r.object}.` : 'The object could not be recognised.')
      return r
    },
    [frameCanvas, sceneState, log],
  )

  // ---------------------------------------------------------------- selection, zone, zoom
  const select = useCallback(
    (id) => {
      const s = S.current
      s.selectedId = id
      if (id === 'hand') log('object', 'Following your hand.')
      else if (id != null) {
        const tr = s.latest.tracks.find((x) => x.id === id)
        if (tr) log('object', `Tracking ${scene.friendly(tr.label)} #${id}.`)
      }
      publish(true)
    },
    [log, publish],
  )
  /** The object the user is pointing at / holding / the most prominent one. */
  const selectTarget = useCallback(() => {
    const { obj } = scene.targetObject(sceneState())
    if (obj) select(obj.id)
    return obj
  }, [sceneState, select])
  const setZone = useCallback(
    (z) => {
      S.current.zone = z && z.w > 0.02 && z.h > 0.02 ? z : null
      log('vision', S.current.zone ? 'Monitored zone set.' : 'Monitored zone cleared.')
      publish(true)
    },
    [log, publish],
  )
  const zoomBy = useCallback(
    (f) => {
      const s = S.current
      s.zoom = Math.max(1, Math.min(4, +(s.zoom * f).toFixed(2)))
      publish(true)
    },
    [publish],
  )

  const clearEvents = useCallback(() => {
    S.current.events = []
    publish(true)
  }, [publish])

  useEffect(
    () => () => {
      S.current.wanted = false
      release()
      for (const t of Object.values(S.current.tasks)) t?.close?.()
    },
    [release],
  )

  const answer = useCallback((q) => (S.current.live ? scene.answer(q, sceneState()) : null), [sceneState])
  const contextText = useCallback(() => (S.current.live ? scene.contextText(sceneState()) : ''), [sceneState])
  const describeNow = useCallback(() => scene.describe(sceneState()), [sceneState])
  const isLive = useCallback(() => S.current.live, [])
  /** Resolves true once a few frames were analysed with the object model loaded (false on timeout). */
  const waitForFrame = useCallback(
    (timeout = 6000) =>
      new Promise((resolve) => {
        const s = S.current
        const from = s.frameCount || 0
        const t0 = Date.now()
        const iv = setInterval(() => {
          const ready = (s.frameCount || 0) - from >= 3 && (s.tasks?.objects || !P.current?.detect_objects)
          if (ready || Date.now() - t0 > timeout || !s.wanted) {
            clearInterval(iv)
            resolve(Boolean(ready))
          }
        }, 100)
      }),
    [],
  )
  const lastFrameObjects = useCallback(() => S.current.latest.tracks, [])

  return useMemo(
    () => ({
      ui,
      start,
      stop,
      pause,
      resume,
      toggleDetection,
      refreshCameras,
      snapshot,
      startRecording,
      stopRecording,
      runOcr,
      scanQr,
      describeDetail,
      lookUp,
      select,
      selectTarget,
      setZone,
      zoomBy,
      clearEvents,
      answer,
      contextText,
      describeNow,
      render,
      isLive,
      waitForFrame,
      lastFrameObjects,
      log,
    }),
    [
      ui,
      start,
      stop,
      pause,
      resume,
      toggleDetection,
      refreshCameras,
      snapshot,
      startRecording,
      stopRecording,
      runOcr,
      scanQr,
      describeDetail,
      lookUp,
      select,
      selectTarget,
      setZone,
      zoomBy,
      clearEvents,
      answer,
      contextText,
      describeNow,
      render,
      isLive,
      waitForFrame,
      lastFrameObjects,
      log,
    ],
  )
}

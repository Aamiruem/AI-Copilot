// VisionX AI: detect, track, count and verify objects from cameras, pictures and videos. Detection runs on the user's
// device (nothing is uploaded unless snapshots are turned on); results, verification decisions, reviews and reports
// live on the server (/api/visionx). Every number on screen is measured.
import {
  BarChart3,
  Camera,
  FileVideo,
  History as HistoryIcon,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  ScanEye,
  Settings as SettingsIcon,
  ShieldCheck,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { getDetector, MODELS, pct, prefs as store } from '../../lib/visionx'
import History from './History'
import Live from './Live'
import { ImageScan, VideoScan } from './Media'
import Overview from './Overview'
import Settings from './Settings'
import Verify from './Verify'
import './visionx.css'

const TABS = [
  ['overview', 'Overview', BarChart3],
  ['live', 'Live camera', Camera],
  ['image', 'Pictures', ImageIcon],
  ['video', 'Video', FileVideo],
  ['verify', 'Verify', ShieldCheck],
  ['history', 'History', HistoryIcon],
  ['settings', 'Settings', SettingsIcon],
]
const NEEDS_MODEL = new Set(['live', 'image', 'video', 'verify'])

export function VisionX() {
  const [tab, setTab] = useState(() => sessionStorage.getItem('visionx.tab') || 'overview')
  const [prefs, setPrefsState] = useState(store.get)
  const [model, setModel] = useState({ state: 'idle' }) // idle | loading | ready | error
  const [refresh, setRefresh] = useState(0)
  const [incoming, setIncoming] = useState(null)

  const setPrefs = (p) => {
    setPrefsState(p)
    store.set(p)
  }
  const go = (t) => {
    setTab(t)
    sessionStorage.setItem('visionx.tab', t)
  }
  const bump = useCallback(() => setRefresh((n) => n + 1), [])

  const load = useCallback(() => {
    const want = prefs.model
    setModel({ state: 'loading', for: want })
    getDetector(want)
      .then((d) => setModel({ state: 'ready', detector: d, delegate: d.delegate, for: want }))
      .catch(() => setModel({ state: 'error', for: want }))
  }, [prefs.model])

  // load the detector the first time a page needs it, and again when another model is chosen
  useEffect(() => {
    if (!NEEDS_MODEL.has(tab)) return
    if (model.state === 'idle' || (model.state !== 'loading' && model.state !== 'error' && model.for !== prefs.model))
      load()
  }, [tab, model.state, model.for, prefs.model, load])

  const detector = model.state === 'ready' && model.for === prefs.model ? model.detector : null
  const shared = { prefs, detector, model: prefs.model, onSaved: bump }

  return (
    <div className="vx">
      <header className="vx-head">
        <div className="vx-brand">
          <span className="vx-logo">
            <ScanEye size={22} />
          </span>
          <div>
            <h1>
              VisionX <em>AI</em>
            </h1>
            <p>Detect, track, count and verify objects</p>
          </div>
        </div>
        <div className="vx-head-tools">
          <label className="vx-conf-slider" title="Detections below this are ignored">
            <span>Min confidence {pct(prefs.minScore)}</span>
            <input
              type="range"
              min="0.2"
              max="0.95"
              step="0.05"
              value={prefs.minScore}
              onChange={(e) => setPrefs({ ...prefs, minScore: +e.target.value })}
              aria-label="Minimum confidence"
            />
          </label>
          <ModelPill model={model} name={MODELS[prefs.model]?.name} onRetry={load} />
        </div>
      </header>

      <nav className="vx-tabs" role="tablist" aria-label="VisionX sections">
        {TABS.map(([id, label, Icon]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'on' : ''}
            onClick={() => go(id)}
          >
            <Icon size={15} /> {label}
          </button>
        ))}
      </nav>

      <main className="vx-body">
        {tab === 'overview' && <Overview go={go} refresh={refresh} />}
        {tab === 'live' && <Live {...shared} />}
        {tab === 'image' && (
          <ImageScan
            {...shared}
            onVerify={(file) => {
              setIncoming(file)
              go('verify')
            }}
          />
        )}
        {tab === 'video' && <VideoScan {...shared} />}
        {tab === 'verify' && <Verify prefs={prefs} detector={detector} incoming={incoming} onDone={bump} />}
        {tab === 'history' && <History refresh={refresh} onChanged={bump} />}
        {tab === 'settings' && (
          <Settings prefs={prefs} setPrefs={setPrefs} delegate={model.delegate} onChanged={bump} />
        )}
      </main>
    </div>
  )
}

function ModelPill({ model, name, onRetry }) {
  if (model.state === 'ready')
    return (
      <span className="vx-pill-status ok">
        <i /> {name} ready · {model.delegate}
      </span>
    )
  if (model.state === 'loading')
    return (
      <span className="vx-pill-status">
        <Loader2 size={14} className="vx-spin" /> Loading {name}…
      </span>
    )
  if (model.state === 'error')
    return (
      <button className="vx-pill-status bad" onClick={onRetry}>
        <RefreshCw size={14} /> Model did not load · retry
      </button>
    )
  return (
    <span className="vx-pill-status idle">
      <i /> {name} loads when needed
    </span>
  )
}

export default VisionX

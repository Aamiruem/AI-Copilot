// JARVIS EYES: a large live picture, one button that checks anything, and the answer beside it. Watching, sounds, video
// files and satellite pictures work the same way. Every button runs a command from eyesDesk.js, which also has a voice.
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleDot,
  Ear,
  ExternalLink,
  FileVideo,
  Flashlight,
  Globe2,
  HelpCircle,
  ImagePlus,
  Loader2,
  Maximize,
  Minus,
  MonitorUp,
  Pause,
  Play,
  Plus,
  Power,
  ScanSearch,
  ScanText,
  Send,
  ShieldCheck,
  Square,
  SquareDashed,
  Stethoscope,
  SwitchCamera,
  Trash2,
  Video,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from '../../lib/toast'
import { GESTURE_LABELS } from '../../lib/vision/gestures'
import { friendly } from '../../lib/vision/scene'
import { latestDay } from '../../lib/vision/satellite'
import { COMMANDS, EyesCanvas, EyesDetails } from './Eyes'
import './jarvis.css' // the live picture, the flash and the question bar are styled there
import './eyes.css'

const STATE = {
  good: ['Looks good', CheckCircle2],
  attention: ['Needs attention', AlertTriangle],
  problem: ['Problem found', AlertTriangle],
  unclear: ['Not clear yet', HelpCircle],
}
const SURE = { high: 'Quite sure', medium: 'Likely', low: 'Possible' }
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

export function EyesView({ eyes, desk, vision, updateVision, ask, speak, flash, ...confirm }) {
  const { ui } = eyes
  const { look, run } = desk
  const [side, setSide] = useState('answer')
  const [more, setMore] = useState(false)
  const [zoneMode, setZoneMode] = useState(false)
  const [asking, setAsking] = useState('') // which source still needs a word: satellite | url
  const [busy, setBusy] = useState('')
  const stage = useRef(null)
  const photo = useRef(null)
  const clip = useRef(null)
  const live = ui.status === 'live' || ui.status === 'paused'
  const starting = ui.status === 'starting'
  const { place, watching } = ui
  const chosen = (ui.objects || []).find((o) => o.id === ui.selectedId)
  const lens = live && ui.kind === 'camera'

  // a new answer or a new alert brings its own page to the front
  useEffect(() => {
    if (look.busy || look.r) setSide('answer')
  }, [look.busy, look.r])
  useEffect(() => {
    if (watching) setSide('watch')
  }, [watching])

  /** Buttons say their result only when there is something to hear. */
  const press = async (cmd, { say = false } = {}) => {
    setBusy(cmd.do)
    try {
      const text = await run(cmd)
      if (say) speak(text)
    } catch (e) {
      if (!['inspect', 'again', 'picture', 'sound'].includes(cmd.do) || !look.q) toast.err(e)
      if (say) speak(e.message)
    } finally {
      setBusy('')
    }
  }
  const check = (q = '') => press({ do: 'inspect', value: q }, { say: true })
  const open = (source) => {
    setAsking('')
    return eyes.start(source)
  }
  const onFile = async (file) => {
    if (!file) return
    if (file.type.startsWith('audio/')) {
      setBusy('sound')
      try {
        const m = await import('../../lib/vision/ears')
        const heard = m.asText(await m.hearFile(file))
        if (!heard) throw new Error('I hear no clear sound in that file.')
        speak(await run({ do: 'again-sound', value: heard }))
      } catch (e) {
        toast.err(e)
      } finally {
        setBusy('')
      }
      return
    }
    if (await open({ kind: file.type.startsWith('video/') ? 'video' : 'image', file })) void check()
  }

  const sources = [
    ['camera', 'Camera', Camera, () => open({ kind: 'camera' })],
    ['screen', 'Screen', MonitorUp, () => open({ kind: 'screen' })],
    ['image', 'Photo', ImagePlus, () => photo.current?.click()],
    ['video', 'Video or sound', FileVideo, () => clip.current?.click()],
    ['satellite', 'Satellite', Globe2, () => setAsking(asking === 'satellite' ? '' : 'satellite')],
    ['url', 'IP camera', Video, () => setAsking(asking === 'url' ? '' : 'url')],
  ]
  return (
    <div className="je">
      <input ref={photo} type="file" accept="image/*" hidden aria-label="Choose a photo" onChange={pick(onFile)} />
      <input
        ref={clip}
        type="file"
        accept="video/*,audio/*"
        hidden
        aria-label="Choose a video or sound"
        onChange={pick(onFile)}
      />
      <header className="je-top">
        <div className="je-src" role="group" aria-label="What JARVIS looks at">
          {sources.map(([id, label, Icon, go]) => (
            <button
              key={id}
              className={(live && ui.kind === id) || asking === id ? 'on' : ''}
              aria-pressed={live && ui.kind === id}
              onClick={go}
            >
              <Icon size={16} aria-hidden="true" /> {label}
            </button>
          ))}
        </div>
        {live && (
          <button className="je-off" onClick={eyes.stop}>
            <Power size={16} aria-hidden="true" /> Turn off
          </button>
        )}
      </header>
      {asking && (
        <Ask
          key={asking}
          kind={asking}
          onPlace={(v) => (setAsking(''), press({ do: 'satellite', value: v }))}
          onUrl={(url) => open({ kind: 'url', url })}
        />
      )}
      {ui.error && (
        <p className="je-error" role="alert">
          {ui.error}
        </p>
      )}
      {confirm.pending && (
        <div className="jv-pending">
          <b>Shall I?</b> {confirm.pending.label}
          <span className="sp" />
          <button className="jv-btn sm primary" onClick={confirm.confirmPending}>
            <Check size={13} /> Yes
          </button>
          <button className="jv-btn sm" onClick={confirm.cancelPending}>
            <X size={13} /> No
          </button>
        </div>
      )}

      <div className="je-main">
        <section className="je-stage" ref={stage} aria-label="Live view">
          {live ? (
            <EyesCanvas
              eyes={eyes}
              height="100%"
              interactive
              zoneMode={zoneMode}
              onZoneDone={(z) => {
                eyes.setZone(z)
                setZoneMode(false)
              }}
            />
          ) : (
            <div className="je-closed">
              {starting ? <Loader2 size={34} className="spin" /> : <ScanSearch size={38} aria-hidden="true" />}
              <h2>{starting ? 'Opening…' : 'Show me anything'}</h2>
              <p>I say what it is, find what is wrong and explain how to solve it.</p>
              <button className="je-go" disabled={starting} onClick={() => open({ kind: 'camera' })}>
                <Camera size={18} aria-hidden="true" /> Open the camera
              </button>
              <small>Or say “What is wrong with this?”</small>
            </div>
          )}
          {live && (
            <div className="je-tags">
              <span className={ui.status === 'paused' ? 'still' : 'live'}>
                <i />{' '}
                {place
                  ? place.date || 'Satellite'
                  : ui.status === 'paused'
                    ? 'Frozen'
                    : ui.kind === 'image'
                      ? 'Photo'
                      : ui.kind === 'video'
                        ? 'Video'
                        : 'Live'}
              </span>
              {ui.recording && (
                <span className="rec">
                  <CircleDot size={13} aria-hidden="true" /> Recording
                </span>
              )}
              {watching && (
                <span className={ui.moving ? 'move' : 'guard'}>
                  <ShieldCheck size={13} aria-hidden="true" /> {ui.moving ? 'Movement' : 'Watching'}
                </span>
              )}
              {lens && ui.gain > 1 && <span>Brightened</span>}
              {lens && ui.camera === 'blocked' && <span className="move">Covered or too dark</span>}
            </div>
          )}
          {flash && (
            <div className="jv-flash" key={flash.t}>
              {GESTURE_LABELS[flash.gesture] || flash.gesture}: {COMMANDS[flash.command] || flash.command}
            </div>
          )}
          {live && (
            <div className="je-tools" role="toolbar" aria-label="Picture controls">
              {!place && (
                <>
                  <Tool icon={Minus} label="Zoom out" onClick={() => eyes.zoomBy(1 / 1.5)} disabled={ui.zoom <= 1} />
                  <span className="je-zoom">{ui.zoom.toFixed(1)}×</span>
                  <Tool icon={Plus} label="Zoom in" onClick={() => eyes.zoomBy(1.5)} />
                </>
              )}
              {['camera', 'screen', 'video'].includes(ui.kind) && (
                <Tool
                  icon={ui.status === 'paused' ? Play : Pause}
                  label={ui.status === 'paused' ? 'Continue' : 'Freeze the picture'}
                  onClick={ui.status === 'paused' ? eyes.resume : eyes.pause}
                />
              )}
              {ui.can?.torch && (
                <Tool
                  icon={Flashlight}
                  label={ui.torch ? 'Light off' : 'Light on'}
                  on={ui.torch}
                  onClick={() => press({ do: 'torch', value: !ui.torch })}
                />
              )}
              {lens && ui.cameras.length > 1 && (
                <Tool icon={SwitchCamera} label="Other camera" onClick={() => press({ do: 'camera' })} />
              )}
              <Tool icon={Camera} label="Save a photo" onClick={() => press({ do: 'photo' })} />
              {['camera', 'screen'].includes(ui.kind) && (
                <Tool
                  icon={ui.recording ? Square : CircleDot}
                  label={ui.recording ? 'Stop recording' : 'Record a video'}
                  on={ui.recording}
                  onClick={() => press({ do: 'record', value: !ui.recording })}
                />
              )}
              <Tool icon={Maximize} label="Full screen" onClick={() => stage.current?.requestFullscreen?.()} />
            </div>
          )}
          {live && ui.kind === 'video' && ui.duration > 0 && (
            <label className="je-seek">
              <span>{mmss(ui.time)}</span>
              <input
                type="range"
                min="0"
                max={ui.duration}
                step="0.1"
                value={ui.time}
                aria-label="Position in the video"
                onChange={(e) => eyes.seek(Number(e.target.value))}
              />
              <span>{mmss(ui.duration)}</span>
            </label>
          )}
        </section>

        <aside className="je-side">
          <div className="je-tabs" role="tablist" aria-label="Answer or watch">
            <button role="tab" aria-selected={side === 'answer'} onClick={() => setSide('answer')}>
              Answer
            </button>
            <button role="tab" aria-selected={side === 'watch'} onClick={() => setSide('watch')}>
              Watch {ui.evidence.length > 0 && <b>{ui.evidence.length}</b>}
            </button>
          </div>
          {side === 'answer' ? (
            <Answer look={look} live={live} ui={ui} press={press} check={check} />
          ) : (
            <Watch
              eyes={eyes}
              vision={vision}
              updateVision={updateVision}
              press={press}
              zone={{ on: zoneMode, set: setZoneMode }}
              live={live}
            />
          )}
        </aside>
      </div>

      {live && (
        <div className="je-acts" role="group" aria-label="What JARVIS can do now">
          <button className="je-go" disabled={Boolean(look.busy)} onClick={() => check()}>
            {look.busy ? <Loader2 size={18} className="spin" /> : <ScanSearch size={18} aria-hidden="true" />}
            {look.busy ? `${look.busy}…` : chosen ? `Check the ${friendly(chosen.label)}` : 'Check this'}
          </button>
          {!place && (
            <button onClick={() => ask('read this')} disabled={ui.ocr?.busy}>
              <ScanText size={17} aria-hidden="true" /> {ui.ocr?.busy ? 'Reading…' : 'Read text'}
            </button>
          )}
          {lens && (
            <button
              className={watching ? 'on' : ''}
              onClick={() => press({ do: 'watch', value: !watching }, { say: true })}
            >
              <ShieldCheck size={17} aria-hidden="true" /> {watching ? 'Stop watching' : 'Watch for me'}
            </button>
          )}
          {lens && (
            <button onClick={() => press({ do: 'sound' }, { say: true })} disabled={busy === 'sound'}>
              {busy === 'sound' ? <Loader2 size={17} className="spin" /> : <Ear size={17} aria-hidden="true" />}
              {busy === 'sound' ? 'Listening…' : 'What is this sound?'}
            </button>
          )}
          {place && <Sky place={place} press={press} />}
        </div>
      )}
      {place && (
        <p className="je-note">
          {place.name}. {place.note} Picture: {place.credit}.
        </p>
      )}
      <button className="je-more" aria-expanded={more} onClick={() => setMore(!more)}>
        <ChevronDown size={16} aria-hidden="true" />{' '}
        {more ? 'Hide details' : 'Objects, gestures, alert rules and camera settings'}
      </button>
      {more && <EyesDetails eyes={eyes} vision={vision} updateVision={updateVision} ask={ask} />}
    </div>
  )
}

const pick = (fn) => (e) => {
  const file = e.target.files?.[0]
  e.target.value = '' // the same file can be chosen again
  void fn(file)
}

function Tool({ icon: Icon, label, on, ...rest }) {
  return (
    <button className={on ? 'on' : ''} title={label} aria-label={label} {...rest}>
      <Icon size={18} aria-hidden="true" />
    </button>
  )
}

function Ask({ kind, onPlace, onUrl }) {
  const [v, setV] = useState('')
  const sky = kind === 'satellite'
  return (
    <form
      className="je-ask"
      onSubmit={(e) => {
        e.preventDefault()
        if (v.trim()) (sky ? onPlace : onUrl)(v.trim())
      }}
    >
      <input
        autoFocus
        value={v}
        onChange={(e) => setV(e.target.value)}
        aria-label={sky ? 'Place' : 'Camera address'}
        placeholder={sky ? 'City, village, address or landmark' : 'http://camera-address/video'}
      />
      <button className="je-go" disabled={!v.trim()}>
        {sky ? 'Show it' : 'Connect'}
      </button>
    </form>
  )
}

function Sky({ place, press }) {
  const go = (value) => () => press({ do: 'sat', value })
  const daily = place.layer === 'daily'
  return (
    <>
      <button onClick={go('near')}>
        <Plus size={16} aria-hidden="true" /> Closer
      </button>
      <button onClick={go('wide')}>
        <Minus size={16} aria-hidden="true" /> Wider
      </button>
      <button onClick={go(daily ? 'detail' : 'daily')}>{daily ? 'Sharp map' : 'Picture of the day'}</button>
      {daily && <button onClick={go('before')}>Day before</button>}
      {daily && place.date < latestDay() && <button onClick={go('after')}>Day after</button>}
    </>
  )
}

const TRY = {
  camera: ['Is this plant healthy?', 'What is this and how is it used?', 'Is anything damaged here?', 'Is this safe?'],
  screen: ['What does this error mean?', 'How can this design be better?', 'Explain this chart'],
  image: ['What is this?', 'Is anything wrong here?', 'How can I improve this?'],
  video: ['What happens in this video?', 'Is anything wrong here?', 'What should be improved?'],
  satellite: ['What is in this area?', 'Do you see smoke, floods or damage?', 'Is this land used for farming?'],
}

function Answer({ look, live, ui, press, check }) {
  const { r, refs, busy, error } = look
  const [q, setQ] = useState('')
  const top = useRef(null)
  useEffect(() => {
    if (r) top.current?.scrollTo?.({ top: 0 })
  }, [r])
  const send = (text) => (r ? press({ do: 'again', value: text }, { say: true }) : check(text))
  const seen = [...new Set((ui.objects || []).map((o) => friendly(o.label)))]
  const [label, Icon] = STATE[r?.state] || STATE.unclear
  return (
    <>
      <div className="je-body" ref={top} aria-live="polite" aria-busy={Boolean(busy)}>
        {busy && (
          <p className="je-wait">
            <Loader2 size={16} className="spin" aria-hidden="true" /> {busy}…
          </p>
        )}
        {error && !busy && (
          <p className="je-error" role="alert">
            {error}
          </p>
        )}
        {r && (
          <article className={`je-r ${r.state}${busy ? ' old' : ''}`}>
            <div className="je-head">
              {r.image && <img src={r.image} alt="What I looked at" />}
              <div>
                <span className="je-state">
                  <Icon size={15} aria-hidden="true" /> {label}
                </span>
                <h2>{r.name || 'Result'}</h2>
              </div>
            </div>
            <p>{r.summary}</p>
            {r.problems.map((p, i) => (
              <section className="je-p" key={i}>
                <h3>
                  {p.title} <small>{SURE[p.sure]}</small>
                </h3>
                {p.sign && <p>{p.sign}</p>}
                {p.steps.length > 0 && (
                  <ol>
                    {p.steps.map((s, k) => (
                      <li key={k}>{s}</li>
                    ))}
                  </ol>
                )}
              </section>
            ))}
            {r.expert && (
              <p className="je-expert">
                <Stethoscope size={16} aria-hidden="true" /> {r.expert}
              </p>
            )}
            <Bits title="Make it better" list={r.tips} />
            {r.example && (
              <>
                <h4>Example</h4>
                <p>{r.example}</p>
              </>
            )}
            <Bits title="Good to know" list={r.facts} />
            {r.closer && <p className="je-dim">For a better answer: {r.closer}</p>}
            {!refs && <p className="je-dim">Finding pictures and pages…</p>}
            {refs?.pictures.length > 0 && (
              <>
                <h4>Pictures to compare</h4>
                <div className="je-pics">
                  {refs.pictures.map((p) => (
                    <a key={p.url} href={p.url} target="_blank" rel="noopener noreferrer" title={p.text}>
                      <img src={p.image} alt={p.title} loading="lazy" referrerPolicy="no-referrer" />
                      <span>{p.title}</span>
                    </a>
                  ))}
                </div>
                <small className="je-dim">
                  Found by name on Wikipedia and Wikimedia Commons. Open one for its author and licence.
                </small>
              </>
            )}
            {refs?.sources.length > 0 && (
              <>
                <h4>Read more</h4>
                <ul className="je-links">
                  {refs.sources.map((s) => (
                    <li key={s.url}>
                      <a href={s.url} target="_blank" rel="noopener noreferrer">
                        {s.title} <ExternalLink size={12} aria-hidden="true" />
                      </a>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {refs?.note && <p className="je-dim">{refs.note}</p>}
            <small className="je-dim">
              {r.model}, {(r.latency_ms / 1000).toFixed(1)} s. AI can be wrong; check important things.
            </small>
          </article>
        )}
        {!r && !busy && (
          <div className="je-try">
            {live && seen.length > 0 && <p>In view: {seen.slice(0, 6).join(', ')}. Click one to check only that.</p>}
            <p>{live ? 'Press “Check this”, or ask:' : 'Things you can ask when the camera is open:'}</p>
            {(TRY[ui.kind] || TRY.camera).map((t) => (
              <button key={t} onClick={() => check(t)}>
                {t}
              </button>
            ))}
            <small>
              A check sends one still picture to your AI model. The live video stays on this device. I do not say who a
              person is, and health answers are general information, not a diagnosis.
            </small>
          </div>
        )}
      </div>
      <form
        className="je-ask"
        onSubmit={(e) => {
          e.preventDefault()
          if (!q.trim() || busy) return
          void send(q.trim())
          setQ('')
        }}
      >
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Ask about the picture"
          placeholder={r ? 'Ask more about this' : 'Ask about what I see'}
        />
        <button aria-label="Ask" disabled={!q.trim() || Boolean(busy)}>
          <Send size={16} aria-hidden="true" />
        </button>
      </form>
      {r && (
        <div className="je-after">
          {live && (
            <button onClick={() => check()} disabled={Boolean(busy)}>
              Look again
            </button>
          )}
          <button onClick={() => press({ do: 'clear' })}>Close answer</button>
        </div>
      )}
    </>
  )
}

const Bits = ({ title, list }) =>
  list.length > 0 && (
    <>
      <h4>{title}</h4>
      <ul>
        {list.map((x, i) => (
          <li key={i}>{x}</li>
        ))}
      </ul>
    </>
  )

function Watch({ eyes, vision, updateVision, press, zone, live }) {
  const { ui } = eyes
  const [sure, setSure] = useState(false)
  const set = (patch) => updateVision(patch)
  return (
    <div className="je-body">
      <div className="je-guard">
        <button
          className={ui.watching ? 'je-go stop' : 'je-go'}
          onClick={() => {
            // asked here, on a click, because browsers ignore the question at any other moment
            if (!ui.watching && 'Notification' in window && Notification.permission === 'default')
              void Notification.requestPermission()
            void press({ do: 'watch', value: !ui.watching }, { say: true })
          }}
        >
          <ShieldCheck size={18} aria-hidden="true" /> {ui.watching ? 'Stop watching' : 'Start watching'}
        </button>
        <p>
          {ui.watching
            ? `Watching since ${clock(ui.watchSince)}. Keep this page and the computer on.`
            : 'I tell you when something moves and keep a picture of it on this device.'}
        </p>
        <label>
          Notice
          <select value={vision.watch} onChange={(e) => set({ watch: e.target.value })}>
            <option value="low">only big movement</option>
            <option value="normal">normal movement</option>
            <option value="high">small movement too</option>
          </select>
        </label>
        <label className="tick">
          <input
            type="checkbox"
            checked={vision.watch_voice}
            onChange={(e) => set({ watch_voice: e.target.checked })}
          />
          Tell me aloud
        </label>
        <label className="tick">
          <input
            type="checkbox"
            checked={vision.watch_sounds}
            onChange={(e) => {
              set({ watch_sounds: e.target.checked })
              if (ui.watching) void press({ do: 'hear', value: e.target.checked })
            }}
          />
          Also listen: alarm, breaking glass, crying, knocking, barking
        </label>
        {live && (
          <div className="je-after">
            <button className={zone.on ? 'on' : ''} onClick={() => zone.set(!zone.on)}>
              <SquareDashed size={15} aria-hidden="true" /> {zone.on ? 'Drag on the picture' : 'Watch only one area'}
            </button>
            {ui.zone && <button onClick={() => eyes.setZone(null)}>Whole picture</button>}
          </div>
        )}
        {ui.hearing && (
          <div className="je-hear">
            <Ear size={15} aria-hidden="true" />
            <i style={{ '--v': `${Math.max(2, Math.min(100, ((ui.heard?.level ?? -90) + 80) * 1.6))}%` }} />
            <span>{ui.heard?.sounds?.[0]?.name || 'Quiet'}</span>
            <button onClick={() => press({ do: 'hear', value: false })}>Stop</button>
          </div>
        )}
      </div>
      {ui.evidence.length === 0 ? (
        <p className="je-dim">No alerts yet.</p>
      ) : (
        <>
          <ul className="je-ev">
            {ui.evidence.map((e) => (
              <li key={e.id}>
                {e.image && <img src={e.image} alt="" loading="lazy" />}
                <div>
                  <b>{e.text}</b>
                  <small>
                    {new Date(e.t).toLocaleDateString([], { day: 'numeric', month: 'short' })}, {clock(e.t)}
                  </small>
                  {e.image && (
                    <span>
                      <button onClick={() => press({ do: 'picture', value: { image: e.image } }, { say: true })}>
                        What happened?
                      </button>
                      <a href={e.image} download={`jarvis-alert-${e.id}.jpg`}>
                        Save
                      </a>
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <div className="je-after">
            {sure ? (
              <>
                <span>Delete all {ui.evidence.length} pictures?</span>
                <button className="stop" onClick={() => (setSure(false), eyes.forget())}>
                  Delete
                </button>
                <button onClick={() => setSure(false)}>Keep</button>
              </>
            ) : (
              <button onClick={() => setSure(true)}>
                <Trash2 size={14} aria-hidden="true" /> Delete all
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}

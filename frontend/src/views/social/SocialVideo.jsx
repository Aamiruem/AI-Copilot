import {
  AlertTriangle,
  CalendarClock,
  Clapperboard,
  Download,
  Film,
  Loader2,
  PenLine,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { ClipEditor } from './ClipEditor'
import { mediaUrl } from './PostDetail'
import { SceneEditor, blankScene, estimate } from './SceneEditor'
import { Modal } from './shared'
import { VideoPublish } from './VideoPublish'
import { LENGTHS, ORIGIN, VideoCard, VideoState, fmtSeconds, useVideos } from './videoShared'

const LOOK = { format: 'vertical', language: 'en', voice: 'female', captions: true }

/** Make a video from a topic, or upload and edit one, then publish it. */
export function SocialVideo({ go, target }) {
  const { videos, options, error, load } = useVideos()
  const [open, setOpen] = useState(target?.video || null)
  const [mode, setMode] = useState(target?.mode || 'ai')
  useEffect(() => {
    setOpen(target?.video || null)
    setMode(target?.mode || 'ai')
  }, [target])
  const current = (videos || []).find((v) => v.id === open)
  const started = (v) => {
    load()
    setOpen(v.id)
  }
  return (
    <div className="page social-page">
      <PageHeader id="social-video" cards={false}>
        <button className="btn" onClick={() => go('social-settings')}>
          <CalendarClock size={15} /> Daily video
        </button>
      </PageHeader>
      {error && <div className="alert">{error}</div>}
      {options && !options.ffmpeg && (
        <div className="alert">
          <AlertTriangle size={15} /> FFmpeg is missing on the server, so videos cannot be made or edited.
        </div>
      )}
      <section className="panel stack">
        <div className="seg" role="tablist" aria-label="How to start">
          <button
            role="tab"
            aria-selected={mode === 'ai'}
            className={mode === 'ai' ? 'on' : ''}
            onClick={() => setMode('ai')}
          >
            <Wand2 size={15} /> Make with AI
          </button>
          <button
            role="tab"
            aria-selected={mode === 'upload'}
            className={mode === 'upload' ? 'on' : ''}
            onClick={() => setMode('upload')}
          >
            <Upload size={15} /> Upload and edit
          </button>
        </div>
        {mode === 'ai' ? (
          <Composer options={options} videos={videos || []} onStarted={started} go={go} />
        ) : (
          <UploadBox options={options} onStarted={started} />
        )}
      </section>

      <section className="stack">
        <h3>Your videos</h3>
        {!videos ? (
          <div className="skeleton" style={{ height: 220 }} />
        ) : videos.length === 0 ? (
          <div className="vid-empty">
            <Film size={28} />
            <b>No videos yet</b>
            <p className="muted small">Enter a topic above and press “Make my video”.</p>
          </div>
        ) : (
          <div className="vid-grid">
            {videos.map((v) => (
              <VideoCard key={v.id} video={v} onOpen={setOpen} />
            ))}
          </div>
        )}
      </section>
      {current && (
        <VideoWindow
          key={current.id}
          video={current}
          videos={videos}
          options={options}
          go={go}
          onClose={() => setOpen(null)}
          onChanged={load}
        />
      )}
    </div>
  )
}

function LookFields({ look, setLook, options }) {
  const set = (k) => (e) => setLook({ ...look, [k]: e.target.value })
  return (
    <>
      <div className="fmt-picker" role="radiogroup" aria-label="Shape">
        {(options?.formats || []).map((f) => (
          <button
            key={f.id}
            role="radio"
            aria-checked={look.format === f.id}
            className={look.format === f.id ? 'on' : ''}
            onClick={() => setLook({ ...look, format: f.id })}
          >
            <i style={{ aspectRatio: `${f.width} / ${f.height}` }} />
            <span>
              <b>{f.label}</b>
              <small>{f.use}</small>
            </span>
          </button>
        ))}
      </div>
      <div className="row wrap look-row">
        <label className="field">
          Language
          <select value={look.language} onChange={set('language')}>
            {(options?.languages || []).map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Voice
          <select value={look.voice} onChange={set('voice')}>
            {(options?.voices || []).map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
        <label className="switch">
          <input
            type="checkbox"
            checked={look.captions}
            onChange={(e) => setLook({ ...look, captions: e.target.checked })}
          />
          Captions
        </label>
      </div>
    </>
  )
}

function Composer({ options, videos, onStarted, go }) {
  const [topic, setTopic] = useState('')
  const [notes, setNotes] = useState('')
  const [seconds, setSeconds] = useState(35)
  const [look, setLook] = useState(LOOK)
  const [script, setScript] = useState(null) // {title, scenes}
  const [busy, setBusy] = useState('')
  const llm = options?.llm

  const render = async (s) => {
    const v = await api('/api/social/videos', { method: 'POST', json: { ...look, ...s, topic } })
    toast.ok('Making your video')
    setScript(null)
    setTopic('')
    setNotes('')
    onStarted(v)
  }
  const run = async (what) => {
    setBusy(what)
    try {
      if (what === 'render') return await render(script)
      const s = await api('/api/social/videos/script', {
        method: 'POST',
        json: { topic, notes, seconds, language: look.language },
      })
      if (what === 'all') await render({ title: s.title, scenes: s.scenes })
      else setScript({ title: s.title, scenes: s.scenes })
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const spin = (name, Icon) => (busy === name ? <Loader2 size={15} className="spin" /> : <Icon size={15} />)
  const ready = script?.scenes.some((s) => s.headline.trim() || s.say.trim())
  return (
    <div className="stack">
      {options && !llm && (
        <div className="banner static">
          <Sparkles size={15} />
          <span>
            Connect an AI model to write scripts for you. Without one you can still write the scenes yourself.
          </span>
          <button className="btn sm" onClick={() => go('models')}>
            Connect AI
          </button>
        </div>
      )}
      <label className="field">
        What is the video about?
        <input
          className="big-input"
          maxLength={400}
          value={topic}
          placeholder="For example: 3 mistakes that make an API slow"
          onChange={(e) => setTopic(e.target.value)}
        />
      </label>
      <LookFields look={look} setLook={setLook} options={options} />
      {!script && (
        <>
          <div className="row wrap look-row">
            <label className="field">
              Length
              <select value={seconds} onChange={(e) => setSeconds(Number(e.target.value))}>
                {LENGTHS.map(([n, label]) => (
                  <option key={n} value={n}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field grow">
              Anything to include (optional)
              <input maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </label>
          </div>
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn primary" disabled={!llm || !topic.trim() || !!busy} onClick={() => run('all')}>
              {spin('all', Clapperboard)} Make my video
            </button>
            <button className="btn" disabled={!llm || !topic.trim() || !!busy} onClick={() => run('script')}>
              {spin('script', Sparkles)} Write the script first
            </button>
            <button
              className="btn ghost"
              disabled={!!busy}
              onClick={() => setScript({ title: topic, scenes: [blankScene(), blankScene(), blankScene()] })}
            >
              <PenLine size={15} /> Write it myself
            </button>
          </div>
        </>
      )}
      {script && (
        <>
          <label className="field">
            Title
            <input
              maxLength={200}
              value={script.title}
              onChange={(e) => setScript({ ...script, title: e.target.value })}
            />
          </label>
          <SceneEditor
            scenes={script.scenes}
            max={options?.max_scenes}
            videos={videos}
            onChange={(scenes) => setScript({ ...script, scenes })}
          />
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn primary" disabled={!ready || !!busy} onClick={() => run('render')}>
              {spin('render', Clapperboard)} Make the video (about {fmtSeconds(estimate(script.scenes))})
            </button>
            <button className="btn ghost" disabled={!!busy} onClick={() => setScript(null)}>
              Start over
            </button>
          </div>
        </>
      )}
    </div>
  )
}

function UploadBox({ options, onStarted }) {
  const file = useRef(null)
  const [busy, setBusy] = useState('')
  const [over, setOver] = useState(false)
  const max = options?.max_upload_mb || 300
  const upload = async (f) => {
    if (!f) return
    if (f.size > max * 1024 * 1024) return toast.err(`Videos can be at most ${max} MB.`)
    setBusy(f.name)
    try {
      const form = new FormData()
      form.append('file', f)
      onStarted(await api('/api/social/videos/upload', { method: 'POST', form, timeout: 0 })) // big files take a while
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
      if (file.current) file.current.value = ''
    }
  }
  return (
    <>
      <button
        className={`drop-box${over ? ' over' : ''}`}
        disabled={!!busy}
        onClick={() => file.current?.click()}
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          upload(e.dataTransfer.files[0])
        }}
      >
        {busy ? <Loader2 size={28} className="spin" /> : <Upload size={28} />}
        <b>{busy ? `Uploading ${busy}` : 'Drop a video here, or click to choose one'}</b>
        <small className="muted">MP4, MOV, WebM, MKV or AVI, up to {max} MB and 15 minutes</small>
      </button>
      <input
        ref={file}
        type="file"
        aria-label="Video file"
        accept="video/*,.mkv,.avi"
        hidden
        onChange={(e) => upload(e.target.files[0])}
      />
    </>
  )
}

function VideoWindow({ video, videos, options, go, onClose, onChanged }) {
  const player = useRef(null)
  const [tab, setTab] = useState('publish')
  const [busy, setBusy] = useState(false)
  const [sure, setSure] = useState(false)
  const uploaded = video.origin === 'upload'
  // Creator Studio and NEXORA videos are edited where they were made
  const editable = uploaded || (['ai', 'daily'].includes(video.origin) && video.scenes?.length > 0)
  const working = video.state === 'rendering'
  const ready = video.state === 'ready' && video.video

  const remove = async () => {
    setBusy(true)
    try {
      await api(`/api/social/media/${video.id}`, { method: 'DELETE' })
      toast.ok('Video deleted')
      onClose()
      onChanged()
    } catch (e) {
      toast.err(e)
      setBusy(false)
      setSure(false)
    }
  }
  const stop = () =>
    api(`/api/social/videos/${video.id}/stop`, { method: 'POST' })
      .then(onChanged)
      .catch((e) => toast.err(e))
  return (
    <Modal title={video.title} onClose={onClose} wide>
      <div className="vid-window">
        <div className="stack">
          {working ? (
            <div className="vid-working" role="status">
              <Loader2 size={30} className="spin" />
              <b>{video.step || 'Working'}</b>
              <span className="vid-bar">
                <i style={{ width: `${video.percent}%` }} />
              </span>
              <small className="muted">{video.percent}%. You can close this window; it keeps going.</small>
              <button className="btn sm ghost" onClick={stop}>
                <Square size={13} /> Stop
              </button>
            </div>
          ) : ready ? (
            <video
              key={video.video}
              ref={player}
              className="vid-player"
              src={mediaUrl(video.video)}
              poster={video.slides?.[0] ? mediaUrl(video.slides[0]) : undefined}
              controls
              playsInline
              preload="metadata"
            />
          ) : (
            <div className="vid-working">
              <AlertTriangle size={28} />
              <b>This video is not ready</b>
            </div>
          )}
          {video.error && <div className="alert">{video.error}</div>}
          <div className="row wrap" style={{ gap: 6 }}>
            <VideoState video={video} />
            <span className="chip tiny">{ORIGIN[video.origin] || video.origin}</span>
            {ready && (
              <span className="muted small">
                {fmtSeconds(video.seconds)} · {video.width}×{video.height} · {(video.bytes / 1048576).toFixed(1)} MB
              </span>
            )}
          </div>
          <div className="row wrap" style={{ gap: 8 }}>
            {ready && (
              <a className="btn sm" href={`${mediaUrl(video.video.split('?')[0])}?download=1`}>
                <Download size={14} /> Download
              </a>
            )}
            {!working && !video.locked && (
              <button className="btn sm ghost danger" disabled={busy} onClick={() => (sure ? remove() : setSure(true))}>
                <Trash2 size={14} /> {sure ? 'Delete for good?' : 'Delete'}
              </button>
            )}
          </div>
        </div>
        <div className="stack">
          {working ? (
            <p className="muted">When it is ready you can watch it, change it and post it from here.</p>
          ) : (
            <>
              <div className="tabbar" role="tablist">
                <button
                  role="tab"
                  aria-selected={tab === 'publish'}
                  className={tab === 'publish' ? 'on' : ''}
                  onClick={() => setTab('publish')}
                >
                  Post it
                </button>
                {editable && (
                  <button
                    role="tab"
                    aria-selected={tab === 'edit'}
                    className={tab === 'edit' ? 'on' : ''}
                    onClick={() => setTab('edit')}
                  >
                    Edit
                  </button>
                )}
              </div>
              {tab === 'publish' &&
                (ready ? (
                  <VideoPublish video={video} llm={options?.llm} go={go} onDone={onChanged} />
                ) : (
                  <p className="muted">
                    {editable ? 'Open “Edit” to fix it and make it again.' : 'Delete it and make a new one.'}
                  </p>
                ))}
              {tab === 'edit' &&
                (video.locked ? (
                  <p className="muted">
                    This video is in an approved, scheduled or published post, so it can no longer be changed.
                  </p>
                ) : uploaded ? (
                  <ClipEditor
                    key={video.video}
                    video={video}
                    options={options}
                    playhead={() => player.current?.currentTime}
                    onChanged={onChanged}
                  />
                ) : (
                  <ScriptEditor video={video} videos={videos} options={options} onChanged={onChanged} />
                ))}
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}

function ScriptEditor({ video, videos, options, onChanged }) {
  const [title, setTitle] = useState(video.title)
  const [scenes, setScenes] = useState(video.scenes)
  const [look, setLook] = useState({
    format: video.format,
    language: video.language,
    voice: video.voice,
    captions: video.captions,
  })
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try {
      await api(`/api/social/videos/${video.id}`, {
        method: 'PUT',
        json: { ...look, title, topic: video.topic, scenes },
      })
      toast.ok('Making the new version')
      onChanged()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="stack">
      <label className="field">
        Title
        <input maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <LookFields look={look} setLook={setLook} options={options} />
      <SceneEditor scenes={scenes} onChange={setScenes} max={options?.max_scenes} videos={videos} />
      <button className="btn primary" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={save}>
        {busy ? <Loader2 size={15} className="spin" /> : <Clapperboard size={15} />} Make it again
      </button>
    </div>
  )
}

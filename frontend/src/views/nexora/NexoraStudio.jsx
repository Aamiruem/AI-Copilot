import {
  Captions,
  Clapperboard,
  Download,
  Film,
  FolderPlus,
  Image as ImageIcon,
  LoaderCircle,
  Music2,
  Play,
  Plus,
  Send,
  Trash2,
  Upload,
  Video,
  X,
  Zap,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { api, getApiBase } from '../../lib/api'
import { toast } from '../../lib/toast'
import { AutoPanel, CaptionPanel } from './AutoPanel'
import { Inspector } from './Inspector'
import { Monitor } from './Monitor'
import { TimelineView } from './TimelineView'
import {
  addAsset,
  addTrack,
  allClips,
  applyRanges,
  clipEnd,
  duplicateClip,
  formatTime,
  mainTrack,
  makeClock,
  newId,
  openTimeline,
  patchClip,
  removeClip,
  removeTrack,
  setClipCaptions,
  splitClip,
  switchLayer,
  totalSeconds,
  trimClip,
  useHistory,
} from './timeline'
import './nexora.css'

const SHAPES = [
  ['16:9', 'Wide 16:9'],
  ['9:16', 'Vertical 9:16'],
  ['1:1', 'Square 1:1'],
  ['4:5', 'Portrait 4:5'],
]
const ICON = { video: Video, audio: Music2, image: ImageIcon }
const ACCEPT = 'video/*,audio/*,image/png,image/jpeg,image/webp,.mkv,.avi,.mov,.m4a,.flac'

export function NexoraStudio({ go }) {
  const [projects, setProjects] = useState([])
  const [project, setProject] = useState(null)
  const [assets, setAssets] = useState([])
  const [options, setOptions] = useState(null)
  const [selected, setSelected] = useState('')
  const [preview, setPreview] = useState(null)
  const [tab, setTab] = useState('media')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [saveState, setSaveState] = useState('Saved')
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const [quality, setQuality] = useState('high')
  const [output, setOutput] = useState(null) // the exported video
  const fileInput = useRef(null)
  const clock = useMemo(makeClock, [])
  const history = useHistory()
  const { timeline, saved, commit, current, setDraft } = history

  const clip = allClips(timeline).find((c) => c.id === selected) || null
  const assetOf = (c) => assets.find((a) => a.id === c?.asset_id)
  const story = mainTrack(timeline)?.clips || []

  useEffect(() => {
    api('/api/nexora/projects')
      .then((r) => setProjects(r.projects))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false))
    api('/api/nexora/options')
      .then(setOptions)
      .catch(() => {})
  }, [])

  // ---------------------------------------------------------------- saving
  const stored = useRef(null) // the timeline the server has
  const projectId = useRef(null)
  const queue = useRef(Promise.resolve())
  const save = useCallback(() => {
    // one save after the other, always of the newest edit
    const id = projectId.current
    const now = current()
    queue.current = queue.current.then(async () => {
      if (!id || !now || now === stored.current) return true
      if (projectId.current === id) setSaveState('Saving…')
      try {
        await api(`/api/nexora/projects/${id}/timeline`, { method: 'PUT', json: now })
        if (projectId.current === id) {
          stored.current = now
          setSaveState('All changes saved')
        }
        return true
      } catch (e) {
        setSaveState('Save failed')
        setError(`Timeline could not be saved: ${e.message}`)
        return false
      }
    })
    return queue.current
  }, [current])
  useEffect(() => {
    if (!saved || saved === stored.current) return undefined
    setSaveState('Unsaved changes')
    const timer = setTimeout(save, 650)
    return () => clearTimeout(timer)
  }, [saved, save])
  useEffect(() => () => void save(), [save]) // leaving the page keeps the last change

  // ---------------------------------------------------------------- projects
  const openProject = async (id) => {
    setBusy('project')
    setError('')
    try {
      if (!(await save())) return
      const result = await api(`/api/nexora/projects/${id}`)
      const tl = openTimeline(result.timeline)
      projectId.current = result.id
      stored.current = tl
      clock.set({ t: 0, playing: false })
      history.open(tl)
      setProject(result)
      setAssets(result.assets || [])
      setSelected('')
      setPreview(null)
      setOutput(null)
      setSaveState('Saved')
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy('')
    }
  }
  const createProject = async (aspect_ratio = '16:9') => {
    setBusy('create')
    try {
      const result = await api('/api/nexora/projects', {
        method: 'POST',
        json: { title: 'Untitled project', aspect_ratio },
      })
      setProjects((cur) => [result, ...cur])
      await openProject(result.id)
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const patchProject = async (json) => {
    try {
      const updated = await api(`/api/nexora/projects/${project.id}`, { method: 'PATCH', json })
      const { title, aspect_ratio } = updated
      setProject((cur) => ({ ...cur, title, aspect_ratio }))
      setProjects((cur) => cur.map((p) => (p.id === updated.id ? { ...p, title, aspect_ratio } : p)))
    } catch (e) {
      toast.err(e)
    }
  }
  const closeProject = () => {
    projectId.current = null
    stored.current = null
    clock.set({ t: 0, playing: false })
    history.open(null)
    setProject(null)
    setAssets([])
    setOutput(null)
  }
  const deleteProject = async () => {
    if (!window.confirm(`Delete “${project.title}” and its uploaded media? Exported videos stay in the Video studio.`))
      return
    setBusy('delete')
    try {
      await queue.current
      await api(`/api/nexora/projects/${project.id}`, { method: 'DELETE' })
      setProjects((cur) => cur.filter((p) => p.id !== project.id))
      closeProject()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }

  // ---------------------------------------------------------------- media
  const uploadFiles = async (files) => {
    if (!project || !files.length) return
    setError('')
    const failed = []
    for (const [i, file] of files.entries()) {
      setBusy(`upload:${files.length > 1 ? `${i + 1} of ${files.length}` : file.name}`)
      const form = new FormData()
      form.append('file', file)
      try {
        const asset = await api(`/api/nexora/projects/${project.id}/assets`, {
          method: 'POST',
          form,
          timeout: 30 * 60 * 1000,
        })
        setAssets((cur) => [asset, ...cur])
      } catch (e) {
        failed.push(`${file.name}: ${e.message}`)
      }
    }
    if (failed.length) setError(failed.join(' · '))
    setBusy('')
    if (fileInput.current) fileInput.current.value = ''
  }
  const deleteAsset = async (asset) => {
    const used = allClips(current()).some((c) => c.asset_id === asset.id)
    if (
      !window.confirm(`Delete “${asset.name}”${used ? ' and its clips on the timeline' : ''}? This cannot be undone.`)
    )
      return
    try {
      await save()
      await api(`/api/nexora/projects/${project.id}/assets/${asset.id}`, { method: 'DELETE' })
      setAssets((cur) => cur.filter((a) => a.id !== asset.id))
      if (preview?.id === asset.id) setPreview(null)
      // earlier steps still hold clips of the deleted file, so undo starts again from here
      const tl = allClips(current())
        .filter((c) => c.asset_id === asset.id)
        .reduce((next, c) => removeClip(next, c.id), current())
      history.open(tl)
      void save()
    } catch (e) {
      toast.err(e)
    }
  }
  const place = (asset, where = '', at = clock.t) => {
    const id = newId()
    if (commit((tl) => addAsset(tl, asset, { where, at, id }))) setSelected(id)
    setPreview(null)
  }

  // ---------------------------------------------------------------- editing
  const patch = (change) => {
    const was = allClips(current()).find((c) => c.id === clip.id) // the saved clip: `clip` already shows the change
    const same = Object.entries(change).every(([k, v]) => (was?.[k] ?? (typeof v === 'string' ? '' : undefined)) === v)
    if (same) setDraft(null)
    else commit((tl) => patchClip(tl, clip.id, change))
  }
  const split = () => {
    const t = clock.t
    const under = (c) => c && t > c.start && t < clipEnd(c)
    const target = under(clip) ? clip : mainTrack(current())?.clips.find(under)
    if (!target || !commit((tl) => splitClip(tl, target.id, t)))
      toast.err('Move the playhead inside a clip, then split.')
  }
  const remove = () => {
    if (!selected) return
    commit((tl) => removeClip(tl, selected))
    setSelected('')
  }
  const duplicate = () => {
    if (!selected) return
    const id = newId()
    if (commit((tl) => duplicateClip(tl, selected, id))) setSelected(id)
  }

  const keys = useRef(null)
  keys.current = (e) => {
    if (
      !timeline ||
      e.altKey ||
      e.target.closest?.('input:not([type=range]):not([type=checkbox]), textarea, select, [role=dialog]')
    )
      return
    const key = e.key.toLowerCase()
    const total = totalSeconds(timeline)
    const step = (d) => clock.set({ t: Math.max(0, Math.min(total, clock.t + d)) })
    let done = true
    if (e.ctrlKey || e.metaKey) {
      if (key === 'z' && !e.shiftKey) history.undo()
      else if (key === 'y' || key === 'z') history.redo()
      else if (key === 'd') duplicate()
      else done = false
    } else if (key === ' ' && !e.target.closest?.('button, a')) {
      if (total) clock.set({ playing: !clock.playing, t: clock.t >= total - 0.01 ? 0 : clock.t })
    } else if (key === 's') split()
    else if (key === 'delete' || key === 'backspace') remove()
    else if (key === 'arrowleft' && e.target.type !== 'range') step(e.shiftKey ? -1 : -1 / 30)
    else if (key === 'arrowright' && e.target.type !== 'range') step(e.shiftKey ? 1 : 1 / 30)
    else if (key === 'home') step(-total)
    else if (key === 'end') step(total)
    else done = false
    if (done) e.preventDefault()
  }
  useEffect(() => {
    const press = (e) => keys.current(e)
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  }, [])

  // ---------------------------------------------------------------- automatic tools
  const ask = (tool, tl, extra) =>
    api(`/api/nexora/projects/${project.id}/auto`, {
      method: 'POST',
      timeout: 10 * 60 * 1000,
      json: {
        tool,
        ...extra,
        clips: mainTrack(tl).clips.map(({ id, asset_id, source_start, source_end }) => ({
          id,
          asset_id,
          source_start,
          source_end,
        })),
      },
    })
  const runAuto = async (tool, extra) => {
    setBusy(tool)
    clock.set({ playing: false })
    const before = current()
    try {
      if (tool === 'voice') {
        const { asset, captions } = await api(`/api/nexora/projects/${project.id}/voice`, {
          method: 'POST',
          json: extra,
          timeout: 5 * 60 * 1000,
        })
        setAssets((cur) => [asset, ...cur])
        const id = newId()
        commit((tl) => setClipCaptions(addAsset(tl, asset, { at: clock.t, id }), { [id]: captions }))
        setSelected(id)
        toast.ok('Voice and captions added')
        return true
      }
      let next = before
      let message = ''
      if (tool === 'captions') {
        const r = await ask('captions', next)
        next = setClipCaptions(next, r.captions)
        message = 'Captions added'
      } else if (tool === 'highlight') {
        next = applyRanges(next, (await ask('highlight', next, extra)).ranges)
        message = `Your short is ${formatTime(totalSeconds(next)).slice(0, 5)} long`
      } else {
        const r = await ask('silence', next, extra)
        next = r.removed_seconds >= 0.1 ? applyRanges(next, r.ranges) : next
        message = r.removed_seconds >= 0.1 ? `${r.removed_seconds} seconds of silence removed` : 'No pauses to cut'
        if (tool === 'edit') {
          if (options?.captions) {
            next = setClipCaptions(next, (await ask('captions', next)).captions)
            message += ', captions added'
          }
          const last = mainTrack(next).clips.at(-1)
          next = { ...patchClip(next, last.id, { fade_out: last.fade_out || 0.5 }), duck: true }
        }
      }
      // the answer fits the edit it was made for; if that changed meanwhile, do not undo the newer work
      if (current() !== before) throw new Error('The timeline changed while this was running. Please run it again.')
      commit(next)
      setSelected('')
      toast.ok(message)
      return true
    } catch (e) {
      toast.err(e)
      return false
    } finally {
      setBusy('')
    }
  }

  // ---------------------------------------------------------------- export
  const exportVideo = async () => {
    setBusy('export')
    clock.set({ playing: false })
    try {
      if (!(await save())) return
      setOutput(await api(`/api/nexora/projects/${project.id}/export`, { method: 'POST', json: { quality } }))
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const making = output?.state === 'rendering' ? output.id : ''
  useEffect(() => {
    if (!making) return undefined
    const timer = setInterval(
      () =>
        api(`/api/social/videos/${making}`)
          .then((v) => setOutput((cur) => (cur?.id === v.id ? v : cur)))
          .catch(() => {}),
      1200,
    )
    return () => clearInterval(timer)
  }, [making])

  const tabs = [
    ['media', 'Media', Film],
    ['auto', 'Auto tools', Zap],
    ['captions', 'Captions', Captions],
  ]
  return (
    <div className="nexora">
      <PageHeader id="nexora" cards={false} />
      <header className="nx-topbar">
        <div className="nx-project-title">
          {project ? (
            <input
              aria-label="Project name"
              defaultValue={project.title}
              key={project.id}
              maxLength={120}
              onBlur={(e) => {
                const title = e.target.value.trim()
                if (title && title !== project.title) void patchProject({ title })
              }}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
          ) : (
            <span>Choose or create a project</span>
          )}
          {project && <small role="status">{saveState}</small>}
        </div>
        <div className="nx-top-actions">
          <select
            aria-label="Open project"
            value={project?.id || ''}
            disabled={!!busy}
            onChange={(e) => e.target.value && void openProject(e.target.value)}
          >
            <option value="">Projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
          <button className="nx-button" onClick={() => void createProject()} disabled={!!busy}>
            {busy === 'create' ? <LoaderCircle className="nx-spin" size={16} /> : <FolderPlus size={16} />} New project
          </button>
          {project && (
            <>
              <button
                className="nx-button nx-icon-button"
                aria-label="Delete project"
                onClick={() => void deleteProject()}
                disabled={!!busy || !!making}
              >
                <Trash2 size={16} />
              </button>
              <select
                aria-label="Shape"
                value={project.aspect_ratio}
                onChange={(e) => void patchProject({ aspect_ratio: e.target.value })}
              >
                {SHAPES.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
              <select aria-label="Quality" value={quality} onChange={(e) => setQuality(e.target.value)}>
                <option value="high">Full quality</option>
                <option value="draft">Quick draft</option>
              </select>
              <button
                className="nx-button nx-primary"
                onClick={() => void exportVideo()}
                disabled={!!busy || !!making || !story.length || options?.ffmpeg === false}
              >
                {busy === 'export' || making ? (
                  <LoaderCircle className="nx-spin" size={16} />
                ) : (
                  <Clapperboard size={16} />
                )}
                Export video
              </button>
            </>
          )}
        </div>
      </header>

      {error && (
        <div className="nx-error" role="alert">
          {error}
          <button onClick={() => setError('')} aria-label="Dismiss error">
            ×
          </button>
        </div>
      )}
      {options?.ffmpeg === false && (
        <div className="nx-error">FFmpeg is missing on the server, so videos cannot be imported or exported.</div>
      )}
      {output && <ExportBar output={output} go={go} onClose={() => setOutput(null)} onChange={setOutput} />}

      {!project || !timeline ? (
        <section className="nx-empty">
          <div className="nx-empty-icon">
            <Film size={34} />
          </div>
          <h1>Make your next idea a video.</h1>
          <p>Cut, layer and caption your footage, or let the automatic tools do it, then export and post it.</p>
          <div className="nx-project-grid">
            <button className="nx-button nx-primary" onClick={() => void createProject()} disabled={!!busy}>
              <Plus size={17} /> {projects.length ? 'New wide video' : 'Create your first project'}
            </button>
            <button className="nx-button" onClick={() => void createProject('9:16')} disabled={!!busy}>
              <Plus size={17} /> New vertical video (Shorts, Reels)
            </button>
          </div>
          {loading && (
            <span className="nx-loading">
              <LoaderCircle size={15} className="nx-spin" /> Loading projects…
            </span>
          )}
          {projects.length > 0 && (
            <div className="nx-project-grid">
              {projects.map((p) => (
                <button key={p.id} className="nx-project-card" onClick={() => void openProject(p.id)} disabled={!!busy}>
                  <span>
                    <Film size={17} />
                  </span>
                  <b>{p.title}</b>
                  <small>{p.aspect_ratio}</small>
                </button>
              ))}
            </div>
          )}
        </section>
      ) : (
        <>
          <div className="nx-workspace">
            <aside className="nx-media-panel">
              <div className="nx-tabs" role="tablist" aria-label="Editor tools">
                {tabs.map(([id, name, Icon]) => (
                  <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
                    <Icon size={13} /> {name}
                  </button>
                ))}
              </div>
              {tab === 'media' && (
                <>
                  <button
                    className="nx-upload"
                    style={{ marginTop: 0 }}
                    onClick={() => fileInput.current?.click()}
                    onDragOver={(e) => {
                      e.preventDefault()
                      setDragging(true)
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault()
                      setDragging(false)
                      void uploadFiles(Array.from(e.dataTransfer.files))
                    }}
                    disabled={!!busy}
                    data-dragging={dragging}
                  >
                    {busy.startsWith('upload:') ? <LoaderCircle className="nx-spin" size={19} /> : <Upload size={19} />}
                    <b>{busy.startsWith('upload:') ? `Importing ${busy.slice(7)}` : 'Import media'}</b>
                    <small>Videos, pictures, music: drop them here or browse</small>
                    {options && <small>Up to {options.max_upload_mb} MB each</small>}
                  </button>
                  <input
                    ref={fileInput}
                    className="nx-hidden"
                    type="file"
                    multiple
                    aria-label="Media files"
                    accept={ACCEPT}
                    onChange={(e) => void uploadFiles(Array.from(e.target.files))}
                  />
                  <div className="nx-assets">
                    {assets.map((asset) => (
                      <AssetRow
                        key={asset.id}
                        asset={asset}
                        active={preview?.id === asset.id}
                        onPreview={() => {
                          clock.set({ playing: false })
                          setPreview(asset)
                        }}
                        onAdd={() => place(asset)}
                        onTop={asset.kind !== 'audio' && story.length ? () => place(asset, 'top') : null}
                        onDelete={() => void deleteAsset(asset)}
                      />
                    ))}
                    {!assets.length && <p className="nx-muted nx-no-assets">Nothing imported yet.</p>}
                  </div>
                </>
              )}
              {tab === 'auto' && (
                <AutoPanel
                  options={options}
                  busy={busy}
                  hasStory={story.length > 0}
                  timeline={timeline}
                  onRun={runAuto}
                  onSetting={(s) => commit((tl) => ({ ...tl, ...s }))}
                />
              )}
              {tab === 'captions' && (
                <CaptionPanel
                  options={options}
                  busy={busy}
                  hasStory={story.length > 0}
                  timeline={timeline}
                  clock={clock}
                  onRun={runAuto}
                  onCaptions={(captions) => commit((tl) => ({ ...tl, captions }))}
                />
              )}
            </aside>
            <Monitor
              key={project.id}
              project={project}
              timeline={timeline}
              assets={assets}
              clock={clock}
              aspect={project.aspect_ratio}
              preview={preview}
              onClosePreview={() => setPreview(null)}
            />
            <Inspector
              timeline={timeline}
              clip={clip}
              asset={assetOf(clip)}
              onPatch={patch}
              onLive={(change) => setDraft(patchClip(current(), clip.id, change))}
              onTrim={(edge, delta) =>
                commit((tl) => trimClip(tl, clip.id, edge, delta / (clip.speed || 1), assetOf(clip)))
              }
              onLayer={() => commit((tl) => switchLayer(tl, clip.id))}
              onEverywhere={(change) =>
                commit((tl) => ({
                  ...tl,
                  tracks: tl.tracks.map((t) =>
                    t.kind === 'video' ? { ...t, clips: t.clips.map((c) => ({ ...c, ...change })) } : t,
                  ),
                }))
              }
            />
          </div>
          <TimelineView
            history={history}
            assets={assets}
            clock={clock}
            selected={selected}
            onSelect={(id) => {
              setSelected(id)
              setPreview(null)
            }}
            onSplit={split}
            onDuplicate={duplicate}
            onDelete={remove}
            onDropAsset={(id, track, at) => {
              const asset = assets.find((a) => a.id === id)
              if (asset) place(asset, track, at)
            }}
            onAddTrack={(kind) => commit((tl) => addTrack(tl, kind))}
            onRemoveTrack={(id) => commit((tl) => removeTrack(tl, id))}
          />
        </>
      )}
    </div>
  )
}

function AssetRow({ asset, active, onPreview, onAdd, onTop, onDelete }) {
  const Icon = ICON[asset.kind] || Film
  return (
    <div
      className={`nx-asset${active ? ' selected' : ''}`}
      draggable
      onDragStart={(e) => e.dataTransfer.setData('text/nexora-asset', asset.id)}
    >
      <button className="nx-asset-main" onClick={onPreview} aria-label={`Preview ${asset.name}`}>
        <span className="nx-asset-icon">{asset.thumb ? <img src={asset.thumb} alt="" /> : <Icon size={17} />}</span>
        <span className="nx-asset-copy">
          <b title={asset.name}>{asset.name}</b>
          <small>
            {asset.kind === 'image' ? 'Picture' : formatTime(asset.duration_seconds)}
            {asset.width ? ` · ${asset.width}×${asset.height}` : ''}
          </small>
        </span>
      </button>
      {onTop && (
        <button
          className="nx-add-clip"
          aria-label={`Lay ${asset.name} over the story`}
          title="Lay over the story"
          onClick={onTop}
        >
          <Clapperboard size={15} />
        </button>
      )}
      <button
        className="nx-add-clip"
        aria-label={`Add ${asset.name} to timeline`}
        title="Add to timeline"
        onClick={onAdd}
      >
        <Plus size={17} />
      </button>
      <button className="nx-add-clip" aria-label={`Delete ${asset.name}`} title="Delete file" onClick={onDelete}>
        <Trash2 size={14} />
      </button>
    </div>
  )
}

function ExportBar({ output, go, onClose, onChange }) {
  const url = output.video ? `${getApiBase()}${output.video}` : ''
  const stop = () =>
    api(`/api/social/videos/${output.id}/stop`, { method: 'POST' })
      .then(onChange)
      .catch((e) => toast.err(e))
  return (
    <div className="nx-export" role="status">
      {output.state === 'rendering' ? (
        <>
          <LoaderCircle className="nx-spin" size={17} />
          <span>{output.step || 'Starting'}. You can keep editing.</span>
          <progress max={100} value={output.percent} />
          <b>{output.percent}%</b>
          <button className="nx-button" onClick={stop}>
            Stop
          </button>
        </>
      ) : output.state === 'ready' ? (
        <>
          <span>
            <b>Your video is ready.</b> {formatTime(output.seconds).slice(0, 5)}, {output.width}×{output.height},{' '}
            {(output.bytes / 1048576).toFixed(1)} MB
          </span>
          <a className="nx-button" href={url} target="_blank" rel="noreferrer">
            <Play size={15} /> Watch
          </a>
          <a className="nx-button" href={`${url.split('?')[0]}?download=1`}>
            <Download size={15} /> Download
          </a>
          <button className="nx-button nx-primary" onClick={() => go?.('social-video', { video: output.id })}>
            <Send size={15} /> Post it
          </button>
        </>
      ) : (
        <span>
          <b>The export stopped.</b> {output.error || ''}
        </span>
      )}
      {output.state !== 'rendering' && (
        <button className="nx-button nx-icon-button" aria-label="Close" onClick={onClose}>
          <X size={15} />
        </button>
      )}
    </div>
  )
}

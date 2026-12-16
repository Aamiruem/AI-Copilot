import {
  Clapperboard,
  Film,
  FolderPlus,
  LoaderCircle,
  Music2,
  Plus,
  Scissors,
  Trash2,
  Upload,
  Video,
  WandSparkles,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { api, getApiBase } from '../../lib/api'
import { toast } from '../../lib/toast'
import './nexora.css'

const EMPTY_TIMELINE = {
  version: 1,
  fps: 30,
  tracks: [
    { id: 'video-1', kind: 'video', name: 'Video 1', clips: [] },
    { id: 'audio-1', kind: 'audio', name: 'Audio 1', clips: [] },
  ],
}

function formatTime(seconds = 0) {
  const value = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
  const minutes = Math.floor(value / 60)
  return `${String(minutes).padStart(2, '0')}:${(value % 60).toFixed(2).padStart(5, '0')}`
}

function newId() {
  return globalThis.crypto?.randomUUID?.() || `clip-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function placeSequentially(clips) {
  let start = 0
  return clips.map((clip) => {
    const placed = { ...clip, start }
    start += clip.source_end - clip.source_start
    return placed
  })
}

function clipDuration(clip) {
  return Math.max(0, clip.source_end - clip.source_start)
}

export function NexoraStudio() {
  const [projects, setProjects] = useState([])
  const [project, setProject] = useState(null)
  const [assets, setAssets] = useState([])
  const [timeline, setTimeline] = useState(null)
  const [activeAssetId, setActiveAssetId] = useState('')
  const [selectedClipId, setSelectedClipId] = useState('')
  const [streamUrl, setStreamUrl] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [saveState, setSaveState] = useState('Saved')
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const fileInput = useRef(null)
  const previewRef = useRef(null)
  const dirty = useRef(false)
  const revision = useRef(0)

  const selectedClip = useMemo(
    () => timeline?.tracks.flatMap((track) => track.clips).find((clip) => clip.id === selectedClipId) || null,
    [timeline, selectedClipId],
  )
  const selectedAsset = assets.find((asset) => asset.id === (selectedClip?.asset_id || activeAssetId)) || null
  const totalDuration = Math.max(
    0,
    ...(timeline?.tracks.flatMap((track) => track.clips.map((clip) => clip.start + clipDuration(clip))) || []),
  )

  const loadProjects = async () => {
    setLoading(true)
    setError('')
    try {
      const result = await api('/api/nexora/projects')
      setProjects(result.projects)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadProjects()
  }, [])

  const openProject = async (id) => {
    setBusy('project')
    setError('')
    try {
      const result = await api(`/api/nexora/projects/${id}`)
      dirty.current = false
      revision.current += 1
      setProject(result)
      setAssets(result.assets || [])
      setTimeline(result.timeline || EMPTY_TIMELINE)
      setSelectedClipId('')
      setActiveAssetId('')
      setStreamUrl('')
      setSaveState('Saved')
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy('')
    }
  }

  const createProject = async () => {
    setBusy('create')
    try {
      const result = await api('/api/nexora/projects', {
        method: 'POST',
        json: { title: 'Untitled project', aspect_ratio: '16:9' },
      })
      setProjects((current) => [result, ...current])
      await openProject(result.id)
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }

  const updateTimeline = (change) => {
    dirty.current = true
    revision.current += 1
    setSaveState('Unsaved changes')
    setTimeline((current) => (current ? change(current) : current))
  }

  useEffect(() => {
    if (!project?.id || !timeline || !dirty.current) return undefined
    const version = revision.current
    const timer = setTimeout(async () => {
      setSaveState('Saving…')
      try {
        await api(`/api/nexora/projects/${project.id}/timeline`, { method: 'PUT', json: timeline })
        if (revision.current === version) {
          dirty.current = false
          setSaveState('All changes saved')
        }
      } catch (e) {
        setSaveState('Save failed')
        setError(`Timeline could not be saved: ${e.message}`)
      }
    }, 650)
    return () => clearTimeout(timer)
  }, [project?.id, timeline])

  useEffect(() => {
    if (!project?.id || !activeAssetId) {
      setStreamUrl('')
      return undefined
    }
    let active = true
    api(`/api/nexora/projects/${project.id}/assets/${activeAssetId}/stream-url`)
      .then(({ url }) => {
        if (active) setStreamUrl(`${getApiBase()}${url}`)
      })
      .catch((e) => {
        if (active) setError(`Preview could not be loaded: ${e.message}`)
      })
    return () => {
      active = false
    }
  }, [project?.id, activeAssetId])

  useEffect(() => {
    const video = previewRef.current
    if (!video || !selectedClip || !video.readyState) return
    video.currentTime = selectedClip.source_start
  }, [selectedClip?.id, selectedClip?.source_start, streamUrl])

  const selectAsset = (assetId) => {
    setSelectedClipId('')
    setActiveAssetId(assetId)
    setError('')
  }

  const uploadFiles = async (fileList) => {
    if (!project || !fileList.length) return
    setError('')
    for (const file of fileList) {
      setBusy(`upload:${file.name}`)
      const form = new FormData()
      form.append('file', file)
      try {
        const asset = await api(`/api/nexora/projects/${project.id}/assets`, {
          method: 'POST',
          form,
          timeout: 30 * 60 * 1000,
        })
        setAssets((current) => [asset, ...current])
        setActiveAssetId(asset.id)
        setSelectedClipId('')
      } catch (e) {
        setError(`${file.name}: ${e.message}`)
        break
      }
    }
    setBusy('')
    if (fileInput.current) fileInput.current.value = ''
  }

  const addAssetToTimeline = (asset) => {
    const trackKind = asset.kind
    const clip = {
      id: newId(),
      asset_id: asset.id,
      start: 0,
      source_start: 0,
      source_end: asset.duration_seconds,
    }
    updateTimeline((current) => {
      let trackIndex = current.tracks.findIndex((track) => track.kind === trackKind)
      let tracks = current.tracks
      if (trackIndex < 0) {
        const trackId = `${trackKind}-${tracks.length + 1}`
        tracks = [...tracks, { id: trackId, kind: trackKind, name: `${trackKind} ${tracks.length + 1}`, clips: [] }]
        trackIndex = tracks.length - 1
      }
      const track = tracks[trackIndex]
      const clips = placeSequentially([...track.clips, clip])
      return { ...current, tracks: tracks.map((item, index) => (index === trackIndex ? { ...item, clips } : item)) }
    })
    setActiveAssetId(asset.id)
    setSelectedClipId(clip.id)
  }

  const selectClip = (clip) => {
    setSelectedClipId(clip.id)
    setActiveAssetId(clip.asset_id)
    setError('')
  }

  const editClip = (clipId, field, value) => {
    if (!Number.isFinite(value)) return
    updateTimeline((current) => ({
      ...current,
      tracks: current.tracks.map((track) => {
        const index = track.clips.findIndex((clip) => clip.id === clipId)
        if (index < 0) return track
        const clips = track.clips.map((clip) => ({ ...clip }))
        const clip = clips[index]
        const asset = assets.find((item) => item.id === clip.asset_id)
        const duration = asset?.duration_seconds || clip.source_end
        if (field === 'source_start') {
          clip.source_start = Math.max(0, Math.min(value, clip.source_end - 0.05))
        } else {
          clip.source_end = Math.max(clip.source_start + 0.05, Math.min(value, duration))
        }
        return { ...track, clips: placeSequentially(clips) }
      }),
    }))
  }

  const splitClip = () => {
    if (!selectedClip || clipDuration(selectedClip) < 0.2) return
    const midpoint = selectedClip.source_start + clipDuration(selectedClip) / 2
    updateTimeline((current) => ({
      ...current,
      tracks: current.tracks.map((track) => {
        const index = track.clips.findIndex((clip) => clip.id === selectedClip.id)
        if (index < 0) return track
        const first = { ...track.clips[index], source_end: midpoint }
        const second = { ...track.clips[index], id: newId(), source_start: midpoint }
        const clips = [...track.clips]
        clips.splice(index, 1, first, second)
        return { ...track, clips: placeSequentially(clips) }
      }),
    }))
  }

  const moveClip = (offset) => {
    if (!selectedClip) return
    updateTimeline((current) => ({
      ...current,
      tracks: current.tracks.map((track) => {
        const index = track.clips.findIndex((clip) => clip.id === selectedClip.id)
        const nextIndex = index + offset
        if (index < 0 || nextIndex < 0 || nextIndex >= track.clips.length) return track
        const clips = [...track.clips]
        ;[clips[index], clips[nextIndex]] = [clips[nextIndex], clips[index]]
        return { ...track, clips: placeSequentially(clips) }
      }),
    }))
  }

  const removeSelectedClip = () => {
    if (!selectedClip) return
    updateTimeline((current) => ({
      ...current,
      tracks: current.tracks.map((track) => ({
        ...track,
        clips: placeSequentially(track.clips.filter((clip) => clip.id !== selectedClip.id)),
      })),
    }))
    setSelectedClipId('')
  }

  const renameProject = async (title) => {
    if (!project || !title.trim() || title.trim() === project.title) return
    try {
      const updated = await api(`/api/nexora/projects/${project.id}`, {
        method: 'PATCH',
        json: { title: title.trim() },
      })
      setProject((current) => ({ ...current, ...updated }))
      setProjects((current) => current.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)))
    } catch (e) {
      toast.err(e)
    }
  }

  const deleteCurrentProject = async () => {
    if (!project || !window.confirm(`Delete “${project.title}” and its uploaded media?`)) return
    setBusy('delete')
    try {
      await api(`/api/nexora/projects/${project.id}`, { method: 'DELETE' })
      setProjects((current) => current.filter((item) => item.id !== project.id))
      setProject(null)
      setAssets([])
      setTimeline(null)
      setStreamUrl('')
      dirty.current = false
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }

  const onDrop = (event) => {
    event.preventDefault()
    setDragging(false)
    void uploadFiles(Array.from(event.dataTransfer.files))
  }

  return (
    <div className="nexora">
      <PageHeader id="nexora" cards={false} />
      <header className="nx-topbar">
        <div className="nx-brand">
          <span className="nx-brand-mark">
            <Clapperboard size={19} aria-hidden="true" />
          </span>
          <div>
            <b>NEXORA</b>
            <small>CREATIVE STUDIO</small>
          </div>
        </div>
        <div className="nx-project-title">
          {project ? (
            <input
              aria-label="Project name"
              defaultValue={project.title}
              key={project.id}
              onBlur={(event) => void renameProject(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
            />
          ) : (
            <span>Choose or create a project</span>
          )}
          {project && (
            <small>
              {project.aspect_ratio} · {saveState}
            </small>
          )}
        </div>
        <div className="nx-top-actions">
          <select
            aria-label="Open project"
            value={project?.id || ''}
            disabled={busy === 'project'}
            onChange={(event) => event.target.value && void openProject(event.target.value)}
          >
            <option value="">Projects</option>
            {projects.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
          <button className="nx-button nx-primary" onClick={() => void createProject()} disabled={Boolean(busy)}>
            {busy === 'create' ? <LoaderCircle className="nx-spin" size={16} /> : <FolderPlus size={16} />}
            New project
          </button>
          {project && (
            <button
              className="nx-button nx-icon-button"
              aria-label="Delete project"
              onClick={() => void deleteCurrentProject()}
              disabled={Boolean(busy)}
            >
              <Trash2 size={16} />
            </button>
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

      {!project ? (
        <section className="nx-empty">
          <div className="nx-empty-icon">
            <Film size={34} />
          </div>
          <p className="nx-kicker">YOUR CREATIVE WORKSPACE</p>
          <h1>Make your next idea a video.</h1>
          <p>Create a project to upload footage, arrange clips, trim and split edits, and preview source media.</p>
          <button className="nx-button nx-primary" onClick={() => void createProject()} disabled={Boolean(busy)}>
            <Plus size={17} /> Create your first project
          </button>
          {loading && (
            <span className="nx-loading">
              <LoaderCircle size={15} className="nx-spin" /> Loading projects…
            </span>
          )}
          {!loading && projects.length > 0 && (
            <div className="nx-project-grid">
              {projects.map((item) => (
                <button key={item.id} className="nx-project-card" onClick={() => void openProject(item.id)}>
                  <span>
                    <Film size={17} />
                  </span>
                  <b>{item.title}</b>
                  <small>Open project</small>
                </button>
              ))}
            </div>
          )}
        </section>
      ) : (
        <>
          <div className="nx-workspace">
            <aside className="nx-media-panel">
              <div className="nx-panel-heading">
                <div>
                  <span className="nx-kicker">PROJECT MEDIA</span>
                  <h2>Media bin</h2>
                </div>
                <span className="nx-count">{assets.length}</span>
              </div>
              <button
                className="nx-upload"
                onClick={() => fileInput.current?.click()}
                onDragOver={(event) => {
                  event.preventDefault()
                  setDragging(true)
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={onDrop}
                disabled={Boolean(busy)}
                data-dragging={dragging}
              >
                {busy.startsWith('upload:') ? <LoaderCircle className="nx-spin" size={19} /> : <Upload size={19} />}
                <b>{busy.startsWith('upload:') ? 'Importing media…' : 'Import media'}</b>
                <small>Drop files here or browse</small>
                <small>MP4, MOV, AVI, MKV, WebM, MP3, WAV</small>
              </button>
              <input
                ref={fileInput}
                className="nx-hidden"
                type="file"
                accept="video/mp4,video/quicktime,video/x-msvideo,video/x-matroska,video/webm,audio/*,.m4v"
                multiple
                onChange={(event) => void uploadFiles(Array.from(event.target.files || []))}
              />
              <div className="nx-assets" aria-label="Media assets">
                {assets.map((asset) => (
                  <article key={asset.id} className={`nx-asset ${activeAssetId === asset.id ? 'selected' : ''}`}>
                    <button className="nx-asset-main" onClick={() => selectAsset(asset.id)}>
                      <span className="nx-asset-icon">
                        {asset.kind === 'audio' ? <Music2 size={17} /> : <Video size={17} />}
                      </span>
                      <span className="nx-asset-copy">
                        <b title={asset.name}>{asset.name}</b>
                        <small>
                          {formatTime(asset.duration_seconds)} · {asset.kind}
                        </small>
                      </span>
                    </button>
                    <button
                      className="nx-add-clip"
                      title="Add media to timeline"
                      aria-label={`Add ${asset.name} to timeline`}
                      onClick={() => addAssetToTimeline(asset)}
                    >
                      <Plus size={16} />
                    </button>
                  </article>
                ))}
                {!assets.length && (
                  <p className="nx-muted nx-no-assets">
                    Imported files will appear here. Add a clip to place it on the timeline.
                  </p>
                )}
              </div>
            </aside>

            <main className="nx-preview-panel">
              <div className="nx-panel-heading">
                <div>
                  <span className="nx-kicker">SOURCE MONITOR</span>
                  <h2>{selectedClip ? 'Clip preview' : 'Media preview'}</h2>
                </div>
                {selectedAsset && (
                  <span className="nx-metadata">
                    {selectedAsset.width && selectedAsset.height
                      ? `${selectedAsset.width} × ${selectedAsset.height}`
                      : selectedAsset.kind}
                  </span>
                )}
              </div>
              <div className="nx-preview-stage">
                {streamUrl && selectedAsset?.kind === 'video' && (
                  <video
                    key={selectedAsset.id}
                    ref={previewRef}
                    src={streamUrl}
                    controls
                    playsInline
                    onLoadedMetadata={(event) => {
                      if (selectedClip) event.currentTarget.currentTime = selectedClip.source_start
                    }}
                    onTimeUpdate={(event) => {
                      if (selectedClip && event.currentTarget.currentTime >= selectedClip.source_end) {
                        event.currentTarget.pause()
                        event.currentTarget.currentTime = selectedClip.source_end
                      }
                    }}
                  />
                )}
                {streamUrl && selectedAsset?.kind === 'audio' && <audio src={streamUrl} controls />}
                {!streamUrl && (
                  <div className="nx-preview-placeholder">
                    <span>
                      <Film size={30} />
                    </span>
                    <b>Preview monitor</b>
                    <small>Select an imported asset or a timeline clip.</small>
                  </div>
                )}
              </div>
              <div className="nx-preview-caption">
                <span>{selectedAsset?.name || 'No media selected'}</span>
                {selectedClip && (
                  <span>
                    In {formatTime(selectedClip.source_start)} <i /> Out {formatTime(selectedClip.source_end)}
                  </span>
                )}
              </div>
            </main>

            <aside className="nx-inspector">
              <div className="nx-panel-heading">
                <div>
                  <span className="nx-kicker">EDIT CONTROLS</span>
                  <h2>Inspector</h2>
                </div>
                <WandSparkles size={17} />
              </div>
              {selectedClip && selectedAsset ? (
                <div className="nx-inspector-content">
                  <div className="nx-inspector-title">
                    <span className="nx-asset-icon">
                      {selectedAsset.kind === 'audio' ? <Music2 size={17} /> : <Video size={17} />}
                    </span>
                    <div>
                      <b>{selectedAsset.name}</b>
                      <small>{formatTime(clipDuration(selectedClip))} clip length</small>
                    </div>
                  </div>
                  <label className="nx-field">
                    <span>Source in</span>
                    <input
                      type="number"
                      min="0"
                      max={selectedAsset.duration_seconds}
                      step="0.05"
                      value={selectedClip.source_start.toFixed(2)}
                      onChange={(event) => editClip(selectedClip.id, 'source_start', Number(event.target.value))}
                    />
                  </label>
                  <label className="nx-field">
                    <span>Source out</span>
                    <input
                      type="number"
                      min="0"
                      max={selectedAsset.duration_seconds}
                      step="0.05"
                      value={selectedClip.source_end.toFixed(2)}
                      onChange={(event) => editClip(selectedClip.id, 'source_end', Number(event.target.value))}
                    />
                  </label>
                  <div className="nx-clip-actions">
                    <button className="nx-button" onClick={splitClip} disabled={clipDuration(selectedClip) < 0.2}>
                      <Scissors size={15} /> Split at midpoint
                    </button>
                    <button className="nx-button" onClick={() => moveClip(-1)} aria-label="Move clip earlier">
                      Move earlier
                    </button>
                    <button className="nx-button" onClick={() => moveClip(1)} aria-label="Move clip later">
                      Move later
                    </button>
                    <button className="nx-button nx-danger" onClick={removeSelectedClip}>
                      <Trash2 size={15} /> Remove clip
                    </button>
                  </div>
                  <p className="nx-muted">Trims, splits, and clip order are autosaved to this project.</p>
                </div>
              ) : (
                <div className="nx-inspector-empty">
                  <WandSparkles size={22} />
                  <b>Select a timeline clip</b>
                  <p>
                    Clip timing and editing controls appear here. AI edit suggestions and generated media will connect
                    in later modules.
                  </p>
                </div>
              )}
            </aside>
          </div>

          <section className="nx-timeline-panel" aria-label="Timeline editor">
            <div className="nx-timeline-heading">
              <div>
                <span className="nx-kicker">EDIT SEQUENCE</span>
                <h2>
                  Timeline <small>{timeline?.fps || 30} FPS</small>
                </h2>
              </div>
              <div className="nx-timeline-stats">
                <span>{timeline?.tracks.reduce((sum, track) => sum + track.clips.length, 0) || 0} clips</span>
                <i />
                {formatTime(totalDuration)}
              </div>
            </div>
            <div className="nx-tracks">
              {timeline?.tracks.map((track) => (
                <div className="nx-track-row" key={track.id}>
                  <div className="nx-track-label">
                    <span>{track.kind === 'audio' ? <Music2 size={15} /> : <Video size={15} />}</span>
                    <b>{track.name}</b>
                  </div>
                  <div className="nx-track-lane">
                    {track.clips.map((clip, index) => {
                      const asset = assets.find((item) => item.id === clip.asset_id)
                      const width = Math.max(112, Math.min(360, clipDuration(clip) * 32))
                      return (
                        <button
                          key={clip.id}
                          className={`nx-clip ${clip.id === selectedClipId ? 'selected' : ''} ${track.kind}`}
                          style={{ width }}
                          onClick={() => selectClip(clip)}
                          title={`${asset?.name || 'Media'} · ${formatTime(clipDuration(clip))}`}
                        >
                          <span>
                            {track.kind === 'audio' ? <Music2 size={14} /> : <Video size={14} />}
                            <b>{asset?.name || 'Missing media'}</b>
                          </span>
                          <small>
                            Clip {index + 1} · {formatTime(clipDuration(clip))}
                          </small>
                        </button>
                      )
                    })}
                    {!track.clips.length && (
                      <span className="nx-track-empty">
                        {track.kind === 'audio' ? 'Add audio to this track' : 'Add video to this track'}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <div className="nx-timeline-footer">
              <span>
                <i className="nx-dot" /> Project timeline autosaves
              </span>
              <button
                className="nx-button nx-add-track"
                onClick={() =>
                  updateTimeline((current) => {
                    if (current.tracks.length >= 16) return current
                    const kind =
                      current.tracks.filter((track) => track.kind === 'video').length >
                      current.tracks.filter((track) => track.kind === 'audio').length
                        ? 'audio'
                        : 'video'
                    return {
                      ...current,
                      tracks: [
                        ...current.tracks,
                        {
                          id: newId(),
                          kind,
                          name: `${kind === 'video' ? 'Video' : 'Audio'} ${current.tracks.filter((track) => track.kind === kind).length + 1}`,
                          clips: [],
                        },
                      ],
                    }
                  })
                }
                disabled={timeline?.tracks.length >= 16}
              >
                <Plus size={15} /> Add track
              </button>
            </div>
          </section>
        </>
      )}
    </div>
  )
}

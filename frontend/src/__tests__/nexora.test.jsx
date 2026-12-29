import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../components/PageHeader', () => ({ PageHeader: () => null }))
vi.mock('../lib/api', () => ({
  api: vi.fn(),
  getApiBase: () => 'http://api.test',
}))
vi.mock('../lib/toast', () => ({ toast: { ok: vi.fn(), err: vi.fn() } }))

import { api } from '../lib/api'
import { NexoraStudio } from '../views/nexora/NexoraStudio'
import {
  addAsset,
  applyRanges,
  clipEnd,
  duplicateClip,
  mainTrack,
  moveClip,
  openTimeline,
  patchClip,
  removeClip,
  setClipCaptions,
  splitClip,
  switchLayer,
  totalSeconds,
  trimClip,
} from '../views/nexora/timeline'

const project = {
  id: 'project-1',
  title: 'Demo edit',
  aspect_ratio: '16:9',
  created_at: '2025-01-01T00:00:00Z',
  updated_at: '2025-01-01T00:00:00Z',
  timeline: {
    version: 1,
    fps: 30,
    tracks: [
      { id: 'video-1', kind: 'video', name: 'Video 1', clips: [] },
      { id: 'audio-1', kind: 'audio', name: 'Audio 1', clips: [] },
    ],
  },
  assets: [
    {
      id: 'asset-1',
      project_id: 'project-1',
      name: 'shot.mp4',
      kind: 'video',
      mime_type: 'video/mp4',
      duration_seconds: 12.5,
      width: 1280,
      height: 720,
      size_bytes: 100,
    },
  ],
}

afterEach(() => {
  vi.mocked(api).mockReset()
})

const picture = { id: 'pic', kind: 'image', duration_seconds: 86400 }
const music = { id: 'song', kind: 'audio', duration_seconds: 60 }
const [shot] = project.assets

describe('NEXORA timeline', () => {
  const two = () => {
    let tl = openTimeline(project.timeline)
    tl = addAsset(tl, shot, { id: 'a' })
    return addAsset(tl, picture, { id: 'b' })
  }
  const story = (tl) => mainTrack(tl).clips

  it('keeps the story end to end while clips are split, sped up, moved and removed', () => {
    let tl = two()
    expect(totalSeconds(tl)).toBe(16.5)
    tl = splitClip(tl, 'a', 5, 'a2')
    expect(story(tl).map((c) => [c.id, c.start])).toEqual([
      ['a', 0],
      ['a2', 5],
      ['b', 12.5],
    ])
    tl = patchClip(tl, 'a', { speed: 2 })
    expect(story(tl)[1].start).toBe(2.5)
    tl = moveClip(tl, 'b', 0)
    expect(story(tl).map((c) => c.id)).toEqual(['b', 'a', 'a2'])
    tl = removeClip(tl, 'a')
    expect(story(tl)[1].start).toBe(4)
    expect(splitClip(tl, 'b', 0.01)).toBe(tl) // too close to the edge
  })

  it('trims inside the source, and lets a picture last as long as wanted', () => {
    let tl = trimClip(two(), 'a', 'start', -3, shot)
    expect(story(tl)[0].source_start).toBe(0)
    tl = trimClip(tl, 'a', 'end', 99, shot)
    expect(story(tl)[0].source_end).toBe(12.5)
    tl = trimClip(tl, 'b', 'start', -2, picture)
    expect(story(tl)[1]).toMatchObject({ source_start: 0, source_end: 6, start: 12.5 })
  })

  it('places other tracks where there is room and moves clips between layers', () => {
    let tl = addAsset(two(), music, { at: 3, id: 'm' })
    tl = addAsset(tl, music, { at: 4, id: 'n' })
    const audio = tl.tracks.find((t) => t.kind === 'audio').clips
    expect(audio.map((c) => c.start)).toEqual([3, 63])
    tl = switchLayer(tl, 'b')
    const top = tl.tracks.find((t) => t.name === 'Video 2')
    expect(top.clips[0]).toMatchObject({ id: 'b', start: 12.5, box: 'corner' })
    expect(story(switchLayer(tl, 'b')).map((c) => c.id)).toEqual(['a', 'b'])
    expect(clipEnd(duplicateClip(tl, 'b', 'b2').tracks.find((t) => t.name === 'Video 2').clips[1])).toBe(20.5)
  })

  it('captions follow the clip they belong to, through automatic cuts and speed', () => {
    let tl = setClipCaptions(two(), {
      a: [
        { start: 1, end: 2, text: 'one' },
        { start: 6, end: 8, text: 'cut away' },
        { start: 9, end: 11, text: 'two' },
      ],
    })
    tl = { ...tl, captions: [...tl.captions, { start: 0, end: 1, text: 'typed', clip: '' }] }
    tl = applyRanges(tl, [
      { clip_id: 'a', source_start: 1, source_end: 3 },
      { clip_id: 'a', source_start: 8.5, source_end: 12 },
      { clip_id: 'b', source_start: 0, source_end: 4 },
    ])
    expect(story(tl)).toHaveLength(3)
    expect(tl.captions.map((c) => [c.text, c.start, c.end])).toEqual([
      ['one', 0, 1],
      ['two', 2.5, 4.5],
      ['typed', 0, 1],
    ])
    const second = story(tl)[1].id
    tl = patchClip(tl, second, { speed: 2 })
    expect(tl.captions[1]).toMatchObject({ start: 2.25, end: 3.25, clip: second })
  })
})

describe('NEXORA editor', { timeout: 20_000 }, () => {
  const server = (extra = () => undefined) =>
    vi.mocked(api).mockImplementation(async (path, options = {}) => {
      const answer = extra(path, options)
      if (answer !== undefined) return answer
      if (path === '/api/nexora/options') return { ffmpeg: true, captions: false, max_upload_mb: 1024 }
      if (path === '/api/nexora/projects') return { projects: [project] }
      if (path === `/api/nexora/projects/${project.id}`) return project
      if (path.endsWith('/stream-url')) return { url: '/signed-preview' }
      if (path.endsWith('/timeline')) return project
      throw new Error(`Unexpected request: ${path}`)
    })
  const saves = () => vi.mocked(api).mock.calls.filter(([, o]) => o?.method === 'PUT')
  const open = async () => {
    fireEvent.change(await screen.findByRole('combobox', { name: 'Open project' }), { target: { value: project.id } })
    fireEvent.click(await screen.findByRole('button', { name: 'Add shot.mp4 to timeline' }))
    expect(await screen.findByText('Clip 1 · 00:12.50')).toBeTruthy()
  }

  it('splits at the playhead, undoes, redoes and autosaves', async () => {
    server()
    render(<NexoraStudio />)
    await open()
    fireEvent.change(screen.getByRole('slider', { name: 'Position' }), { target: { value: 6 } })
    fireEvent.click(screen.getByRole('button', { name: /Split/ }))
    expect(await screen.findByText('Clip 2 · 00:06.50')).toBeTruthy()
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true })
    expect(screen.queryByText('Clip 2 · 00:06.50')).toBeNull()
    fireEvent.keyDown(document.body, { key: 'y', ctrlKey: true })
    await waitFor(() => expect(saves().at(-1)?.[1].json.tracks[0].clips).toHaveLength(2), { timeout: 3000 })
  })

  it('saves clip settings: text typed on a clip and a slider, each as one undo step', async () => {
    server()
    render(<NexoraStudio />)
    await open()
    const text = screen.getByLabelText('Text on the clip')
    fireEvent.change(text, { target: { value: 'Hello' } })
    fireEvent.change(text, { target: { value: 'Hello world' } })
    fireEvent.blur(text)
    const fade = screen.getByRole('slider', { name: 'Fade in' })
    fireEvent.change(fade, { target: { value: 0.5 } })
    fireEvent.change(fade, { target: { value: 1 } })
    fireEvent.pointerUp(fade)
    await waitFor(
      () => expect(saves().at(-1)?.[1].json.tracks[0].clips[0]).toMatchObject({ text: 'Hello world', fade_in: 1 }),
      { timeout: 3000 },
    )
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true })
    expect(screen.getByLabelText('Text on the clip').value).toBe('Hello world')
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true })
    expect(screen.getByLabelText('Text on the clip').value).toBe('')
  })

  it('applies an automatic cut as one step, then exports the saved edit and offers to post it', async () => {
    const go = vi.fn()
    server((path) => {
      if (path.endsWith('/auto'))
        return { ranges: [{ clip_id: sent().id, source_start: 2, source_end: 6 }], captions: {}, removed_seconds: 8.5 }
      if (path.endsWith('/export'))
        return { id: 'v1', state: 'ready', video: '/f/v1.mp4?v=1', seconds: 4, width: 960, height: 540, bytes: 1e6 }
    })
    const sent = () => vi.mocked(api).mock.calls.find(([p]) => p.endsWith('/auto'))[1].json.clips[0]
    render(<NexoraStudio go={go} />)
    await open()
    fireEvent.click(screen.getByRole('tab', { name: 'Auto tools' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cut pauses' }))
    expect(await screen.findByText('Clip 1 · 00:04.00')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Export video' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Post it' }))
    expect(go).toHaveBeenCalledWith('social-video', { video: 'v1' })
    const calls = vi.mocked(api).mock.calls.map(([p]) => p)
    expect(calls.lastIndexOf(`/api/nexora/projects/${project.id}/timeline`)).toBeLessThan(
      calls.findIndex((p) => p.endsWith('/export')),
    )
    expect(saves().at(-1)[1].json.tracks[0].clips[0]).toMatchObject({ source_start: 2, source_end: 6 })
  })

  it('creates a project when the account has none', async () => {
    server((path, options) => {
      if (path === '/api/nexora/projects') return options.method === 'POST' ? project : { projects: [] }
    })
    render(<NexoraStudio />)
    fireEvent.click(await screen.findByRole('button', { name: 'Create your first project' }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/api/nexora/projects', expect.objectContaining({ method: 'POST' })),
    )
  })
})

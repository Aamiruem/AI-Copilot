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

describe('NEXORA editor foundation', () => {
  it('opens a project, adds a source clip, splits it, and autosaves the timeline', async () => {
    vi.mocked(api).mockImplementation(async (path) => {
      if (path === '/api/nexora/projects') return { projects: [project] }
      if (path === `/api/nexora/projects/${project.id}`) return project
      if (path.endsWith('/stream-url')) return { url: '/signed-preview' }
      if (path.endsWith('/timeline')) return project
      throw new Error(`Unexpected request: ${path}`)
    })

    render(<NexoraStudio />)
    fireEvent.change(await screen.findByRole('combobox', { name: 'Open project' }), {
      target: { value: project.id },
    })
    expect(await screen.findByText('shot.mp4')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Add shot.mp4 to timeline' }))
    expect(await screen.findByText('Clip 1 · 00:12.50')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Split at midpoint' }))
    expect(await screen.findByText('Clip 2 · 00:06.25')).toBeTruthy()

    await waitFor(() => {
      const save = vi
        .mocked(api)
        .mock.calls.find(([path, options]) => path.endsWith('/timeline') && options?.method === 'PUT')
      expect(save).toBeTruthy()
      expect(save[1].json.tracks[0].clips).toHaveLength(2)
    })
  })

  it('creates a project when the account has none', async () => {
    vi.mocked(api).mockImplementation(async (path, options = {}) => {
      if (path === '/api/nexora/projects' && options.method === 'POST') return project
      if (path === '/api/nexora/projects') return { projects: [] }
      if (path === `/api/nexora/projects/${project.id}`) return project
      throw new Error(`Unexpected request: ${path}`)
    })

    render(<NexoraStudio />)
    fireEvent.click(await screen.findByRole('button', { name: 'Create your first project' }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/api/nexora/projects', expect.objectContaining({ method: 'POST' })),
    )
  })
})

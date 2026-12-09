import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const speak = vi.fn()
const stop = vi.fn()
vi.mock('../lib/jarvisVoice', () => ({ useJarvisVoice: () => ({ speak, stop, speaking: false }) }))
vi.mock('../lib/api', () => ({ api: vi.fn(), apiBlob: vi.fn(), getBlob: vi.fn(), getApiBase: () => '' }))
vi.mock('../lib/toast', () => ({ toast: { ok: vi.fn(), err: vi.fn() } }))

import { api } from '../lib/api'
import { toast } from '../lib/toast'
import { announcement, LiveTasks } from '../views/creator/LiveTasks'

afterEach(() => {
  vi.mocked(api).mockReset()
  speak.mockReset()
  localStorage.clear()
})

const step = (id, label, state, percent) => ({ id, label, state, percent })
const pkg = (stage, percent, steps, extra = {}) => ({
  id: 'p1',
  topic: 'ai agents',
  title: '',
  stage,
  full: true,
  quality_score: 92,
  progress: { percent, steps, current: 'Script', publishing: 'Pending approval', task_id: 'ABCDEF12' },
  ...extra,
})
const RUN = pkg('generating', 20, [
  step('researching', 'Research', 'done', 100),
  step('planning', 'Planning', 'done', 100),
  step('generating', 'Script', 'active', 0),
  step('producing', 'Voice, thumbnail and video', 'pending', 0),
])

describe('Live tasks', () => {
  it('shows real per-step progress and speaks only real stage changes', async () => {
    vi.mocked(api).mockResolvedValue({ voice: { persona: 'news' } })
    const { rerender } = render(<LiveTasks packages={[RUN]} onTab={vi.fn()} reload={vi.fn()} />)
    expect(screen.getByText('#ABCDEF12')).toBeTruthy()
    expect(screen.getByRole('progressbar', { name: 'ai agents: 20%' })).toBeTruthy()
    expect(screen.getByText('working')).toBeTruthy()
    expect(speak).not.toHaveBeenCalled() // first sight is not a change

    rerender(
      <LiveTasks
        packages={[{ ...RUN, stage: 'editing', progress: { ...RUN.progress, percent: 45 } }]}
        onTab={vi.fn()}
        reload={vi.fn()}
      />,
    )
    expect(speak).toHaveBeenCalledWith(
      'The script is written. Checking platform limits, chapters and SEO. 45 percent done.',
    )

    fireEvent.click(screen.getByRole('button', { name: /Voice reports on/ }))
    rerender(<LiveTasks packages={[{ ...RUN, stage: 'validating' }]} onTab={vi.fn()} reload={vi.fn()} />)
    expect(speak).toHaveBeenCalledTimes(1) // muted: shown, not spoken
    expect(screen.getByText(/Running quality verification/)).toBeTruthy()
    expect(localStorage.getItem('creator.narrate')).toBe('off')
  })

  it('emergency stop calls the server and reports what it did', async () => {
    vi.mocked(api).mockImplementation(async (path) =>
      path === '/api/creator/emergency-stop'
        ? { summary: 'Publishing is stopped and 1 package will pause after the current step.' }
        : {},
    )
    const reload = vi.fn()
    render(<LiveTasks packages={[RUN]} onTab={vi.fn()} reload={reload} />)
    fireEvent.click(screen.getByRole('button', { name: /Stop all automations/ }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(toast.ok).toHaveBeenCalledWith('Publishing is stopped and 1 package will pause after the current step.')
  })

  it('announces outcomes honestly', () => {
    expect(announcement(pkg('waiting_for_approval', 100, []))).toBe(
      'ai agents is ready for your approval, quality score 92.',
    )
    expect(announcement(pkg('failed', 40, [], { error: 'The language model failed' }))).toBe(
      'ai agents stopped at Script: The language model failed.',
    )
    expect(announcement(pkg('waiting_for_approval', 100, []).stage === 'x')).toBeUndefined
  })
})

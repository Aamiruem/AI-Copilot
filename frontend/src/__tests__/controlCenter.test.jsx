import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({ api: vi.fn() }))

import { api } from '../lib/api'
import { ControlCenter } from '../views/control/ControlCenter'
import { groupJobs, took } from '../views/control/Execution'

afterEach(() => vi.mocked(api).mockReset())

const T = (min) => new Date(Date.now() - min * 60000).toISOString()
const job = (id, title, status, extra = {}) => ({
  id,
  title,
  status,
  agent: 'scheduling',
  priority: 4,
  attempts: 1,
  max_attempts: 2,
  result: '',
  error: '',
  created_at: T(10),
  started_at: T(10),
  finished_at: status === 'completed' ? T(9) : null,
  workflow_run: null,
  conversation_id: null,
  ...extra,
})
const JOBS = [
  job('a1', 'Daily briefing · Write the briefing', 'completed', {
    workflow_run: 'r1',
    created_at: T(5),
    result: '## Briefing\nAll clear.',
  }),
  job('a2', 'Daily briefing · Collect open tasks', 'completed', { workflow_run: 'r1', created_at: T(6) }),
  job('b1', 'Daily briefing · Write the briefing', 'completed', { workflow_run: 'r2', created_at: T(300) }),
  job('b2', 'Daily briefing · Collect open tasks', 'completed', { workflow_run: 'r2', created_at: T(301) }),
  job('c1', 'Summarise the market', 'failed', { error: 'Model timed out', created_at: T(20) }),
  job('d1', 'Write a launch post', 'queued', { created_at: T(1), started_at: null }),
]
const HEALTH = {
  status: 'ok',
  halt: { on: false },
  uptime_seconds: 7300,
  database: { ok: true, latency_ms: 2, engine: 'sqlite' },
  llm: { provider: 'gemini', model: 'gemini-3.5-flash', available: true },
  resources: { available: false },
  workers: [
    { name: 'jobs', label: 'Task queue', state: 'running' },
    { name: 'wf', label: 'Scheduler', state: 'running' },
  ],
  breakers: [],
  can_control: true,
  checked_at: T(0),
}
const STATS = { by_status: { completed: 4, failed: 1, queued: 1 } }

function route() {
  const calls = []
  vi.mocked(api).mockImplementation((path, init) => {
    const method = init?.method || 'GET'
    calls.push({ method, path, json: init?.json })
    if (path === '/api/control/health') return Promise.resolve(HEALTH)
    if (path === '/api/jobs-stats') return Promise.resolve(STATS)
    if (path.startsWith('/api/jobs?')) {
      const s = new URLSearchParams(path.split('?')[1]).get('status')
      return Promise.resolve(s ? JOBS.filter((j) => j.status === s) : JOBS)
    }
    if (method === 'POST') return Promise.resolve({ affected: 1 })
    return Promise.reject(new Error(`unexpected ${method} ${path}`))
  })
  return calls
}

describe('groupJobs', () => {
  it('turns the steps of one automation run into one entry', () => {
    const g = groupJobs(JOBS)
    expect(g).toHaveLength(4)
    expect(g[0]).toMatchObject({ title: 'Daily briefing', status: 'completed', run: true })
    expect(g[0].jobs.map((j) => j.id)).toEqual(['a2', 'a1'])
  })
  it('reports how long a task took', () => {
    expect(took({ started_at: '2026-01-01T00:00:00Z', finished_at: '2026-01-01T00:00:04.2Z' })).toBe('4.2 s')
    expect(took({ started_at: '2026-01-01T00:00:00Z', finished_at: '2026-01-01T00:02:05Z' })).toBe('2 min 5 s')
  })
})

describe('Control Center execution', () => {
  it('shows the status strip, groups runs and only the bulk buttons that apply', async () => {
    route()
    render(<ControlCenter go={vi.fn()} user={{ permissions: [] }} />)
    expect(await screen.findByText('Healthy')).toBeTruthy()
    expect(screen.getByText('gemini-3.5-flash')).toBeTruthy()
    expect(screen.getByText('2 of 2 running')).toBeTruthy()
    await screen.findByText('Write a launch post')
    expect(screen.getAllByText('Daily briefing')).toHaveLength(2)
    expect(screen.getByText('Working now')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Pause 1 queued/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Retry 1 failed/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Resume .* paused/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Paused' })).toBeNull()
  })

  it('opens a run to show each step and its result', async () => {
    route()
    render(<ControlCenter go={vi.fn()} user={{ permissions: [] }} />)
    const runs = await screen.findAllByText('Daily briefing')
    fireEvent.click(runs[0])
    expect(await screen.findByText('Briefing')).toBeTruthy()
    expect(screen.getByText('Write the briefing')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /Run again/ }).length).toBe(2)
  })

  it('filters failed work from the strip and searches', async () => {
    route()
    render(<ControlCenter go={vi.fn()} user={{ permissions: [] }} />)
    fireEvent.click(await screen.findByText('tap to review'))
    await waitFor(() => expect(screen.queryByText('Write a launch post')).toBeNull())
    expect(screen.getByText('Summarise the market')).toBeTruthy()
    expect(screen.getByText('Model timed out')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Search tasks'), { target: { value: 'nothing like this' } })
    expect(screen.getByText('No task matches your search.')).toBeTruthy()
  })

  it('asks before stopping everything and before the emergency stop', async () => {
    const calls = route()
    STATS.by_status.queued = 1
    render(<ControlCenter go={vi.fn()} user={{ permissions: [] }} />)
    const stop = await screen.findByRole('button', { name: /Stop all 1/ })
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    fireEvent.click(stop)
    fireEvent.click(screen.getByRole('button', { name: /Stop everything/ }))
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
    window.confirm.mockReturnValue(true)
    fireEvent.click(stop)
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')).toMatchObject({
        path: '/api/control/tasks/bulk',
        json: { op: 'cancel_all' },
      }),
    )
    window.confirm.mockRestore()
  })

  it('opens one task with its controls', async () => {
    const calls = route()
    render(<ControlCenter go={vi.fn()} user={{ permissions: [] }} />)
    const item = (await screen.findByText('Write a launch post')).closest('li')
    fireEvent.click(within(item).getByRole('button', { name: /Write a launch post/ }))
    fireEvent.change(within(item).getByLabelText('Priority'), { target: { value: '1' } })
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({ path: '/api/jobs/d1', json: { priority: 1 } }),
    )
  })
})

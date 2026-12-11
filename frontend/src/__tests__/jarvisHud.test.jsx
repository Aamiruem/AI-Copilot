import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({
  api: vi.fn(),
  can: () => true,
  currentUser: () => ({ name: 'Tony Stark' }),
}))
vi.mock('../lib/toast', () => ({ toast: { ok: vi.fn(), err: vi.fn() } }))

import { api } from '../lib/api'
import { CommandCenter, hudStats } from '../views/jarvis/CommandCenter'

afterEach(() => vi.mocked(api).mockReset())

const HUD = {
  host: {
    os: 'Windows 11',
    cpu: 31,
    cores: [20, 40],
    mem: { percent: 62, used: 1, total: 2 },
    disk: { percent: 40, used: 1, total: 2 },
    net: { sent: 10, recv: 10 },
    uptime_s: 7200,
    processes: 120,
  },
  engines: { cloud: { ok: true, model: 'gemini-2.5-flash' }, local: { ok: false, models: [] } },
  tasks: { counts: { running: 1, queued: 2, completed: 3 }, items: [] },
  activity: [
    { id: 't1', engine: 'builtin', query: 'what time is it', reply: 'Noon', created_at: new Date().toISOString() },
    { id: 't2', engine: 'cloud', query: 'explain fusion', reply: 'Fusion…', created_at: new Date().toISOString() },
  ],
  today: { requests: 10, local: 2, instant: 5, avg_ms: 420 },
  monitors: { total: 0, alerts: [] },
  notifications: [],
  reminders: 0,
  workers: [],
  halt: { on: false },
  approvals: 2,
}

describe('JARVIS Command Center', () => {
  it('derives the headline numbers', () => {
    const s = Object.fromEntries(hudStats(HUD, 2).map((x) => [x.id, x]))
    expect(s.requests.value).toBe(10)
    expect(s.device.value).toBe('20%')
    expect(s.cloud.value).toBe(3) // 10 - 2 local - 5 instant
    expect(s.tasks.value).toBe(3)
    expect(s.alerts.tone).toBe('red')
    expect(hudStats(null, 0).every((x) => x.value === '—')).toBe(true)
  })

  it('leads with a greeting, live stats and working quick actions', async () => {
    vi.mocked(api).mockResolvedValue(HUD)
    const go = vi.fn()
    const openTab = vi.fn()
    const listen = vi.fn()
    render(
      <CommandCenter
        jv={{ speaking: false, speak: vi.fn() }}
        status={{ state: 'idle' }}
        lastExchange={null}
        send={vi.fn()}
        listen={listen}
        go={go}
        openTab={openTab}
        onConnect={vi.fn()}
      />,
    )
    expect(screen.getByRole('heading', { name: 'Command Center' })).toBeInTheDocument()
    expect(screen.getByText(/, Tony/)).toBeInTheDocument()
    expect(await screen.findByText('420 ms')).toBeInTheDocument()
    expect(screen.getByText('Cloud answers')).toBeInTheDocument()
    expect(screen.getByText('skill')).toBeInTheDocument()
    expect(screen.getByText('cloud')).toBeInTheDocument()

    const quick = within(screen.getByRole('navigation', { name: 'Quick actions' }))
    fireEvent.click(quick.getByRole('button', { name: 'Talk to JARVIS' }))
    expect(listen).toHaveBeenCalled()
    fireEvent.click(quick.getByRole('button', { name: 'Run diagnostics' }))
    expect(openTab).toHaveBeenCalledWith('doctor')
    fireEvent.click(quick.getByRole('button', { name: /Approvals/ }))
    expect(go).toHaveBeenCalledWith('approvals')
  })
})

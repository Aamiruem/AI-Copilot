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
import { feedItems, llmProviders, missionItems } from '../views/jarvis/CoreDeck'
import { capacityRows, uptime } from '../views/jarvis/Mainframe'

afterEach(() => {
  vi.mocked(api).mockReset()
  localStorage.clear()
})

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
    localStorage.setItem('jarvis.layout', 'core')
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
    expect(screen.getByRole('heading', { name: 'J.A.R.V.I.S' })).toBeInTheDocument()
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

  it('lays out the AI core deck from real data and switches the wake word', async () => {
    localStorage.setItem('jarvis.layout', 'core')
    const INSIGHTS = {
      memory: { memories: 3380, documents: 4, chunks: 9, open_tasks: 1, done_tasks: 0, monitors: 0 },
      agents: [
        {
          id: 'research',
          name: 'Research Agent',
          about: 'x',
          requests: 3,
          spark: [0, 1, 0, 2, 0, 0, 1],
          status: 'healthy',
        },
        { id: 'coding', name: 'Coding Agent', about: 'x', requests: 0, spark: [0, 0, 0, 0, 0, 0, 0], status: 'idle' },
      ],
      alerts: [{ level: 'warn', title: '2 tasks are overdue', body: 'Review the board', action: 'tasks' }],
    }
    const soon = new Date(Date.now() + 42 * 60000).toISOString()
    vi.mocked(api).mockImplementation((path) => {
      if (path === '/api/jarvis/insights') return Promise.resolve(INSIGHTS)
      if (path === '/api/tasks')
        return Promise.resolve([{ id: 'k1', title: 'Daily standup', status: 'open', due: soon }])
      if (path === '/api/chat/models')
        return Promise.resolve({
          provider: 'gemini',
          default: 'gemini-2.5-flash',
          models: [{ id: 'gemini-2.5-flash', source: 'default' }],
        })
      if (path === '/health') return Promise.resolve({ version: '2.4.2' })
      return Promise.resolve(HUD)
    })
    const go = vi.fn()
    const setWakeNeeded = vi.fn()
    render(
      <CommandCenter
        jv={{ speaking: false, speak: vi.fn() }}
        status={{ state: 'idle', handsFree: true, wakeNeeded: true, wakeWord: 'Jarvis', ignored: 'open youtube' }}
        lastExchange={null}
        send={vi.fn()}
        listen={vi.fn()}
        go={go}
        openTab={vi.fn()}
        onConnect={vi.fn()}
        setWakeNeeded={setWakeNeeded}
      />,
    )
    expect(await screen.findByText('3,380 stored')).toBeInTheDocument()
    expect(await screen.findByText('Daily standup')).toBeInTheDocument()
    expect(screen.getByText(/^In 4[12]m$/)).toBeInTheDocument()
    expect(screen.getByText('Research Agent')).toBeInTheDocument()
    expect(screen.getAllByText('1 connected')).toHaveLength(2) // core overview and LLM status
    expect(screen.getByText(/Heard “open youtube”/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '2 tasks are overdue' }))
    expect(go).toHaveBeenCalledWith('tasks')
    fireEvent.click(screen.getByRole('button', { name: 'Open mic' }))
    expect(setWakeNeeded).toHaveBeenCalledWith(false)
  })

  it('reports model providers honestly and sorts the mission timeline', () => {
    const p = Object.fromEntries(
      llmProviders(
        { provider: 'gemini', models: [{ id: 'gemini-2.5-flash', source: 'default' }] },
        { local: { ok: false } },
      ).map((x) => [x.id, x.on]),
    )
    expect(p).toMatchObject({ gemini: true, openai: false, claude: false, ollama: false })
    expect(llmProviders(null, { local: { ok: true, models: ['qwen2.5'] } }).find((x) => x.id === 'ollama').on).toBe(
      true,
    )
    const now = new Date('2026-12-26T10:00:00')
    const m = missionItems(
      [
        { id: 'a', title: 'Later', status: 'open', due: '2026-12-26T15:00:00' },
        { id: 'b', title: 'Late', status: 'open', due: '2026-12-26T09:00:00' },
        { id: 'c', title: 'Done', status: 'done', due: '2026-12-26T11:00:00' },
        { id: 'd', title: 'No time', status: 'open', due: '' },
      ],
      now,
    )
    expect(m.map((x) => [x.title, x.when])).toEqual([
      ['Late', 'Overdue'],
      ['Later', 'In 5h 0m'],
    ])
    const f = feedItems(
      { ...HUD, approvals: 1, halt: { on: false } },
      { alerts: [{ level: 'warn', title: 'x', body: '' }] },
    )
    expect(f.map((x) => x.tag)).toEqual(['WARN', 'WARN', 'LIVE'])
  })

  it('shows the mainframe with live gauges, and its station buttons run real commands', async () => {
    localStorage.setItem('jarvis.layout', 'mainframe')
    const host = {
      ...HUD.host,
      drives: [
        { name: 'C:', percent: 97, total: 256e9, free: 8e9 },
        { name: 'D:', percent: 40, total: 64e9, free: 38e9 },
      ],
      swap: 12,
      cpu_mhz: 1190,
      battery: { percent: 61, plugged: true },
    }
    vi.mocked(api).mockImplementation((path) =>
      Promise.resolve(
        path === '/api/jarvis/hud'
          ? { ...HUD, host, workers: [{ name: 'q', label: 'Task queue', state: 'running' }] }
          : {},
      ),
    )
    const send = vi.fn()
    const onMic = vi.fn()
    const openTab = vi.fn()
    render(
      <CommandCenter
        jv={{ speaking: false, speak: vi.fn() }}
        status={{ state: 'idle', handsFree: true }}
        lastExchange={null}
        send={send}
        listen={vi.fn()}
        go={vi.fn()}
        openTab={openTab}
        onConnect={vi.fn()}
        onMic={onMic}
      />,
    )
    expect(screen.getByRole('tab', { name: 'Mainframe' })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByText('[C:] 238.4 GB')).toBeInTheDocument()
    expect(screen.getByText('1190')).toBeInTheDocument()
    expect(screen.getByText('Task queue')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Movie player' }))
    expect(send).toHaveBeenCalledWith('open youtube')
    expect(screen.getByText('[ active ]')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Mic' }))
    expect(onMic).toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Mainframe command'), { target: { value: 'weather in Delhi' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send command' }))
    expect(send).toHaveBeenCalledWith('weather in Delhi')
    // the mainframe is the whole dashboard: no duplicate strips above it, a section dock, full screen
    expect(screen.queryByRole('navigation', { name: 'Quick actions' })).not.toBeInTheDocument()
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'JARVIS sections' })).getByRole('button', { name: 'Eyes' }),
    )
    expect(openTab).toHaveBeenCalledWith('eyes')
    const full = screen.getByRole('button', { name: 'Full screen' })
    fireEvent.click(full)
    expect(screen.getByRole('button', { name: 'Exit full screen' })).toHaveAttribute('aria-pressed', 'true')
    expect(document.querySelector('.jv-hud-full')).not.toBeNull()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByRole('button', { name: 'Full screen' })).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(screen.getByRole('tab', { name: 'AI Core' }))
    expect(localStorage.getItem('jarvis.layout')).toBe('core')
  })

  it('splits drives and memory into the two capacity rows', () => {
    const [l, r] = capacityRows({
      drives: [{ name: 'C:', percent: 90, total: 1e9, free: 1e8 }],
      mem: { percent: 50, used: 1e9, total: 2e9 },
      swap: 5,
      disk: { percent: 90, used: 1, total: 2 },
    })
    expect(l.map((x) => x.id)).toEqual(['C:', 'ram'])
    expect(r.map((x) => x.id)).toEqual(['swap'])
    expect(capacityRows(null)).toEqual([[], []])
    expect(uptime(90061)).toBe('01D 01H 01M')
  })
})

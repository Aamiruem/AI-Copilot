// Life OS hub pages. lifehub.fixture.json holds real API payloads captured from the backend.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import LFX from './life.fixture.json'
import FX from './lifehub.fixture.json'

const speak = vi.fn()
vi.mock('../lib/api', () => ({ api: vi.fn(), download: vi.fn() }))
vi.mock('../lib/toast', () => ({ toast: { ok: vi.fn(), err: vi.fn() } }))
vi.mock('../lib/live', () => ({ live: { on: () => () => {}, emit: vi.fn() } }))
vi.mock('../lib/jarvisCommands', () => ({ runJarvisActions: vi.fn() }))
vi.mock('../lib/jarvisVoice', () => ({
  useJarvisVoice: () => ({ speak, stop: vi.fn(), unlock: vi.fn(), speaking: false, notice: '', analyser: null }),
}))
vi.mock('../lib/useVoiceCommand', () => ({
  useVoiceCommand: () => ({
    listenOnce: vi.fn(),
    stopListening: vi.fn(),
    listening: false,
    interim: '',
    error: '',
    sttSupported: true,
  }),
}))

import { api, download } from '../lib/api'
import { live } from '../lib/live'
import { NAV_CATEGORIES } from '../lib/nav'
import { LifeOS } from '../views/life/LifeOS'

const GET = {
  '/api/jarvis/settings': { voice: {} },
  '/api/life/home': FX.home,
  '/api/life/agents': FX.agents,
  '/api/life/calendar': FX.calendar,
  '/api/life/automations': FX.automations,
  '/api/life/memory': FX.memory,
  '/api/life/control': FX.control,
  '/api/life/voice/history': FX.voice,
  '/api/life/projects': FX.projects,
  '/api/life/finance': LFX.finance,
}
const ran = { ...FX.waiting }

beforeEach(() => {
  localStorage.setItem('life.intro', 'seen')
  vi.mocked(api).mockImplementation(async (path, init) => {
    if (path === '/api/life/agents/run') return ran
    if (path.endsWith('/decide')) return { ...ran, status: 'completed', reply: 'Done, Sir.' }
    if (path === '/api/life/control/tests') return FX.tests
    if (path === '/api/life/control/pause') return { paused: true, cancelled: 1 }
    if (path === '/api/life/detect-language') return { lang: 'hinglish', agent: 'learning', command: 'study_plan' }
    if (init?.method && init.method !== 'GET') return {}
    const key = Object.keys(GET).find((k) => path === k || path.startsWith(`${k}?`))
    if (!key) throw new Error(`unexpected ${path}`)
    return GET[key]
  })
})
afterEach(() => {
  vi.mocked(api).mockReset()
  speak.mockReset()
  localStorage.clear()
})

describe('Life OS hub', () => {
  it('adds the hub pages to the My life sidebar, Life home first', () => {
    const ids = NAV_CATEGORIES.find((c) => c.id === 'life').items.map((i) => i.id)
    expect(ids[0]).toBe('life-home')
    for (const id of [
      'life-calendar',
      'life-agents',
      'life-projects',
      'life-automations',
      'life-memory',
      'life-voice',
      'life-control',
    ])
      expect(ids).toContain(id)
  })

  it('home greets, lists integrations and today’s tasks, and routes a bubble to the orchestrator', async () => {
    render(<LifeOS page="life-home" />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('How can I help you today?')
    const tasks = await screen.findByRole('region', { name: "Today's tasks" })
    expect(within(tasks).getByText('Team standup')).toBeInTheDocument()
    expect(within(tasks).getByText('10:00')).toBeInTheDocument()
    const ints = screen.getByRole('region', { name: 'Integrations' })
    expect(within(ints).getByText('Gmail')).toBeInTheDocument()
    expect(within(ints).getByText('Google Calendar')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Productivity' })).toHaveTextContent('Tasks completed')
    fireEvent.click(screen.getByRole('button', { name: 'Make a Python learning roadmap' }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/api/life/agents/run', {
        method: 'POST',
        json: { text: 'Make a Python learning roadmap' },
      }),
    )
    expect(await screen.findByRole('group', { name: 'Action approval' })).toBeInTheDocument()
  })

  it('agents page shows 8 specialists, the levels, and approves the exact action hash', async () => {
    render(<LifeOS page="life-agents" />)
    expect(await screen.findByRole('heading', { name: 'Problem Solver Agent' })).toBeInTheDocument()
    expect(document.querySelectorAll('.lfx-agent')).toHaveLength(8)
    expect(screen.getByRole('region', { name: 'Permission levels' })).toHaveTextContent('Restricted')
    fireEvent.change(screen.getByLabelText('Request for JARVIS'), { target: { value: FX.waiting.text } })
    fireEvent.click(screen.getByRole('button', { name: /^Run$/ }))
    const card = await screen.findByRole('group', { name: 'Action approval' })
    expect(within(card).getByText('recruiter@example.com')).toBeInTheDocument()
    fireEvent.click(within(card).getByRole('button', { name: /Approve/ }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(`/api/life/agents/runs/${FX.waiting.id}/decide`, {
        method: 'POST',
        json: { approve: true, action_hash: FX.waiting.action_hash },
      }),
    )
  })

  it('calendar shows the month grid with today’s items and adds a task for the day', async () => {
    render(<LifeOS page="life-calendar" />)
    const grid = await screen.findByRole('grid')
    expect(
      within(grid)
        .getAllByRole('columnheader')
        .map((c) => c.textContent),
    ).toEqual(['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'])
    expect(screen.getAllByText('Team standup').length).toBeGreaterThan(0)
    fireEvent.change(screen.getByLabelText('New task for this day'), { target: { value: 'Gym' } })
    fireEvent.click(screen.getByRole('button', { name: /^Add$/ }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/api/life/tasks', {
        method: 'POST',
        json: { title: 'Gym', due: FX.today, category: 'personal' },
      }),
    )
  })

  it('automations can be toggled, run and audited', async () => {
    render(<LifeOS page="life-automations" />)
    const sw = await screen.findByRole('checkbox', { name: 'Nightly review off' })
    fireEvent.click(sw)
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/api/life/automations/nightly_review', {
        method: 'PATCH',
        json: { enabled: true },
      }),
    )
    expect(screen.getByRole('region', { name: 'Audit trail' })).toHaveTextContent('Finance manager')
  })

  it('memory shows the three layers and exports', async () => {
    render(<LifeOS page="life-memory" />)
    expect(await screen.findByText('I study best in the morning')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: '1 · Short-term' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: '3 · Knowledge' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Export memory/ }))
    expect(download).toHaveBeenCalledWith('/api/life/memory/export', 'jarvis-memory.json')
  })

  it('voice page detects Hinglish and keeps a voice/text history', async () => {
    render(<LifeOS page="life-voice" />)
    expect(await screen.findByRole('region', { name: 'Voice and text history' })).toHaveTextContent('transfer 5000')
    fireEvent.click(screen.getByRole('button', { name: 'Detect' }))
    expect(await screen.findByText('Hinglish')).toBeInTheDocument()
    expect(screen.getByLabelText('I speak in')).toHaveValue('en-IN')
    fireEvent.change(screen.getByLabelText('I speak in'), { target: { value: 'hi-IN' } })
    expect(localStorage.getItem('life.sttLang')).toBe('hi-IN')
  })

  it('control pauses JARVIS, lists the V1 checklist and runs the acceptance tests', async () => {
    render(<LifeOS page="life-control" />)
    expect(await screen.findByText(/JARVIS V1 — \d\/7 completed/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Run tests/ }))
    expect(await screen.findByText('Hinglish')).toBeInTheDocument()
    expect(screen.getByText(/10 passed/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Emergency stop/ }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/api/life/control/pause', {
        method: 'POST',
        json: { paused: true, reason: '' },
      }),
    )
  })

  it('projects list progress and money shows its picture banner', async () => {
    const { unmount } = render(<LifeOS page="life-projects" />)
    expect(await screen.findByText('JARVIS Life OS')).toBeInTheDocument()
    expect(screen.getByText('Next: Write API tests')).toBeInTheDocument()
    unmount()
    render(<LifeOS page="life-finance" />)
    expect(screen.getByRole('img', { name: /finance dashboard/ })).toBeInTheDocument()
  })

  it('tabs navigate between Life pages', async () => {
    render(<LifeOS page="life-home" />)
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'My Life pages' })).getByRole('button', { name: /Agents/ }),
    )
    expect(live.emit).toHaveBeenCalledWith({ type: 'navigate', data: { view: 'life-agents' } })
  })
})

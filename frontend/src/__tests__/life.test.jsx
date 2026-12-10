// My Life (Life OS). Fixtures in life.fixture.json are real API payloads captured from the backend.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import FX from './life.fixture.json'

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

import { api } from '../lib/api'
import { runJarvisActions } from '../lib/jarvisCommands'
import { CATEGORY_OF, NAV_CATEGORIES } from '../lib/nav'
import { LifeOS } from '../views/life/LifeOS'

const GET = {
  '/api/jarvis/settings': { voice: {} },
  '/api/life/today': FX.today,
  '/api/life/health': FX.health,
  '/api/life/finance': FX.finance,
  '/api/life/career': FX.career,
  '/api/life/reviews': [],
  '/api/life/goals': [],
  '/api/life/habits': [],
  '/api/life/plan': FX.today.plan,
}

beforeEach(() => {
  localStorage.setItem('life.intro', 'seen')
  vi.mocked(api).mockImplementation(async (path, init) => {
    if (path === '/api/jarvis/ask') return { reply: 'Opening your money page, Sir.', actions: [{ type: 'navigate' }] }
    if (path.startsWith('/api/life/briefing/')) return { text: 'Hello, Sir. I am JARVIS.' }
    if (init?.method && init.method !== 'GET') return {}
    const key = Object.keys(GET).find((k) => path === k || path.startsWith(`${k}?`))
    if (!key) throw new Error(`unexpected ${path}`)
    return GET[key]
  })
})
afterEach(() => {
  vi.mocked(api).mockReset()
  vi.mocked(runJarvisActions).mockReset()
  speak.mockReset()
  localStorage.clear()
})

describe('My Life', () => {
  it('is its own sidebar category with the Life OS pages', () => {
    const life = NAV_CATEGORIES.find((c) => c.id === 'life')
    expect(life.items.map((i) => i.id)).toEqual([
      'life-home',
      'life',
      'life-calendar',
      'life-agents',
      'life-goals',
      'life-health',
      'life-finance',
      'life-career',
      'life-projects',
      'life-automations',
      'life-memory',
      'life-voice',
      'life-control',
      'life-reviews',
    ])
    expect(CATEGORY_OF['life-finance'].label).toBe('My life')
  })

  it('shows the day: greeting to Sir, what to do now and the planned blocks', async () => {
    render(<LifeOS page="life" />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sir')
    expect(await screen.findByText('Do this now')).toBeInTheDocument()
    const plan = screen.getByRole('region', { name: "Today's plan" })
    expect(within(plan).getByText(/Study: SQL/)).toBeInTheDocument()
    expect(within(plan).getByText(/No calendar is connected/)).toBeInTheDocument()
  })

  it('sends a typed command through JARVIS, runs its actions and speaks the reply', async () => {
    render(<LifeOS page="life" />)
    fireEvent.change(screen.getByLabelText('Tell JARVIS'), { target: { value: 'open my finance' } })
    fireEvent.click(screen.getByRole('button', { name: /^Ask$/ }))
    await waitFor(() => expect(speak).toHaveBeenCalledWith('Opening your money page, Sir.'))
    expect(api).toHaveBeenCalledWith('/api/jarvis/ask', {
      method: 'POST',
      json: { text: 'open my finance', history: [] },
    })
    expect(runJarvisActions).toHaveBeenCalled()
    expect(screen.getByRole('status')).toHaveTextContent('Opening your money page, Sir.')
  })

  it('stays silent when spoken replies are muted', async () => {
    render(<LifeOS page="life" />)
    fireEvent.click(screen.getByRole('button', { name: 'Mute spoken replies' }))
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Briefings' })).getByRole('button', { name: 'Start my day' }),
    )
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('I am JARVIS'))
    expect(speak).not.toHaveBeenCalled()
    expect(localStorage.getItem('life.voice')).toBe('off')
  })

  it('introduces itself on first activation, only once', async () => {
    localStorage.removeItem('life.intro')
    render(<LifeOS page="life" />)
    fireEvent.click(screen.getByRole('button', { name: /Meet JARVIS/ }))
    await waitFor(() => expect(speak).toHaveBeenCalledWith('Hello, Sir. I am JARVIS.'))
    expect(api).toHaveBeenCalledWith('/api/life/briefing/intro', { method: 'POST' })
    expect(screen.queryByRole('complementary', { name: 'Meet JARVIS' })).not.toBeInTheDocument()
    expect(localStorage.getItem('life.intro')).toBe('seen')
  })

  it('money is tracking only', async () => {
    render(<LifeOS page="life-finance" />)
    expect(await screen.findByText(/never makes payments or transfers/)).toBeInTheDocument()
    expect(screen.getByText('Net this month')).toBeInTheDocument()
  })

  it('career shows the pipeline, the tracked job and skills the job asks for', async () => {
    render(<LifeOS page="life-career" />)
    const pipe = await screen.findByRole('list', { name: 'Application pipeline' })
    expect(within(pipe).getByText('Applied').previousSibling).toHaveTextContent('1')
    expect(within(screen.getByRole('region', { name: 'Applications' })).getByText('Data analyst')).toBeInTheDocument()
    expect(screen.getByText(/doesn't apply, message recruiters or submit/)).toBeInTheDocument()
  })

  it('health shows the not-medical-advice disclaimer', async () => {
    render(<LifeOS page="life-health" />)
    expect(await screen.findByText(FX.health.disclaimer)).toBeInTheDocument()
  })
})

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls = []
let workflows = []
const step = (agent) => ({ title: 'Step', prompt: 'Do it', agent })
const TEMPLATES = [
  {
    id: 'daily-briefing',
    name: 'Daily briefing',
    trigger: 'daily',
    daily_time: '08:30',
    description: 'Morning',
    steps: [step('scheduling')],
    ready: true,
    needs: ['model'],
    starter: true,
  },
  {
    id: 'tech-news',
    name: 'Morning AI & tech news',
    trigger: 'daily',
    daily_time: '09:00',
    description: 'News',
    steps: [step('research')],
    ready: true,
    needs: ['model', 'web'],
    starter: true,
  },
  {
    id: 'email-campaign',
    name: 'Email campaign with approval',
    trigger: 'manual',
    description: 'Mail',
    steps: [step('email')],
    ready: false,
    needs: ['model', 'email'],
    starter: false,
  },
]

vi.mock('../lib/api', async (orig) => ({
  ...(await orig()),
  api: vi.fn(async (path, opts) => {
    calls.push([path, opts])
    if (path === '/api/workflows' && !opts) return workflows
    if (path === '/api/workflow-templates') return TEMPLATES
    if (path === '/api/chat/capabilities')
      return { model: { available: true }, tools: { web_search: { available: true } } }
    if (path === '/api/jarvis/mail/status') return { enabled: false }
    if (path === '/api/social/accounts') return []
    if (path === '/api/mcp/servers') return []
    if (path === '/api/workflows/starter') {
      workflows = TEMPLATES.filter((t) => t.starter).map((t, i) => ({
        ...t,
        id: `w${i}`,
        enabled: true,
        runs: [],
        runs_count: 0,
      }))
      return { created: workflows.map((w) => w.name), skipped: [] }
    }
    return {}
  }),
}))

const { Workflows, whenText } = await import('../views/Workflows')

describe('automation setup', () => {
  beforeEach(() => {
    calls.length = 0
    workflows = []
  })

  it('shows live connections and sets up the recommended automations in one click', async () => {
    const go = vi.fn()
    render(<Workflows agents={[]} go={go} />)
    const setup = await screen.findByRole('button', { name: /Set up all/ })
    expect(screen.getByText('Every day at 08:30', { exact: false })).toBeTruthy()
    // Gmail is not connected: its button opens the page that connects it; ready connections show as ready
    fireEvent.click(await screen.findByRole('button', { name: /Connect Gmail/ }))
    expect(go).toHaveBeenCalledWith('altron')
    expect(screen.getByTitle('AI model is ready')).toBeTruthy()
    // starters are not repeated as templates; other templates say what they need
    expect(screen.getByText('Needs Gmail')).toBeTruthy()
    expect(screen.getByText('Fill in the blanks')).toBeTruthy()
    expect(screen.queryByText('Ready to run')).toBeNull()

    fireEvent.click(setup)
    await waitFor(() =>
      expect(calls.some(([p, o]) => p === '/api/workflows/starter' && o?.method === 'POST')).toBe(true),
    )
    const [, opts] = calls.find(([p]) => p === '/api/workflows/starter')
    expect(opts.json.utc_offset_minutes).toBe(-new Date().getTimezoneOffset())
    await waitFor(() => expect(screen.queryByRole('button', { name: /Set up all/ })).toBeNull())
    expect(screen.getAllByText('Daily briefing').length).toBeGreaterThan(0)
    expect(screen.queryByText('Recommended for you')).toBeNull()
    expect(screen.getAllByText('Active').length).toBe(2)
  })

  it('says when the next run is in plain words', () => {
    const now = new Date(2026, 11, 26, 10, 0)
    expect(whenText(new Date(2026, 11, 26, 20, 0).toISOString(), now)).toMatch(/^today /)
    expect(whenText(new Date(2026, 11, 27, 8, 30).toISOString(), now)).toMatch(/^tomorrow /)
    expect(whenText(new Date(2026, 11, 29, 9, 0).toISOString(), now)).not.toMatch(/today|tomorrow/)
  })
})

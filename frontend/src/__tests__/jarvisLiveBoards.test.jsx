import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({ api: vi.fn() }))
vi.mock('../lib/toast', () => ({ toast: { ok: vi.fn(), err: vi.fn() } }))

import { api } from '../lib/api'
import { LiveBoard, delta, money, pct } from '../views/jarvis/LiveBoards'
import { SENSITIVITY, micConstraints, unclear, vadStep } from '../views/jarvis/listenSettings'
import { TaskList } from '../views/jarvis/TaskList'
import { BrainTrace } from '../views/jarvis/BrainTrace'
import { wakeWords } from '../lib/useVoiceCommand'

afterEach(() => vi.mocked(api).mockReset())

const day = (i, extra = {}) => ({
  date: `2026-12-${String(i + 1).padStart(2, '0')}`,
  requests: i,
  errors: i > 25 ? 1 : 0,
  cost: i * 0.001,
  latency: 400,
  multi: i % 3,
  tokens: i * 100,
  success: i ? 95 : null,
  ...extra,
})
const AGENTS = [
  ['core', 'JARVIS Core', 40, 97.5, 'healthy'],
  ['research', 'Research agent', 10, 100, 'healthy'],
  ['coding', 'Coding agent', 0, null, 'idle'],
  ['pc', 'PC control agent', 6, 66.7, 'degraded'],
  ['voice', 'Voice agent', null, null, 'browser'],
  ['analytics', 'Analytics agent', 2, 100, 'healthy'],
  ['security', 'Security agent', 1, 0, 'failing'],
  ['tasks', 'Task manager agent', 8, 100, 'healthy'],
].map(([id, name, requests, success, status]) => ({
  id,
  name,
  about: `${name} about`,
  requests,
  success,
  latency: requests ? 350 : null,
  spark: requests ? [0, 1, 2, 0, 3, 1, 2] : [0, 0, 0, 0, 0, 0, 0],
  status,
  note: id === 'voice' ? 'Runs in your browser; the server does not log audio.' : '',
}))
const DATA = {
  kpis: {
    spend: 0.42,
    spend_prev: 0.3,
    health: 96.5,
    health_prev: 94,
    approval_rate: 80,
    approvals_decided: 5,
    active_agents: 6,
    agents_total: 8,
    requests_today: 12,
    success_today: 91.7,
    latency_avg: 820,
    records: 33,
    requests_30d: 300,
  },
  routing: {
    total: 300,
    paths: [
      { id: 'builtin', label: 'Instant skill', count: 150, pct: 50 },
      { id: 'local', label: 'Local model', count: 60, pct: 20 },
      { id: 'cloud', label: 'Cloud model', count: 80, pct: 26.7 },
      { id: 'none', label: 'Failed / no model', count: 10, pct: 3.3 },
    ],
    classified: 70,
    delivered: 96.7,
  },
  daily: Array.from({ length: 30 }, (_, i) => day(i)),
  agents: AGENTS,
  approvals: { pending: 1, items: [{ id: 'a1', tool: 'send_email', agent: 'email', reason: 'Reply to Priya' }] },
  alerts: [
    { level: 'warn', title: 'No AI model connected', body: 'Only instant skills can answer.', action: 'connect' },
    { level: 'bad', title: 'Backup job failed', body: 'disk full', action: 'jobs' },
  ],
  activity: [
    {
      query: 'open youtube',
      intent: 'open_url',
      engine: 'builtin',
      ms: 3,
      ok: true,
      agent: 'pc',
      at: '2026-12-11T10:00:00Z',
    },
    {
      query: 'write a poem',
      intent: 'error',
      engine: 'none',
      ms: 0,
      ok: false,
      agent: 'core',
      at: '2026-12-11T09:00:00Z',
    },
  ],
  memory: { memories: 5, documents: 2, chunks: 40, open_tasks: 3, done_tasks: 7, monitors: 1 },
  brain: {
    main_model: 'gemini-2.5-flash',
    tiers: [
      { tier: 'fast', about: 'simple', model: 'gemini-flash-lite-latest', default: false },
      { tier: 'reasoning', about: 'complex', model: '', default: true },
    ],
  },
}

describe('JARVIS live boards', () => {
  it('builds the Command Center from live numbers and decides approvals for real', async () => {
    let decided = null
    vi.mocked(api).mockImplementation(async (path, init) => {
      if (path.startsWith('/api/approvals/')) {
        decided = { path, body: init.json }
        return {}
      }
      return DATA
    })
    const go = vi.fn()
    const onConnect = vi.fn()
    render(<LiveBoard tab="hud" go={go} openTab={vi.fn()} onConnect={onConnect} />)
    expect(await screen.findByText('AI Workflow Command Center')).toBeTruthy()
    expect(screen.getByText('$0.4200')).toBeTruthy()
    expect(screen.getByText('+40% vs last month')).toBeTruthy()
    expect(screen.getByText('96.5%')).toBeTruthy()
    expect(screen.getByText('+2.5 pts vs last week')).toBeTruthy()
    expect(screen.getByText('6 / 8')).toBeTruthy()
    expect(screen.getByRole('img', { name: 'Request routing map' })).toBeTruthy()
    expect(screen.getByText('Attention needed')).toBeTruthy() // a bad alert is never hidden behind "operational"

    fireEvent.click(screen.getByRole('button', { name: 'Approve send_email' }))
    await waitFor(() =>
      expect(decided).toEqual({ path: '/api/approvals/a1/decision', body: { approved: true, note: 'from JARVIS' } }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect(onConnect).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'View all' }))
    expect(go).toHaveBeenCalledWith('approvals')
  })

  it('shows the agent pool and opens an agent’s real numbers', async () => {
    vi.mocked(api).mockResolvedValue(DATA)
    render(<LiveBoard tab="monitors" />)
    fireEvent.click(await screen.findByRole('button', { name: 'PC control agent: 6 requests' }))
    expect(screen.getByRole('status').textContent).toContain('6 requests in 30 days, 66.7% succeeded, average 350 ms.')
    fireEvent.click(screen.getByRole('button', { name: 'Voice agent: runs in the browser' }))
    expect(screen.getByRole('status').textContent).toContain('does not log audio')
    expect(
      screen.getAllByRole('img', { name: /Task throughput|Agent efficiency|Error rate|Collaborative output/ }),
    ).toHaveLength(4)
  })

  it('renders the control, orchestration and automation boards', async () => {
    vi.mocked(api).mockResolvedValue(DATA)
    const openTab = vi.fn()
    const { unmount } = render(<LiveBoard tab="engines" openTab={openTab} />)
    expect(await screen.findByText('AI Agent Control Panel')).toBeTruthy()
    expect(screen.getAllByText('open youtube').length).toBeGreaterThan(0)
    expect(screen.getByText('Failed')).toBeTruthy()
    const tiers = screen.getByRole('list', { name: 'Model selection' })
    expect(tiers.textContent).toContain('gemini-flash-lite-latest')
    expect(tiers.textContent).toContain('gemini-2.5-flash (main)')
    unmount()
    render(<LiveBoard tab="doctor" />)
    expect(await screen.findByText('Agent registry')).toBeTruthy()
    expect(screen.getAllByText('Failing').length).toBeGreaterThan(0)
    cleanup()
    render(<LiveBoard tab="abilities" openTab={openTab} />)
    fireEvent.click(await screen.findByRole('button', { name: /Verify & report/ }))
    expect(openTab).toHaveBeenCalledWith('doctor')
    expect(screen.getByText('Approval required')).toBeTruthy()
  })

  it('says when there is no data instead of drawing a chart', async () => {
    vi.mocked(api).mockResolvedValue({
      ...DATA,
      daily: DATA.daily.map((d) => ({ ...d, requests: 0, cost: 0, errors: 0, multi: 0, tokens: 0, success: null })),
      routing: { ...DATA.routing, total: 0 },
    })
    render(<LiveBoard tab="hud" />)
    expect(await screen.findByText('No requests in the last 30 days yet.')).toBeTruthy()
    expect(screen.getByText('No paid AI usage in the last 30 days')).toBeTruthy()
    expect(screen.getByText('$0.00')).toBeTruthy()
    expect(screen.getAllByText('No requests in the last 30 days').length).toBeGreaterThan(0)
  })

  it('renders nothing for tabs without a board, and formats honestly', () => {
    const { container } = render(<LiveBoard tab="voice" />)
    expect(container.innerHTML).toBe('')
    expect(api).not.toHaveBeenCalled()
    expect(money(null)).toBe('—')
    expect(pct(66.7)).toBe('66.7%')
    expect(delta(5, 0, 'vs last month')).toBe('') // no fake "+∞%"
    expect(delta(null, 3, 'x')).toBe('')
  })
})

describe('JARVIS listening', () => {
  it('confirms unclear speech more readily at higher sensitivity', () => {
    expect(unclear(0.52, { sensitivity: 'normal' })).toBe(false)
    expect(unclear(0.52, { sensitivity: 'ultra' })).toBe(true)
    expect(unclear(0, { sensitivity: 'ultra' })).toBe(false) // not reported
    expect(SENSITIVITY.ultra.label).toBe('Pin-drop')
  })

  it('detects speech above an adaptive noise floor', () => {
    let s = { floor: null, speech: false }
    for (let i = 0; i < 50; i++) s = vadStep(s, 10, SENSITIVITY.normal.vad) // a steady fan
    expect(s.speech).toBe(false)
    expect(vadStep(s, 20, SENSITIVITY.normal.vad).speech).toBe(false) // soft voice: too quiet for normal…
    expect(vadStep(s, 20, SENSITIVITY.ultra.vad).speech).toBe(true) // …but heard in pin-drop mode
    expect(vadStep(s, 40, SENSITIVITY.normal.vad).speech).toBe(true)
  })

  it('switches noise cancellation and exact wake words', () => {
    expect(micConstraints({ noise_cancel: false }).audio.noiseSuppression).toBe(false)
    expect(micConstraints({}).audio.echoCancellation).toBe(true)
    expect(wakeWords('jarvis')).toContain('jervis')
    expect(wakeWords('jarvis', true)).toEqual(['jarvis'])
  })
})

describe('JARVIS task list', () => {
  it('shows states, dependencies and checks', () => {
    render(
      <TaskList
        tasks={[
          { id: 'T1', n: 1, text: 'research x', status: 'failed', reply: 'Failed: timed out', engine: 'none', ms: 0 },
          {
            id: 'T2',
            n: 2,
            text: 'summarize it',
            status: 'blocked',
            depends_on: ['T1'],
            reply: 'Not started',
            engine: 'none',
            verify: 'Not run: its input task did not finish.',
          },
          {
            id: 'T3',
            n: 3,
            text: 'flip a coin',
            status: 'done',
            priority: 'high',
            reply: 'Heads',
            engine: 'builtin',
            ms: 2,
          },
        ]}
      />,
    )
    expect(screen.getByText('Failed')).toBeTruthy()
    expect(screen.getByText('Blocked')).toBeTruthy()
    expect(screen.getByText('Completed')).toBeTruthy()
    expect(screen.getByText('High priority')).toBeTruthy()
    expect(screen.getByText(/after T1/)).toBeTruthy()
    expect(screen.getByText('Not run: its input task did not finish.')).toBeTruthy()
  })
})

describe('JARVIS master brain trace', () => {
  const BRAIN = {
    complexity: 'simple',
    tier: 'coding',
    model: 'llama3.2',
    agent_name: 'Coding agent',
    verified: 'unchecked',
    steps: [
      'understand',
      'context',
      'memory',
      'complexity',
      'model',
      'strategy',
      'agents',
      'execute',
      'verify',
      'explain',
    ].map((id, i) => ({
      id,
      label: id[0].toUpperCase() + id.slice(1),
      value: `value ${i}`,
      state: id === 'memory' ? 'skip' : 'done',
    })),
  }

  it('summarises the decision and opens to the ten steps', () => {
    render(<BrainTrace brain={BRAIN} />)
    expect(screen.getByText('Not independently checked')).toBeTruthy()
    expect(screen.getByText('Coding agent')).toBeTruthy()
    expect(screen.queryByText('value 0')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /How JARVIS decided/ }))
    expect(screen.getAllByRole('listitem')).toHaveLength(10)
    expect(screen.getByText('10. Explain')).toBeTruthy()
  })

  it('renders nothing without a record', () => {
    const { container } = render(<BrainTrace brain={null} />)
    expect(container.innerHTML).toBe('')
  })
})

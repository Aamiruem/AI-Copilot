import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({ api: vi.fn() }))

import { api } from '../lib/api'
import { STATUS, ago, detailPairs, pad2, until } from '../lib/fleet'
import { NAV } from '../views/fleet/FleetCenter'
import { AgentCard, OverviewPage } from '../views/fleet/FleetPages'
import { AnalyticsPage, HealthPage } from '../views/fleet/FleetSystem'
import { Meter, StatusBadge } from '../views/fleet/ui'

afterEach(() => vi.mocked(api).mockReset())

const agent = (n, patch = {}) => ({
  number: n,
  id: `ma-a${n}`,
  name: `Agent ${n}`,
  icon: 'Bot',
  group: 'engineering',
  summary: 'Does things',
  responsibilities: ['one'],
  model_kind: 'fast',
  model: '',
  level: 'standard',
  state: 'active',
  status: 'idle',
  current_task: '',
  last_activity: null,
  activity_count: 0,
  tools: [{ name: 'read_file', access: 'allowed', locked: false }],
  permission: { level: 'standard', tools: 1, gated: 0, overrides: 0, indicator: 'standard' },
  ...patch,
})

const overview = (agents) => ({
  agents,
  groups: [{ id: 'engineering', label: 'Engineering', description: '', agents: agents.map((a) => a.id) }],
  kpis: {
    total: 27,
    active: agents.length,
    idle: agents.filter((a) => a.status === 'idle').length,
    busy: agents.filter((a) => a.status === 'working').length,
    awaiting_approval: 0,
    failed: 0,
    running_tasks: 0,
    completed_tasks: 4,
  },
})

describe('fleet helpers', () => {
  it('formats numbers, times and audit details', () => {
    expect(pad2(7)).toBe('07')
    expect(ago(null)).toBe('never')
    expect(ago(new Date(Date.now() - 5 * 60000).toISOString())).toBe('5m ago')
    expect(until(new Date(Date.now() - 1000).toISOString())).toBe('expired')
    expect(until(new Date(Date.now() + 30 * 60000).toISOString())).toBe('30 min left')
    expect(detailPairs('agent=ma-x; tool=read_file; plain')).toEqual([
      ['agent', 'ma-x'],
      ['tool', 'read_file'],
      ['', 'plain'],
    ])
  })

  it('has the 15 sidebar sections from the spec and the six card states', () => {
    expect(NAV.map(([, label]) => label)).toEqual([
      'Control Center Overview',
      'All 27 Agents',
      'Agent Groups',
      'Task Orchestrator',
      'Task Queue',
      'Workflow Builder',
      'Tool Registry',
      'Permission Manager',
      'Approval Center',
      'Agent Communication',
      'Activity Logs',
      'Performance Analytics',
      'System Health',
      'Model Management',
      'Settings',
    ])
    const tones = Object.fromEntries(Object.entries(STATUS).map(([k, v]) => [k, v.tone]))
    expect(tones).toMatchObject({
      working: 'green',
      idle: 'gray',
      waiting: 'blue',
      awaiting_approval: 'orange',
      failed: 'red',
      paused: 'purple',
    })
  })
})

describe('fleet UI', () => {
  it('labels status and meters in text, never colour alone', () => {
    render(
      <>
        <StatusBadge status="awaiting_approval" />
        <Meter label="CPU" value={93.4} />
      </>,
    )
    expect(screen.getByText('Awaiting approval')).toBeInTheDocument()
    expect(screen.getByRole('meter', { name: 'CPU' })).toHaveAttribute('aria-valuenow', '93.4')
    expect(screen.getByText('93%')).toBeInTheDocument()
  })

  it('shows real zero activity instead of inventing work', () => {
    render(<OverviewPage data={overview([agent(1), agent(2)])} go={() => {}} />)
    expect(screen.getAllByText('0 working now').length).toBeGreaterThan(0)
    expect(screen.getByText('Completed tasks').previousSibling).toHaveTextContent('4')
  })

  it('renders a full agent card with details and configure actions', () => {
    const go = vi.fn()
    render(
      <AgentCard
        agent={agent(5, { status: 'working', current_task: 'Write tests', activity_count: 3 })}
        go={go}
        me={{ can_manage: true }}
        reload={() => {}}
      />,
    )
    const card = screen.getByRole('article', { name: 'Agent 5: Agent 5' })
    expect(within(card).getByText('AGENT 05')).toBeInTheDocument()
    expect(within(card).getByText('Working')).toBeInTheDocument()
    expect(within(card).getByText('Write tests')).toBeInTheDocument()
    expect(within(card).getByText('Server default (fast)')).toBeInTheDocument()
    expect(within(card).getByText('3 activities')).toBeInTheDocument()
    fireEvent.click(within(card).getByText('View details'))
    expect(go).toHaveBeenCalledWith('agent', 'ma-a5')
    fireEvent.click(within(card).getByRole('button', { name: 'Configure Agent 5' }))
    expect(sessionStorage.getItem('mac.section')).toBe('configuration')
  })
})

describe('system pages', () => {
  it('analytics shows measured totals with a table view', async () => {
    vi.mocked(api).mockResolvedValue({
      days: [
        { date: '2026-12-02', completed: 2, failed: 1, other: 0 },
        { date: '2026-12-03', completed: 1, failed: 0, other: 1 },
      ],
      agents: [
        {
          id: 'ma-coding',
          number: 3,
          name: 'Coding Agent',
          icon: 'Code2',
          tasks_finished: 4,
          success_rate: 75,
          avg_task_seconds: 12,
          steps: 5,
          avg_step_ms: 900,
          tokens: 1200,
          tool_calls: 2,
          tool_denied: 1,
        },
      ],
    })
    render(<AnalyticsPage go={() => {}} />)
    await screen.findByText('Tasks per day')
    expect(api).toHaveBeenCalledWith('/api/fleet/analytics?days=14')
    expect(screen.getByText('Success rate').nextSibling).toHaveTextContent('75%')
    expect(screen.getByText('03 · Coding Agent')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Table view/ }))
    expect(screen.getByRole('cell', { name: '2026-12-02' })).toBeInTheDocument()
  })

  it('health reports missing metrics honestly and hides controls without permission', async () => {
    vi.mocked(api).mockResolvedValue({
      status: 'ok',
      can_control: false,
      uptime_seconds: 90,
      python: '3.12',
      database: { ok: true, latency_ms: 1.2, engine: 'sqlite' },
      llm: { available: false, provider: 'demo', model: '' },
      resources: { available: false, reason: 'Resource metrics unavailable (ImportError).' },
      workers: [],
      breakers: [],
      checked_at: new Date().toISOString(),
    })
    render(<HealthPage prefs={{ refresh: 5 }} confirm={async () => false} reload={() => {}} />)
    await waitFor(() => expect(screen.getByText(/Resource metrics unavailable/)).toBeInTheDocument())
    expect(screen.getByText('Demo mode (no model)')).toBeInTheDocument()
    expect(screen.queryByText('Emergency stop')).not.toBeInTheDocument()
  })
})

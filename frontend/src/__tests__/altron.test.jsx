import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({ api: vi.fn() }))
vi.mock('../lib/live', () => ({ live: { on: () => () => {}, emit: () => {} } }))

import { api } from '../lib/api'
import { wakeAlternation, wakeLabel, wakeWords } from '../lib/useVoiceCommand'
import { AgentObservability, fmtMs, healthLabel } from '../views/fleet/AgentObservability'
import { LiveWave, replyStats } from '../views/jarvis/LiveWave'
import { MemoryGraph, buildGraph } from '../views/MemoryGraph'

afterEach(() => vi.mocked(api).mockReset())

function route(map) {
  vi.mocked(api).mockImplementation((path, init) => {
    const method = init?.method || 'GET'
    for (const [prefix, value] of map) {
      const [m, p] = prefix.includes(' ') ? prefix.split(' ') : ['GET', prefix]
      if (m === method && path.startsWith(p))
        return Promise.resolve(typeof value === 'function' ? value(path, init) : value)
    }
    return Promise.reject(new Error(`unexpected ${method} ${path}`))
  })
}

describe('wake words', () => {
  it('accepts several wake words and the ways speech engines mishear Altron', () => {
    expect(wakeWords('jarvis, altron')).toEqual(expect.arrayContaining(['jarvis', 'altron', 'ultron', 'all tron']))
    expect(wakeWords('')).toContain('jarvis')
    const re = new RegExp(`^(hey)?\\s*(${wakeAlternation('jarvis, altron')})\\b`, 'i')
    expect(re.test('Hey Altron start my system')).toBe(true)
    expect(re.test('hey all tron stop')).toBe(true)
    expect(re.test('hello world')).toBe(false)
    expect(wakeLabel('jarvis, altron')).toBe('Hey Jarvis or Hey Altron')
  })
})

const OBS = {
  hours: 24,
  summary: {
    agents_active: 2,
    steps: 9,
    failed: 1,
    running: 1,
    success_rate: 90,
    avg_ms: 1450,
    p95_ms: 3200,
    tokens: 5400,
  },
  agents: [
    {
      id: 'ma-coding',
      name: 'Coding Agent',
      number: 5,
      steps: 6,
      delegated: 7,
      failed: 0,
      running: 1,
      error_rate: 0,
      avg_ms: 1200,
      p95_ms: 2100,
      tokens: 4000,
      model: 'gemini-2.5-flash',
      throughput: [0, 1, 2, 3],
      latency: [0, 900, 1200, 1400],
      health: 'active',
      last_activity: '2026-12-04T10:00:00Z',
    },
    {
      id: 'ma-research',
      name: 'Research Specialist',
      number: 2,
      steps: 3,
      delegated: 4,
      failed: 1,
      running: 0,
      error_rate: 25,
      avg_ms: 1900,
      p95_ms: 3200,
      tokens: 1400,
      model: '',
      throughput: [1, 1, 1, 0],
      latency: [1800, 2000, 1900, 0],
      health: 'degraded',
      last_activity: null,
    },
  ],
}

describe('Agent Observability', () => {
  it('labels health from the measured success rate and never invents 100 %', () => {
    expect(healthLabel({ success_rate: null }).text).toBe('NO TRAFFIC YET')
    expect(healthLabel({ success_rate: 99 }).text).toBe('OPERATIONAL')
    expect(healthLabel({ success_rate: 85 }).text).toBe('DEGRADED')
    expect(healthLabel({ success_rate: 40 }).text).toBe('FAILING')
    expect(fmtMs(0)).toBe('—')
    expect(fmtMs(1460)).toBe('1.5 s')
  })

  it('shows one card per agent that worked, with real numbers, and opens details', async () => {
    const go = vi.fn()
    route([['/api/fleet/observability', OBS]])
    render(<AgentObservability go={go} />)
    expect(await screen.findByText('Coding Agent')).toBeInTheDocument()
    expect(screen.getByText(/System health: DEGRADED/)).toBeInTheDocument()
    expect(screen.getByText('90%')).toBeInTheDocument()
    expect(screen.getByText('DEGRADED', { exact: false, selector: '.ob-state' })).toBeInTheDocument()
    fireEvent.click(screen.getByText('Research Specialist'))
    expect(await screen.findByText(/1 never reported back/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Open in Multi-Agent Control' }))
    expect(go).toHaveBeenCalledWith('agent-control')
  })

  it('explains an empty window instead of showing fake agents', async () => {
    route([['/api/fleet/observability', { hours: 24, summary: { success_rate: null }, agents: [] }]])
    render(<AgentObservability go={vi.fn()} />)
    expect(await screen.findByText(/No agent has run a step/)).toBeInTheDocument()
    expect(screen.getByText(/NO TRAFFIC YET/)).toBeInTheDocument()
  })
})

const MEMS = [
  { id: 'm1', kind: 'preference', content: 'Answer in Hinglish', created_at: '2026-12-01T00:00:00Z' },
  { id: 'm2', kind: 'fact', content: 'Works on ALTRON', created_at: '2026-12-02T00:00:00Z' },
]
const DOCS = [
  {
    id: 'd1',
    title: 'Pricing.pdf',
    filename: 'Pricing.pdf',
    preview: 'plans and prices',
    chunks: 4,
    embedded: true,
    embed_model: 'gemini-embedding-001',
    created_at: '2026-12-03T00:00:00Z',
  },
]

describe('Memory Center', () => {
  it('builds one hub per layer with items and filters by search', () => {
    const g = buildGraph({ memories: MEMS, docs: DOCS, projects: [{ id: 'p1', name: 'Bakery site' }] })
    expect(g.hubs.map((h) => h.id)).toEqual(['preference', 'fact', 'document', 'project'])
    expect(g.leaves).toHaveLength(4)
    const f = buildGraph({ memories: MEMS, docs: DOCS }, 'prices')
    expect(f.leaves.map((l) => l.id)).toEqual(['d:d1'])
  })

  it('inspects, adds and deletes real memories', async () => {
    let rows = [...MEMS]
    route([
      ['/api/memories', () => rows],
      ['/api/knowledge', DOCS],
      ['/api/autopilot/projects', []],
      [
        'POST /api/memories',
        (_p, init) => {
          rows = [...rows, { id: 'm3', ...init.json, created_at: '2026-12-04T00:00:00Z' }]
          return rows.at(-1)
        },
      ],
      [
        'DELETE /api/memories/m1',
        () => {
          rows = rows.filter((r) => r.id !== 'm1')
          return null
        },
      ],
    ])
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<MemoryGraph go={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Answer in Hinglish' }))
    expect(screen.getAllByText('Answer in Hinglish').length).toBeGreaterThan(1)
    fireEvent.click(screen.getByRole('button', { name: /Delete/ }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Answer in Hinglish' })).toBeNull())
    fireEvent.change(screen.getByLabelText('New memory'), { target: { value: 'Call me boss' } })
    fireEvent.click(screen.getByRole('button', { name: /Save memory/ }))
    expect(await screen.findByRole('button', { name: 'Call me boss' })).toBeInTheDocument()
  })
})

describe('Live voice waveform', () => {
  it('reports measured reply times only', () => {
    expect(replyStats([])).toEqual({ last: null, avg: null, count: 0 })
    expect(replyStats([{ ms: 800 }, { error: 'x' }, { ms: 1200 }])).toEqual({ last: 1200, avg: 1000, count: 2 })
  })

  it('shows stream state, transcription and timings', () => {
    const jv = { speaking: false, analyser: () => null }
    render(<LiveWave jv={jv} listening={false} interim="" transcript={[{ q: 'hi', ms: 640 }]} />)
    expect(screen.getByText('STANDBY')).toBeInTheDocument()
    expect(screen.getByText('OFF')).toBeInTheDocument()
    expect(screen.getAllByText('640 ms')).toHaveLength(2)
  })
})

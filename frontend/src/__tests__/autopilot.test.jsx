import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({
  api: vi.fn(),
  download: vi.fn(),
  getApiBase: vi.fn(() => 'http://api.test'),
}))

import { api } from '../lib/api'
import { AutopilotHome } from '../views/autopilot/AutopilotHome'
import { CodeWorkspace } from '../views/autopilot/CodeWorkspace'
import { ModelRouter } from '../views/autopilot/ModelRouter'
import { ProjectView } from '../views/autopilot/ProjectView'
import { Projects } from '../views/autopilot/Projects'

afterEach(() => {
  vi.mocked(api).mockReset()
  sessionStorage.clear()
})

function route(map) {
  vi.mocked(api).mockImplementation((path, init) => {
    for (const [prefix, value] of map) {
      const method = init?.method || 'GET'
      const [m, p] = prefix.includes(' ') ? prefix.split(' ') : ['GET', prefix]
      if (m === method && path.startsWith(p))
        return Promise.resolve(typeof value === 'function' ? value(path, init) : value)
    }
    return Promise.reject(new Error(`unexpected ${init?.method || 'GET'} ${path}`))
  })
}

const AGENTS = [
  { id: 'pm', name: 'Project Manager', role: 'Runs it', working: true },
  { id: 'testing', name: 'Testing Agent', role: 'Tests', working: false },
]
const overview = (patch = {}) => ({
  counts: { total: 3, active: 1, completed: 1, failed_builds: 1, needs_input: 0, archived: 0, agents_working: 1 },
  activity: [project({ status: 'building', running: true, progress: 45, current_task: 'Writing app.js' })],
  recent_events: [
    {
      id: 'e1',
      agent: 'Frontend Developer',
      kind: 'file',
      message: 'Wrote index.html',
      at: new Date().toISOString(),
      project: 'Shop',
    },
  ],
  agents: AGENTS,
  model: { available: false, provider: 'demo', default: null, coding_model: '', note: '' },
  can_exec: true,
  stacks: [{ id: 'static-web', label: 'HTML + CSS + JavaScript website' }],
  pipeline: [],
  ...patch,
})
function project(patch = {}) {
  return {
    id: 'p1',
    name: 'Shop',
    description: 'A candle shop',
    status: 'completed',
    phase: 'deliver',
    progress: 100,
    running: false,
    stack: 'static-web',
    stack_label: 'HTML + CSS + JavaScript website',
    tasks_done: 4,
    tasks_total: 4,
    tokens: 0,
    cost: 0,
    verified: 'Verified: syntax checks passed.',
    updated_at: new Date().toISOString(),
    archived: false,
    preview: true,
    folder: 'projects/shop',
    current_agent: '',
    current_task: '',
    ...patch,
  }
}
const detail = (patch = {}) => ({
  ...project(),
  requirement: 'A candle shop',
  plan: { tasks: [{ id: 't1', title: 'Write index.html', agent: 'frontend', status: 'done' }] },
  questions: [],
  settings: { ask_questions: true, auto_install: false, run_tests: true, max_fix_rounds: 3, model: '' },
  runs: [],
  checkpoints: [],
  can_exec: true,
  pipeline: [{ phase: 'analyze', agent: 'analyst', steps: ['Understand the idea'] }],
  stacks: [{ id: 'static-web', label: 'HTML + CSS + JavaScript website' }],
  ...patch,
})

describe('AI Autopilot', () => {
  it('home shows live counts and activity, and Start Autopilot creates and opens a project', async () => {
    const go = vi.fn()
    route([
      ['/api/autopilot/overview', overview()],
      ['POST /api/autopilot/projects', (_p, init) => ({ ...project({ id: 'new1' }), echo: init.json })],
    ])
    render(<AutopilotHome go={go} />)
    expect(await screen.findByText('Writing app.js · 45%', { exact: false })).toBeInTheDocument()
    expect(screen.getByText('Failed builds')).toBeInTheDocument()
    expect(screen.getByText(/No AI model is connected/)).toBeInTheDocument()
    expect(screen.getByText('Working now')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Project description'), { target: { value: 'A bakery website' } })
    fireEvent.click(screen.getByRole('button', { name: /Start Autopilot/ }))
    await waitFor(() => expect(go).toHaveBeenCalledWith('project', 'new1'))
    const call = vi.mocked(api).mock.calls.find(([p, i]) => p === '/api/autopilot/projects' && i?.method === 'POST')
    expect(call[1].json).toMatchObject({ requirement: 'A bakery website', start: true })
    // roles that may run commands get package installs on by default (they stay inside the project's .deps)
    expect(call[1].json.settings).toMatchObject({ auto_install: true })
  })

  it('a template fills the brief, stack and design style, and the coach suggests what to add', async () => {
    const go = vi.fn()
    route([
      [
        '/api/autopilot/overview',
        overview({
          design_styles: ['Minimalist', 'Modern SaaS'],
          style_palettes: { Minimalist: { background: '#fff', primary: '#111', accent: '#d97706' } },
        }),
      ],
      ['/api/autopilot/projects?', [project({ id: 'r1', name: 'Recent Shop' })]],
      ['POST /api/autopilot/projects', () => project({ id: 'new2' })],
    ])
    render(<AutopilotHome go={go} />)
    expect(await screen.findByText('Recent Shop')).toBeInTheDocument()
    const input = screen.getByLabelText('Project description')
    fireEvent.change(input, { target: { value: 'A shop' } })
    expect(screen.getByRole('button', { name: '+ Who is it for?' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Online store/ }))
    expect(input.value).toMatch(/handmade candles/)
    expect(screen.getByRole('radio', { name: /Website/ })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: 'Minimalist' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('button', { name: /Start Autopilot/ }))
    await waitFor(() => expect(go).toHaveBeenCalledWith('project', 'new2'))
    const call = vi.mocked(api).mock.calls.find(([p, i]) => p === '/api/autopilot/projects' && i?.method === 'POST')
    expect(call[1].json).toMatchObject({ stack: 'static-web', settings: { design_style: 'Minimalist' } })
  })

  it('My Projects lists projects and deletes only after confirmation', async () => {
    let rows = [project(), project({ id: 'p2', name: 'API', status: 'failed', verified: 'Failing: tests.' })]
    route([
      [
        'DELETE /api/autopilot/projects/p2',
        () => {
          rows = rows.filter((r) => r.id !== 'p2')
          return null
        },
      ],
      ['/api/autopilot/projects', () => rows],
    ])
    render(<Projects go={vi.fn()} />)
    expect(await screen.findByText('API')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: 'Completed' }))
    expect(screen.queryByText('API')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: 'All' }))
    const card = screen.getByText('API').closest('article')
    fireEvent.click(within(card).getByRole('button', { name: 'Delete' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete project' }))
    await waitFor(() => expect(screen.queryByText('API')).not.toBeInTheDocument())
  })

  it('project page collects answers for the analyst and saves checkpoints', async () => {
    let answered = null
    route([
      ['/api/autopilot/projects/p1/events', []],
      [
        'POST /api/autopilot/projects/p1/answers',
        (_p, init) => {
          answered = init.json
          return detail()
        },
      ],
      ['POST /api/autopilot/projects/p1/checkpoints', { id: 'c1', label: 'v1' }],
      [
        '/api/autopilot/projects/p1',
        () =>
          answered
            ? detail()
            : detail({
                status: 'needs_input',
                questions: [{ id: 'q1', q: 'Which payment provider?', why: 'checkout', answer: '' }],
              }),
      ],
    ])
    render(<ProjectView id="p1" go={vi.fn()} />)
    fireEvent.change(await screen.findByPlaceholderText('Your answer'), { target: { value: 'Stripe' } })
    fireEvent.click(screen.getByRole('button', { name: /Continue/ }))
    await waitFor(() => expect(answered).toEqual({ answers: { q1: 'Stripe' }, skip: false }))
    fireEvent.click(screen.getByRole('tab', { name: 'Versions' }))
    fireEvent.change(screen.getByLabelText('Checkpoint name'), { target: { value: 'v1' } })
    fireEvent.click(screen.getByRole('button', { name: /Save checkpoint/ }))
    await waitFor(() =>
      expect(vi.mocked(api).mock.calls.some(([p, i]) => p.endsWith('/checkpoints') && i?.json?.label === 'v1')).toBe(
        true,
      ),
    )
  })

  it('code workspace edits and saves a file and runs a terminal command', async () => {
    const writes = []
    route([
      [
        '/api/autopilot/projects/p1/files',
        [
          { path: 'index.html', size: 10 },
          { path: 'js/app.js', size: 5 },
        ],
      ],
      [
        '/api/autopilot/projects/p1/file?path=index.html',
        { path: 'index.html', binary: false, content: '<h1>Hi</h1>' },
      ],
      [
        'PUT /api/autopilot/projects/p1/file',
        (_p, init) => {
          writes.push(init.json)
          return { ok: true }
        },
      ],
      ['/api/autopilot/projects/p1/preview-url', { path: '/api/autopilot/preview/p1/tok/index.html' }],
      ['POST /api/autopilot/projects/p1/exec', { ok: true, exit_code: 0, output: 'v20.0.0', duration_ms: 40 }],
    ])
    render(<CodeWorkspace project={detail()} reload={vi.fn()} />)
    const editor = await screen.findByLabelText('Code editor')
    await waitFor(() => expect(editor.value).toBe('<h1>Hi</h1>'))
    expect(await screen.findByTitle('Live preview')).toHaveAttribute(
      'src',
      'http://api.test/api/autopilot/preview/p1/tok/index.html',
    )
    fireEvent.change(editor, { target: { value: '<h1>Hello</h1>' } })
    fireEvent.keyDown(editor, { key: 's', ctrlKey: true })
    await waitFor(() => expect(writes).toEqual([{ path: 'index.html', content: '<h1>Hello</h1>' }]))
    fireEvent.click(screen.getByRole('tab', { name: /Terminal/ }))
    fireEvent.change(screen.getByLabelText('Command'), { target: { value: 'node --version' } })
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(await screen.findByText('v20.0.0')).toBeInTheDocument()
  })

  it('terminal explains the permission when the role cannot run code', async () => {
    route([
      ['/api/autopilot/projects/p1/files', []],
      ['/api/autopilot/projects/p1/preview-url', { path: '/x' }],
    ])
    render(<CodeWorkspace project={detail({ can_exec: false, preview: false })} reload={vi.fn()} />)
    expect(await screen.findByText(/cannot run commands on this server/)).toBeInTheDocument()
  })

  it('model router shows demo mode honestly and saves a task route when models exist', async () => {
    const tasks = [
      { task: 'coding', label: 'Writing code', prefers: ['advanced'], route: '', model: '', reason: 'demo' },
    ]
    route([
      [
        '/api/autopilot/router',
        { provider: 'demo', models: [], tasks, stats: [], note: 'No model.', can_check: false },
      ],
    ])
    const { unmount } = render(<ModelRouter />)
    expect(await screen.findByText('No AI model connected (demo mode)')).toBeInTheDocument()
    unmount()
    let saved = null
    const models = [{ id: 'llama-3.3-70b', kind: 'advanced', source: 'default' }]
    route([
      [
        'PUT /api/autopilot/router',
        (_p, init) => {
          saved = init.json
          return { provider: 'openai', default: 'llama-3.3-70b', models, tasks, stats: [], can_check: true }
        },
      ],
      [
        '/api/autopilot/router',
        { provider: 'openai', default: 'llama-3.3-70b', models, tasks, stats: [], can_check: true },
      ],
    ])
    render(<ModelRouter />)
    fireEvent.change(await screen.findByLabelText('Model for Writing code'), { target: { value: 'llama-3.3-70b' } })
    fireEvent.click(screen.getByRole('button', { name: /Save/ }))
    await waitFor(() => expect(saved).toEqual({ routes: { coding: 'llama-3.3-70b' } }))
  })
  it('model router shows analytics, recommendations, presets and the setup guide', async () => {
    const tasks = [
      { task: 'coding', label: 'Writing code', prefers: ['advanced'], route: '', model: 'm-fast', reason: 'auto' },
      { task: 'docs', label: 'Documentation', prefers: ['fast'], route: '', model: 'm-fast', reason: 'auto' },
    ]
    const models = [
      { id: 'm-fast', kind: 'fast', source: 'default' },
      { id: 'm-think', kind: 'reasoning', source: 'configured' },
    ]
    const analytics = {
      days: 7,
      totals: {
        calls: 10,
        ok: 9,
        errors: 1,
        success_rate: 90,
        avg_latency_ms: 2400,
        p95_latency_ms: 5000,
        tokens_in: 1000,
        tokens_out: 500,
        cost: 0,
      },
      series: [
        { day: '2026-12-06', calls: 4, errors: 1, tokens: 600 },
        { day: '2026-12-07', calls: 6, errors: 0, tokens: 900 },
      ],
      by_task: [{ task: 'coding', label: 'Writing code', calls: 10, errors: 1, avg_latency_ms: 2400, models: {} }],
      errors: [{ at: new Date().toISOString(), task: 'coding', model: 'm-fast', error: '429 Too Many Requests' }],
      per_model: [],
    }
    let saved = null
    const body = {
      provider: 'openai',
      default: 'm-fast',
      models,
      tasks,
      stats: [
        { model: 'm-fast', calls: 10, errors: 1, avg_latency_ms: 2400, tokens_in: 1000, tokens_out: 500, cost: 0 },
      ],
      analytics,
      insights: [{ level: 'warn', title: 'Rate limits hit recently', detail: 'Free tiers allow few calls.' }],
      can_check: true,
    }
    route([
      [
        'PUT /api/autopilot/router',
        (_p, init) => {
          saved = init.json
          return body
        },
      ],
      ['/api/autopilot/router', body],
    ])
    render(<ModelRouter />)
    expect(await screen.findByText('90%')).toBeInTheDocument()
    expect(screen.getByText('Rate limits hit recently')).toBeInTheDocument()
    expect(screen.getByText('429 Too Many Requests')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /10 in total/ })).toBeInTheDocument()
    expect(screen.getByText('Connect another provider')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Quality first/ }))
    fireEvent.click(screen.getByRole('button', { name: /Save changes/ }))
    await waitFor(() => expect(saved).toEqual({ routes: { coding: 'm-think', docs: 'm-think' } }))
    fireEvent.click(screen.getByRole('button', { name: '7d' }))
    await waitFor(() =>
      expect(vi.mocked(api).mock.calls.some(([p]) => p === '/api/autopilot/router?days=7')).toBe(true),
    )
  })
})

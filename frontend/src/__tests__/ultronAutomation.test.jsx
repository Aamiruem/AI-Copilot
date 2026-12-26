import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({
  api: vi.fn(),
  apiStream: vi.fn((_path, _json, { fallback }) => fallback()),
  currentUser: () => ({ name: 'Aamir Test', role: 'super_admin' }),
}))

import { api } from '../lib/api'
import { UltronAutomation, blockerOf, ringWord, waves } from '../views/ultron/UltronAutomation'

afterEach(() => vi.mocked(api).mockReset())

const agent = (id, name, state, extra = {}) => ({
  id,
  name,
  duty: `${name} duty`,
  view: id,
  state,
  detail: `${name} detail`,
  fix: '',
  ...extra,
})
const HUB = {
  agents: [
    agent('voice', 'Voice Agent', 'online'),
    agent('email', 'Email Agent', 'offline', {
      view: 'altron',
      fix: 'Connect Gmail on ALTRON with a Gmail app password.',
    }),
    agent('whatsapp', 'WhatsApp Agent', 'limited', { view: 'crm', fix: 'Add WHATSAPP_TOKEN on the server.' }),
  ],
  ready: 1,
  total: 3,
  model: 'gemini-3.5-flash',
  halted: false,
  can_stop: true,
  recipes: [
    {
      id: 'research',
      title: 'Research report',
      icon: 'search',
      prompt: 'Research the topic and report.',
      agents: ['research', 'text'],
    },
    {
      id: 'emails',
      title: 'Summarise emails',
      icon: 'mail',
      prompt: 'Summarise my emails.',
      agents: ['email', 'text'],
    },
  ],
}
const JOB = {
  id: 'j1',
  title: 'Plan my launch',
  status: 'completed',
  created_at: new Date().toISOString(),
  duration_ms: 4200,
  result: '## Final report\nAll steps done.',
  plan: [
    { id: 's1', agent: 'ma-research', agent_name: 'Research', task: 'look', depends_on: [] },
    { id: 's2', agent: 'ma-writer', agent_name: 'Writer', task: 'draft', depends_on: [] },
    { id: 's3', agent: 'ma-review', agent_name: 'Reviewer', task: 'check', depends_on: ['s1', 's2'] },
  ],
}

function route(jobs = [JOB]) {
  const calls = []
  let halted = false
  vi.mocked(api).mockImplementation((path, init) => {
    const method = init?.method || 'GET'
    calls.push({ method, path, json: init?.json })
    if (path === '/health') return Promise.resolve({ version: '2.4.2' })
    if (path === '/api/control/health')
      return Promise.resolve({ halt: { on: halted }, resources: { available: false }, workers: [], can_control: true })
    if (method === 'GET' && path === '/api/ultron/automation') return Promise.resolve({ ...HUB, halted })
    if (method === 'GET' && path.startsWith('/api/ultron/automation/jobs')) return Promise.resolve(jobs)
    if (method === 'POST' && path === '/api/ultron/automation/run') {
      if (/emails/.test(init.json.text))
        return Promise.reject(
          Object.assign(new Error('This job needs the Email Agent. No mailbox is connected.'), { status: 409 }),
        )
      return Promise.resolve({ ...JOB, id: 'j2', status: 'queued', title: init.json.text, plan: [] })
    }
    if (path === '/api/integrations')
      return Promise.resolve([
        { key: 'llm', name: 'Language model', category: 'AI', connected: true, detail: 'gemini' },
        { key: 'email', name: 'Email (SMTP)', category: 'Communication', connected: false, detail: '' },
      ])
    if (path === '/api/autopilot/projects')
      return Promise.resolve([{ id: 'p1', name: 'Crop Prediction', stack_label: 'Python', progress: 60 }])
    if (path === '/api/workflows')
      return Promise.resolve([
        { id: 'w1', name: 'Daily briefing', enabled: true },
        { id: 'w2', name: 'Weekly review', enabled: false },
      ])
    if (path === '/api/jobs-stats') return Promise.resolve({ by_status: { completed: 12 } })
    if (method === 'POST' && path === '/api/control/emergency-stop') {
      halted = true
      return Promise.resolve({ ok: true })
    }
    return Promise.reject(new Error(`unexpected ${method} ${path}`))
  })
  return calls
}

describe('waves', () => {
  it('puts independent steps together and dependents after them', () => {
    expect(waves(JOB.plan).map((w) => w.map((s) => s.id))).toEqual([['s1', 's2'], ['s3']])
  })
  it('survives a dependency loop', () => {
    const loop = [
      { id: 'a', depends_on: ['b'] },
      { id: 'b', depends_on: ['a'] },
    ]
    expect(waves(loop).flat()).toHaveLength(2)
  })
})

describe('helpers', () => {
  it('finds the agent a ready-made job cannot run without', () => {
    expect(blockerOf(HUB.recipes[1], HUB.agents).name).toBe('Email Agent')
    expect(blockerOf(HUB.recipes[0], HUB.agents)).toBeUndefined()
  })
  it('names the load of a system ring', () => {
    expect([ringWord(18), ringWord(80), ringWord(95)]).toEqual(['Good', 'Busy', 'High'])
  })
})

describe('UltronAutomation', () => {
  it('does not run a job whose agent is not connected and shows the fix', async () => {
    const calls = route([])
    const go = vi.fn()
    render(<UltronAutomation go={go} />)
    fireEvent.click(await screen.findByRole('button', { name: /Summarise emails/ }))
    expect(screen.getByLabelText('Job for ULTRON').value).toBe('')
    const note = screen.getByRole('status')
    expect(note.textContent).toContain('needs the Email Agent')
    fireEvent.click(within(note).getByRole('button', { name: 'Fix' }))
    expect(go).toHaveBeenCalledWith('altron')
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('shows measured agent states with their fix and opens the right page', async () => {
    route()
    const go = vi.fn()
    render(<UltronAutomation go={go} />)
    expect(await screen.findByText('Email Agent')).toBeTruthy()
    expect(await screen.findByText(/1 of 3 agents ready · thinking with gemini-3\.5-flash/)).toBeTruthy()
    expect(screen.getByText('Connect Gmail on ALTRON with a Gmail app password.')).toBeTruthy()
    expect(screen.getByText('Voice Agent detail')).toBeTruthy()
    const email = screen.getByText('Email Agent').closest('li')
    fireEvent.click(within(email).getByRole('button', { name: 'Fix' }))
    expect(go).toHaveBeenCalledWith('altron')
    const voice = screen.getByText('Voice Agent').closest('li')
    fireEvent.click(within(voice).getByRole('button', { name: 'Open' }))
    expect(go).toHaveBeenCalledWith('voice')
  })

  it('shows the plan in parallel waves and the final report on open', async () => {
    route()
    render(<UltronAutomation go={vi.fn()} />)
    fireEvent.click(await screen.findByText('Plan my launch'))
    expect(screen.getByText('together')).toBeTruthy()
    expect(screen.getByText('Reviewer')).toBeTruthy()
    expect(await screen.findByText('Final report')).toBeTruthy()
    expect(screen.getByText(/4\.2 s/)).toBeTruthy()
  })

  it('sends a recipe job to the orchestrator', async () => {
    const calls = route([])
    render(<UltronAutomation go={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: /Research report/ }))
    expect(screen.getByLabelText('Job for ULTRON').value).toBe('Research the topic and report.')
    fireEvent.click(screen.getByRole('button', { name: /Run/ }))
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')).toEqual({
        method: 'POST',
        path: '/api/ultron/automation/run',
        json: { text: 'Research the topic and report.' },
      }),
    )
  })

  it('turns automation off from the dashboard switch, asks first, and blocks new jobs', async () => {
    const calls = route()
    render(<UltronAutomation go={vi.fn()} />)
    const sw = screen.getByRole('button', { name: 'Automation on or off' })
    await waitFor(() => expect(sw).not.toBeDisabled())
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false)
    fireEvent.click(sw)
    expect(calls.some((c) => c.path === '/api/control/emergency-stop')).toBe(false)
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true)
    fireEvent.click(sw)
    await waitFor(() => expect(calls.some((c) => c.path === '/api/control/emergency-stop')).toBe(true))
    expect(await screen.findByText(/Automation is OFF/)).toBeTruthy()
    expect(screen.getByText('HALTED')).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Run$/ })).toBeDisabled()
  })

  it('opens with the full ULTRON dashboard from real data, above the console', async () => {
    route([])
    const go = vi.fn()
    const onView = vi.fn()
    render(<UltronAutomation go={go} onView={onView} />)
    expect(await screen.findByText('Crop Prediction')).toBeTruthy()
    expect(await screen.findByText('100%')).toBeTruthy() // 12 finished jobs, none failed
    expect(screen.getByTitle('Open YouTube in a new tab')).toHaveAttribute('target', '_blank')
    const nav = screen.getByRole('navigation', { name: 'ULTRON sections' })
    expect(within(nav).getByText('Automation').closest('button')).toHaveAttribute('aria-current', 'page')
    fireEvent.click(within(nav).getByText('Automation')) // already here: scrolls to the console
    expect(onView).not.toHaveBeenCalled()
    fireEvent.click(within(nav).getByText('Home'))
    expect(onView).toHaveBeenCalledWith('dashboard')
    fireEvent.click(within(nav).getByText('PC Control'))
    expect(go).toHaveBeenCalledWith('jiwa')
    expect(screen.getByLabelText('Job for ULTRON')).toBeTruthy()
  })

  it('explains a typed inbox job the server refused', async () => {
    route([])
    render(<UltronAutomation go={vi.fn()} />)
    fireEvent.change(await screen.findByLabelText('Job for ULTRON'), {
      target: { value: 'Summarise my recent emails' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^Run$/ }))
    const note = await screen.findByRole('status')
    expect(note.textContent).toContain('This job needs the Email Agent. No mailbox is connected.')
  })
})

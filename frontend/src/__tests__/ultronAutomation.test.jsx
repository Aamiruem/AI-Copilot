import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({ api: vi.fn() }))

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
  vi.mocked(api).mockImplementation((path, init) => {
    const method = init?.method || 'GET'
    calls.push({ method, path, json: init?.json })
    if (method === 'GET' && path === '/api/ultron/automation') return Promise.resolve(HUB)
    if (method === 'GET' && path.startsWith('/api/ultron/automation/jobs')) return Promise.resolve(jobs)
    if (method === 'POST' && path === '/api/ultron/automation/run')
      return Promise.resolve({ ...JOB, id: 'j2', status: 'queued', title: init.json.text, plan: [] })
    if (method === 'POST' && path === '/api/control/emergency-stop') return Promise.resolve({ ok: true })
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
    expect(screen.getByText(/1/, { selector: '.ua-meter b' })).toBeTruthy()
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

  it('asks before the emergency stop', async () => {
    const calls = route()
    render(<UltronAutomation go={vi.fn()} />)
    const stop = await screen.findByRole('button', { name: /STOP/ })
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false)
    fireEvent.click(stop)
    expect(calls.some((c) => c.path === '/api/control/emergency-stop')).toBe(false)
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true)
    fireEvent.click(stop)
    await waitFor(() => expect(calls.some((c) => c.path === '/api/control/emergency-stop')).toBe(true))
  })
})

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({
  api: vi.fn(),
  apiBlob: vi.fn(),
  apiStream: vi.fn((_path, _json, { fallback }) => fallback()),
  currentUser: () => ({ name: 'Aamir Test', email: 'a@example.test', role: 'super_admin' }),
}))

import { api } from '../lib/api'
import { UltronDashboard, clockParts } from '../views/ultron/UltronDashboard'

afterEach(() => {
  vi.mocked(api).mockReset()
  vi.restoreAllMocks()
})

const HUB = {
  agents: [
    { id: 'voice', state: 'online', detail: '', fix: '' },
    { id: 'text', state: 'online', detail: '', fix: '' },
    { id: 'scheduling', state: 'online', detail: '3 schedules', fix: '' },
    { id: 'email', state: 'offline', detail: '', fix: 'Connect Gmail on ALTRON.' },
    { id: 'whatsapp', state: 'limited', detail: '', fix: 'Add WHATSAPP_TOKEN.' },
  ],
  ready: 3,
  total: 5,
  model: 'gemini-3.5-flash',
  halted: false,
}
const HEALTH = {
  status: 'ok',
  halt: { on: false },
  resources: { available: true, cpu_percent: 21, memory_percent: 48, disk_percent: 63, process_count: 212 },
  workers: [{ state: 'running' }, { state: 'running' }],
  can_control: true,
}

function route({ halted = false } = {}) {
  const calls = []
  let stopped = halted
  vi.mocked(api).mockImplementation((path, init) => {
    const method = init?.method || 'GET'
    calls.push({ method, path, json: init?.json })
    if (path === '/health') return Promise.resolve({ version: '2.4.2' })
    if (path === '/api/control/health') return Promise.resolve({ ...HEALTH, halt: { on: stopped } })
    if (path === '/api/ultron/automation') return Promise.resolve({ ...HUB, halted: stopped })
    if (path === '/api/autopilot/projects')
      return Promise.resolve([
        { id: 'p1', name: 'Shop site', progress: 80 },
        { id: 'p2', name: 'CRM app', progress: 30 },
      ])
    if (path === '/api/workflows')
      return Promise.resolve([
        { id: 'w1', enabled: true },
        { id: 'w2', enabled: false },
      ])
    if (path === '/api/jobs-stats') return Promise.resolve({ by_status: { completed: 9, failed: 1 } })
    if (method === 'POST' && path === '/api/control/emergency-stop') {
      stopped = true
      return Promise.resolve({ ok: true })
    }
    if (method === 'POST' && path === '/api/control/resume') {
      stopped = false
      return Promise.resolve({ ok: true })
    }
    if (method === 'POST' && path === '/api/ultron/command')
      return Promise.resolve({ reply: 'All systems nominal.', kind: 'status', status: 'ok' })
    if (path.startsWith('/api/jarvis')) return Promise.resolve({})
    return Promise.reject(new Error(`unexpected ${method} ${path}`))
  })
  return calls
}

describe('ULTRON main dashboard', () => {
  it('formats the clock', () => {
    const c = clockParts(new Date(2026, 11, 26, 9, 5, 7))
    expect(c.time).toMatch(/05/)
    expect(c.date).toMatch(/2026/)
  })

  it('shows measured data: rings, projects, success rate, automations and agents ready', async () => {
    route()
    render(<UltronDashboard go={vi.fn()} onView={vi.fn()} />)
    expect(await screen.findByText('Shop site')).toBeInTheDocument()
    expect(await screen.findByText('90%')).toBeInTheDocument() // 9 of 10 finished jobs succeeded
    expect(screen.getByText('212 processes running')).toBeInTheDocument()
    expect(screen.getByText(/Agents ready 3 of 5/)).toBeInTheDocument()
    expect(await screen.findByText('ULTRON v2.4.2')).toBeInTheDocument()
    expect(screen.getByText('Hello Aamir! 👋', { exact: false })).toBeInTheDocument()
    // capability ticks follow the agents' real states
    expect(screen.getByText('Voice activated').closest('li')).toHaveClass('ok')
    const auto = screen.getByText('Email triage').closest('li')
    expect(auto).toHaveClass('off')
    expect(auto).toHaveAttribute('title', 'Connect Gmail on ALTRON.')
  })

  it('opens real tools in a new tab and routes the menu', async () => {
    route()
    const go = vi.fn()
    const onView = vi.fn()
    render(<UltronDashboard go={go} onView={onView} />)
    const yt = screen.getByTitle('Open YouTube in a new tab')
    expect(yt).toHaveAttribute('href', 'https://www.youtube.com/')
    expect(yt).toHaveAttribute('target', '_blank')
    expect(yt.getAttribute('rel')).toMatch(/noopener/)
    const nav = screen.getByRole('navigation', { name: 'ULTRON sections' })
    fireEvent.click(within(nav).getByText('Automation'))
    expect(onView).toHaveBeenCalledWith('automation')
    fireEvent.click(within(nav).getByText('PC Control'))
    expect(go).toHaveBeenCalledWith('jiwa')
  })

  it('the automation switch is the real emergency stop and asks first', async () => {
    const calls = route()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<UltronDashboard go={vi.fn()} onView={vi.fn()} />)
    const sw = screen.getByRole('button', { name: 'Automation on or off' })
    await waitFor(() => expect(sw).not.toBeDisabled())
    expect(sw).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(sw)
    expect(confirm).toHaveBeenCalled()
    expect(calls.some((c) => c.path === '/api/control/emergency-stop')).toBe(false)
    confirm.mockReturnValue(true)
    fireEvent.click(sw)
    await waitFor(() => expect(sw).toHaveAttribute('aria-pressed', 'false'))
    expect(calls.find((c) => c.path === '/api/control/emergency-stop').method).toBe('POST')
    fireEvent.click(sw) // turning it back on needs no confirmation
    await waitFor(() => expect(sw).toHaveAttribute('aria-pressed', 'true'))
    expect(calls.some((c) => c.path === '/api/control/resume')).toBe(true)
  })

  it('chat goes to ULTRON and shows the reply; Lock PC asks first', async () => {
    const calls = route()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<UltronDashboard go={vi.fn()} onView={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('Message ULTRON'), { target: { value: 'status report' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(await screen.findByText('All systems nominal.')).toBeInTheDocument()
    expect(calls.find((c) => c.path === '/api/ultron/command').json.text).toBe('status report')
    fireEvent.click(screen.getByText('Lock PC'))
    expect(confirm).toHaveBeenCalledWith('Lock this PC now?')
    expect(calls.filter((c) => c.path === '/api/ultron/command')).toHaveLength(1)
  })
})

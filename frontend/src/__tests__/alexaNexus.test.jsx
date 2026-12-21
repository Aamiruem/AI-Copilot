import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({
  api: vi.fn(),
  apiBlob: vi.fn(),
  apiStream: vi.fn((_path, _json, { fallback }) => fallback()), // like an older server: one plain answer
}))

import { api } from '../lib/api'
import { AlexaNexus } from '../views/alexa/AlexaNexus'

afterEach(() => {
  vi.mocked(api).mockReset()
  sessionStorage.clear()
  localStorage.clear()
})

function route(map) {
  const calls = []
  vi.mocked(api).mockImplementation((path, init) => {
    const method = init?.method || 'GET'
    calls.push({ method, path, json: init?.json })
    for (const [prefix, value] of map) {
      const [m, p] = prefix.includes(' ') ? prefix.split(' ') : ['GET', prefix]
      if (m === method && path.startsWith(p))
        return Promise.resolve(typeof value === 'function' ? value(path, init) : value)
    }
    return Promise.reject(new Error(`unexpected ${method} ${path}`))
  })
  return calls
}

const BOOT = { owner: 'Test', greeting: "Good morning, Test. I'm Alexa.", model: 'gemini-2.5-flash', voice: {} }
const series = Array.from({ length: 14 }, (_, i) => ({
  day: `2026-12-${String(8 + i).padStart(2, '0')}`,
  requests: i === 13 ? 3 : 0,
  finished: i === 13 ? 1 : 0,
}))
const DASH = {
  days: 14,
  today: '2026-12-21',
  series,
  totals: { requests: 3, finished: 1 },
  previous: { requests: 1, finished: 0 },
  counts: { memories: 2, documents: 4, reminders: 1, open_tasks: 3, approvals: 0, unread: 0, running: 1 },
  jobs: [{ status: 'completed', count: 5 }],
  by_kind: [
    { kind: 'chat', count: 2 },
    { kind: 'reminder', count: 1 },
  ],
  reminders: [{ id: 't1', title: 'prepare for your interview', due: '2030-01-01T03:30:00+00:00', overdue: false }],
  recent: [{ id: 'l1', at: '2026-12-21T05:00:00Z', text: 'open chrome', kind: 'open', status: 'ok', source: 'voice' }],
  services: [{ name: 'Language model', ok: true, detail: 'gemini-2.5-flash' }],
}
const base = [
  ['/api/nexus/boot', BOOT],
  ['/api/jarvis/settings', { voice: { personalize: true } }],
  ['/api/jarvis/voices', { personas: [{ id: 'gemini_female' }] }],
  ['/api/tasks', []],
  ['/api/jiwa/pulse', { where: 'This PC', cpu: 12, cores: 8, memory: { percent: 40, used_gb: 6, total_gb: 16 } }],
]

describe('Alexa page', () => {
  it('sends a request in the chosen mode and shows the answer in the conversation', async () => {
    const calls = route([
      ...base,
      ['POST /api/nexus/command', { kind: 'chat', status: 'done', reply: 'Opening Chrome now.' }],
    ])
    render(<AlexaNexus go={vi.fn()} />)
    expect(await screen.findByText('gemini-2.5-flash')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: /Research/ }))
    fireEvent.change(screen.getByLabelText('Ask Alexa'), { target: { value: 'Hey Nexus, open Chrome' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(await screen.findByText('Opening Chrome now.')).toBeTruthy()
    const sent = calls.find((c) => c.path === '/api/nexus/command')
    expect(sent.json).toMatchObject({ text: 'Hey Nexus, open Chrome', focus: 'research', source: 'text' })
    expect(localStorage.getItem('alexa.mode')).toBe('research')
  })

  it('shows the dashboard from the account’s own numbers, with a table view of the chart', async () => {
    route([...base, ['/api/nexus/dashboard', DASH]])
    sessionStorage.setItem('alexa.tab', 'dashboard')
    render(<AlexaNexus go={vi.fn()} />)
    expect(await screen.findByText('Activity over time')).toBeTruthy()
    expect(screen.getByText('+2 vs before')).toBeTruthy()
    expect(screen.getByText('prepare for your interview')).toBeTruthy()
    expect(screen.getByText('open chrome')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show table' }))
    const table = screen.getAllByRole('table')[0]
    expect(within(table).getAllByRole('row')).toHaveLength(15) // header + 14 days
  })

  it('edits memories and adds a reminder', async () => {
    const calls = route([
      ...base,
      ['/api/memories', [{ id: 'm1', kind: 'preference', content: 'Short answers', created_at: '' }]],
      ['PATCH /api/memories/m1', { id: 'm1', kind: 'preference', content: 'Very short answers', created_at: '' }],
      ['POST /api/tasks', (_p, init) => ({ id: 't9', status: 'open', ...init.json })],
      ['PUT /api/jarvis/settings', (_p, init) => ({ voice: init.json.voice })],
    ])
    sessionStorage.setItem('alexa.tab', 'memory')
    render(<AlexaNexus go={vi.fn()} />)
    expect(await screen.findByText('Short answers')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Edit memory' }))
    fireEvent.change(screen.getByLabelText('Edit memory'), { target: { value: 'Very short answers' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Very short answers')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Reminder'), { target: { value: 'Call mom' } })
    fireEvent.change(screen.getByLabelText('When'), { target: { value: '2030-01-02T09:00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(await screen.findByText('Call mom')).toBeTruthy()
    const post = calls.find((c) => c.method === 'POST' && c.path === '/api/tasks')
    expect(post.json.due).toBe(new Date('2030-01-02T09:00').toISOString())

    fireEvent.click(screen.getByRole('checkbox', { name: 'Use memories in answers' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true))
    expect(calls.find((c) => c.method === 'PUT').json.voice.personalize).toBe(false)
  })
})

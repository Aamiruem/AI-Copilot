import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { api, apiStream } from '../lib/api'
import { deskVia, jiwaInstant } from '../lib/desktopAgents'
import { bridgeGet } from '../lib/pcSource'
import { friendlyGreeting, JiwaAI, withPc } from '../views/jiwa-ai/JiwaAI'

const desk = vi.hoisted(() => ({ status: null }))
vi.mock('../lib/api', async (original) => ({ ...(await original()), api: vi.fn(), apiStream: vi.fn() }))
vi.mock('../lib/pcSource', async (original) => ({ ...(await original()), bridgeGet: vi.fn() }))
vi.mock('../lib/desktopAgents', async (original) => ({
  ...(await original()),
  deskVia: vi.fn(() => 'bridge'),
  jiwaInstant: vi.fn(),
  jiwaAction: vi.fn(() => Promise.resolve({ ok: true })),
  useDeskStatus: () => ({ status: desk.status, error: '', refresh: vi.fn() }),
}))
vi.mock('../lib/jarvisVoice', async (original) => ({
  ...(await original()),
  useJarvisVoice: () => ({
    speak: async () => {},
    speakStream: () => ({ push: () => {}, end: () => {}, cancel: () => {}, finished: Promise.resolve() }),
    stop: vi.fn(),
    unlock: vi.fn(),
    speaking: false,
  }),
}))

const PULSE = {
  where: 'Cloud server',
  cpu: 16,
  cores: 8,
  memory: { percent: 60, used_gb: 18, total_gb: 30 },
  disk: { percent: 80, free_gb: 76 },
  processes: 2,
  uptime_s: 5000,
}
const AGENTS = {
  model: 'm',
  halted: false,
  ready: 1,
  total: 2,
  greeting: '',
  agents: [
    { id: 'core', name: 'JIWA Core', duty: 'd', view: 'agent-control', state: 'online', detail: '', running: 0 },
    { id: 'computer', name: 'Computer Agent', duty: 'd', view: 'jiwa', state: 'limited', detail: '', running: 0 },
  ],
}
const STARTER = {
  id: 'daily-briefing',
  name: 'Daily briefing',
  description: 'Every morning',
  trigger: 'daily',
  daily_time: '08:30',
  steps: [{ title: 'a', prompt: 'b', agent: 'scheduling' }],
  starter: true,
}
let flows
beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('jiwa.speak', 'off')
  vi.clearAllMocks()
  flows = []
  desk.status = { access: { enabled: true }, jiwa: { installed: true, running: true, instant: true } }
  Element.prototype.scrollTo = vi.fn()
  vi.mocked(deskVia).mockReturnValue('bridge')
  vi.mocked(jiwaInstant).mockResolvedValue(null)
  vi.mocked(bridgeGet).mockResolvedValue({
    cpu: { percent: 91, per_core: [90, 92] },
    mem: { percent: 70, used_gb: 11, total_gb: 16 },
    system_disk: { percent: 99, free_gb: 3 },
    processes: 300,
    uptime_h: 2,
  })
  vi.mocked(api).mockImplementation(async (url, opts) => {
    if (url.includes('/jiwa/boot')) return { greeting: 'Hello, Boss! What next?', report: null }
    if (url.includes('/jiwa/agents')) return AGENTS
    if (url.includes('/jiwa/pulse')) return PULSE
    if (url.includes('/workflow-templates')) return [STARTER, { ...STARTER, id: 'x', name: 'Other', starter: false }]
    if (url === '/api/workflows' && opts?.method === 'POST') flows = [{ ...opts.json, id: 'w1', enabled: true }]
    if (url === '/api/workflows/w1') flows = [opts.json]
    if (url === '/api/workflows') return flows
    if (url.includes('/home/summary')) return { tasks: { open: 0, due: [] }, approvals_pending: 2, automations: [] }
    if (url.includes('/ultron/log')) return { items: [] }
    if (url.includes('/jobs-stats')) return { by_status: {}, running_now: 0, concurrency: 2 }
    if (url.includes('/jobs')) return []
    return {}
  })
})
const chat = () => within(screen.getByLabelText('Talk to JIWA'))

it('shows this PC, not the cloud server, and counts the Computer agent as ready when the PC is connected', async () => {
  render(<JiwaAI go={vi.fn()} />)
  expect(await screen.findByText('This PC right now')).toBeInTheDocument()
  expect(await screen.findByText('91%')).toBeInTheDocument()
  expect(screen.getByText('2 of 2 agents ready')).toBeInTheDocument()
  expect(screen.getByText('PC connected')).toBeInTheDocument()
  expect(await screen.findByText('You have 2 approvals waiting. Tell me what to do first.')).toBeInTheDocument()
})

it('starts work from a picture card, as JIWA, with PC and AI parts at the same time', async () => {
  vi.mocked(jiwaInstant).mockResolvedValue({ reply: 'Opening Google Chrome.', status: 'ok' })
  vi.mocked(apiStream).mockResolvedValue({ kind: 'chat', status: 'ok', reply: 'It is Wednesday.' })
  render(<JiwaAI go={vi.fn()} />)
  fireEvent.click(await screen.findByText('Two things at once'))
  expect(await chat().findByText('Opening Google Chrome.')).toBeInTheDocument()
  expect(await chat().findByText('It is Wednesday.')).toBeInTheDocument()
  expect(vi.mocked(apiStream).mock.calls[0][0]).toBe('/api/jiwa/command/stream')
  fireEvent.click(screen.getByText('New conversation'))
  expect(screen.getByText('Plan my day')).toBeInTheDocument()
})

it('switches an automation on and off for the person’s own time zone', async () => {
  render(<JiwaAI go={vi.fn()} />)
  const toggle = await screen.findByRole('switch', { name: 'Daily briefing' })
  expect(screen.queryByRole('switch', { name: 'Other' })).toBeNull()
  fireEvent.click(toggle)
  await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'))
  expect(flows[0]).toMatchObject({ daily_time: '08:30', utc_offset_minutes: -new Date().getTimezoneOffset() })
  await waitFor(() => expect(toggle).toBeEnabled())
  fireEvent.click(toggle)
  await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'))
})

it('does page commands at once, without the server', async () => {
  const go = vi.fn()
  render(<JiwaAI go={go} />)
  const ask = (t) => {
    fireEvent.change(screen.getByLabelText('Your request'), { target: { value: t } })
    fireEvent.click(screen.getByLabelText('Send'))
  }
  await act(async () => ask('open the tasks page'))
  expect(go).toHaveBeenCalledWith('tasks')
  await act(async () => ask('Hey JIWA, developer mode'))
  expect(localStorage.getItem('jiwa.focus')).toBe('developer')
  expect(apiStream).not.toHaveBeenCalled()
})

it('keeps the hello and drops the setup report from the greeting', () => {
  expect(friendlyGreeting('Hello, A! I verified 31 systems. What next?')).toBe('Hello, A! What next?')
  expect(withPc(AGENTS, null)).toBe(AGENTS)
})

it('follows a job for the agents in the conversation until its result is there', async () => {
  localStorage.setItem('jiwa.focus', 'autonomous')
  vi.mocked(deskVia).mockReturnValue('api')
  const task = { id: 'j1', title: 'plan a trip', status: 'queued', result: '', error: '' }
  vi.mocked(apiStream).mockResolvedValue({ kind: 'task', status: 'pending', reply: 'Objective accepted.', task })
  const base = vi.mocked(api).getMockImplementation()
  vi.mocked(api).mockImplementation(async (url, opts) =>
    url === '/api/jobs/j1' ? { ...task, status: 'completed', result: 'Trip is planned.' } : base(url, opts),
  )
  render(<JiwaAI go={vi.fn()} />)
  fireEvent.change(screen.getByLabelText('Your request'), { target: { value: 'plan a trip' } })
  fireEvent.click(screen.getByLabelText('Send'))
  expect(await chat().findByText('Waiting for a free agent')).toBeInTheDocument()
  expect(await chat().findByText('Trip is planned.', {}, { timeout: 6000 })).toBeInTheDocument()
  expect(chat().getByText('Finished')).toBeInTheDocument()
})

it('does not turn talk in the room into agent jobs, but takes a request that says JIWA', async () => {
  let rec
  window.SpeechRecognition = class {
    constructor() {
      rec = this
    }
    start() {}
    stop() {}
    abort() {}
  }
  localStorage.setItem('jiwa.focus', 'autonomous')
  localStorage.setItem('jiwa.listen', 'always')
  vi.mocked(deskVia).mockReturnValue('api')
  vi.mocked(apiStream).mockResolvedValue({ kind: 'chat', status: 'ok', reply: 'Done.' })
  const hear = (transcript) =>
    act(async () =>
      rec.onresult({ resultIndex: 0, results: [Object.assign([{ transcript, confidence: 0.95 }], { isFinal: true })] }),
    )
  try {
    render(<JiwaAI go={vi.fn()} />)
    await screen.findByText('This PC right now')
    await hear('Kitna chilla rahe hai')
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Is this a job for me?')
    await hear('haan') // more talk in the room is not a yes
    expect(apiStream).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('No'))
    await hear('Jiwa, plan my week')
    await waitFor(() => expect(apiStream).toHaveBeenCalledTimes(1))
    expect(vi.mocked(apiStream).mock.calls[0][1].text).toBe('plan my week')
  } finally {
    delete window.SpeechRecognition
  }
})

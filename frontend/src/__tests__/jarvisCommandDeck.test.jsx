import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({ api: vi.fn(), can: vi.fn(() => true), currentUser: () => ({ name: 'Tony Stark' }) }))
vi.mock('../lib/toast', () => ({ toast: { ok: vi.fn(), err: vi.fn() } }))

import { api, can } from '../lib/api'
import { toast } from '../lib/toast'
import { CommandCenter } from '../views/jarvis/CommandCenter'
import { PrivacyPanel, ShortcutsDialog } from '../views/jarvis/CommandDeck'
import { SAY, activeTasks, approvalText, deckCommand, healthScore, sayNow } from '../views/jarvis/deckVoice'
import { useControl } from '../views/jarvis/useControl'

const HUD = {
  host: {
    cpu: 31,
    cores: [20],
    mem: { percent: 62, used: 1, total: 2 },
    disk: { percent: 40, used: 1, total: 2 },
    net: { sent: 10, recv: 10 },
    uptime_s: 7200,
    battery: { percent: 80, plugged: true },
  },
  engines: { cloud: { ok: true, model: 'gemini-2.5-flash' }, local: { ok: false, models: [] } },
  tasks: { counts: { running: 1 }, items: [{ id: 'j1', title: 'Sort leads', status: 'running', agent: 'crm' }] },
  activity: [{ id: 't1', engine: 'builtin', query: 'what time is it', reply: 'Noon', latency_ms: 3 }],
  today: { requests: 10, local: 2, instant: 5, avg_ms: 420 },
  monitors: { total: 0, alerts: ['Shop site'] },
  notifications: [],
  reminders: 0,
  workers: [],
  halt: { on: false },
  approvals: 2,
}
const DECK = {
  schedule: [{ time: '16:30', title: 'Call Northwind', kind: 'task', ref: 'a' }],
  next: { id: 'k1', title: 'Finish the report', why: 'high priority, due today' },
  waiting: [
    { id: 'p1', tool: 'send_email', arguments: { to: 'sam@example.com', subject: 'Hi' } },
    { id: 'p2', tool: 'run_command', arguments: { command: 'x'.repeat(400) } },
  ],
  services: [
    { id: 'web_search', name: 'Web search', on: true, detail: 'duckduckgo', view: 'integrations' },
    { id: 'mailbox', name: 'Mailbox', on: false, detail: '', view: 'altron' },
  ],
}
const soon = () => new Date(Date.now() + 3600e3).toISOString()
let calls
beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('jarvis.view', 'command')
  calls = []
  vi.mocked(can).mockReturnValue(true)
  vi.mocked(api).mockImplementation(async (path, opts) => {
    calls.push([path, opts?.method || 'GET', opts?.json])
    if (path === '/api/jarvis/hud') return structuredClone(HUD)
    if (path === '/api/jarvis/command') return DECK
    if (path === '/api/jarvis/weather')
      return { ok: true, place: 'Delhi', temp: 18, sky: 'partly cloudy', credit: 'Open-Meteo.com (CC BY 4.0)' }
    if (path === '/api/jarvis/computer/status') return { enabled: true, local: true }
    if (path === '/api/jarvis/computer/history') return { items: [{ id: 'u1', moved: 7 }] }
    if (path === '/api/jarvis/computer/organize/u1/undo') return { restored: 7, failed: [] }
    if (path === '/api/tasks')
      return [
        {
          id: 'k1',
          title: 'Finish the report',
          status: 'open',
          due: soon(),
          created_at: new Date(Date.now() - 3600e3).toISOString(),
        },
      ]
    if (path.startsWith('/api/approvals/')) return { status: 'executed', result: '' }
    return {}
  })
})
afterEach(() => vi.clearAllMocks())

function show(extra = {}) {
  const p = {
    jv: { speaking: false, speak: vi.fn(), stop: vi.fn() },
    status: { state: 'idle', handsFree: false, wakeWord: 'Jarvis' },
    send: vi.fn(),
    listen: vi.fn(),
    go: vi.fn(),
    openTab: vi.fn(),
    onMic: vi.fn(),
    setWakeNeeded: vi.fn(),
    updatePrefs: vi.fn(),
    takeControl: vi.fn(),
    onHelp: vi.fn(),
    prefs: { autonomy: 2, muted: false },
    lastExchange: null,
    ...extra,
  }
  render(<CommandCenter {...p} />)
  return p
}
const did = (path, method = 'POST') => calls.filter((c) => c[0] === path && c[1] === method)

describe('JARVIS command center', () => {
  it('is the first layout and shows live data in every panel', async () => {
    show()
    expect(screen.getByRole('tab', { name: 'Command Center' })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByText('Call Northwind')).toBeInTheDocument()
    expect(screen.getByText('100%')).toBeInTheDocument() // health
    expect(screen.getByText('Best next step: Finish the report')).toBeInTheDocument()
    expect(screen.getByText('Sort leads')).toBeInTheDocument()
    expect(screen.getByText('Monitor: Shop site')).toBeInTheDocument()
    expect(screen.getByText('1 of 2')).toBeInTheDocument()
    expect(screen.getByText(/Delhi 18°C, partly cloudy/)).toBeInTheDocument()
    expect(screen.getByText('instant · 3 ms')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Mailbox/ })).toHaveTextContent('Not connected')
  })

  it('approves only what it shows completely, and declines', async () => {
    const p = show()
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' })) // one: the long command has no Approve
    await waitFor(() => expect(did('/api/approvals/p1/decision')[0][2]).toEqual({ approved: true }))
    fireEvent.click(screen.getByRole('button', { name: 'Read all of it' }))
    expect(p.go).toHaveBeenCalledWith('approvals')
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Decline' })[1]).toBeEnabled())
    fireEvent.click(screen.getAllByRole('button', { name: 'Decline' })[1])
    await waitFor(() => expect(did('/api/approvals/p2/decision')[0][2]).toEqual({ approved: false }))
  })

  it('says when an approved action failed', async () => {
    const base = vi.mocked(api).getMockImplementation()
    vi.mocked(api).mockImplementation(async (path, o) =>
      path.startsWith('/api/approvals/') ? { status: 'failed', result: 'mail server refused' } : base(path, o),
    )
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(toast.err).toHaveBeenCalledWith('It was approved but failed: mail server refused'))
  })

  it('adds and finishes tasks, cancels a job and undoes a tidy-up', async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Mark Finish the report done' }))
    await waitFor(() => expect(did('/api/tasks/k1', 'PATCH')[0][2]).toEqual({ status: 'done' }))
    fireEvent.click(screen.getByRole('button', { name: 'New' }))
    fireEvent.change(screen.getByLabelText('Task title'), { target: { value: 'Buy milk' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(did('/api/tasks')[0][2]).toEqual({ title: 'Buy milk', due: '' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Sort leads' }))
    await waitFor(() => expect(did('/api/jobs/j1/action')[0][2]).toEqual({ action: 'cancel' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(did('/api/jarvis/computer/organize/u1/undo')).toHaveLength(1))
  })

  it('runs the console bar and the emergency controls', async () => {
    const p = show()
    await screen.findByText('Call Northwind')
    fireEvent.click(screen.getByRole('button', { name: 'Talk to JARVIS' }))
    expect(p.listen).toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Command'), { target: { value: '/help' } })
    fireEvent.submit(screen.getByLabelText('Command').closest('form'))
    expect(p.send).toHaveBeenCalledWith('/help')
    fireEvent.click(screen.getByRole('switch', { name: 'Auto-approve' }))
    expect(p.updatePrefs).toHaveBeenCalledWith({ autonomy: 1 })
    fireEvent.click(screen.getByRole('switch', { name: 'Speak' }))
    expect(p.jv.stop).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('switch', { name: 'Free hand' }))
    expect(p.setWakeNeeded).toHaveBeenCalledWith(true)
    expect(p.onMic).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Take control' }))
    expect(p.takeControl).toHaveBeenCalledWith(true)
    fireEvent.click(screen.getByRole('button', { name: 'Emergency stop' }))
    await waitFor(() => expect(did('/api/control/emergency-stop')).toHaveLength(1))
  })

  it('hides the emergency stop from people who may not use it, and shows when you have control', async () => {
    vi.mocked(can).mockReturnValue(false)
    show({ held: { ids: [], running: 1 } })
    await screen.findByText('Call Northwind')
    expect(screen.queryByRole('button', { name: 'Emergency stop' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Give back control' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(/1 job was already running/)).toBeInTheDocument()
    expect(screen.getByText('You have control. JARVIS is waiting.')).toBeInTheDocument()
  })

  it('lists commands that run when pressed, and offers the three privacy modes', () => {
    const send = vi.fn()
    const onClose = vi.fn()
    render(<ShortcutsDialog send={send} onClose={onClose} />)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '“Take control”' }))
    expect(send).toHaveBeenCalledWith('Take control')
    expect(onClose).toHaveBeenCalled()
    const setPrivacy = vi.fn()
    render(<PrivacyPanel privacy="redacted" setPrivacy={setPrivacy} />)
    expect(screen.getByRole('radio', { name: /Redact secrets/ })).toBeChecked()
    fireEvent.click(screen.getByRole('radio', { name: /This computer only/ }))
    expect(setPrivacy).toHaveBeenCalledWith('local_only')
  })
})

describe('voice commands of the page', () => {
  it.each([
    ['emergency stop', 'estop'],
    ['take control', 'hold'],
    ['let me take over', 'hold'],
    ['give back control', 'release'],
    ['approve it', 'decide', true],
    ['decline that request', 'decide', false],
    ['what needs me', 'waiting'],
    ['show shortcuts', 'help'],
    ['what can i say', 'help'],
    ['auto approve off', 'auto', false],
    ['turn on auto-approve', 'auto', true],
    ['free hand on', 'free', true],
    ['disable hands free mode', 'free', false],
    ['voice replies off', 'speak', false],
    ['privacy this computer only', 'privacy', 'local_only'],
    ['privacy redact secrets', 'privacy', 'redacted'],
    ['set privacy mode to standard', 'privacy', 'cloud_first'],
    ['show the mainframe', 'layout', 'mainframe'],
    ['show command center', 'layout', 'command'],
    ['run a system scan', 'tab', 'doctor'],
    ['open voice center', 'tab', 'voice'],
    ['open jarvis settings please', 'tab', 'settings'],
  ])('%s', (low, what, value) => {
    expect(deckCommand(low)).toEqual(value === undefined ? { do: what } : { do: what, value })
  })

  it.each([
    'take control of my finances and make a plan',
    'approve the budget proposal for march',
    'what is standard deviation',
    'standard',
    'open youtube',
    'open settings',
    'open constructor',
    'stop',
    'explain how to give back control to users',
  ])('leaves “%s” to JARVIS', (low) => expect(deckCommand(low)).toBeNull())

  it('starts whole, harmless commands early, never an approval or a privacy change', () => {
    expect(['take control', 'check my tasks', 'show shortcuts'].every(sayNow)).toBe(true)
    expect(['approve it', 'privacy standard', 'open', 'what should i'].some(sayNow)).toBe(false)
  })

  it('lists only phrases the page or JARVIS really knows', () => {
    const page = SAY.find(([g]) => g === 'This page')[1].concat(SAY.find(([g]) => g === 'Privacy')[1])
    for (const s of page) expect(deckCommand(s.toLowerCase().replace(/[?!.]+$/, '')), s).not.toBeNull()
  })
})

describe('the numbers', () => {
  it('explains the health score', () => {
    expect(healthScore(HUD)).toEqual({ score: 100, why: [] })
    const bad = structuredClone(HUD)
    bad.host.mem.percent = 96
    bad.halt.on = true
    expect(healthScore(bad, false)).toEqual({
      score: 30,
      why: ['memory 96% full', 'no internet connection', 'emergency stop is on'],
    })
    expect(healthScore(null).score).toBeNull()
  })

  it('sorts tasks by due time and shows how much of the time has passed', () => {
    const now = new Date('2026-12-31T12:00:00')
    const t = activeTasks(
      [
        { id: 'a', title: 'none', status: 'open', due: '' },
        { id: 'b', title: 'half', status: 'open', due: '2026-12-31T14:00:00', created_at: '2026-12-31T10:00:00' },
        { id: 'c', title: 'late', status: 'open', due: '2026-12-30T14:00:00', created_at: '2026-12-29T10:00:00' },
        { id: 'd', title: 'done', status: 'done', due: '' },
      ],
      now,
    )
    expect(t.map((x) => [x.title, x.pct, x.late])).toEqual([
      ['late', 100, true],
      ['half', 50, false],
      ['none', null, false],
    ])
  })

  it('marks an approval that is too long to show', () => {
    expect(approvalText({ tool: 'send_email', arguments: { to: 'a@b.co', cc: '' } })).toEqual({
      title: 'Send email',
      detail: 'to: a@b.co',
      complete: true,
    })
    expect(approvalText({ tool: 'x', arguments: { body: 'y'.repeat(200) } }).complete).toBe(false)
  })
})

describe('take control', () => {
  const jobs = (path, o) => {
    if (path === '/api/jobs?status=queued') return [{ id: 'q1' }, { id: 'q2' }]
    if (path === '/api/jobs?status=running') return [{ id: 'r1' }]
    if (path === '/api/jobs/q2/action' && o.json.action === 'pause') throw new Error('it started')
    return {}
  }
  it('is quiet at once, pauses waiting jobs, and resumes only those', async () => {
    const seen = []
    vi.mocked(api).mockImplementation(async (path, o) => {
      seen.push([path, o?.json?.action])
      return jobs(path, o)
    })
    const quiet = vi.fn()
    const { result, unmount } = renderHook(() => useControl({ quiet }))
    await act(() => result.current.takeControl(true))
    expect(quiet).toHaveBeenCalled()
    expect(result.current.held).toEqual({ ids: ['q1'], running: 1 })
    unmount()
    const again = renderHook(() => useControl({ quiet })) // a reload keeps it
    expect(again.result.current.held.ids).toEqual(['q1'])
    seen.length = 0
    await act(() => again.result.current.takeControl(false))
    expect(seen).toEqual([['/api/jobs/q1/action', 'resume']])
    expect(again.result.current.held).toBeNull()
    expect(localStorage.getItem('jarvis.held')).toBeNull()
  })

  it('reports exactly what the emergency stop reached', async () => {
    vi.mocked(can).mockReturnValue(false)
    const { result } = renderHook(() => useControl({ quiet: vi.fn() }))
    expect(await result.current.stopEverything()).toMatch(/Publishing is stopped, but background work is not/)
    vi.mocked(can).mockReturnValue(true)
    expect(await result.current.stopEverything()).toMatch(/^Emergency stop is on/)
    vi.mocked(api).mockRejectedValue(new Error('offline'))
    await expect(result.current.stopEverything()).rejects.toThrow('offline')
  })
})

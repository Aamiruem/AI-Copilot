import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({
  api: vi.fn(),
  apiBlob: vi.fn(),
  apiStream: vi.fn((_path, _json, { fallback }) => fallback()), // like an older server: one plain answer
}))
vi.mock('../lib/vision/engine', () => ({
  useVisionEngine: () => ({ ui: { status: 'off' }, start: vi.fn(), stop: vi.fn(), render: vi.fn() }),
}))

import { api } from '../lib/api'
import { talkedOver, warpCurve } from '../lib/jarvisVoice'
import { openingOf, spokenForm } from '../views/ultron/ultronTalk'
import { UltronDeck } from '../views/ultron/UltronDeck'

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

const STATUS = {
  pc: { enabled: false, reason: 'Computer control is off.' },
  lights: { connected: false, lights: [], reason: 'No smart lights connected.' },
  scenes: [
    { key: 'crimson', label: 'Crimson alert' },
    { key: 'cyan', label: 'Coding cyan' },
  ],
  modes: [],
  gestures: { fist: 'lock the pc', swipe_right: 'next song' },
  macros: 0,
  memories: 0,
  log: [
    {
      id: 'l1',
      source: 'voice',
      kind: 'status',
      text: 'status report',
      reply: 'Good evening, Boss.',
      status: 'ok',
      hud: 'COGNITION',
      created_at: '2026-12-10T10:00:00Z',
    },
  ],
}
const PLAN = {
  mode: 'coding',
  name: 'Developer Matrix',
  hud: 'CODE',
  about: 'VS Code and a terminal, GitHub…',
  examples: ['Ultron, aaj mere coding ka man hai'],
  pc: false,
  steps: [
    { id: 'app:vscode', kind: 'app', label: 'Open vscode', ok: false, why: 'Computer control is off.' },
    {
      id: 'url:https://github.com',
      kind: 'url',
      label: 'Open GitHub',
      url: 'https://github.com',
      ok: true,
      where: 'browser',
    },
    { id: 'scene:cyan', kind: 'scene', label: 'Room lighting: cyan', ok: false, why: 'No smart lights connected.' },
  ],
}

describe('ULTRON conversation', () => {
  const LONG = `# SQL joins\n\nA join combines rows from two tables. You pick how to treat rows without a match.\n\n${'Details. '.repeat(90)}`

  it('says a short answer in full, and only the opening of a long written one', () => {
    expect(spokenForm('Volume is at **40**.', true)).toBe('Volume is at 40.')
    expect(spokenForm(LONG, true)).toBe(
      'A join combines rows from two tables. You pick how to treat rows without a match. The full answer is on your screen.',
    )
    expect(openingOf('# SQL joins\n\nA join combines rows from', false)).toBe('') // still being written
  })

  it('tells the user talking over him from his own voice coming back', () => {
    const said = 'Your next meeting starts at four and the report is ready'
    expect(talkedOver('wait show me tomorrow instead', said)).toBe(true)
    expect(talkedOver('meeting starts at four', said)).toBe(false) // echo
    expect(talkedOver('okay', said)).toBe(false) // one word proves nothing
    expect(talkedOver('such a horse buddy thing', 'Sir aapka din kaafi busy hai aaj')).toBe(false) // misheard Hinglish
  })
})

describe('ULTRON command deck', () => {
  it('sends a Hinglish command, shows the mode plan and engages only the ticked steps', async () => {
    const opened = vi.spyOn(window, 'open').mockReturnValue({})
    let engaged = null
    const calls = route([
      ['/api/jarvis/settings', { voice: { engine: 'browser', muted: true } }],
      ['/api/ultron/status', STATUS],
      [
        'POST /api/ultron/command',
        () => ({ kind: 'mode', status: 'pending', hud: 'CODE', reply: 'Developer Matrix ready.', plan: PLAN }),
      ],
      [
        'POST /api/ultron/modes/coding/engage',
        (_p, init) => {
          engaged = init.json
          return {
            mode: 'coding',
            name: 'Developer Matrix',
            hud: 'CODE',
            summary: 'Developer Matrix engaged: 1 of 1 steps done.',
            results: [{ ...PLAN.steps[1], status: 'done', detail: 'Opened in your browser.' }],
            client: [PLAN.steps[1]],
          }
        },
      ],
    ])
    render(<UltronDeck go={vi.fn()} />)
    expect(await screen.findByText('Good evening, Boss.')).toBeInTheDocument()
    expect(screen.getByText(/PC controls are off here/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Command for ULTRON'), {
      target: { value: 'Ultron, aaj mere coding ka man hai' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send command' }))
    expect(await screen.findByText('Developer Matrix ready.')).toBeInTheDocument()
    expect(calls.find((c) => c.path === '/api/ultron/command').json.text).toBe('Ultron, aaj mere coding ka man hai')
    // unavailable steps are disabled and explain why
    const vscode = screen.getByRole('checkbox', { name: /Open vscode/ })
    expect(vscode).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: /Open GitHub/ })).toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: /Engage/ }))
    await waitFor(() => expect(engaged).toEqual({ steps: ['url:https://github.com'] }))
    expect(await screen.findByText('Developer Matrix engaged: 1 of 1 steps done.')).toBeInTheDocument()
    expect(opened).toHaveBeenCalledWith('https://github.com', '_blank', 'noopener,noreferrer')
    opened.mockRestore()
  })

  it('forges a tool from a description and lists it', async () => {
    let saved = null
    const macros = []
    route([
      ['/api/jarvis/settings', { voice: {} }],
      ['/api/ultron/status', STATUS],
      ['/api/ultron/forge', () => ({ macros })],
      [
        'POST /api/ultron/forge/parse',
        () => ({
          steps: [
            { kind: 'app', arg: 'vscode', label: 'Open vscode' },
            { kind: 'url', arg: 'https://github.com', label: 'Open github.com' },
          ],
        }),
      ],
      [
        'POST /api/ultron/forge',
        (_p, init) => {
          saved = init.json
          macros.push({ id: 'm1', name: init.json.name, trigger: init.json.trigger, steps: [], runs: 0 })
          return macros[0]
        },
      ],
    ])
    render(<UltronDeck go={vi.fn()} />)
    fireEvent.click(screen.getByRole('tab', { name: /Forge/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Build steps' }))
    expect(await screen.findByText('Open github.com')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Forge tool/ }))
    await waitFor(() =>
      expect(saved).toEqual({
        name: 'Launch sequence',
        trigger: 'launch sequence',
        steps: [
          { kind: 'app', arg: 'vscode' },
          { kind: 'url', arg: 'https://github.com' },
        ],
      }),
    )
    const list = await screen.findByText('Launch sequence')
    expect(within(list.closest('li')).getByRole('button', { name: /Run/ })).toBeInTheDocument()
  })

  it('explains Genesis setup when no lights are connected and shows the gesture map', async () => {
    route([
      ['/api/jarvis/settings', { voice: {}, vision: {} }],
      ['/api/ultron/status', STATUS],
    ])
    render(<UltronDeck go={vi.fn()} />)
    await screen.findByText('Good evening, Boss.')
    fireEvent.click(screen.getByRole('tab', { name: /Genesis/ }))
    expect(screen.getByText('Connect your lights')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Crimson alert/ })).toBeDisabled()
    fireEvent.click(screen.getByRole('tab', { name: /Gestures/ }))
    expect(screen.getByText('Closed fist')).toBeInTheDocument()
    expect(screen.getByText('→ lock the pc')).toBeInTheDocument()
  })

  it('greets the owner, runs the system check and shows multi-task results', async () => {
    const REPORT = {
      where: 'Cloud server',
      ok: 2,
      warn: 1,
      fail: 1,
      total: 4,
      actions: ['Internet: Check Wi-Fi or the network cable.'],
      sections: [
        {
          title: 'Network & data',
          checks: [
            { check: 'Internet', status: 'fail', detail: 'offline', fix: 'Check Wi-Fi or the network cable.' },
            { check: 'Database', status: 'ok', detail: 'sqlite', fix: '' },
          ],
        },
        {
          title: 'Connected services',
          checks: [{ check: 'Gmail', status: 'warn', detail: 'No mailbox is connected.', fix: '' }],
        },
      ],
    }
    route([
      ['/api/jarvis/settings', { voice: { muted: true } }],
      ['/api/ultron/status', STATUS],
      [
        '/api/ultron/boot',
        (p) => ({
          owner: 'Aamir',
          greeting: 'Good evening, Aamir. Welcome back. I am ULTRON, your personal AI assistant.',
          report: p.includes('check=true') ? REPORT : null,
        }),
      ],
      [
        'POST /api/ultron/command',
        () => ({
          kind: 'multi',
          status: 'pending',
          hud: 'SEARCH',
          reply: 'Sir, I handled 2 tasks: 1 completed, 1 need your attention.',
          parts: [
            { q: 'check my emails', kind: 'email', status: 'blocked', reply: 'Sir, no mailbox is connected.' },
            { q: 'status report', kind: 'status', status: 'ok', reply: 'Good evening, Sir.' },
          ],
          client: [],
        }),
      ],
    ])
    render(<UltronDeck go={vi.fn()} />)
    expect(await screen.findByText(/Good evening, Aamir\. Welcome back/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Replay greeting/ })).toBeInTheDocument()
    // listening is automatic: "Always on" is the default, no button press needed
    expect(screen.getByRole('radio', { name: 'Always on' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Hide greeting' }))
    expect(screen.queryByText(/Welcome back/)).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Command for ULTRON'), {
      target: { value: 'check my emails and status report' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send command' }))
    expect(await screen.findByText('Sir, no mailbox is connected.')).toBeInTheDocument()
    expect(within(document.querySelector('.ud-parts')).getByText('status report')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: /System check/ }))
    expect(await screen.findByText('Recommended actions')).toBeInTheDocument()
    expect(screen.getByText('Internet: Check Wi-Fi or the network cable.')).toBeInTheDocument()
    expect(screen.getByText('This device · browser')).toBeInTheDocument()
    expect(screen.getByText('Connected services')).toBeInTheDocument()
  })

  it('warp curve is a symmetric soft clip', () => {
    const c = warpCurve(10, 101)
    expect(c[50]).toBeCloseTo(0)
    expect(c[100]).toBeCloseTo(1)
    expect(c[0]).toBeCloseTo(-1)
    expect(c[75]).toBeGreaterThan(0.5) // x = 0.5 is pushed up: saturation
  })
})

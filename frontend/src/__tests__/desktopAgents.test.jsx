import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { autoLinkThisPc, stepText, unlinkThisPc } from '../lib/desktopAgents'
import { FreefallPage } from '../views/desktop/FreefallPage'
import { JiwaPage } from '../views/desktop/JiwaPage'

vi.mock('../lib/api', async (original) => ({
  ...(await original()),
  api: vi.fn(),
  freshAccessToken: vi.fn(async () => 'online-token'),
}))

const ON = { enabled: true, flag: true, local: true, hosted: false, reason: '' }
const HOSTED = { enabled: false, flag: false, local: false, hosted: true, reason: 'This is the online site.' }
// an online server from before it reported `hosted`: not this PC either, so the bridge is still used
const OLD_ONLINE = { enabled: false, flag: false, local: false, reason: 'This is the online site.' }
const JIWA = { installed: true, dir: 'C:\\Users\\me\\jiwa', running: true, pid: 1, key: true }
const FF = { installed: true, dir: 'C:\\Users\\me\\freefall', key: true, planner: null, stt: null, running: false }
const status = (over = {}) => ({ access: ON, jiwa: JIWA, freefall: { ...FF, history: [] }, ...over })

function route(table) {
  api.mockImplementation(async (url, opts = {}) => {
    const key = `${opts.method || 'GET'} ${url.split('?')[0]}`
    const answer = table[key]
    if (!answer) throw new Error(`unexpected ${key}`)
    return typeof answer === 'function' ? answer(url, opts) : answer
  })
}

const realFetch = globalThis.fetch
beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
})
afterEach(() => {
  globalThis.fetch = realFetch
  vi.restoreAllMocks()
})

describe('Jiwa page', () => {
  const base = {
    'GET /api/desktop-agents/status': status(),
    'GET /api/desktop-agents/apps': { apps: ['Notepad', 'Google Chrome', 'Zoom Workplace'] },
    'GET /api/jiwa/pulse': () => Promise.reject(new Error('later')),
  }
  const INSTANT = 'POST /api/desktop-agents/jiwa/instant'
  const COMMAND = 'POST /api/desktop-agents/jiwa/command'
  const ask = (value) => {
    fireEvent.change(screen.getByLabelText('Command for Jiwa'), { target: { value } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  }
  beforeEach(() => localStorage.setItem('jiwa.pcSpeak', 'off'))

  it('does a one-click command directly, without the Jiwa app', async () => {
    const texts = []
    route({
      ...base,
      [INSTANT]: (_url, { json }) => (
        texts.push(json.text), { instant: true, status: 'ok', reply: 'Volume set to 40%.' }
      ),
    })
    render(<JiwaPage go={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Apps' }))
    fireEvent.click(screen.getByRole('button', { name: 'Volume 40' }))
    expect(await screen.findByText('Volume set to 40%.')).toBeInTheDocument()
    expect(texts).toEqual(['volume 40'])
    fireEvent.click(screen.getByRole('button', { name: 'Apps' }))
    fireEvent.click((await screen.findAllByRole('button', { name: 'Notepad' }))[0]) // from the PC's own list of apps
    await waitFor(() => expect(texts).toEqual(['volume 40', 'open Notepad']))
    expect(JSON.parse(localStorage.getItem('jiwa.recentApps'))).toEqual(['Notepad'])
  })

  it('moves around the page and works its switches by words, with nothing sent to the PC', async () => {
    const bar = 'POST /api/desktop-agents/jiwa/bar'
    route({
      ...base,
      'GET /api/desktop-agents/status': status({ jiwa: { ...JIWA, bar: false } }),
      'GET /api/desktop-agents/jiwa/flows': {
        flows: [{ id: 'f1', name: 'Morning setup', input_names: [], inputs: {} }],
        templates: [],
        runs: [],
        active: null,
      },
      'POST /api/desktop-agents/jiwa/flows/f1/run': { id: 'r1' },
      [bar]: { ok: true, message: 'ok' },
    })
    render(<JiwaPage go={vi.fn()} />)
    await screen.findByText('What shall we do today?')
    const done = (url) => api.mock.calls.filter(([u]) => u.endsWith(url)).length
    ask('floating bar on')
    expect(await screen.findByText('Floating bar on.')).toBeInTheDocument()
    ask('run the morning workflow')
    expect(await screen.findByText('Morning setup started.')).toBeInTheDocument()
    ask('light mode')
    expect(document.documentElement.dataset.theme).toBe('light')
    ask('show activity')
    expect(screen.getByRole('heading', { name: 'Activity' })).toBeInTheDocument()
    expect([done('/jiwa/bar'), done('/flows/f1/run'), done('/jiwa/instant'), done('/jiwa/command')]).toEqual([
      1, 1, 0, 0,
    ])
  })

  it('does a spoken command before the browser has finished the phrase, once', async () => {
    let rec
    window.webkitSpeechRecognition = class {
      constructor() {
        rec = this
      }
      start() {}
      stop() {}
      abort() {}
    }
    try {
      const texts = []
      route({
        ...base,
        [INSTANT]: (_url, { json }) => (texts.push(json.text), { instant: true, status: 'ok', reply: 'Volume set.' }),
      })
      render(<JiwaPage go={vi.fn()} />)
      fireEvent.click(await screen.findByRole('button', { name: 'Enable “Hey Jiwa”' }))
      expect(screen.getByText('Hands-free')).toBeInTheDocument()
      const heard = (transcript, isFinal) =>
        act(async () =>
          rec.onresult({ resultIndex: 0, results: [Object.assign([{ transcript, confidence: 0.9 }], { isFinal })] }),
        )
      await heard('hey jiwa volume 40', false)
      await waitFor(() => expect(texts).toEqual(['volume 40']))
      await heard('Hey Jiwa, volume 40', true)
      expect(await screen.findByText('Volume set.')).toBeInTheDocument()
      expect(texts).toEqual(['volume 40'])
    } finally {
      delete window.webkitSpeechRecognition
    }
  })

  it('hands work on the screen to Jiwa and follows it until it ends', async () => {
    let state = 'running'
    route({
      ...base,
      'GET /api/desktop-agents/status': () =>
        status({ jiwa: { ...JIWA, task: { id: 4, state, text: 'Form filled.' } } }),
      [INSTANT]: { instant: false },
      [COMMAND]: { ok: true, message: 'Jiwa is working', task: { state: 'running', id: 4 } },
    })
    render(<JiwaPage go={vi.fn()} />)
    await screen.findByText('What shall we do today?')
    ask('is form ko bhar do')
    expect(await screen.findByText('Working on it…')).toBeInTheDocument()
    state = 'done'
    expect(await screen.findByText('Form filled.', {}, { timeout: 5000 })).toBeInTheDocument()
    expect(api.mock.calls.filter(([u]) => u.endsWith('/jiwa/command'))).toHaveLength(1)
  })

  it('never repeats a command that failed on the way, and says what went wrong', async () => {
    route({ ...base, [INSTANT]: () => Promise.reject(new Error('Your PC did not answer in time.')) })
    render(<JiwaPage go={vi.fn()} />)
    await screen.findByText('What shall we do today?')
    ask('notepad kholo')
    expect(await screen.findByText('Your PC did not answer in time.')).toBeInTheDocument()
    expect(api.mock.calls.some(([u]) => u.endsWith('/jiwa/command'))).toBe(false)
  })

  it('starts a closed Jiwa quietly once, unless that is switched off', async () => {
    const wake = 'POST /api/desktop-agents/jiwa/wake'
    const closed = status({ jiwa: { ...JIWA, running: false } })
    const calls = () => api.mock.calls.filter(([u]) => u.endsWith('/jiwa/wake')).length
    route({ ...base, 'GET /api/desktop-agents/status': closed, [wake]: { ok: true, message: 'ready' } })
    const { unmount } = render(<JiwaPage go={vi.fn()} />)
    await waitFor(() => expect(calls()).toBe(1))
    unmount()
    localStorage.setItem('jiwa.autoStart', 'off')
    localStorage.removeItem('copilot.desk.last')
    render(<JiwaPage go={vi.fn()} />)
    await screen.findByText(/Jiwa is closed/)
    expect(calls()).toBe(1)
  })

  it('works from the online site through the PC bridge, with the online sign-in', async () => {
    route({ 'GET /api/desktop-agents/status': { access: HOSTED } })
    const calls = []
    globalThis.fetch = vi.fn(async (url, init) => {
      calls.push([url, init])
      const body = url.endsWith('/status')
        ? status({ access: { ...ON, bridge: true } })
        : url.endsWith('/apps')
          ? { apps: [] }
          : { instant: true, status: 'ok', reply: 'Numbers are on.' }
      return new Response(JSON.stringify(body), { status: 200 })
    })
    render(<JiwaPage go={vi.fn()} />)
    expect(await screen.findByText('This PC connected')).toBeInTheDocument()
    expect(calls[0][0]).toBe('http://127.0.0.1:8765/bridge/desk/status')
    expect(calls[0][1].headers.Authorization).toBe('Bearer online-token')
    expect(calls[0][1].headers['X-Autopilot-Api']).toBeTruthy()
    ask('show numbers')
    expect(await screen.findByText('Numbers are on.')).toBeInTheDocument()
    const sent = calls.find(([u]) => u.endsWith('/bridge/desk/jiwa/instant'))[1]
    expect(sent.method).toBe('POST')
    expect(JSON.parse(sent.body)).toEqual({ text: 'show numbers' })
  })

  it('on the online site without the bridge, says to start Autopilot on this PC (not to edit .env)', async () => {
    route({ 'GET /api/desktop-agents/status': { access: OLD_ONLINE } })
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64)') // the PC
    render(<JiwaPage go={vi.fn()} />)
    expect(await screen.findByText('Start Autopilot on this PC')).toBeInTheDocument()
    expect(screen.queryByText(/JARVIS_ALLOW_COMPUTER_CONTROL/)).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Open Autopilot on this PC/ })).toHaveAttribute(
      'href',
      'http://127.0.0.1:5173/app/jiwa',
    )
    expect(screen.queryByLabelText('Command for Jiwa')).not.toBeInTheDocument()
  })

  it('shows setup steps when Jiwa is not installed', async () => {
    route({ 'GET /api/desktop-agents/status': status({ jiwa: { ...JIWA, installed: false } }) })
    render(<JiwaPage go={vi.fn()} />)
    expect(await screen.findByText('Jiwa is not installed on this PC')).toBeInTheDocument()
  })
})

describe('Jiwa workflows', () => {
  const step = (text, over = {}) => ({
    kind: 'command',
    text,
    seconds_to_wait: 5,
    timeout: 90,
    retries: 0,
    on_fail: 'stop',
    ...over,
  })
  const FLOW = {
    id: 'f1',
    name: 'Quick note',
    steps: [step('Notepad kholo'), step('likho {{note}}')],
    inputs: { note: '' },
    input_names: ['note'],
    trigger: 'manual',
    interval_minutes: 60,
    daily_time: '09:00',
    weekdays: [],
    enabled: true,
    next_run_at: null,
    last_status: '',
    runs_count: 0,
  }
  const TEMPLATE = { ...FLOW, id: 'music', name: 'Study music', description: 'Plays music', steps: [step('play')] }
  const RUN = {
    id: 'r1',
    flow_id: 'f1',
    name: 'Quick note',
    reason: 'manual',
    status: 'waiting',
    message: '',
    started_at: '2026-12-21T10:00:00Z',
    steps: [
      { ...step('Notepad kholo'), state: 'done', result: 'Done', tries: 1, seconds: 2 },
      { ...step('Check it', { kind: 'approve' }), state: 'waiting', result: '', tries: 0, seconds: 0 },
    ],
  }
  const openTab = async () => {
    render(<JiwaPage go={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Tasks' }))
  }

  it('asks for the inputs, runs, and continues after an approval', async () => {
    let active = null
    route({
      'GET /api/desktop-agents/status': status(),
      'GET /api/desktop-agents/jiwa/flows': () => ({ flows: [FLOW], templates: [], runs: [], active }),
      'POST /api/desktop-agents/jiwa/flows/f1/run': () => (active = RUN),
      'POST /api/desktop-agents/jiwa/flow-runs/r1/answer': () => ((active = null), RUN),
    })
    await openTab()
    fireEvent.click(await screen.findByRole('button', { name: 'Run' }))
    fireEvent.change(screen.getByLabelText('note'), { target: { value: 'Call Asha' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }))
    expect(api).toHaveBeenCalledWith(
      '/api/desktop-agents/jiwa/flows/f1/run',
      expect.objectContaining({ json: { inputs: { note: 'Call Asha' } } }),
    )
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        '/api/desktop-agents/jiwa/flow-runs/r1/answer',
        expect.objectContaining({ json: { yes: true } }),
      ),
    )
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument())
  })

  it('builds a scheduled workflow from an example and shows what the server refuses', async () => {
    let refuse = true
    const saved = []
    route({
      'GET /api/desktop-agents/status': status(),
      'GET /api/desktop-agents/jiwa/flows': { flows: [], templates: [TEMPLATE], runs: [], active: null },
      'POST /api/desktop-agents/jiwa/flows': (url, { json }) => {
        if (refuse) throw new Error('Give a value for: topic.')
        saved.push(json)
        return { ...FLOW, ...json }
      },
    })
    await openTab()
    fireEvent.click(await screen.findByRole('button', { name: /Study music/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Add wait' }))
    fireEvent.click(screen.getByRole('button', { name: 'Move step 2 up' }))
    fireEvent.change(screen.getByLabelText('Step 2 Command'), { target: { value: 'search {{topic}}' } })
    fireEvent.change(screen.getByLabelText('When it runs'), { target: { value: 'daily' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sun' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save workflow' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Give a value for: topic.')
    refuse = false
    fireEvent.change(screen.getByLabelText('topic'), { target: { value: 'AI' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save workflow' }))
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0]).toMatchObject({ trigger: 'daily', weekdays: [0, 1, 2, 3, 4, 5], inputs: { topic: 'AI' } })
    expect(saved[0].steps.map((s) => s.kind)).toEqual(['wait', 'command'])
    expect(saved[0]).not.toHaveProperty('id')
    expect(await screen.findByRole('heading', { name: 'Workflows' })).toBeInTheDocument()
  })
})

describe('Freefall page', () => {
  it('starts a dry run, shows the steps, and asks before a risky step', async () => {
    const now = Date.now() / 1000
    const running = {
      id: 'r1',
      task: 'Fill in my form',
      live: false,
      state: 'running',
      result: '',
      started: now,
      last: 3,
      confirm: null,
      lines: [
        { n: 1, kind: 'say', text: 'task: Fill in my form' },
        { n: 2, kind: 'cmd', t: 0.5, text: 'cmd 1.1  press win' },
        { n: 3, kind: 'detail', text: '  gate: allow | obs=500' },
      ],
    }
    const asking = {
      ...running,
      last: 4,
      lines: [{ n: 4, kind: 'cmd', t: 0.9, text: 'cmd 1.2  press return' }],
      confirm: { text: 'press return (the focused element is unknown).', at: now },
    }
    const done = {
      ...running,
      state: 'done',
      ended: now + 3,
      result: 'done after 1 turn(s)',
      last: 6,
      lines: [
        { n: 5, kind: 'confirm', text: '› You answered No.' },
        { n: 6, kind: 'result', text: 'result: done after 1 turn(s)' },
      ],
    }
    let view = { run: null }
    route({
      'GET /api/desktop-agents/status': status(),
      'GET /api/desktop-agents/freefall/run': () => view,
      'POST /api/desktop-agents/freefall/run': running,
      'POST /api/desktop-agents/freefall/answer': done,
    })
    render(<FreefallPage go={vi.fn()} />)
    fireEvent.click(await screen.findByRole('radio', { name: 'Dry-run' }))
    expect(screen.getByText(/Nothing is clicked or typed/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Task for Freefall'), { target: { value: 'Fill in my form' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        '/api/desktop-agents/freefall/run',
        expect.objectContaining({ json: { task: 'Fill in my form', live: false, voice: false } }),
      ),
    )
    expect((await screen.findAllByText('Press Windows key')).length).toBeGreaterThan(0)
    expect(screen.queryByText(/gate: allow/)).not.toBeInTheDocument() // plumbing hidden by default
    view = { run: asking }
    expect(await screen.findByRole('alertdialog', {}, { timeout: 3000 })).toHaveTextContent('press return')
    expect(screen.getByText('Waiting for you')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        '/api/desktop-agents/freefall/answer',
        expect.objectContaining({ json: { yes: false } }),
      ),
    )
    expect(await screen.findByText('Done.')).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(localStorage.getItem('copilot.freefall.live')).toBe('0')
  })

  it('defaults to Drive with the stop hint, and can stop a running task', async () => {
    const running = {
      id: 'r2',
      task: 'x',
      live: true,
      state: 'running',
      result: '',
      started: Date.now() / 1000,
      last: 0,
      lines: [],
      confirm: null,
    }
    route({
      'GET /api/desktop-agents/status': status(),
      'GET /api/desktop-agents/freefall/run': { run: running },
      'POST /api/desktop-agents/freefall/stop': { ...running, state: 'stopped' },
    })
    render(<FreefallPage go={vi.fn()} />)
    expect(await screen.findByText(/press Esc twice/)).toBeInTheDocument()
    const stop = await screen.findByRole('button', { name: /Stop/ })
    await act(async () => fireEvent.click(stop))
    expect(api).toHaveBeenCalledWith('/api/desktop-agents/freefall/stop', expect.objectContaining({ method: 'POST' }))
  })

  it('queues a task while one runs and starts it when the first finishes', async () => {
    let state = 'running'
    const first = {
      id: 'r1',
      task: 'First task',
      live: true,
      state: 'running',
      result: '',
      started: Date.now() / 1000,
      last: 0,
      lines: [],
      confirm: null,
    }
    const posts = []
    route({
      'GET /api/desktop-agents/status': status(),
      'GET /api/desktop-agents/freefall/run': () => ({ run: { ...first, state } }),
      'POST /api/desktop-agents/freefall/run': (url, opts) => {
        posts.push(opts.json)
        return { ...first, id: 'r2', task: opts.json.task }
      },
    })
    render(<FreefallPage go={vi.fn()} />)
    await screen.findByRole('button', { name: /Stop/ })
    fireEvent.change(screen.getByLabelText('Task for Freefall'), { target: { value: 'Second task' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add to queue' }))
    expect(within(screen.getByRole('region', { name: 'Up next' })).getByText('Second task')).toBeInTheDocument()
    expect(posts).toEqual([]) // waits for the running task
    state = 'done'
    await waitFor(() => expect(posts).toEqual([{ task: 'Second task', live: true, voice: false }]), { timeout: 5000 })
    expect(JSON.parse(localStorage.getItem('copilot.freefall.queue'))).toEqual([])
  })

  it('shows a task stuck in another Autopilot window and stops it from here', async () => {
    let busy = true
    route({
      'GET /api/desktop-agents/status': () => status({ freefall: { ...FF, elsewhere: busy, history: [] } }),
      'GET /api/desktop-agents/freefall/run': { run: null },
      'POST /api/desktop-agents/freefall/stop': () => {
        busy = false
        return { stopped_elsewhere: 1, released: [] }
      },
    })
    render(<FreefallPage go={vi.fn()} />)
    expect(await screen.findByText('Busy in another window')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Stop that task/ })))
    expect(api).toHaveBeenCalledWith('/api/desktop-agents/freefall/stop', expect.objectContaining({ method: 'POST' }))
    expect(await screen.findByText('Ready')).toBeInTheDocument()
  })

  it('hears the task through the browser microphone and starts it as text', async () => {
    let rec
    class FakeRecognition {
      constructor() {
        rec = this
      }
      start() {
        setTimeout(() => this.onstart?.(), 0)
      }
      stop() {
        this.onend?.()
      }
      abort() {
        this.onend?.()
      }
    }
    window.webkitSpeechRecognition = FakeRecognition
    try {
      route({
        'GET /api/desktop-agents/status': status(),
        'GET /api/desktop-agents/freefall/run': { run: null },
        'POST /api/desktop-agents/freefall/run': (url, opts) => ({
          id: 'v1',
          task: opts.json.task,
          live: false,
          state: 'done',
          result: 'ok',
          started: Date.now() / 1000,
          ended: Date.now() / 1000,
          last: 0,
          lines: [],
          confirm: null,
        }),
      })
      render(<FreefallPage go={vi.fn()} />)
      await screen.findByText('Ready')
      await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Speak task' })))
      await waitFor(() => expect(rec).toBeTruthy())
      const result = Object.assign([{ transcript: 'notepad kholo', confidence: 0.9 }], { isFinal: true })
      await act(async () => {
        rec.onresult?.({ resultIndex: 0, results: [result] })
        rec.onend?.()
      })
      await waitFor(() =>
        expect(api).toHaveBeenCalledWith(
          '/api/desktop-agents/freefall/run',
          expect.objectContaining({ json: { task: 'notepad kholo', live: true, voice: false } }),
        ),
      )
    } finally {
      delete window.webkitSpeechRecognition
    }
  })

  it('points to AI Models when no Gemini key is connected', async () => {
    const go = vi.fn()
    route({
      'GET /api/desktop-agents/status': status({ freefall: { ...FF, key: false, history: [] } }),
      'GET /api/desktop-agents/freefall/run': { run: null },
    })
    render(<FreefallPage go={go} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Connect it on AI Models' }))
    expect(go).toHaveBeenCalledWith('models')
    expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled()
  })
})

describe('Freefall steps', () => {
  it('reads like a person, and hides plumbing', () => {
    expect(stepText('cmd 1.1  press win')).toBe('Press Windows key')
    expect(stepText('cmd 1.5  press return')).toBe('Press Enter')
    expect(stepText('cmd 2.1  press cmd+c')).toBe('Press Ctrl + C')
    expect(stepText('cmd 1.3  type "calculator"')).toBe('Type "calculator"')
    expect(stepText('cmd 1.3  click 640 360')).toBe('Click')
    expect(stepText('cmd 1.4  type "hello\\n"')).toBe('Type "hello" and press Enter')
    expect(stepText('cmd 1.2  box 650 444 83 22 "Open Notepad"')).toBe('Found "Open Notepad"')
    expect(stepText('cmd 1.2  wait 500')).toBeNull()
    expect(stepText('cmd 1.6  done "ok"')).toBeNull()
  })
})

describe('from any device (PC relay)', () => {
  const noBridge = () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
  }

  it('runs Freefall on the linked PC through the online server', async () => {
    noBridge()
    const sent = []
    route({
      'GET /api/desktop-agents/status': { access: HOSTED },
      'GET /api/pc-relay/links': { links: [{ id: 'l1', name: 'Desk PC', online: true }] },
      'POST /api/pc-relay/call': (url, opts) => {
        sent.push(opts.json)
        const { path } = opts.json
        if (path === '/status') return { status: 200, body: status({ access: { ...ON, bridge: true } }) }
        if (path.startsWith('/freefall/run') && opts.json.method === 'GET') return { status: 200, body: { run: null } }
        if (path === '/freefall/run')
          return { status: 409, body: { detail: 'Freefall is already working on a task in another window.' } }
        throw new Error(`unexpected relay ${path}`)
      },
    })
    render(<FreefallPage go={vi.fn()} />)
    expect(await screen.findByText('Desk PC')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Task for Freefall'), { target: { value: 'Open Notepad' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    await waitFor(() => expect(sent.some((j) => j.path === '/freefall/run' && j.method === 'POST')).toBe(true))
    const run = sent.find((j) => j.path === '/freefall/run' && j.method === 'POST')
    expect(run.body).toEqual({ task: 'Open Notepad', live: true, voice: false })
    expect(run.timeout).toBe(90)
    expect(localStorage.getItem('copilot.desk.last')).toContain('"via":"relay"')
  })

  it('says the PC is offline when it is linked but not connected', async () => {
    noBridge()
    route({
      'GET /api/desktop-agents/status': { access: HOSTED },
      'GET /api/pc-relay/links': { links: [{ id: 'l1', name: 'Desk PC', online: false }] },
    })
    render(<FreefallPage go={vi.fn()} />)
    expect(await screen.findByText('Your PC is offline')).toBeInTheDocument()
    expect(screen.getByText(/Desk PC is linked but not connected/)).toBeInTheDocument()
  })

  it('on a phone with nothing linked yet, says to open the site once on the PC', async () => {
    noBridge()
    route({ 'GET /api/desktop-agents/status': { access: HOSTED }, 'GET /api/pc-relay/links': { links: [] } })
    render(<FreefallPage go={vi.fn()} />)
    expect(await screen.findByText('Link your PC once')).toBeInTheDocument()
    expect(screen.getByText(/The PC links itself within a few seconds/)).toBeInTheDocument()
    expect(screen.queryByText('Start Autopilot on this PC')).toBeNull()
  })

  it('on a Windows computer without the bridge, says how to start Autopilot (it then links itself)', async () => {
    noBridge()
    const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')
    route({ 'GET /api/desktop-agents/status': { access: HOSTED }, 'GET /api/pc-relay/links': { links: [] } })
    render(<FreefallPage go={vi.fn()} />)
    expect(await screen.findByText('Start Autopilot on this PC')).toBeInTheDocument()
    expect(screen.getByText(/this PC links itself/)).toBeInTheDocument()
    ua.mockRestore()
  })

  describe('links this PC by itself', () => {
    const WIN = {
      nav: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131' },
      host: 'ai-copilot.example',
    }
    const bridgeWith = (info, calls) => {
      globalThis.fetch = vi.fn(async (url, init) => {
        calls.push(`${init?.method || 'GET'} ${new URL(url).pathname}`)
        const body = url.endsWith('/relay/link') ? { linked: true, name: 'My PC', connected: true } : info
        return new Response(JSON.stringify(body), { status: 200 })
      })
    }

    it('links when the bridge here answers and is not linked, once a day', async () => {
      const calls = []
      bridgeWith({ linked: false }, calls)
      route({ 'POST /api/pc-relay/links': { id: 'l9', token: 'pcl_abc' } })
      const info = await autoLinkThisPc(WIN)
      expect(info).toEqual({ linked: true, name: 'My PC', connected: true })
      expect(api).toHaveBeenCalledWith('/api/pc-relay/links', { method: 'POST', json: { name: 'My PC' } })
      expect(calls).toEqual(['GET /bridge/desk/relay', 'POST /bridge/desk/relay/link'])
      expect(await autoLinkThisPc(WIN)).toBeNull() // not again today
      expect(calls).toHaveLength(2)
    })

    it('does nothing on a phone, on the PC’s own app, when already linked, or after you unlinked', async () => {
      const calls = []
      bridgeWith({ linked: true, connected: true }, calls)
      route({ 'POST /api/pc-relay/links/l1/delete': {} })
      expect(await autoLinkThisPc({ ...WIN, nav: { userAgent: 'Mozilla/5.0 (Linux; Android 14) Mobile' } })).toBeNull()
      expect(await autoLinkThisPc({ ...WIN, host: '127.0.0.1' })).toBeNull()
      expect(calls).toEqual([])
      expect(await autoLinkThisPc(WIN)).toBeNull() // already linked
      expect(api).not.toHaveBeenCalledWith('/api/pc-relay/links', expect.anything())
      localStorage.clear()
      await unlinkThisPc('l1')
      calls.length = 0
      expect(await autoLinkThisPc(WIN)).toBeNull() // you unlinked here: it never links by itself again
      expect(calls).toEqual([])
    })

    it('does nothing when this computer has no bridge', async () => {
      noBridge()
      expect(await autoLinkThisPc(WIN)).toBeNull()
      expect(api).not.toHaveBeenCalled()
    })

    it('links as soon as Autopilot is started, even when the bridge was down earlier the same day', async () => {
      noBridge()
      expect(await autoLinkThisPc(WIN)).toBeNull()
      bridgeWith({ linked: false }, [])
      route({ 'POST /api/pc-relay/links': { id: 'l9', token: 'pcl_abc' } })
      expect(await autoLinkThisPc(WIN)).toMatchObject({ linked: true })
    })
  })

  it('draws at once from the last status on this device, then refreshes', async () => {
    localStorage.setItem('copilot.desk.last', JSON.stringify({ via: 'api', status: status(), at: Date.now() }))
    api.mockImplementation(() => new Promise(() => {})) // the network has not answered yet
    render(<FreefallPage go={vi.fn()} />)
    expect(screen.getByLabelText('Task for Freefall')).toBeInTheDocument() // no skeleton, no waiting
    expect(screen.getByText('Connecting…')).toBeInTheDocument()
  })
})

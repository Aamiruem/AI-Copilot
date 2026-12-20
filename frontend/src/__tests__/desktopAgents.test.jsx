import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { stepText } from '../lib/desktopAgents'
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
})

describe('Jiwa page', () => {
  it('looks like Jiwa and sends a Hinglish command', async () => {
    route({
      'GET /api/desktop-agents/status': status(),
      'POST /api/desktop-agents/jiwa/command': { ok: true, message: 'Sent' },
    })
    render(<JiwaPage go={vi.fn()} />)
    expect(await screen.findByText('What can I do for you?')).toBeInTheDocument()
    expect(screen.getByText('Gemini Live')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Open Notepad' }))
    expect(screen.getByLabelText('Command for Jiwa')).toHaveValue('Notepad kholo')
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        '/api/desktop-agents/jiwa/command',
        expect.objectContaining({ json: { text: 'Notepad kholo' } }),
      ),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Activity' }))
    expect(await screen.findByRole('list', { name: 'Sent to Jiwa' })).toHaveTextContent('Notepad kholo')
  })

  it('works from the online site through the PC bridge, with the online sign-in', async () => {
    route({ 'GET /api/desktop-agents/status': { access: HOSTED } })
    const calls = []
    globalThis.fetch = vi.fn(async (url, init) => {
      calls.push([url, init])
      const body = url.endsWith('/status')
        ? status({ access: { ...ON, bridge: true } })
        : { ok: true, message: 'Sent to Jiwa' }
      return new Response(JSON.stringify(body), { status: 200 })
    })
    render(<JiwaPage go={vi.fn()} />)
    expect(await screen.findByText('Via this PC')).toBeInTheDocument()
    expect(calls[0][0]).toBe('http://127.0.0.1:8765/bridge/desk/status')
    expect(calls[0][1].headers.Authorization).toBe('Bearer online-token')
    expect(calls[0][1].headers['X-Autopilot-Api']).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Command for Jiwa'), { target: { value: 'show numbers' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(calls.some(([u]) => u.endsWith('/bridge/desk/jiwa/command'))).toBe(true))
    const sent = calls.find(([u]) => u.endsWith('/jiwa/command'))[1]
    expect(sent.method).toBe('POST')
    expect(JSON.parse(sent.body)).toEqual({ text: 'show numbers' })
  })

  it('on the online site without the bridge, says to start Autopilot on this PC (not to edit .env)', async () => {
    route({ 'GET /api/desktop-agents/status': { access: OLD_ONLINE } })
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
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

describe('Freefall page', () => {
  it('starts a dry run, shows the steps, and asks before a risky step', async () => {
    const now = Date.now() / 1000
    const running = {
      id: 'r1',
      task: 'Open Notepad',
      live: false,
      state: 'running',
      result: '',
      started: now,
      last: 3,
      confirm: null,
      lines: [
        { n: 1, kind: 'say', text: 'task: Open Notepad' },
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
    fireEvent.change(screen.getByLabelText('Task for Freefall'), { target: { value: 'Open Notepad' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        '/api/desktop-agents/freefall/run',
        expect.objectContaining({ json: { task: 'Open Notepad', live: false, voice: false } }),
      ),
    )
    expect(await screen.findByText('Press Windows key')).toBeInTheDocument()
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
    expect(await screen.findByText('done after 1 turn(s)')).toBeInTheDocument()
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
    expect(await screen.findByText(/Press Esc twice/)).toBeInTheDocument()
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

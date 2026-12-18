import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { FreefallPage } from '../views/desktop/FreefallPage'
import { JiwaPage } from '../views/desktop/JiwaPage'

vi.mock('../lib/api', async (original) => ({ ...(await original()), api: vi.fn() }))

const ON = { enabled: true, flag: true, local: true, reason: '' }
const JIWA = { installed: true, dir: 'C:\\Users\\me\\jiwa', running: false, pid: null, key: true }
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

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
})

describe('Jiwa page', () => {
  it('sends a Hinglish command and lists it', async () => {
    route({
      'GET /api/desktop-agents/status': status(),
      'POST /api/desktop-agents/jiwa/command': { ok: true, message: 'Sent' },
    })
    render(<JiwaPage go={vi.fn()} />)
    expect(await screen.findByText('Jiwa is closed')).toBeInTheDocument()
    expect(screen.getByText(/Uses Autopilot's Gemini key/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Notepad kholo' }))
    fireEvent.click(screen.getByRole('button', { name: /Send/ }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        '/api/desktop-agents/jiwa/command',
        expect.objectContaining({ json: { text: 'Notepad kholo' } }),
      ),
    )
    expect(await screen.findByRole('list', { name: 'Sent to Jiwa' })).toHaveTextContent('Notepad kholo')
  })

  it('explains the online site instead of showing controls', async () => {
    const hosted = { enabled: false, flag: true, hosted: true, reason: 'This is the online site.' }
    route({ 'GET /api/desktop-agents/status': { access: hosted } })
    render(<JiwaPage go={vi.fn()} />)
    expect(await screen.findByText('Open Autopilot on your PC')).toBeInTheDocument()
    expect(screen.queryByLabelText('Command for Jiwa')).not.toBeInTheDocument()
  })

  it('shows setup steps when Jiwa is not installed', async () => {
    route({ 'GET /api/desktop-agents/status': status({ jiwa: { ...JIWA, installed: false } }) })
    render(<JiwaPage go={vi.fn()} />)
    expect(await screen.findByText('Jiwa is not installed on this PC')).toBeInTheDocument()
  })
})

describe('Freefall page', () => {
  it('starts a dry run, shows the story, asks before a risky step and sends the answer', async () => {
    const running = {
      id: 'r1',
      task: 'Open Notepad',
      live: false,
      state: 'running',
      result: '',
      last: 2,
      confirm: null,
      lines: [
        { n: 1, kind: 'say', text: 'task: Open Notepad' },
        { n: 2, kind: 'detail', text: '  gate: allow | obs=500' },
      ],
    }
    const asking = {
      ...running,
      last: 3,
      lines: [{ n: 3, kind: 'cmd', text: 'cmd 1.1  click 10 10' }],
      confirm: { text: 'click Send (sends a message).', at: 0 },
    }
    const done = {
      ...running,
      state: 'done',
      result: 'done after 1 turn(s)',
      last: 5,
      lines: [
        { n: 4, kind: 'confirm', text: '› You answered No.' },
        { n: 5, kind: 'result', text: 'result: done after 1 turn(s)' },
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
    fireEvent.click(await screen.findByRole('radio', { name: /Dry run/ }))
    expect(screen.queryByText(/Press Esc twice/)).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Task for Freefall'), { target: { value: 'Open Notepad' } })
    fireEvent.click(screen.getByRole('button', { name: /Start/ }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        '/api/desktop-agents/freefall/run',
        expect.objectContaining({ json: { task: 'Open Notepad', live: false, voice: false } }),
      ),
    )
    expect(await screen.findByText('task: Open Notepad')).toBeInTheDocument()
    expect(screen.queryByText(/gate: allow/)).not.toBeInTheDocument() // plumbing hidden by default
    view = { run: asking }
    expect(await screen.findByRole('alertdialog', {}, { timeout: 3000 })).toHaveTextContent('click Send')
    fireEvent.click(screen.getByRole('button', { name: 'No, skip it' }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        '/api/desktop-agents/freefall/answer',
        expect.objectContaining({ json: { yes: false } }),
      ),
    )
    expect(await screen.findAllByText(/done after 1 turn/)).not.toHaveLength(0)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(localStorage.getItem('copilot.freefall.live')).toBe('0')
  })

  it('defaults to live with the stop hint, and can stop a running task', async () => {
    const running = { id: 'r2', task: 'x', live: true, state: 'running', result: '', last: 0, lines: [], confirm: null }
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

  it('points to AI Models when no Gemini key is connected', async () => {
    const go = vi.fn()
    route({
      'GET /api/desktop-agents/status': status({ freefall: { ...FF, key: false, history: [] } }),
      'GET /api/desktop-agents/freefall/run': { run: null },
    })
    render(<FreefallPage go={go} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Connect it on AI Models' }))
    expect(go).toHaveBeenCalledWith('models')
    expect(screen.getByRole('button', { name: /Start/ })).toBeDisabled()
  })
})

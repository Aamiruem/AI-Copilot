import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({
  api: vi.fn(),
  can: vi.fn(() => true),
  currentUser: () => ({ name: 'Tony Stark', role_label: 'Owner' }),
  logout: vi.fn(async () => {}),
}))
vi.mock('../lib/toast', () => ({ toast: { ok: vi.fn(), err: vi.fn() } }))

import { api, can, logout } from '../lib/api'
import { asksScreen, isSmall, parseHands } from '../lib/hands'
import { CommandCenter } from '../views/jarvis/CommandCenter'
import { activityRows, readings, since, speed } from '../views/jarvis/Dashboard'
import { asksDev, fileOrder, prepareDev, writeFile } from '../views/jarvis/errands'

const HUD = {
  host: {
    cpu: 31,
    mem: { percent: 62 },
    disk: { percent: 40 },
    net: { sent: 1000, recv: 1000 },
    gpu: null,
  },
  engines: { cloud: { ok: true, model: 'gemini-2.5-flash' }, local: { ok: false, models: [] } },
  tasks: { counts: { running: 1, queued: 1 }, items: [] },
  activity: [{ id: 't1', engine: 'builtin', query: 'open youtube', created_at: new Date().toISOString() }],
  monitors: { total: 0, alerts: [] },
  notifications: [{ title: 'Briefing ready' }],
  workers: [],
  halt: { on: false },
  approvals: 1,
  reminders: 0,
  today: { requests: 1, local: 0, instant: 1, avg_ms: 5 },
}
let calls
let answers
beforeEach(() => {
  localStorage.clear()
  calls = []
  answers = {}
  vi.mocked(can).mockReturnValue(true)
  vi.mocked(api).mockImplementation(async (path, opts) => {
    calls.push([path, opts?.json])
    if (path in answers) return answers[path]
    if (path === '/api/jarvis/hud') return structuredClone(HUD)
    if (path === '/api/jarvis/weather')
      return { ok: true, place: 'Gurugram', temp: 24, sky: 'partly cloudy', humidity: 40, credit: 'Open-Meteo' }
    if (path === '/api/me/profile') return { data: { site: { headline: 'AI/ML Engineer' } } }
    if (path === '/api/jarvis/computer/status') return { enabled: true, local: true }
    throw new Error('offline')
  })
})
afterEach(() => vi.useRealTimers())

const page = (over = {}) => {
  const p = {
    jv: { speaking: false, speak: vi.fn() },
    status: { state: 'idle', handsFree: true, listening: true },
    lastExchange: null,
    ...Object.fromEntries(
      'send listen go openTab onConnect onMic stopAll onYes onNo takeControl'.split(' ').map((k) => [k, vi.fn()]),
    ),
    tabs: [
      ['hud', 'Dashboard', () => null, '', '', ''],
      ['doctor', 'Doctor', () => null, '', '', 'Checks everything'],
    ],
    ...over,
  }
  return { ...p, ...render(<CommandCenter {...p} />), p }
}

describe('JARVIS dashboard', () => {
  it('is the first screen, shows measured values, and says when one is not measured', async () => {
    page()
    expect(await screen.findByRole('meter', { name: 'CPU' })).toHaveAttribute('aria-valuenow', '31')
    expect(screen.getByRole('img', { name: 'GPU: not measured' })).toHaveTextContent('—')
    expect(await screen.findByText('24°C')).toBeInTheDocument()
    expect(await screen.findByText('AI/ML Engineer')).toBeInTheDocument()
    expect(screen.getByText('Tasks: 2 running or waiting')).toBeInTheDocument()
    expect(screen.getByRole('meter', { name: 'Health' })).toHaveAttribute('aria-valuenow', '100')
  })

  it('every quick action gives a real order', async () => {
    const { p } = page()
    const box = within(screen.getByRole('region', { name: 'Quick actions' }))
    for (const [button, order] of [
      ['Open Browser', 'Open browser'],
      ['Play Music', 'Play music'],
      ['Take Screenshot', 'Take a screenshot'],
      ['Open VS Code', 'Open VS Code'],
      ['Shutdown PC', 'Shut down my computer'],
    ]) {
      fireEvent.click(box.getByRole('button', { name: button }))
      expect(p.send).toHaveBeenLastCalledWith(order)
    }
    fireEvent.click(box.getByRole('button', { name: 'Speak to Me' }))
    expect(p.listen).toHaveBeenCalled()
  })

  it('opens every section', async () => {
    const { p } = page()
    const side = within(screen.getByRole('navigation', { name: 'JARVIS menu' }))
    for (const [name, view] of [
      ['Automation', 'jobs'],
      ['Multimedia', 'creator'],
      ['Files & Docs', 'knowledge'],
      ['All apps', 'home'],
    ]) {
      fireEvent.click(side.getByRole('button', { name }))
      expect(p.go).toHaveBeenLastCalledWith(view)
    }
    fireEvent.click(side.getByRole('button', { name: 'Tools' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Doctor/ }))
    expect(p.openTab).toHaveBeenLastCalledWith('doctor')
    fireEvent.click(side.getByRole('button', { name: 'Logout' }))
    expect(logout).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Control' }))
    expect(await screen.findByRole('tab', { name: 'Dashboard' })).toHaveAttribute('aria-selected', 'false')
  })

  it('the bar gives an order, or searches only the web', () => {
    const { p } = page()
    const say = (label, text) => {
      const input = screen.getByLabelText(label)
      fireEvent.change(input, { target: { value: text } })
      fireEvent.submit(input.form)
    }
    say('Ask or tell JARVIS', 'open notepad')
    expect(p.send).toHaveBeenLastCalledWith('open notepad')
    fireEvent.click(screen.getByRole('button', { name: 'Web Search' }))
    say('Search the web', 'solar panels')
    expect(p.send).toHaveBeenLastCalledWith('search the web for solar panels')
  })

  it('shows the question that waits for a yes, also in the other layouts', () => {
    const pending = { label: 'Shut down this computer' }
    const first = page({ pending })
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }))
    expect(first.p.onYes).toHaveBeenCalled()
    first.unmount()
    localStorage.setItem('jarvis.view', 'core')
    const other = page({ pending })
    fireEvent.click(screen.getByRole('button', { name: 'No' }))
    expect(other.p.onNo).toHaveBeenCalled()
  })

  it('stops JARVIS, and everything', async () => {
    const { p } = page()
    fireEvent.click(screen.getByRole('button', { name: 'Stop JARVIS' }))
    expect(p.stopAll).toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: 'Emergency stop' }))
    await waitFor(() => expect(calls.some(([u]) => u === '/api/control/emergency-stop')).toBe(true))
  })

  it('measures the network from two readings', async () => {
    vi.useFakeTimers()
    page()
    await act(() => vi.advanceTimersByTimeAsync(10))
    answers['/api/jarvis/hud'] = { ...structuredClone(HUD), host: { ...HUD.host, net: { sent: 1000, recv: 1001000 } } }
    await act(() => vi.advanceTimersByTimeAsync(2600))
    expect(screen.getByRole('region', { name: 'Network monitor' })).toHaveTextContent(/↓ 3\.\d Mbps/)
  })

  it('words and rows', () => {
    expect([speed(null), speed(12.4e6), speed(5300)]).toEqual(['—', '12.4 Mbps', '5 kbps'])
    expect(since(new Date(1e12 - 125e3).toISOString(), 1e12)).toBe('2 min ago')
    expect(activityRows(HUD).map((x) => x.text)).toEqual([
      '1 action is waiting for your yes',
      'Briefing ready',
      'open youtube',
    ])
    expect(readings(null, null).cpu).toBeNull()
    const pc = { cpu: { percent: 5 }, mem: { percent: 6 }, net: { rx_kbps: 2, tx_kbps: null }, gpu: { util: 7 } }
    expect(readings(null, pc)).toEqual({ cpu: 5, ram: 6, disk: null, gpu: 7, down: 2000, up: null })
  })
})

describe('new spoken orders', () => {
  it.each([
    ['take a screenshot', { kind: 'shot' }],
    ['Jarvis, take a screenshot.', { kind: 'shot' }],
    ['shut down my computer', { kind: 'power', power: 'shutdown' }],
    ['turn off the pc', { kind: 'power', power: 'shutdown' }],
    ['restart the laptop now', { kind: 'power', power: 'restart' }],
    ['put my computer to sleep', { kind: 'power', power: 'sleep' }],
    ['lock the screen', { kind: 'power', power: 'lock' }],
    ['computer band karo', { kind: 'power', power: 'shutdown' }],
    ['cancel the shutdown', { kind: 'power', power: 'cancel' }],
    ['pause the music', { kind: 'media', media: 'pause' }],
    ['next song', { kind: 'media', media: 'next' }],
    ['volume up', { kind: 'media', media: 'louder', times: 5 }],
    ['turn down the volume', { kind: 'media', media: 'quieter', times: 5 }],
    ['mute the sound', { kind: 'media', media: 'mute' }],
  ])('%s', (said, step) => expect(parseHands(said)).toEqual([step]))

  it.each([
    'turn off the screen',
    'how do I shut down my computer',
    'why did my computer restart',
    'play music',
    'turn off the lights',
    'what is a screenshot',
  ])('leaves “%s” alone', (said) => expect(parseHands(said)).toBeNull())

  it('needs no screen picture for small steps', () => {
    expect(isSmall({ kind: 'shot' })).toBe(true)
    expect(isSmall({ kind: 'type' })).toBe(false)
  })

  it('knows a question about the screen', () => {
    for (const q of ['explain this screen', "what's on my screen", 'read this window']) expect(asksScreen(q)).toBe(true)
    for (const q of ['explain gravity', 'show my screen', 'read this']) expect(asksScreen(q)).toBe(false)
  })

  it('knows the development order', () => {
    for (const q of [
      'open everything i need for development',
      'prepare my development environment',
      'open vs code and start my project',
    ])
      expect(asksDev(q)).toBe(true)
    expect(asksDev('open vs code')).toBe(false)
  })

  it('understands the file order', () => {
    expect(fileOrder('Jarvis, create a Python file and write the code.')).toMatchObject({ lang: 'python', what: '' })
    expect(fileOrder('create a python file that renames photos by date')).toEqual({
      lang: 'python',
      what: 'renames photos by date',
      name: 'renames_photos_by_date.py',
    })
    expect(fileOrder('make an html page called shop for my shoe store')).toEqual({
      lang: 'html',
      what: 'my shoe store',
      name: 'shop.html',
    })
    expect(fileOrder('create a presentation about python')).toBeNull()
  })

  it('prepares the tools and reports only what it checked', async () => {
    answers['/api/jarvis/computer/hands'] = { done: true, say: 'Opened Visual Studio Code.' }
    answers['/api/jarvis/pc/tools'] = {
      tools: { python: { installed: true, version: '3.12' }, node: { installed: false }, git: { installed: true } },
    }
    const r = await prepareDev()
    expect(r.text).toBe(
      'Your development tools are ready: VS Code is open with your last project. I did not find Node.js on this PC.',
    )
    expect(r.items.at(-1).meta).toBe('not checked: offline')
  })

  it('saves the code it was given and never one without code', async () => {
    answers['/api/jarvis/ask'] = { reply: 'Here:\n```python\nprint(1)\n```' }
    answers['/api/jarvis/computer/save'] = { name: 'a.py', editor: 'VS Code' }
    const file = { lang: 'python', what: 'prints 1', name: 'a.py' }
    expect(await writeFile(file, 'local_only')).toContain('I have not run it')
    expect(calls.find(([u]) => u.endsWith('/ask'))[1].text).toMatch(/^local: /)
    expect(calls.find(([u]) => u.endsWith('/save'))[1]).toEqual({ name: 'a.py', text: 'print(1)\n' })
    answers['/api/jarvis/ask'] = { reply: 'I can’t.' }
    await expect(writeFile(file, '')).rejects.toThrow('I can’t.')
  })
})

import { act, render, renderHook, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as desk from '../lib/desktopAgents'
import * as hands from '../lib/hands'
import { isStop, parseHands, screenTask, stepLabel, wantsScreen } from '../lib/hands'
import { HandsPanel } from '../views/jarvis/HandsPanel'
import { useHands } from '../views/jarvis/useHands'

vi.mock('../lib/hands', async (original) => ({
  ...(await original()),
  handsReady: vi.fn(),
  handsStep: vi.fn(),
  handsStop: vi.fn(),
  screenShot: vi.fn(),
}))
vi.mock('../lib/desktopAgents', async (original) => ({
  ...(await original()),
  deskStatus: vi.fn(),
  freefallRun: vi.fn(),
  freefallView: vi.fn(),
  freefallAnswer: vi.fn(),
  freefallStop: vi.fn(),
}))

beforeEach(() => {
  vi.resetAllMocks()
  hands.handsReady.mockResolvedValue()
  hands.handsStop.mockResolvedValue({})
  hands.screenShot.mockResolvedValue({ image: 'data:image/jpeg;base64,AA', w: 10, h: 5 })
  desk.freefallStop.mockResolvedValue({})
  desk.freefallAnswer.mockResolvedValue({})
})

describe('spoken steps', () => {
  it.each([
    ['move the cursor left', [{ kind: 'move', dir: 'left', px: 200 }]],
    ['Move the mouse arrow a little up.', [{ kind: 'move', dir: 'up', px: 60 }]],
    ['cursor right by 300 pixels', [{ kind: 'move', dir: 'right', px: 300 }]],
    ['move the mouse to the top left corner', [{ kind: 'goto', place: 'top left' }]],
    ['move the pointer to the centre', [{ kind: 'goto', place: 'center' }]],
    ['put the cursor on the Save button', [{ kind: 'find', name: 'save button', act: 'move' }]],
    ['click', [{ kind: 'click', button: 'left' }]],
    ['double click', [{ kind: 'click', button: 'double' }]],
    ['click on File', [{ kind: 'find', name: 'file', act: 'click' }]],
    ['right click on the photo icon', [{ kind: 'find', name: 'photo', act: 'right' }]],
    ['press the Next button', [{ kind: 'find', name: 'next', act: 'click' }]],
    ['scroll down', [{ kind: 'scroll', dir: 'down', times: 5 }]],
    ['scroll up a lot', [{ kind: 'scroll', dir: 'up', times: 12 }]],
    ['press control s', [{ kind: 'key', key: 'ctrl+s' }]],
    ['press enter', [{ kind: 'key', key: 'enter' }]],
    ['minimise this window', [{ kind: 'window', op: 'minimize' }]],
    ['next window', [{ kind: 'window', op: 'switch' }]],
    ['Namaste type karo', [{ kind: 'type', text: 'Namaste' }]],
  ])('%s', (said, steps) => expect(parseHands(said)).toEqual(steps))

  it('keeps the order of several steps, and the text as it was said', () => {
    expect(parseHands('Jarvis, open Notepad and type Hello, Salt and Pepper then press enter')).toEqual([
      { kind: 'open', name: 'notepad' },
      { kind: 'type', text: 'Hello, Salt and Pepper' },
      { kind: 'key', key: 'enter' },
    ])
    expect(parseHands('search YouTube for cats and dogs then scroll down')).toEqual([
      { kind: 'search', q: 'cats and dogs', site: 'youtube' },
      { kind: 'scroll', dir: 'down', times: 5 },
    ])
  })

  it.each([
    'open notepad',
    'open notepad and open calculator',
    'search the web for solar panels',
    'what type of fish is this',
    'type 2 diabetes symptoms',
    'press conference of today',
    'move my meeting to friday',
    'double check: is this right',
    'left',
    'tell me a joke and the weather',
  ])('leaves to the rest of JARVIS: %s', (q) => expect(parseHands(q)).toBeNull())

  it('takes "left" alone only right after a move, and names the part it does not know', () => {
    expect(parseHands('a little left', { active: true })).toEqual([{ kind: 'move', dir: 'left', px: 60 }])
    expect(parseHands('click on settings and turn on dark mode')).toEqual({ unknown: 'turn on dark mode' })
  })

  it('knows the other phrases', () => {
    expect(screenTask('On my screen, turn on dark mode')).toBe('turn on dark mode')
    expect(screenTask('what is on my screen')).toBe('')
    expect([wantsScreen('show my screen'), wantsScreen('hide the screen'), wantsScreen('show my tasks')]).toEqual([
      true,
      false,
      null,
    ])
    expect([isStop('ruko'), isStop('stop the timer')]).toEqual([true, false])
    expect(stepLabel({ kind: 'find', name: 'file', act: 'click' })).toBe('Click “file”')
  })
})

const setup = () => {
  const askConfirm = vi.fn()
  const h = renderHook(({ pending }) => useHands({ askConfirm, pending, every: 1 }), {
    initialProps: { pending: null },
  })
  return { askConfirm, h, states: () => h.result.current.view.steps.map((s) => s.state) }
}
const STEPS = parseHands('open notepad and type hello and press enter')

describe('running the steps', () => {
  it('does them one by one, waits for a yes, then goes on with only that step confirmed', async () => {
    const { askConfirm, h, states } = setup()
    hands.handsStep
      .mockResolvedValueOnce({ done: true, say: 'Opened Notepad.' })
      .mockResolvedValueOnce({ done: false, ask: 'Click “Send”' })
      .mockResolvedValue({ done: true, say: 'ok' })
    let said
    await act(async () => (said = await h.result.current.start(STEPS, 'x')))
    expect(said).toMatch(/Click “Send”\? Say yes/)
    expect(states()).toEqual(['done', 'ask', 'next'])
    h.rerender({ pending: { label: 'x' } })
    await act(async () => {
      h.rerender({ pending: null })
      said = await askConfirm.mock.calls[0][1]()
    })
    expect(said).toBe('Done: all 3 steps.')
    expect(states()).toEqual(['done', 'done', 'done'])
    expect(hands.handsStep.mock.calls.map((c) => c[1])).toEqual([false, false, true, false])
  })

  it('stops the list after a no, a failure or Stop', async () => {
    const { h, states } = setup()
    hands.handsStep.mockResolvedValueOnce({ done: false, ask: 'Close it' })
    await act(() => h.result.current.start(STEPS, 'x'))
    h.rerender({ pending: { label: 'x' } })
    h.rerender({ pending: null })
    expect(states()).toEqual(['stopped', 'stopped', 'stopped'])

    hands.handsStep.mockReset().mockRejectedValueOnce(new Error('No such app.'))
    let said
    await act(async () => (said = await h.result.current.start(STEPS, 'x')))
    expect([said, states()[0], hands.handsStep.mock.calls.length]).toEqual(['No such app.', 'failed', 1])

    let finish
    hands.handsStep.mockReset().mockReturnValueOnce(new Promise((r) => (finish = r)))
    let running
    act(() => void (running = h.result.current.start(STEPS, 'x')))
    await waitFor(() => expect(hands.handsStep).toHaveBeenCalled())
    act(() => void h.result.current.stop())
    await act(async () => {
      finish({ done: true, say: 'late' })
      expect(await running).toBe('Stopped.')
    })
    expect(hands.handsStop).toHaveBeenCalled()
    expect(hands.handsStep).toHaveBeenCalledTimes(1)
  })

  it('follows the screen agent and answers its question exactly once', async () => {
    const { askConfirm, h } = setup()
    desk.deskStatus.mockResolvedValue({ freefall: { installed: true } })
    const base = { state: 'running', last: 1, confirm: null }
    desk.freefallRun.mockResolvedValue({ ...base, lines: [{ text: 'cmd 1.3  press win' }, { text: 'plan: noise' }] })
    let view = { ...base, lines: [], confirm: { text: 'Turn it on', at: 5 } }
    desk.freefallView.mockImplementation(async () => ({ run: view }))
    let done
    act(() => void (done = h.result.current.agent('turn on dark mode')))
    await waitFor(() => expect(askConfirm).toHaveBeenCalledTimes(1))
    h.rerender({ pending: { label: 'x' } })
    await act(async () => {
      const yes = askConfirm.mock.calls[0][1]()
      h.rerender({ pending: null })
      await yes
    })
    expect(desk.freefallAnswer.mock.calls).toEqual([[true]])
    view = { ...base, state: 'done', lines: [], result: 'Dark mode is on.' }
    await act(async () => expect(await done).toBe('Dark mode is on.'))
    expect(h.result.current.view.steps.map((s) => s.label)).toEqual(['Press Windows key'])
  })
})

it('shows the live picture, the steps and the question', async () => {
  const view = { open: true, title: 'open notepad', running: true, steps: [{ label: 'Click “Send”', state: 'ask' }] }
  render(<HandsPanel view={view} pending={{ label: 'Click “Send”' }} onStop={() => {}} every={5} />)
  expect(await screen.findByAltText('Live picture of your screen')).toBeInTheDocument()
  expect(screen.getByText('waiting for your yes')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Yes' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument()
})

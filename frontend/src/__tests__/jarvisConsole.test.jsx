// The JARVIS Console: orders in everyday words are done (not talked about), and only what matters is on the page.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, apiStream } from '../lib/api'
import * as hands from '../lib/hands'
import { quickPlan } from '../lib/hands'
import { deckCommand } from '../views/jarvis/deckVoice'
import { sight } from '../views/jarvis/ConsoleView'
import { Jarvis } from '../views/jarvis/Jarvis'
import { everyday } from '../views/jarvis/understand'

vi.mock('../lib/api', async (original) => ({ ...(await original()), api: vi.fn(), apiStream: vi.fn() }))
vi.mock('../lib/hands', async (original) => ({
  ...(await original()),
  handsReady: vi.fn(),
  handsStep: vi.fn(),
  handsStop: vi.fn(),
  screenShot: vi.fn(),
}))
const nothing = new Proxy(() => nothing, {
  get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : nothing),
  set: () => true,
})
Element.prototype.scrollTo = () => {} // jsdom has none

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
  sessionStorage.setItem('jarvis.tab', 'console')
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(nothing)
  api.mockImplementation((path) =>
    path === '/api/jarvis/settings'
      ? Promise.resolve({ policy: 'cloud_first', voice: { greet: false, muted: true } })
      : Promise.reject(new Error('offline')),
  )
  hands.handsReady.mockResolvedValue()
  hands.handsStop.mockResolvedValue({})
  hands.screenShot.mockResolvedValue({ image: 'data:image/jpeg;base64,AA', w: 10, h: 5 })
  hands.handsStep.mockResolvedValue({ done: true, say: 'Opened OBS Studio.' })
})
async function open() {
  render(<Jarvis go={() => {}} />)
  const box = await screen.findByRole('textbox', { name: 'Message JARVIS' })
  await act(async () => {})
  return async (text) => {
    fireEvent.change(box, { target: { value: text } })
    await act(async () => void fireEvent.submit(box.form))
  }
}
const TRACE = {
  id: 't1',
  engine: 'cloud',
  model: 'gemini-2.5-flash',
  latency_ms: 480,
  prompt_tokens: 700,
  completion_tokens: 41,
  cost_usd: 0,
  cost_known: false,
  feedback: 0,
}

describe('everyday words', () => {
  it('turns common ways to say it into the order, and leaves the rest alone', () => {
    for (const [said, order] of [
      ["It's too loud!", 'volume down'],
      ['awaaz thodi kam karo', 'volume down'],
      ['Jarvis, turn it up a bit', 'volume up'],
      ['gaana band karo', 'pause the music'],
      ['agla gaana lagao', 'next song'],
      ['camera kholo', 'open your eyes'],
      ['Why is loud music bad?', 'Why is loud music bad?'],
    ])
      expect(everyday(said)).toBe(order)
  })

  it('knows every order the server may send to the page', () => {
    // the same list as _PAGE in backend/app/jarvis/orders.py; the other four are matched in Jarvis.jsx itself
    for (const order of [
      'volume up',
      'volume down',
      'mute the sound',
      'pause the music',
      'resume the music',
      'next song',
      'previous song',
      'take a screenshot',
      'minimize window',
      'maximize window',
      'close window',
      'switch window',
      'scroll up',
      'scroll down',
      'lock the computer',
      'go to sleep',
      'speak slower',
      'speak faster',
      'speak louder',
      'speak softer',
      'open obs studio',
    ])
      expect(Boolean(quickPlan(order)?.steps && !quickPlan(order).rest) || Boolean(deckCommand(order)), order).toBe(
        true,
      )
  })

  it('says what the camera sees in a few words', () => {
    expect(sight({})).toBe('')
    expect(
      sight({ people: 1, objects: [{ label: 'person' }, { label: 'cup' }], faces: [{ expression: 'happy' }] }),
    ).toBe('1 person · 1 object · you look happy')
  })
})

describe('JARVIS Console', () => {
  it('opens a program the server names and reports what really happened', async () => {
    apiStream.mockResolvedValue({ reply: 'one moment', actions: [{ type: 'command', text: 'open obs studio' }] })
    const say = await open()
    await say('get my recording program up')
    expect(apiStream.mock.calls[0][1]).toMatchObject({ hands: true })
    await waitFor(() => expect(hands.handsStep).toHaveBeenCalled())
    expect(hands.handsStep.mock.calls[0][0]).toMatchObject({ kind: 'open', name: 'obs studio' })
    expect(await screen.findByText(/Opened OBS Studio/)).toBeInTheDocument()
    expect(screen.queryByText('one moment')).toBeNull()
  })

  it('lowers the sound without asking the AI', async () => {
    const say = await open()
    await say('it is too loud')
    await waitFor(() => expect(hands.handsStep.mock.calls[0]?.[0]).toMatchObject({ kind: 'media', media: 'quieter' }))
    expect(apiStream).not.toHaveBeenCalled()
  })

  it('shows the answer and keeps how it was made behind Details', async () => {
    apiStream.mockResolvedValue({ reply: 'Air scatters blue light.', trace: TRACE, actions: [] })
    const say = await open()
    await say('why is the sky blue')
    expect(await screen.findByText('Air scatters blue light.')).toBeInTheDocument()
    expect(screen.queryByText(/gemini-2.5-flash/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    expect(screen.getByText(/gemini-2.5-flash · 741 tokens/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.queryByText('Air scatters blue light.')).toBeNull()
  })

  it('shows one kind of command at a time, and the three senses', async () => {
    await open()
    expect(screen.queryByRole('button', { name: 'Flip a coin' })).toBeNull()
    fireEvent.click(within(screen.getByRole('group', { name: 'Kinds of commands' })).getByText('Fun'))
    expect(screen.getByRole('button', { name: 'Flip a coin' })).toBeInTheDocument()
    const now = within(screen.getByRole('complementary', { name: 'JARVIS now' }))
    expect(now.getByRole('button', { name: 'See: off' })).toBeInTheDocument()
    fireEvent.click(now.getByRole('button', { name: 'Speak: off' }))
    expect(now.getByRole('slider', { name: 'JARVIS volume' })).toBeInTheDocument()
  })

  it('takes the next request while it is still answering, and can be stopped', async () => {
    let signal
    apiStream.mockImplementation((_, __, o) => {
      signal = o.signal
      return new Promise((_ok, no) => signal.addEventListener('abort', () => no(new DOMException('x', 'AbortError'))))
    })
    const say = await open()
    await say('why is the sky blue')
    await say('and why is grass green')
    expect(screen.getByText('1 waiting')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Stop the answer' }))
    expect(signal.aborted).toBe(true)
    expect(await screen.findByText('Stopped.')).toBeInTheDocument()
    expect(screen.queryByText('1 waiting')).toBeNull()
  })
})

// The Voice HUD inside the whole JARVIS page, with a microphone the test speaks into.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api, apiStream } from '../lib/api'
import { Jarvis } from '../views/jarvis/Jarvis'

vi.mock('../lib/api', async (original) => ({ ...(await original()), api: vi.fn(), apiStream: vi.fn() }))

let mic
Element.prototype.scrollTo = () => {} // jsdom has none
const nothing = new Proxy(() => nothing, {
  get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : nothing),
  set: () => true,
})

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
  sessionStorage.clear()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(nothing)
  api.mockImplementation((path) =>
    path === '/api/jarvis/settings'
      ? Promise.resolve({ policy: 'cloud_first', voice: { greet: false, muted: true } })
      : Promise.reject(new Error('offline')),
  )
  apiStream.mockResolvedValue({ reply: 'Because air scatters blue light.' })
  mic = null
  window.webkitSpeechRecognition = class {
    start() {
      mic = this
    }
    stop() {}
    abort() {}
  }
})
afterEach(() => {
  vi.useRealTimers()
  delete window.webkitSpeechRecognition
})

async function open(tab = 'interface') {
  sessionStorage.setItem('jarvis.tab', tab)
  render(<Jarvis go={() => {}} />)
  await waitFor(() => expect(mic).toBeTruthy())
  await act(async () => {})
}
/** Say a phrase; more than one text = the recogniser's other guesses. */
const say = (...guesses) =>
  act(async () => {
    const r = guesses.map((transcript) => ({ transcript, confidence: 0.9 }))
    r.isFinal = true
    mic.onresult({ resultIndex: 0, results: [r] })
  })
const asked = () => apiStream.mock.calls.map(([, body]) => body.text)
const hud = () => within(screen.getByRole('region', { name: 'Voice HUD' }))

it('hears a question on the Voice HUD without any button and shows the answer', async () => {
  await open()
  expect(hud().getByRole('status')).toHaveTextContent('Listening. Just speak')
  await say('why is the sky blue')
  await waitFor(() => expect(asked()).toEqual(['why is the sky blue']))
  expect(await hud().findByText('Because air scatters blue light.')).toBeInTheDocument()
})

it('still hears you after changing the page by voice', async () => {
  await open()
  await say('open briefing')
  await waitFor(() => expect(screen.getByRole('tab', { name: /Briefing/ })).toHaveAttribute('aria-selected', 'true'))
  await say('open voice mode')
  await waitFor(() => expect(screen.getByRole('region', { name: 'Voice HUD' })).toBeInTheDocument())
  expect(asked()).toEqual([])
})

it('takes the guess that makes sense', async () => {
  await open()
  await say('wise the sky blue', 'why is the sky blue')
  await waitFor(() => expect(asked()).toEqual(['why is the sky blue']))
})

it('leaves talk in the room alone, shows it, and does it when told', async () => {
  await open()
  await say('the red car over there')
  expect(hud().getByText(/I heard “the red car over there”/)).toBeInTheDocument()
  expect(asked()).toEqual([])
  await say('that was for you')
  await waitFor(() => expect(asked()).toEqual(['the red car over there']))
})

it('waits for the rest of a sentence', async () => {
  await open()
  await say('explain')
  expect(hud().getByText('… go on')).toBeInTheDocument()
  expect(asked()).toEqual([])
  await say('black holes to a child')
  await waitFor(() => expect(asked()).toEqual(['explain black holes to a child']))
})

it('stops the answer under way without asking the AI, and keeps listening', async () => {
  let signal
  apiStream.mockImplementation((_, __, o) => {
    signal = o.signal
    return new Promise((_ok, no) =>
      signal.addEventListener('abort', () => no(new DOMException('stopped', 'AbortError'))),
    )
  })
  await open()
  await say('why is the sky blue')
  await waitFor(() => expect(signal).toBeTruthy())
  expect(hud().getByRole('status')).toHaveTextContent('Working on it')
  await say('stop')
  expect(signal.aborted).toBe(true)
  await waitFor(() => expect(hud().getByRole('status')).toHaveTextContent('Listening. Just speak'))
  expect(asked()).toHaveLength(1)
})

it('goes to sleep and wakes up by voice', async () => {
  await open()
  await say('go to sleep')
  await waitFor(() => expect(hud().getByRole('status')).toHaveTextContent('Asleep'))
  await say('Jarvis wake up')
  await waitFor(() => expect(hud().getByRole('status')).toHaveTextContent('Listening. Just speak'))
  expect(asked()).toEqual([])
})

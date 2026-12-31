// The whole JARVIS page: a sentence in the command box becomes steps, questions and answers.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { api, apiStream } from '../lib/api'
import * as desk from '../lib/desktopAgents'
import * as hands from '../lib/hands'
import { Jarvis } from '../views/jarvis/Jarvis'

vi.mock('../lib/api', async (original) => ({ ...(await original()), api: vi.fn(), apiStream: vi.fn() }))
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

let settings
Element.prototype.scrollTo = () => {} // jsdom has none
// a canvas that accepts every drawing call
const nothing = new Proxy(() => nothing, {
  get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : nothing),
  set: () => true,
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(nothing)
  settings = { policy: 'cloud_first', voice: { greet: false, handsFree: false, voiceOut: false } }
  api.mockImplementation((path) =>
    path === '/api/jarvis/settings' ? Promise.resolve(settings) : Promise.reject(new Error('offline')),
  )
  apiStream.mockRejectedValue(new Error('offline'))
  hands.handsReady.mockResolvedValue()
  hands.handsStop.mockResolvedValue({})
  hands.handsStep.mockResolvedValue({ done: true, say: 'ok' })
  hands.screenShot.mockResolvedValue({ image: 'data:image/jpeg;base64,AA', w: 10, h: 5 })
  desk.freefallStop.mockResolvedValue({})
  desk.freefallAnswer.mockResolvedValue({})
  desk.deskStatus.mockResolvedValue({ freefall: { installed: true } })
})

async function open() {
  sessionStorage.setItem('jarvis.tab', 'console')
  render(<Jarvis go={() => {}} />)
  const box = await screen.findByRole('textbox', { name: 'Message JARVIS' })
  await act(async () => {})
  return async (text) => {
    fireEvent.change(box, { target: { value: text } })
    await act(async () => void fireEvent.submit(box.form))
  }
}
const panel = () => screen.getByRole('complementary', { name: 'My screen' })

it('does the spoken steps, asks before a risky one and goes on after "yes"', async () => {
  hands.handsStep
    .mockResolvedValueOnce({ done: true, say: 'Opened Notepad.' })
    .mockResolvedValueOnce({ done: false, ask: 'Click “Send”' })
  const say = await open()
  await say('open notepad and click on send')
  await waitFor(() => expect(within(panel()).getByText('waiting for your yes')).toBeInTheDocument())
  await say('yes')
  await waitFor(() => expect(within(panel()).getAllByText('done')).toHaveLength(2))
  expect(hands.handsStep.mock.calls.map(([s, sure]) => [s.kind, sure])).toEqual([
    ['open', false],
    ['find', false],
    ['find', true],
  ])
  expect(apiStream).not.toHaveBeenCalled()
})

it('"no" leaves the risky step undone', async () => {
  hands.handsStep.mockResolvedValue({ done: false, ask: 'Close “Notes”' })
  const say = await open()
  await say('close this window')
  await say('no')
  await waitFor(() => expect(within(panel()).getByText('stopped')).toBeInTheDocument())
  expect(hands.handsStep).toHaveBeenCalledTimes(1)
})

it('"stop" at a question of the screen agent ends the whole task', async () => {
  const run = { state: 'running', last: 0, lines: [], confirm: { text: 'Buy it', at: 1 } }
  desk.freefallRun.mockResolvedValue(run)
  desk.freefallView.mockResolvedValue({ run })
  const say = await open()
  await say('on my screen, order a pizza')
  await waitFor(() => expect(within(panel()).getByText('waiting for your yes')).toBeInTheDocument())
  await say('stop')
  expect(desk.freefallStop).toHaveBeenCalledTimes(1)
  expect(desk.freefallAnswer).not.toHaveBeenCalledWith(true)
})

it.each([
  ['local_only', /This computer only/],
  ['', /could not read your privacy setting/],
])('sends no screen to an online AI when the privacy setting is "%s"', async (policy, reply) => {
  settings.policy = policy
  const say = await open()
  await say('on my screen, turn on dark mode')
  expect((await screen.findAllByText(reply)).length).toBeGreaterThan(0)
  expect(desk.freefallRun).not.toHaveBeenCalled()
})

it('shows and closes the live screen', async () => {
  const say = await open()
  await say('show my screen')
  expect(await screen.findByAltText('Live picture of your screen')).toBeInTheDocument()
  await say('hide my screen')
  await waitFor(() => expect(screen.queryByAltText('Live picture of your screen')).toBeNull())
})

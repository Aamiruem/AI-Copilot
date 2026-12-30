import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { api, apiStream } from '../lib/api'
import { deskVia, jiwaAction, jiwaInstant } from '../lib/desktopAgents'
import { SkyDive } from '../views/skydive/SkyDive'
import { useSpeaker } from '../views/skydive/useSkydive'

const spoken = vi.hoisted(() => [])
const desk = vi.hoisted(() => ({ status: null }))
vi.mock('../lib/api', async (original) => ({ ...(await original()), api: vi.fn(), apiStream: vi.fn() }))
vi.mock('../lib/desktopAgents', () => ({
  deskVia: vi.fn(() => 'bridge'),
  jiwaInstant: vi.fn(),
  jiwaAction: vi.fn(() => Promise.resolve({ ok: true })),
  pcApps: vi.fn(() => Promise.resolve(['Calculator', 'Google Chrome'])),
  jiwaFlows: { list: vi.fn(() => Promise.resolve({ flows: [] })) },
  useDeskStatus: () => ({ status: desk.status, error: '', refresh: vi.fn() }),
}))
vi.mock('../lib/jarvisVoice', async (original) => ({
  ...(await original()),
  useJarvisVoice: () => ({
    speak: async (t) => void spoken.push(t),
    speakStream: () => ({ push: (t) => spoken.push(t), end: () => {}, cancel: () => {}, finished: Promise.resolve() }),
    stop: vi.fn(),
    unlock: vi.fn(),
    speaking: false,
  }),
}))

const HEALTH = {
  ok: 1,
  total: 3,
  halted: false,
  version: '1',
  counts: {},
  services: [
    { id: 'ai', name: 'AI engine', ok: true, detail: 'model' },
    { id: 'desktop', name: 'Desktop control', ok: false, detail: 'off here' },
    { id: 'jiwa', name: 'Jiwa', ok: false, detail: 'on your PC only' },
  ],
}
const later = () => {
  let done
  const promise = new Promise((r) => (done = r))
  return { promise, done }
}
const ask = (text) => {
  fireEvent.change(screen.getByLabelText('Your request'), { target: { value: text } })
  fireEvent.click(screen.getByLabelText('Send'))
}
const chat = () => within(screen.getByLabelText('Talk to SkyDive'))

beforeEach(() => {
  localStorage.clear()
  spoken.length = 0
  vi.clearAllMocks()
  desk.status = { access: { enabled: true }, jiwa: { installed: true, running: true, instant: true } }
  Element.prototype.scrollTo = vi.fn()
  vi.mocked(deskVia).mockReturnValue('bridge')
  vi.mocked(jiwaInstant).mockResolvedValue(null)
  vi.mocked(api).mockImplementation(async (url) => {
    if (url.includes('/health')) return HEALTH
    if (url.includes('/modules')) return { modules: [] }
    if (url.includes('/permissions')) return { levels: [], can_stop_all: true }
    if (url.includes('/boot')) return { greeting: 'Hello Boss' }
    if (url.includes('/stop')) return { message: 'Stopped' }
    return {}
  })
})

it('does the PC part and the AI part of one sentence at the same time', async () => {
  const ai = later()
  vi.mocked(apiStream).mockReturnValue(ai.promise)
  vi.mocked(jiwaInstant).mockResolvedValue({ reply: 'Done on your PC in 90 ms.', status: 'ok', steps: ['Open Chrome'] })
  render(<SkyDive go={vi.fn()} />)
  expect(await screen.findByLabelText('Systems ready: 3/3')).toBeInTheDocument()
  ask('Open Chrome and tell me the news')
  expect(await chat().findByText('Done on your PC in 90 ms.')).toBeInTheDocument() // while the AI still works
  expect(vi.mocked(apiStream).mock.calls[0][1].text).toBe('tell me the news')
  expect(jiwaInstant).toHaveBeenCalledTimes(1)
  await act(async () => ai.done({ kind: 'chat', status: 'ok', reply: 'Here is the news.' }))
  expect(await chat().findByText('Here is the news.')).toBeInTheDocument()
  await waitFor(() => expect(spoken).toEqual(['Done on your PC in 90 ms.', 'Here is the news.']))
})

it('takes a new request while one is running, and stops only the one you stop', async () => {
  const first = later()
  const signals = []
  vi.mocked(apiStream).mockImplementation((_u, body, { signal }) => {
    signals.push(signal)
    return body.text === 'explain gravity'
      ? first.promise
      : Promise.resolve({ kind: 'chat', status: 'ok', reply: 'Two' })
  })
  render(<SkyDive go={vi.fn()} />)
  ask('explain gravity')
  ask('explain light')
  expect(await chat().findByText('Two')).toBeInTheDocument()
  expect(signals[0].aborted).toBe(false)
  fireEvent.click(screen.getByLabelText('Stop: explain gravity'))
  await act(async () => first.done({ kind: 'chat', status: 'ok', reply: 'too late' }))
  expect(await chat().findByText('Stopped.')).toBeInTheDocument()
  expect(chat().queryByText('too late')).toBeNull()
})

it('follows voice and page commands without the server or the PC', async () => {
  const go = vi.fn()
  render(<SkyDive go={go} />)
  ask('your volume 40')
  expect(JSON.parse(localStorage.getItem('skydive.voice')).volume).toBe(40)
  ask('louder')
  expect(JSON.parse(localStorage.getItem('skydive.voice')).volume).toBe(60)
  ask('open the tasks page')
  expect(go).toHaveBeenCalledWith('tasks')
  expect(apiStream).not.toHaveBeenCalled()
  expect(jiwaInstant).not.toHaveBeenCalled()
})

it('starts a closed Jiwa once, on this PC only', async () => {
  desk.status = { access: { enabled: true }, jiwa: { installed: true, running: false } }
  const { unmount } = render(<SkyDive go={vi.fn()} />)
  await waitFor(() => expect(jiwaAction).toHaveBeenCalledWith('wake'))
  expect(jiwaAction).toHaveBeenCalledTimes(1)
  unmount()
  vi.mocked(jiwaAction).mockClear()
  vi.mocked(deskVia).mockReturnValue('relay') // the page is open on a phone
  render(<SkyDive go={vi.fn()} />)
  await screen.findByText('Hello Boss')
  await screen.findByLabelText('Systems ready: 2/3')
  expect(jiwaAction).not.toHaveBeenCalled()
})

it('sends nothing to the PC while STOP is on', async () => {
  vi.mocked(api).mockImplementation(async (url) => (url.includes('/health') ? { ...HEALTH, halted: true } : {}))
  vi.mocked(apiStream).mockResolvedValue({ kind: 'chat', status: 'blocked', reply: 'STOP is on.' })
  render(<SkyDive go={vi.fn()} />)
  await screen.findByText('STOP is on: actions are blocked')
  ask('open chrome')
  expect(await chat().findByText('STOP is on.')).toBeInTheDocument()
  expect(jiwaInstant).not.toHaveBeenCalled()
})

it('speaks one answer at a time, and hush drops the ones still waiting', async () => {
  const first = later()
  const said = []
  const jv = {
    speak: (t) => {
      said.push(t)
      return first.promise
    },
    speakStream: vi.fn(),
    stop: vi.fn(),
  }
  const { result } = renderHook(() => useSpeaker(jv))
  void result.current.say('one')
  void result.current.say('two')
  expect(result.current.stream()).toBeNull() // someone is speaking: this answer waits its turn
  await act(async () => {})
  expect(said).toEqual(['one'])
  result.current.hush()
  await act(async () => first.done())
  expect(said).toEqual(['one'])
  await act(async () => void result.current.say('three'))
  expect(said).toEqual(['one', 'three'])
})

it('asks back when a spoken action was unclear, and does it only after yes', async () => {
  let rec
  window.SpeechRecognition = class {
    constructor() {
      rec = this
    }
    start() {}
    stop() {}
    abort() {}
  }
  vi.mocked(jiwaInstant).mockResolvedValue({ reply: 'Deleted.', status: 'ok' })
  localStorage.setItem('skydive.listen', 'always')
  const hear = (transcript, confidence) =>
    act(() =>
      rec.onresult({ resultIndex: 0, results: [Object.assign([{ transcript, confidence }], { isFinal: true })] }),
    )
  try {
    render(<SkyDive go={vi.fn()} />)
    await screen.findByLabelText('Systems ready: 3/3')
    hear('delete the old report', 0.4)
    expect(screen.getByRole('alertdialog')).toHaveTextContent('delete the old report')
    expect(jiwaInstant).not.toHaveBeenCalled()
    hear('no', 0.9)
    expect(screen.queryByRole('alertdialog')).toBeNull()
    hear('delete the new report', 0.4)
    hear('haan', 0.9)
    await waitFor(() => expect(jiwaInstant).toHaveBeenCalledTimes(1))
    expect(vi.mocked(jiwaInstant).mock.calls[0][0]).toBe('delete the new report')
  } finally {
    delete window.SpeechRecognition
  }
})

it('lists every installed app and opens one with a click', async () => {
  localStorage.setItem('skydive.tab', 'control')
  vi.mocked(jiwaInstant).mockResolvedValue({ reply: 'Opening Google Chrome.', status: 'ok' })
  render(<SkyDive go={vi.fn()} />)
  await screen.findByTitle('Open Calculator')
  fireEvent.change(screen.getByLabelText('Find an app'), { target: { value: 'chro' } })
  expect(screen.queryByTitle('Open Calculator')).toBeNull()
  fireEvent.click(screen.getByTitle('Open Google Chrome'))
  await waitFor(() => expect(jiwaInstant).toHaveBeenCalled())
  expect(vi.mocked(jiwaInstant).mock.calls[0][0]).toBe('open Google Chrome')
})

it('asks for the microphone only when "Allow everything" is pressed, then turns voice control on', async () => {
  localStorage.setItem('skydive.tab', 'control')
  const stop = vi.fn()
  const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] })
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } })
  try {
    render(<SkyDive go={vi.fn()} />)
    const button = await screen.findByText('Allow everything')
    expect(getUserMedia).not.toHaveBeenCalled()
    fireEvent.click(button)
    await waitFor(() => expect(localStorage.getItem('skydive.listen')).toBe('wake'))
    expect(stop).toHaveBeenCalled()
  } finally {
    delete navigator.mediaDevices
  }
})

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ api: vi.fn(), onPc: vi.fn(), step: vi.fn(), voice: {}, like: null }))
vi.mock('../lib/api', () => ({ api: h.api, apiStream: vi.fn(), getApiBase: () => '', freshAccessToken: vi.fn() }))
vi.mock('../lib/computer', async (real) => ({
  ...(await real()),
  onPc: h.onPc,
  computerStatus: async () => ({ enabled: true, local: true }),
}))
vi.mock('../lib/pcSource', () => ({
  pcGet: async () => ({ live: { cpu: { percent: 12 }, mem: { percent: 44 }, gpu: null, system_disk: null } }),
}))
vi.mock('../lib/hands', async (real) => ({
  ...(await real()),
  handsReady: async () => {},
  handsStep: h.step,
  handsStop: async () => {},
}))
const jv = { speak: vi.fn(async () => {}), stop: vi.fn(), unlock: vi.fn(), speaking: false, analyser: () => null }
const ask = vi.fn(async () => ({ reply: 'Sunny.' }))
vi.mock('../views/ultron/ultronTalk', () => ({
  useUltronVoice: () => ({ jv, prefs: { persona: 'ultron' }, setVoice: vi.fn(), catalog: null }),
  useUltronTalk: () => ({ ask, busy: false, answer: null, stop: vi.fn() }),
  openClient: vi.fn(),
}))
vi.mock('../lib/useVoiceCommand', () => ({
  useVoiceCommand: (o) => ((h.voice = o), { interim: '', error: '' }),
}))
vi.mock('../views/open-ultron/neuralOrb', () => ({ NeuralOrb: { create: () => null } }))
vi.mock('../views/open-ultron/humanoid', () => ({ Humanoid: { create: () => null } }))
vi.mock('../views/open-ultron/voiceId', async (real) => ({
  ...(await real()),
  listenTo: async () => ({ last: () => new Float32Array(10), level: () => 0, stop() {} }),
  likeOwner: async () => h.like,
}))

const { OpenUltron } = await import('../views/open-ultron/OpenUltron')
const { runPilot } = await import('../views/open-ultron/pilotRun')
const say = await import('../views/open-ultron/ultronSay')
const { features, speechSeconds } = await import('../views/open-ultron/voiceId')

let plans
beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  h.like = null
  window.matchMedia ??= () => ({ matches: false })
  plans = []
  h.api.mockImplementation(async (path) =>
    path === '/api/jarvis/pilot/next'
      ? { steps: plans.shift() || [] }
      : { cloud: { available: true, model: 'm' }, local: {} },
  )
  h.onPc.mockImplementation(async (path) => (path === '/pilot/look' ? { window: 'Calculator', items: [] } : {}))
  h.step.mockImplementation(async () => ({ done: true, say: 'Done.' }))
})

describe('what Ultron understands by itself', () => {
  it('knows its own controls', () => {
    const c = (t) => say.control(t)
    expect(c('Ultron, stop')).toEqual({ do: 'stop' })
    expect(c('switch to humanoid')).toEqual({ do: 'look', value: 'humanoid' })
    expect(c('go green')).toEqual({ do: 'colour', value: 'green' })
    expect(c('Pilot mode. Open Calculator and add 2')).toEqual({
      do: 'pilot',
      value: true,
      task: 'Open Calculator and add 2',
    })
    expect(c('exit pilot mode')).toEqual({ do: 'pilot', value: false })
    expect(c('forget my voice')).toEqual({ do: 'forget' })
    expect(c('what apps did I use today?')).toEqual({ do: 'usage' })
    expect(c('clear temp files')).toEqual({ do: 'temp' })
    expect(c('what is the weather')).toBeNull()
  })
  it('sends questions to the model and orders to Pilot', () => {
    expect(say.isOrder("what's the time")).toBe(false)
    expect(say.isOrder('open Notepad and write hello')).toBe(true)
    expect(say.stepsOf('volume 40 and open YouTube')).toHaveLength(2)
    expect(say.stepsOf('volume 40 and tell me a joke')).toBeNull()
  })
  it('saves, runs and deletes routines', () => {
    expect(say.routine('when I say movie time volume 40 and open YouTube').say).toMatch(/^Saved/)
    expect(say.routine('Movie time!')).toEqual({ run: 'volume 40 and open YouTube' })
    expect(say.routine('when I say party tell me a joke').say).toMatch(/only put PC steps/)
    expect(say.routine('delete the movie time routine').say).toMatch(/^Deleted/)
    expect(say.routines()).toEqual([])
  })
})

describe('Pilot', () => {
  const go = (o = {}) =>
    runPilot({
      request: 'x',
      onStep: () => {},
      say: () => {},
      confirm: async () => true,
      signal: new AbortController().signal,
      ...o,
    })
  const click = { step: { kind: 'find', name: 'Send', act: 'click' } }
  it('believes "done" only after it has looked again', async () => {
    plans = [[click, { done: 'Finished.' }], [{ done: 'Sent.' }]]
    expect(await go()).toEqual({ ok: true, text: 'Sent.' })
    expect(h.onPc.mock.calls.filter(([p]) => p === '/pilot/look')).toHaveLength(2)
    expect(h.onPc.mock.calls.at(-1)[0]).toBe('/pilot/end')
  })
  it('does nothing risky without a yes', async () => {
    h.step.mockImplementation(async () => ({ done: false, ask: 'Click Send' }))
    plans = [[click]]
    expect((await go({ confirm: async () => false })).ok).toBe(false)
    expect(h.step).toHaveBeenCalledTimes(1)
    expect(h.step.mock.calls[0][1]).toBeFalsy()
  })
  it('stops at once', async () => {
    const ctl = new AbortController()
    h.step.mockImplementation(async () => (ctl.abort(), { done: true, say: 'ok' }))
    plans = [[click, click]]
    expect(await go({ signal: ctl.signal })).toEqual({ ok: false, text: 'Stopped.' })
    expect(h.step).toHaveBeenCalledTimes(1)
  })
  it('reads the screen again when a name is not there', async () => {
    h.step.mockRejectedValueOnce(Object.assign(new Error('not there'), { status: 404 }))
    plans = [[click, click], [{ done: 'ok' }]]
    expect((await go()).ok).toBe(true)
    expect(h.step).toHaveBeenCalledTimes(1)
  })
})

describe('voice features', () => {
  it('takes the mean out and hears silence as no speech', () => {
    const tone = Float32Array.from({ length: 16000 }, (_, i) => Math.sin(i / 5) * (i % 3000) * 1e-4)
    const { data, frames } = features(tone)
    expect(frames).toBe(98)
    let m = 0
    for (let f = 0; f < frames; f++) m += data[f * 80 + 7]
    expect(Math.abs(m / frames)).toBeLessThan(1e-4)
    expect(speechSeconds(new Float32Array(16000))).toBe(0)
  })
})

describe('the page', () => {
  const type = async (t) => {
    fireEvent.change(screen.getByLabelText('Message to Ultron'), { target: { value: t } })
    await act(async () => fireEvent.click(screen.getByLabelText('Send')))
  }
  it('answers questions and shows real readings', async () => {
    render(<OpenUltron go={() => {}} />)
    expect(await screen.findByText('44%')).toBeTruthy()
    await type('what is the weather')
    expect(ask).toHaveBeenCalledWith('what is the weather', 'text')
  })
  it('lets Pilot work and asks on the page before a risky step', async () => {
    render(<OpenUltron go={() => {}} />)
    await screen.findByText(/Neural interface · online/)
    h.step.mockImplementation(async (s, sure) =>
      sure ? { done: true, say: 'Clicked.' } : { done: false, ask: 'Click Send' },
    )
    plans = [[{ step: { kind: 'find', name: 'Send', act: 'click' } }], [{ done: 'It is sent.' }]]
    await type('pilot mode. send the note')
    expect(await screen.findByRole('alertdialog')).toBeTruthy()
    expect(h.step).toHaveBeenCalledTimes(1)
    await act(async () => fireEvent.click(screen.getByText('Yes')))
    await waitFor(() => expect(screen.getAllByText('It is sent.').length).toBeGreaterThan(0))
    expect(h.step.mock.calls[1][1]).toBe(true)
  })
  it('changes look and colour and keeps them', async () => {
    const { container } = render(<OpenUltron go={() => {}} />)
    await type('switch to humanoid')
    await type('go blue')
    expect(container.querySelector('.ou.humanoid')).toBeTruthy()
    expect(JSON.parse(localStorage.getItem('ultron.open'))).toMatchObject({ look: 'humanoid', colour: 'blue' })
  })
  it('ignores another voice once it knows yours, but anybody can say stop', async () => {
    localStorage.setItem('ultron.voiceprint', JSON.stringify(Array(256).fill(0.0625)))
    render(<OpenUltron go={() => {}} />)
    await act(async () =>
      fireEvent.click(screen.getByLabelText('Turn the microphone on', { selector: '.ou-bar button' })),
    )
    h.like = 0.1
    await act(async () => h.voice.onCommand('what is the weather'))
    expect(ask).not.toHaveBeenCalled()
    await act(async () => h.voice.onCommand('stop'))
    expect(jv.stop).toHaveBeenCalled()
    h.like = 0.5
    await act(async () => h.voice.onCommand('what is the weather'))
    expect(ask).toHaveBeenCalledWith('what is the weather', 'voice')
  })
  it('clears temporary files only after a yes', async () => {
    h.onPc.mockImplementation(async (p, o) =>
      o?.json?.sure ? { done: true, say: 'Cleared.' } : { done: false, ask: 'Delete 3 old files' },
    )
    render(<OpenUltron go={() => {}} />)
    await type('clear temp files')
    await act(async () => fireEvent.click(screen.getByText('No')))
    expect(h.onPc.mock.calls.some(([p, o]) => p === '/temp' && o.json.sure)).toBe(false)
  })
})

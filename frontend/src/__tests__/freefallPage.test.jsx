// Freefall's page: what is done at once on this PC, what goes to the screen agent, and doing it all by voice.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { quickPlan } from '../lib/hands'
import { FreefallPage } from '../views/desktop/FreefallPage'
import { outcome, ownCommand, queued } from '../views/desktop/freefallVoice'

vi.mock('../lib/api', async (original) => ({ ...(await original()), api: vi.fn() }))

const RUN = '/api/desktop-agents/freefall/run'
const HANDS = '/api/jarvis/computer/hands'
const FF = { installed: true, dir: 'x', key: true, planner: 'quick', careful: 'better', history: [] }
let pc // the pretend PC
let recs

const posts = (url) => api.mock.calls.filter(([u, o]) => u === url && o?.method === 'POST').map(([, o]) => o.json)
const ran = (task, over) => ({
  id: `run-${task}`,
  task,
  live: true,
  state: 'done',
  result: 'done after 1 turn(s), 2 command(s): It worked.',
  started: Date.now() / 1000,
  ended: Date.now() / 1000,
  last: 0,
  lines: [],
  confirm: null,
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  recs = []
  pc = { view: null, hands: () => ({ done: true, say: 'ok' }), run: (j) => ran(j.task), ff: FF }
  window.webkitSpeechRecognition = class {
    constructor() {
      recs.push(this)
    }
    start() {}
    stop() {
      this.onend?.()
    }
    abort() {}
  }
  api.mockImplementation(async (url, o = {}) => {
    const path = url.split('?')[0]
    const post = o.method === 'POST'
    if (path === '/api/desktop-agents/status') return { access: { enabled: true, local: true }, freefall: pc.ff }
    if (path === '/api/jarvis/computer/status') return { enabled: true, local: true }
    if (path === '/api/jarvis/computer/screen') return { image: 'data:image/jpeg;base64,AA', w: 16, h: 9 }
    if (path === HANDS) return pc.hands(o.json)
    if (path === RUN) return post ? (pc.view = pc.run(o.json)) : { run: pc.view }
    if (path === '/api/desktop-agents/freefall/answer') return (pc.view = { ...pc.view, confirm: null, state: 'done' })
    if (path === '/api/desktop-agents/freefall/stop') return (pc.view = { ...pc.view, confirm: null, state: 'stopped' })
    if (path === `${HANDS}/stop`) return {}
    throw new Error(`offline ${path}`)
  })
})
afterEach(() => delete window.webkitSpeechRecognition)

async function open() {
  render(<FreefallPage go={vi.fn()} />)
  await screen.findByText('Ready')
}
const type = async (text) => {
  const box = screen.getByLabelText('Task for Freefall')
  fireEvent.change(box, { target: { value: text } })
  await act(async () => void fireEvent.submit(box.form))
}
const hear = async (text) => {
  const result = Object.assign([{ transcript: text, confidence: 0.92 }], { isFinal: true })
  await act(async () => void recs.at(-1).onresult({ resultIndex: 0, results: [result] }))
}
const steps = () => within(screen.getByRole('list', { name: 'Steps' })).getAllByRole('listitem')

describe('what is done at once', () => {
  it.each([
    ['open notepad', ['open'], ''],
    ['Open Notepad and type hello and press enter', ['open', 'type', 'key'], ''],
    ['notepad kholo', ['open'], ''],
    ['search YouTube for salt and pepper', ['search'], ''],
    [
      'Open Calculator and work out 128 times 24',
      ['open'],
      'work out 128 times 24 (in calculator, which is already open)',
    ],
  ])('%s', (task, kinds, rest) => {
    const plan = quickPlan(task)
    expect([plan.steps.map((s) => s.kind), plan.rest]).toEqual([kinds, rest])
  })
  it.each(['turn on dark mode', 'type hello and send it', 'search youtube for lofi and play the first video'])(
    'needs a look at the screen: %s',
    (task) => expect(quickPlan(task)).toBeNull(),
  )

  it('does simple steps on the PC with no AI, and never starts the screen agent', async () => {
    await open()
    await type('open notepad and type hello')
    expect(await screen.findByText('Done: all 2 steps.')).toBeInTheDocument()
    expect(posts(HANDS).map((j) => j.kind)).toEqual(['open', 'type'])
    expect(posts(RUN)).toEqual([])
    expect(steps().map((li) => li.className)).toEqual(['done', 'done'])
  })

  it('opens the app at once and leaves only the rest to the screen agent', async () => {
    await open()
    await type('open calculator and work out 2 times 3')
    expect(await screen.findByText('It worked.')).toBeInTheDocument()
    expect(posts(RUN)).toEqual([
      { task: 'work out 2 times 3 (in calculator, which is already open)', live: true, voice: false },
    ])
    expect(screen.getByText('open calculator and work out 2 times 3')).toBeInTheDocument()
    expect(steps()[0]).toHaveTextContent('Open calculator')
  })

  it('lets the screen agent look for something that has no name to find', async () => {
    pc.hands = (j) => {
      if (j.kind === 'find') throw Object.assign(new Error('I can’t find it'), { status: 404 })
      return { done: true, say: 'ok' }
    }
    await open()
    await type('open notepad and click on blue star')
    await waitFor(() => expect(posts(RUN).map((j) => j.task)).toEqual(['Click “blue star”']))
  })

  it('does not hand over when you took the mouse, or when two apps fit', async () => {
    const errors = [
      Object.assign(new Error('You moved the mouse, so I stopped.'), { status: 409 }),
      Object.assign(new Error('Which one: Paint, Paint 3D?'), { status: 404 }),
    ]
    pc.hands = () => {
      throw errors.shift()
    }
    await open()
    await type('move the mouse left')
    expect(await screen.findByText('You moved the mouse, so I stopped.')).toBeInTheDocument()
    await type('open paint')
    expect(await screen.findByText('Which one: Paint, Paint 3D?')).toBeInTheDocument()
    expect(posts(RUN)).toEqual([])
  })

  it('a dry run touches nothing, and one press then does it for real', async () => {
    await open()
    fireEvent.click(screen.getByRole('radio', { name: 'Dry-run' }))
    await type('open notepad and type hello')
    expect(screen.getByText('I would do these 2 steps at once.')).toBeInTheDocument()
    expect([posts(HANDS), posts(RUN)]).toEqual([[], []])
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Do it for real' })))
    expect(await screen.findByText('Done: all 2 steps.')).toBeInTheDocument()
  })

  it('runs the queue after a task that was done at once', async () => {
    let let1
    pc.hands = (j) => (j.name === 'paint' ? new Promise((r) => (let1 = r)) : { done: true, say: `Opened ${j.name}.` })
    await open()
    await type('open paint')
    await type('open word')
    expect(within(screen.getByRole('region', { name: 'Up next' })).getByText('open word')).toBeInTheDocument()
    await act(async () => let1({ done: true, say: 'Opened Paint.' }))
    expect(await screen.findByText('Opened word.', {}, { timeout: 3000 })).toBeInTheDocument()
  })

  it('uses the careful model only when it is chosen', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Setup' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Careful' }))
    expect(screen.getByText('better')).toBeInTheDocument()
    await type('turn on dark mode')
    expect(posts(RUN)[0].speed).toBe('careful')
  })
})

describe('by voice', () => {
  const handsFree = async () => {
    await open()
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: /Hey Freefall/ })))
  }

  it('acts only on its name, asks before a risky step and takes a spoken yes', async () => {
    pc.hands = (j) => (j.kind === 'find' && !j.sure ? { done: false, ask: 'Click “Send”' } : { done: true, say: 'ok' })
    await handsFree()
    await hear('open notepad and click on send')
    expect(posts(HANDS)).toEqual([])
    expect(screen.getByText(/Start with “Hey Freefall”/)).toBeInTheDocument()
    await hear('hello free fall open notepad and click on send')
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('Click “Send”')
    await hear('yes')
    expect(await screen.findByText('Done: all 2 steps.')).toBeInTheDocument()
    expect(posts(HANDS).map((j) => [j.kind, j.sure])).toEqual([
      ['open', false],
      ['find', false],
      ['find', true],
    ])
  })

  it('a spoken no leaves the step undone', async () => {
    pc.hands = () => ({ done: false, ask: 'Close “Notes”' })
    await handsFree()
    await hear('hey freefall close this window')
    await screen.findByRole('alertdialog')
    await hear('no')
    expect(await screen.findByText('You said no, so I left it.')).toBeInTheDocument()
    expect(posts(HANDS)).toHaveLength(1)
  })

  it('answers the screen agent’s question and stops it, both by voice', async () => {
    const asking = {
      state: 'running',
      ended: null,
      confirm: { text: 'press return (sends it).', at: Date.now() / 1000 },
    }
    pc.run = (j) => ran(j.task, asking)
    await handsFree()
    await hear('hey freefall write to my friend')
    await screen.findByRole('alertdialog')
    await hear('haan')
    await waitFor(() => expect(posts('/api/desktop-agents/freefall/answer')).toEqual([{ yes: true }]))
    await hear('hey freefall write to my friend')
    await screen.findByRole('alertdialog')
    await hear('stop')
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Stopped'))
    expect(posts('/api/desktop-agents/freefall/answer')).toHaveLength(1)
  })

  it('knows its own words and leaves the rest as tasks', () => {
    expect(ownCommand('yes', { waiting: true })).toEqual({ do: 'yes', final: true })
    expect([ownCommand('yes'), ownCommand('open settings'), ownCommand('do it')]).toEqual([
      undefined,
      undefined,
      undefined,
    ])
    expect(ownCommand('do it', { dryDone: true }).do).toBe('real')
    expect(ownCommand('show my screen')).toEqual({ do: 'screen', value: true })
    expect([queued('next, open paint'), queued('add open word to the queue'), queued('next window')]).toEqual([
      'open paint',
      'open word',
      '',
    ])
  })

  it('says how it went in plain words', () => {
    const said = (result, state = 'done') => outcome({ result, state })
    expect(said('done after 2 turn(s), 5 command(s): Dark mode is on.')).toBe('Dark mode is on.')
    expect(said('done after 1 turn(s), 1 command(s)')).toBe('Done.')
    expect(said('max_turns after 10 turn(s), 9 command(s)', 'failed')).toMatch(/smaller steps/)
    expect(said('unverified after 2 turn(s), 5 command(s); model claimed: ok')).toMatch(/could not check/)
  })
})

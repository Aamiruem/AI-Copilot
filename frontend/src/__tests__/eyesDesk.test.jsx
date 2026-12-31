import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { latestDay, satellite } from '../lib/vision/satellite'
import { GRID, MotionWatch, sharpness } from '../lib/vision/watch'
import { DEFAULT_VISION } from '../views/jarvis/Eyes'
import { EyesView } from '../views/jarvis/EyesView'
import { eyesCommand, report, spoken, useEyesDesk } from '../views/jarvis/eyesDesk'
import { everyday } from '../views/jarvis/understand'

const api = vi.hoisted(() => vi.fn())
vi.mock('../lib/api', async (real) => ({ ...(await real()), api }))
const pictures = vi.hoisted(() => vi.fn(async () => []))
vi.mock('../lib/vision/pictures', async (real) => ({ ...(await real()), pictures }))
vi.mock('@mediapipe/tasks-audio', () => ({ AudioClassifier: {} }))
beforeEach(() => {
  HTMLCanvasElement.prototype.getContext = () => null
  vi.stubGlobal('requestAnimationFrame', () => 1)
})
afterEach(() => {
  cleanup()
  api.mockReset()
  pictures.mockClear()
  vi.unstubAllGlobals()
})

const say = (words, at) => eyesCommand(everyday(words).toLowerCase(), at)

describe('what you can say to the eyes', () => {
  it.each([
    ['what is wrong with this', 'inspect'],
    ['check this for problems', 'inspect'],
    ['is this plant sick', 'inspect'],
    ['how do i fix this', 'inspect'],
    ['find the problem', 'inspect'],
    ['isme kya problem hai', 'inspect'],
    ['start watching', 'watch', true],
    ['guard my room', 'watch', true],
    ['nigrani shuru karo', 'watch', true],
    ['nigrani band karo', 'watch', false],
    ['stop watching', 'watch', false],
    ['what did you see while i was away', 'report'],
    ['listen for sounds', 'hear', true],
    ['what is that sound', 'sound'],
    ['show me the satellite view of jaipur', 'satellite', 'jaipur'],
    ['show me the taj mahal from space', 'satellite', 'the taj mahal'],
  ])('%s', (words, what, value) => {
    const c = say(words)
    expect(c?.do).toBe(what)
    if (value !== undefined) expect(c.value).toBe(value)
  })

  it.each([
    'watch a movie',
    'what is wrong with my computer',
    'how do i fix my bike',
    'is it safe to travel to goa',
    'listen to music',
    'find problems in my code',
    'check my tasks',
    'stop',
    'record a voice note',
    'open youtube',
    'what is this',
  ])('leaves “%s” to the rest of JARVIS', (words) => expect(say(words, true)).toBe(null))

  it('takes common words only while the eyes are in use', () => {
    expect(say('zoom in')).toBe(null)
    expect(say('zoom in', true)).toEqual({ do: 'zoom', value: 'in' })
    expect(say('zoom to 3x', true)).toEqual({ do: 'zoom', value: 3 })
    expect(say('take a photo', true)).toEqual({ do: 'photo' })
    expect(say('turn on the torch', true)).toEqual({ do: 'torch', value: true })
    expect(say('turn off the torch', true)).toEqual({ do: 'torch', value: false })
    expect(say('switch camera', true)).toEqual({ do: 'camera' })
    expect(say('stop recording', true)).toEqual({ do: 'record', value: false })
  })
})

describe('noticing movement', () => {
  const flat = (v) => new Uint8Array(GRID[0] * GRID[1]).fill(v)
  const block = (v, x0, w) => {
    const g = flat(v)
    for (let y = 10; y < 26; y++) for (let x = x0; x < x0 + w; x++) g[y * GRID[0] + x] = 230
    return g
  }
  const warm = (m) => {
    for (let i = 0; i < 8; i++) m.feed(flat(90))
  }
  it('sees something move, but not a light that goes on', () => {
    const m = new MotionWatch()
    warm(m)
    expect(m.feed(flat(150)).moving).toBe(false)
    expect(m.feed(flat(150)).moving).toBe(false)
    const n = new MotionWatch()
    warm(n)
    expect(n.feed(block(90, 20, 10)).moving).toBe(false) // one odd frame is not enough
    const r = n.feed(block(90, 24, 10))
    expect(r.moving).toBe(true)
    expect(r.box.x).toBeGreaterThan(0.25)
  })
  it('looks only inside the chosen area', () => {
    const m = new MotionWatch()
    warm(m)
    const right = { x: 0.7, y: 0, w: 0.3, h: 1 }
    m.feed(block(90, 4, 10), 'high', right)
    expect(m.feed(block(90, 6, 10), 'high', right).moving).toBe(false)
  })
  it('knows a sharp picture from a soft one', () => {
    const hard = Uint8Array.from({ length: 400 }, (_, i) => (i % 2 ? 255 : 0))
    expect(sharpness(hard, 20, 20)).toBeGreaterThan(sharpness(new Uint8Array(400).fill(120), 20, 20))
  })
})

describe('satellite pictures', () => {
  it('asks for the right place and never for a day that is not there yet', () => {
    const near = satellite({ lat: 26.9, lon: 75.8 })
    expect(near.url).toContain('World_Imagery')
    expect(near.note).toMatch(/not live/)
    const day = satellite({ lat: 26.9, lon: 75.8, layer: 'daily', date: '2099-01-01' })
    expect(day.date).toBe(latestDay())
    expect(day.url).toContain(`TIME=${latestDay()}`)
    expect(satellite({ lat: 0, lon: 0, span: 99 }).span).toBe(1)
  })
})

const LEAF = {
  name: 'Rose leaf',
  subject: 'plant',
  state: 'attention',
  summary: 'This leaf has white patches.',
  facts: [],
  tips: ['Water the soil only.'],
  problems: [
    { title: 'Powdery mildew', sign: 'White dust.', sure: 'high', steps: ['Cut off the leaf.', 'Give it air.'] },
  ],
  example: 'One cut stopped it.',
  expert: '',
  closer: '',
  wiki: ['Rose', 'Powdery mildew'],
  model: 'm',
  latency_ms: 1200,
}
const engine = (ui = {}, more = {}) => ({
  ui: {
    status: 'live',
    kind: 'camera',
    cameras: [],
    objects: [],
    evidence: [],
    can: {},
    zoom: 1,
    gain: 1,
    camera: 'ok',
    ...ui,
  },
  isLive: () => (ui.status || 'live') !== 'off',
  start: vi.fn(async () => true),
  inspect: vi.fn(async (q, o) => ({ ...LEAF, image: o?.image || 'data:image/jpeg;base64,AA' })),
  watch: vi.fn(async () => true),
  stop: vi.fn(),
  forget: vi.fn(),
  render: vi.fn(),
  ...more,
})

describe('pictures by name', () => {
  it('takes the Wikipedia picture, else a Commons photo with its author, and only from Wikimedia', async () => {
    const real = await vi.importActual('../lib/vision/pictures')
    const J = (x) => ({ ok: true, json: async () => x })
    const get = vi.fn(async (u) => {
      const q = new URL(u).searchParams
      if (u.startsWith('https://en.wikipedia.org')) {
        const src = { Rose: 'https://upload.wikimedia.org/r.jpg', Evil: 'https://evil.example/x.jpg' }[q.get('titles')]
        return J({ query: { pages: [{ title: q.get('titles'), thumbnail: src && { source: src } }] } })
      }
      if (!q.get('gsrsearch').startsWith('Mildew')) return J({ error: { code: 'busy' } })
      const meta = { Artist: { value: '<a href="x">Ann</a>' }, LicenseShortName: { value: 'CC BY 4.0' } }
      const info = {
        thumburl: 'https://thumb.wikimedia.org/m.jpg',
        descriptionurl: 'https://commons.wikimedia.org/wiki/File:M.jpg',
        extmetadata: meta,
      }
      return J({ query: { pages: [{ imageinfo: [info] }] } })
    })
    vi.stubGlobal('fetch', get)
    const list = await real.pictures(['Rose', 'Mildew', 'Evil'])
    expect(list.map((p) => p.title)).toEqual(['Rose', 'Mildew'])
    expect(list[1].text).toBe('Ann, CC BY 4.0')
    get.mockRejectedValue(new Error('offline'))
    expect(await real.pictures(['Other'])).toEqual([])
  })
})

describe('answers', () => {
  it('says the thing, the problem and the first step', () => {
    const t = spoken(LEAF)
    expect(t).toContain('I found: Powdery mildew. First step: Cut off the leaf.')
    expect(spoken({ ...LEAF, problems: [], state: 'good' })).toContain('I see no problem.')
    expect(spoken({ ...LEAF, subject: 'body', problems: [], expert: 'See a doctor' })).toMatch(/See a doctor\.$/)
  })
  it('sends only names for the pictures, and nothing about a body', async () => {
    api.mockResolvedValue({ pictures: [], sources: [], note: '' })
    const eyes = engine()
    const { result } = renderHook(() => useEyesDesk({ eyes, updateVision: vi.fn(), open: vi.fn() }))
    await act(() => result.current.run({ do: 'inspect', value: 'what is wrong with this' }))
    expect(api.mock.calls[0][1].json).toEqual({ query: 'Powdery mildew Rose leaf' })
    expect(pictures).toHaveBeenLastCalledWith(LEAF.wiki)
    eyes.inspect.mockResolvedValue({ ...LEAF, subject: 'body', image: 'x' })
    await act(() => result.current.run({ do: 'inspect', value: '' }))
    expect(pictures).toHaveBeenLastCalledWith([])
    // a follow-up question is about the same picture
    await act(() => result.current.run({ do: 'again', value: 'is it serious' }))
    expect(eyes.inspect).toHaveBeenLastCalledWith('is it serious', { image: 'x' })
  })
  it('counts what happened', () => {
    expect(report([])).toMatch(/Nothing happened/)
    const list = [
      { t: 2, kind: 'person', text: 'I see a person.' },
      { t: 1, kind: 'motion', text: 'x' },
    ]
    expect(report(list)).toMatch(/^2 alerts: 1 with a person, 1 with movement/)
  })
})

function Page({ eyes, speak = vi.fn() }) {
  const desk = useEyesDesk({ eyes, updateVision: vi.fn(), open: vi.fn() })
  return <EyesView eyes={eyes} desk={desk} vision={DEFAULT_VISION} updateVision={vi.fn()} ask={vi.fn()} speak={speak} />
}

describe('the Eyes page', () => {
  it('shows only the way in while the camera is off', () => {
    const eyes = engine({ status: 'off' })
    render(<Page eyes={eyes} />)
    expect(screen.queryByRole('toolbar')).toBeNull()
    expect(screen.queryByText('Check this')).toBeNull()
    fireEvent.click(screen.getByText('Open the camera'))
    expect(eyes.start).toHaveBeenCalledWith({ kind: 'camera' })
  })
  it('checks what it sees, shows the solution with pictures and says it', async () => {
    pictures.mockResolvedValueOnce([
      {
        title: 'Powdery mildew',
        image: 'https://upload.wikimedia.org/a.jpg',
        url: 'https://en.wikipedia.org/wiki/P',
        text: '',
      },
    ])
    api.mockResolvedValue({ sources: [{ title: 'How to treat it', url: 'https://example.org' }], note: '' })
    const speak = vi.fn()
    render(<Page eyes={engine()} speak={speak} />)
    await act(async () => fireEvent.click(screen.getByText('Check this')))
    expect(screen.getByText('Cut off the leaf.')).toBeTruthy()
    expect(screen.getByText('Needs attention')).toBeTruthy()
    expect(await screen.findByAltText('Powdery mildew')).toBeTruthy()
    expect(screen.getByText('How to treat it')).toBeTruthy()
    expect(speak.mock.calls[0][0]).toContain('Powdery mildew')
  })
  it('shows why a check failed', async () => {
    const eyes = engine({}, { inspect: vi.fn().mockRejectedValue(new Error('No AI model answered.')) })
    render(<Page eyes={eyes} />)
    await act(async () => fireEvent.click(screen.getByText('Check this')))
    expect(screen.getByRole('alert').textContent).toBe('No AI model answered.')
  })
  it('asks before it deletes the alert pictures', () => {
    const eyes = engine({ evidence: [{ id: '1', t: 1, kind: 'motion', text: 'Something moved.', image: 'data:,' }] })
    render(<Page eyes={eyes} />)
    fireEvent.click(screen.getByRole('tab', { name: /Watch/ }))
    fireEvent.click(screen.getByText('Delete all'))
    expect(eyes.forget).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Delete'))
    expect(eyes.forget).toHaveBeenCalled()
  })
  it('keeps the finer controls one click away', () => {
    render(<Page eyes={engine()} />)
    expect(screen.queryByRole('tab', { name: 'Gestures' })).toBeNull()
    fireEvent.click(screen.getByText(/Objects, gestures/))
    for (const t of ['Objects', 'Text & QR', 'Body & face', 'Gestures', 'Alert rules', 'Events', 'Camera & detectors'])
      fireEvent.click(screen.getByRole('tab', { name: t }))
    expect(screen.getByText('Best this camera gives')).toBeTruthy()
  })
})

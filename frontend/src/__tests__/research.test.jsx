import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ResearchBoard } from '../views/jarvis/ResearchBoard'
import { asMarkdown, researchCommand, soFar, spokenReport, useResearchDesk } from '../views/jarvis/researchDesk'

const api = vi.hoisted(() => vi.fn())
const apiStream = vi.hoisted(() => vi.fn())
vi.mock('../lib/api', async (real) => ({ ...(await real()), api, apiStream }))
vi.mock('../lib/vision/pictures', () => ({ pictures: vi.fn(async () => []) }))

const src = (n, more) => ({
  n,
  title: `Page ${n}`,
  url: `https://s${n}.org/a`,
  site: `s${n}.org`,
  read: true,
  words: 1200,
  ...more,
})
const REPORT = {
  id: 'r1',
  question: 'Is solar cheap?',
  depth: 'standard',
  answer: 'Yes, it is [1][2].',
  backed: [{ text: 'It costs less than coal [1][2].', cites: [1, 2] }],
  single: [{ text: 'Panels last 25 years [2].', cites: [2] }],
  unsure: [],
  confidence: 'high',
  why: 'Two sites agree.',
  next: ['What about winter?'],
  pictures: [],
  used: [1, 2],
  sources: [src(1), src(2), src(3, { read: false, words: undefined })],
  latency_ms: 8900,
}
let desk
const jv = { speaking: false, speak: vi.fn(), stop: vi.fn() }
const ask = vi.fn()
const speak = vi.fn()
function Page() {
  desk = useResearchDesk({ open: () => {}, speak, askConfirm: ask })
  return <ResearchBoard desk={desk} jv={jv} />
}
beforeEach(() => {
  api.mockResolvedValue([])
  apiStream.mockResolvedValue(REPORT)
})
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

describe('what you can say', () => {
  it.each([
    ['deep research on solar power', false, { do: 'research', value: 'solar power' }],
    ['do deep research about gold', false, { do: 'research', value: 'gold' }],
    ['research gold', false, null],
    ['read it', false, null],
    ['stop', true, null],
    ['research gold', true, { do: 'research', value: 'gold' }],
    ['open source 2', true, { do: 'open', value: 2 }],
    ['go deeper', true, { do: 'deeper' }],
    ['save it', true, { do: 'save' }],
    ['make slides', true, { do: 'slides' }],
    ['read it to me', true, { do: 'read' }],
    ['show my reports', true, { do: 'list' }],
    ['what time is it', true, null],
  ])('%s (page open: %s)', (words, at, want) => expect(researchCommand(words, { at })).toEqual(want))
  it('stops only what runs', () => expect(researchCommand('stop', { at: true, working: true })).toEqual({ do: 'stop' }))
})

it('shows the answer while it is being written', () => {
  expect(soFar('## ANSWER\nYes **it** is.\n## FINDINGS\n- One [1]\n- Two\n## UNSURE\n- Hidden')).toEqual({
    answer: 'Yes it is.',
    findings: ['One [1]', 'Two'],
  })
})

it('reads aloud without source numbers, and keeps them in the file', () => {
  expect(spokenReport(REPORT)).toBe('Yes, it is. My confidence is high. 1 point is backed by two or more sites.')
  const md = asMarkdown(REPORT)
  expect(md).toContain('## Backed by two or more sites\n\n- It costs less than coal [1][2].')
  expect(md).toContain('[3] Page 3: https://s3.org/a')
  expect(md).not.toContain('Not certain')
})

describe('the page', () => {
  const type = async (q) => {
    fireEvent.change(screen.getByLabelText('What do you want to find out?'), { target: { value: q } })
    await act(async () => fireEvent.click(screen.getByText('Research')))
  }

  it('shows each step, then the report with its groups and sources', async () => {
    let event
    let finish
    apiStream.mockImplementation((_u, _b, o) => {
      event = (e) => act(() => o.onEvent(e))
      return new Promise((ok) => (finish = ok))
    })
    render(<Page />)
    fireEvent.click(screen.getByText('Quick'))
    await type('Is solar cheap?')
    expect(apiStream.mock.calls[0][1]).toEqual({ question: 'Is solar cheap?', depth: 'quick', report_id: '' })
    event({ type: 'search', queries: ['solar', 'solar 2026'] })
    expect(screen.getByText('Searching the web 2 ways at once')).toBeTruthy()
    event({ type: 'sources', sources: REPORT.sources })
    event({ type: 'read', n: 1, ok: true, words: 1200 })
    expect(screen.getByText('Reading: 1 of 3 pages')).toBeTruthy()
    event({ type: 'write' })
    event({ type: 'delta', text: '## ANSWER\nYes, it' })
    expect(screen.getByText('Yes, it')).toBeTruthy()
    await act(async () => finish(REPORT))
    expect(screen.getByText('Backed by two or more sites')).toBeTruthy()
    expect(screen.queryByText('Not certain')).toBe(null)
    expect(screen.getByText(/could not be opened, preview only/).textContent).toContain('not used')
    fireEvent.click(screen.getAllByLabelText('Source 2: Page 2')[0])
    expect(document.querySelector('.jr-sources .on').dataset.n).toBe('2')
    await act(async () => fireEvent.click(screen.getByText('What about winter?')))
    expect(apiStream.mock.calls[1][1]).toMatchObject({ question: 'What about winter?', report_id: 'r1' })
  })

  it('a stopped research shows nothing afterwards', async () => {
    let finish
    let signal
    apiStream.mockImplementation((_u, _b, o) => ((signal = o.signal), new Promise((ok) => (finish = ok))))
    render(<Page />)
    await type('Is solar cheap?')
    await act(async () => fireEvent.click(screen.getByText('Stop')))
    expect(signal.aborted).toBe(true)
    await act(async () => finish(REPORT))
    expect(screen.queryByText('Backed by two or more sites')).toBe(null)
    expect(screen.getByText('Try one of these')).toBeTruthy()
  })

  it('says why it failed', async () => {
    apiStream.mockRejectedValue(new Error('Too many research requests this minute.'))
    render(<Page />)
    await type('Is solar cheap?')
    expect(screen.getByRole('alert').textContent).toContain('Too many research requests')
  })

  it('by voice it answers at once and reads the result later; a report is deleted only after yes', async () => {
    api.mockImplementation(async (u) =>
      u.endsWith('/reports') ? [{ ...REPORT, sources: 3, created_at: '2026-12-31T10:00:00Z' }] : {},
    )
    render(<Page />)
    let said
    await act(async () => (said = await desk.run({ do: 'research', value: 'solar' }, { aloud: true })))
    expect(said).toContain('I am researching Solar')
    await waitFor(() => expect(speak).toHaveBeenCalledWith(expect.stringContaining('Yes, it is.')))
    const deletes = () => api.mock.calls.filter(([, o]) => o?.method === 'DELETE').length
    await act(async () => fireEvent.click(await screen.findByLabelText('Delete Is solar cheap?')))
    expect(deletes()).toBe(0)
    await act(() => ask.mock.calls[0][1]())
    expect(deletes()).toBe(1)
  })
})

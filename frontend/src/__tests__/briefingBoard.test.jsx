import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BriefingBoard, weeksOf } from '../views/jarvis/BriefingBoard'
import { briefingCommand, dayText, forgetBriefing, pick, useBriefingDesk } from '../views/jarvis/briefingDesk'
import { friendlyDates } from '../views/jarvis/when'

const api = vi.hoisted(() => vi.fn())
vi.mock('../lib/api', async (real) => ({ ...(await real()), api }))

const NOW = new Date('2026-12-31T10:00:00')
const task = (id, title, more = {}) => ({
  ...{ id, title, notes: '', day: '', time: '', from: '', priority: 'normal', done: false, done_on: '', late: false },
  ...more,
})
const share = (key, label, pct = null) => ({ key, label, pct, done: 0, total: 0 })
const make = (more = {}) => ({
  month: '2026-12',
  today: '2026-12-31',
  now: '2026-12-31T10:00:00',
  days: { '2026-12-31': [{ kind: 'task', id: 'a', title: 'Call Ravi', time: '17:00', done: false }] },
  spans: [task('s', 'Year review', { from: '2026-12-24', day: '2026-12-29' })],
  todo: [task('a', 'Call Ravi', { day: '2026-12-31', time: '17:00' }), task('b', 'Buy milk')],
  finished: [],
  goals: [],
  habits: [],
  alarms: [],
  unread: 2,
  rings: [
    share('today', 'Today', 50),
    share('month', 'This month'),
    share('goals', 'Goals'),
    share('habits', 'Habits'),
  ],
  bars: [share('high', 'High priority', 32), share('normal', 'Normal'), share('low', 'Low')],
  week: [{ day: '2026-12-31', done: 0 }],
  ...more,
})
let board
let ask
const calls = (method) =>
  api.mock.calls.filter(([, o]) => (o?.method || 'GET') === method).map(([u, o]) => [u, o?.json])
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true })
  forgetBriefing()
  board = make()
  ask = vi.fn()
  api.mockImplementation(async (url) => {
    if (url.startsWith('/api/life/board')) return board
    if (url.includes('/digest'))
      return { spoken: 'Good morning.', sections: [{ title: 'Security', text: 'All fine.' }] }
    if (url.includes('/mail/status')) return { enabled: false }
    return {}
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  api.mockReset()
})

const jv = { speaking: false, speak: vi.fn(), stop: vi.fn() }
function Page(props) {
  const desk = useBriefingDesk({ open: () => {}, speak: () => {}, ring: () => {}, askConfirm: ask })
  return <BriefingBoard desk={desk} jv={jv} go={() => {}} {...props} />
}
const use = async (more = {}) => {
  const spoken = vi.fn()
  const h = renderHook(() =>
    useBriefingDesk({ open: () => {}, speak: spoken, ring: vi.fn(), askConfirm: ask, ...more }),
  )
  await act(() => h.result.current.load())
  return { h, spoken, run: (cmd) => act(() => h.result.current.run(cmd)) }
}

describe('what you can say', () => {
  it.each([
    ['Brief me', 'read'],
    ['Set my briefing at 8 am', 'daily', '08:00'],
    ['mark call Ravi as done', 'finish', 'call Ravi'],
    ['what do i have on friday', 'day', '2027-01-01'],
    ['add a goal to run 5 km', 'add-goal', 'run 5 km'],
  ])('%s', (words, what, value) => {
    const c = briefingCommand(words, NOW)
    expect(c?.do).toBe(what)
    if (value) expect(c.value).toBe(value)
  })

  it('adds with the day and the time', () => {
    const v = (words, at) => briefingCommand(words, NOW, { at })?.value
    expect(v('add call Ravi to my list tomorrow at 5 pm')).toMatchObject({
      title: 'Call Ravi',
      day: '2027-01-01',
      time: '17:00',
    })
    expect(v('schedule Goa trip from 5 to 8 January')).toMatchObject({
      title: 'Goa trip',
      from: '2027-01-05',
      day: '2027-01-08',
    })
    expect(v('set an alarm for 6 am')).toMatchObject({ title: 'Alarm', day: '2027-01-01', time: '06:00' })
    expect(v('remind me to pay rent on the 5th')).toMatchObject({ title: 'Pay rent', day: '2027-01-05' })
  })

  it.each([
    'next month',
    'show my mail',
    'finish the report',
    'delete old files',
    'remind me to call mom in 10 minutes',
    'schedule a post',
    'set an alarm for 10 minutes',
    'what is the weather',
    'stop',
    'add numbers 5 and 6',
    'what is love',
  ])('leaves "%s" to the rest of JARVIS on other pages', (words) => {
    expect(briefingCommand(words, NOW)).toBe(null)
  })

  it('understands short words on the page, and alarm words only while one rings', () => {
    const at = (w, o) => briefingCommand(w, NOW, { at: true, ...o })
    expect(at('next month')).toEqual({ do: 'month', value: 1 })
    expect(at('show january')).toEqual({ do: 'month', value: '2027-01' })
    expect(at('show my mail')).toEqual({ do: 'view', value: 'mail' })
    expect(at('move call Ravi to friday')).toMatchObject({
      do: 'move',
      value: { name: 'call Ravi', day: '2027-01-01' },
    })
    expect(at('stop')).toBe(null)
    expect(at('stop', { ringing: true })).toEqual({ do: 'quiet' })
    expect(at('snooze for 5 minutes', { ringing: true })).toEqual({ do: 'snooze', value: 5 })
  })
})

describe('the desk', () => {
  it('never guesses between two tasks', () => {
    const list = [task('1', 'Call Ravi'), task('2', 'Call Sam'), task('3', 'Call')]
    expect(pick(list, 'ravi').id).toBe('1')
    expect(pick(list, 'call').id).toBe('3')
    expect(() => pick(list.slice(0, 2), 'call')).toThrow(/Which one/)
    expect(() => pick(list, 'cake')).toThrow(/no open task/)
  })

  it('saves days and times as the server expects them, and refuses a date that does not exist', async () => {
    const { run } = await use()
    const add = (words) => run(briefingCommand(words, NOW))
    expect(await add('schedule Goa trip from 5 to 8 January')).toBe(
      'Added: Goa trip, from Tuesday 5 January to Friday 8 January.',
    )
    expect(calls('POST').at(-1)[1]).toMatchObject({ due: '2027-01-08', start_day: '2027-01-05' })
    await add('add call Ravi to my list tomorrow at 5 pm')
    expect(calls('POST').at(-1)[1]).toMatchObject({ due: '2027-01-01T17:00', start_day: '' })
    const n = calls('POST').length
    await expect(add('add rent to my list on 31 February 2027')).rejects.toThrow(/not a real date/)
    expect(calls('POST')).toHaveLength(n)
  })

  it('deletes only after a yes', async () => {
    const { run } = await use()
    await run({ do: 'delete', value: 'buy milk' })
    expect(calls('DELETE')).toEqual([])
    await act(() => ask.mock.calls[0][1]())
    expect(calls('DELETE')[0][0]).toBe('/api/life/tasks/b')
  })

  it('rings once at the minute, and snoozes', async () => {
    board = make({ alarms: [task('a', 'Call Ravi', { day: '2026-12-31', time: '10:01' })] })
    const { h, spoken, run } = await use()
    await act(() => vi.advanceTimersByTimeAsync(58000))
    expect(h.result.current.ringing).toBe(null)
    await act(() => vi.advanceTimersByTimeAsync(3000))
    expect(h.result.current.ringing.id).toBe('a')
    expect(spoken.mock.calls).toEqual([['It is 10:01 am. Call Ravi.']])
    await run({ do: 'snooze', value: 10 })
    expect(h.result.current.ringing).toBe(null)
    expect(calls('PATCH').at(-1)[1].due).toMatch(/^2026-12-31T10:1[12]$/)
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(spoken).toHaveBeenCalledTimes(1)
  })

  it('reads a day and the dates of the briefing in words', () => {
    expect(dayText(board, '2026-12-31')).toBe('Today: Call Ravi at 5 pm.')
    expect(dayText(board, '2026-12-25')).toBe('Friday 25 December: Year review.')
    expect(friendlyDates('Gym (due 2027-01-05 18:30)', '2026-12-31')).toBe('Gym (due Tuesday 5 January, 6:30 pm)')
  })
})

describe('the board', () => {
  it('cuts work over several days into one bar for each week', () => {
    const bars = weeksOf(board).map((w) => w.items.filter((i) => i.span).map((i) => [i.a, i.b]))
    expect(bars).toEqual([[], [], [], [[4, 6]], [[0, 2]]])
  })

  it('shows real counts, and no number where there is nothing to count', async () => {
    render(<Page />)
    expect(await screen.findByLabelText('Today: 50 percent, 0 of 0')).toBeTruthy()
    expect(screen.getByLabelText('Goals: nothing to count yet')).toBeTruthy()
    expect(screen.getByLabelText('Alerts, 2 new')).toBeTruthy()
    expect(screen.getByLabelText('Mail')).toBeTruthy()
    expect(await screen.findByText('All fine.')).toBeTruthy()
  })

  it('a tick that could not be saved comes back', async () => {
    render(<Page />)
    const tick = await screen.findByLabelText('Finish Buy milk')
    const old = api.getMockImplementation()
    api.mockImplementation(async (u, o) => {
      if (o?.method === 'PATCH') throw new Error('offline')
      return old(u, o)
    })
    fireEvent.click(tick)
    expect(tick.disabled).toBe(true)
    await waitFor(() => expect(tick.disabled).toBe(false))
  })

  it('dragging over days opens a new task with both days', async () => {
    // jsdom has no pointer events of its own
    vi.stubGlobal(
      'PointerEvent',
      class extends MouseEvent {
        constructor(type, init = {}) {
          super(type, init)
          this.pointerType = init.pointerType
        }
      },
    )
    render(<Page />)
    const day = (n) => screen.getByLabelText(new RegExp(`^\\w+ ${n} December,`))
    await screen.findByLabelText('Finish Buy milk')
    fireEvent.pointerDown(day(21), { pointerType: 'mouse', button: 0 })
    fireEvent.pointerEnter(day(23))
    fireEvent.pointerUp(window)
    expect((await screen.findByLabelText('First day')).value).toBe('2026-12-21')
    expect(screen.getByLabelText('Last day').value).toBe('2026-12-23')
  })

  it('the New Year picture leaves after January', async () => {
    const { unmount } = render(<Page />)
    expect(await screen.findByLabelText('Open the New Year picture')).toBeTruthy()
    unmount()
    board = make({ today: '2027-02-01' })
    render(<Page />)
    await screen.findByLabelText('Finish Buy milk')
    expect(screen.queryByLabelText('Open the New Year picture')).toBe(null)
  })
})

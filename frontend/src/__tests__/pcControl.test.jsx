import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({ api: vi.fn() }))
vi.mock('../lib/toast', () => ({ toast: { ok: vi.fn(), err: vi.fn() } }))
vi.mock('../lib/hands', () => ({ handsStep: vi.fn(), stepLabel: (s) => `hands ${s.kind}` }))
vi.mock('../lib/computer', () => ({
  computerStatus: vi.fn(async () => ({ enabled: true })),
  onPc: vi.fn(),
  size: (n) => `${n} B`,
}))

import { computerStatus, onPc } from '../lib/computer'
import { handsStep } from '../lib/hands'
import { ControlView, FilesView, PcHero, RulesView, TerminalView } from '../views/jarvis/PcControl'
import { usePcDesk } from '../views/jarvis/usePcDesk'

const FILE = {
  name: 'bill.pdf',
  folder: 'downloads',
  path: 'bill.pdf',
  dir: false,
  size: 10,
  category: 'PDFs',
  modified: '2026-12-01T10:00:00Z',
}
const RUN = {
  id: 'r1',
  command: 'npm run dev',
  project: 'Shop',
  running: true,
  server: true,
  output: 'ready',
  url: 'http://localhost:5173',
  code: null,
}
let answers
const calls = (path) =>
  vi
    .mocked(onPc)
    .mock.calls.filter(([p, o]) => p === path && o?.method === 'POST')
    .map(([, o]) => o.json)
beforeEach(() => {
  answers = {
    '/controls': { volume: 30, muted: false, brightness: 60, wifi: true, bluetooth: null },
    '/windows': { windows: [{ id: 5, title: 'Notes', program: 'notepad', front: false }] },
    '/devices': { items: [{ kind: 'Mouse', name: 'USB mouse', ok: true }] },
    '/activity': { items: [{ id: 1, kind: 'Sound', text: 'Volume 30', at: '2026-12-01T10:00:00Z' }] },
    '/file/last': { places: ['downloads', 'documents'], last: { say: 'Moved bill.pdf' } },
    '/terminal': {
      projects: [
        {
          id: 'p',
          name: 'Shop',
          path: 'C:\\shop',
          servers: [{ label: 'Start server', command: 'npm run dev', kind: 'frontend', sub: '' }],
        },
      ],
      runs: [RUN],
      examples: ['git status'],
    },
    '/permissions': {
      rules: [{ id: 'files', label: 'Files', what: 'Open and move', guard: 'Never deletes', on: true }],
      trusted: [{ key: 'k', text: 'npm run dev', project: 'Shop' }],
    },
  }
  vi.mocked(handsStep).mockReset()
  vi.mocked(onPc)
    .mockReset()
    .mockImplementation(async (path, o) => {
      if (o?.method === 'POST') {
        const a = answers[`POST ${path}`]
        const r = typeof a === 'function' ? a(o.json) : a
        if (r instanceof Error) throw r
        return r ?? { done: true, say: 'ok' }
      }
      if (path.startsWith('/apps')) return { count: 80, apps: [{ name: 'Chrome' }] }
      if (path.startsWith('/find')) return { results: [FILE], found: 1, looked_at: 1, cut: false }
      if (path.startsWith('/terminal/')) return RUN
      return answers[path]
    })
})
const desk = (props = {}) => {
  const p = { open: vi.fn(), askConfirm: vi.fn(), pending: null, ...props }
  return { p, ...renderHook((x) => usePcDesk(x), { initialProps: p }) }
}

describe('the steps', () => {
  it('waits for a yes in the middle, then carries on from that step', async () => {
    answers['POST /project/open'] = { say: 'Opened Shop.' }
    answers['POST /terminal'] = (j) =>
      j.sure
        ? { done: true, say: 'It answers on port 5173.', run: RUN }
        : { done: false, ask: 'Start npm run dev in Shop' }
    const { p, result } = desk()
    let said
    await act(
      async () =>
        (said = await result.current.start([{ do: 'project' }, { do: 'server', kind: 'any' }], { aloud: true })),
    )
    expect(said).toMatch(/Opened Shop\. Start npm run dev in Shop\. Say yes/)
    expect(result.current.flow.steps.map((s) => s.state)).toEqual(['done', 'ask'])
    expect(p.open).toHaveBeenCalled()
    await act(async () => (said = await p.askConfirm.mock.calls[0][1]()))
    expect(said).toBe('It answers on port 5173.')
    expect(result.current.flow.steps.map((s) => s.state)).toEqual(['done', 'done'])
    expect(calls('/project/open')).toHaveLength(1)
    expect(result.current.view).toBe('terminal')
  })
  it('stops at the first failure and says why', async () => {
    answers['POST /project/open'] = new Error('I found no such project.')
    const { result } = desk()
    await act(async () => {
      await expect(result.current.start([{ do: 'project' }, { do: 'server', kind: 'any' }])).rejects.toThrow(
        'no such project',
      )
    })
    expect(result.current.flow.steps.map((s) => s.state)).toEqual(['failed', 'next'])
    expect(calls('/terminal')).toHaveLength(0)
  })
  it('a command that ends with an error is not shown as done', async () => {
    answers['POST /terminal'] = { done: true, say: 'It ended with an error.', run: { ...RUN, running: false, code: 1 } }
    const { result } = desk()
    await act(() => result.current.start([{ do: 'term', command: 'pytest' }, { do: 'project' }]))
    expect(result.current.flow.steps.map((s) => s.state)).toEqual(['failed', 'next'])
    expect(calls('/project/open')).toHaveLength(0)
  })
  it('a no, and the Stop button, leave the rest undone', async () => {
    vi.mocked(handsStep).mockResolvedValue({ done: false, ask: 'Sleep now' })
    const { p, result, rerender } = desk()
    await act(() => result.current.start([{ do: 'hands', step: { kind: 'power' } }]))
    rerender({ ...p, pending: { label: 'Sleep now' } })
    rerender({ ...p, pending: null })
    expect(result.current.flow.steps[0].state).toBe('stopped')

    let free
    vi.mocked(handsStep).mockImplementation(() => new Promise((r) => (free = r)))
    let going
    await act(
      async () => void (going = result.current.start([{ do: 'hands', step: { kind: 'open' } }, { do: 'project' }])),
    )
    act(() => result.current.halt())
    await act(async () => (free({ done: true, say: 'Opened.' }), await going))
    expect(calls('/project/open')).toHaveLength(0)
    expect(result.current.flow.steps.map((s) => s.state)).toEqual(['stopped', 'stopped'])
  })
  it('says why when this is not the person’s own PC', async () => {
    const { result } = desk()
    vi.mocked(computerStatus).mockResolvedValueOnce({ enabled: false, reason: 'Turned off.' })
    await expect(result.current.start([{ do: 'project' }], { aloud: true })).rejects.toThrow('Turned off.')
  })
})

const Page = ({ View, on }) => {
  const d = usePcDesk({ open: () => {}, askConfirm: () => {}, pending: null })
  on.d = d
  return <View desk={d} act={on.act} send={on.send} />
}
const show = (View) => {
  const on = { act: vi.fn(async () => {}), send: vi.fn() }
  render(<Page View={View} on={on} />)
  return on
}

describe('the page', () => {
  it('sets the volume, and shows only switches this PC has', async () => {
    answers['POST /controls'] = (j) => ({ done: true, volume: j.value, muted: false })
    const on = show(ControlView)
    fireEvent.change(await screen.findByLabelText('Volume'), { target: { value: '45' } })
    await waitFor(() => expect(calls('/controls')).toEqual([{ what: 'volume', value: 45 }]))
    expect(screen.queryByRole('switch', { name: /Bluetooth/ })).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: /Wi-Fi/ }))
    expect(on.act).toHaveBeenLastCalledWith([{ do: 'radio', what: 'wifi', on: false }])
    fireEvent.click(await screen.findByRole('button', { name: /Notes/ }))
    expect(on.act).toHaveBeenLastCalledWith([{ do: 'focus', window: 5 }])
    fireEvent.click(await screen.findByRole('button', { name: 'Chrome' }))
    expect(on.act).toHaveBeenLastCalledWith([{ do: 'hands', step: { kind: 'open', name: 'Chrome' } }])
    expect(await screen.findByText('USB mouse')).toBeTruthy()
  })
  it('renames and moves the file of that row', async () => {
    const on = show(FilesView)
    fireEvent.click(await screen.findByRole('button', { name: 'Rename bill.pdf' }))
    fireEvent.change(screen.getByLabelText('New name for bill.pdf'), { target: { value: 'march.pdf' } })
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
    expect(on.act).toHaveBeenLastCalledWith([{ do: 'rename', file: FILE, name: 'march.pdf' }])
    fireEvent.change(await screen.findByLabelText('Move or copy bill.pdf'), { target: { value: 'move:documents' } })
    expect(on.act).toHaveBeenLastCalledWith([{ do: 'move', file: FILE, to: 'documents' }])
    await act(async () => {})
  })
  it('starts the server found in the project, and stops the running one', async () => {
    const on = show(TerminalView)
    fireEvent.click(await screen.findByRole('button', { name: 'Start server' }))
    expect(on.act).toHaveBeenLastCalledWith([
      { project: 'p', do: 'server', kind: 'frontend', command: 'npm run dev', sub: '' },
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(on.act).toHaveBeenLastCalledWith([{ do: 'stopserver', id: 'r1' }])
  })
  it('switches a permission off', async () => {
    answers['POST /permissions'] = { rules: [], trusted: [] }
    show(RulesView)
    fireEvent.click(await screen.findByRole('switch', { name: 'Files' }))
    await waitFor(() => expect(calls('/permissions')).toEqual([{ rule: 'files', on: false }]))
    await act(async () => {})
  })
  it('sends a typed command down the same road as speech', () => {
    const send = vi.fn()
    render(<PcHero desk={{ flow: null }} live={null} send={send} status={{}} onMic={() => {}} />)
    fireEvent.change(screen.getByLabelText('Command for this PC'), { target: { value: ' volume 40 ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Do it' }))
    expect(send).toHaveBeenCalledWith('volume 40')
  })
})

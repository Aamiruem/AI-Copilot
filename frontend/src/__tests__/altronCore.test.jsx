import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({
  api: vi.fn(),
  apiBlob: vi.fn(),
  apiStream: vi.fn((_path, _body, { fallback }) => fallback()),
  currentUser: () => ({ name: 'aamir hussain' }),
}))

import { api } from '../lib/api'
import { Altron } from '../views/altron/Altron'
import { LogRoom, MemoryRoom, SecurityRoom } from '../views/altron/Rooms'
import { BrowserRoom } from '../views/altron/PcRooms'
import { sectionFrom, sectionId, SECTIONS } from '../views/altron/sections'
import { pcPlan } from '../views/jarvis/pcCommands'

// the pages load on first use; on a busy computer that can take longer than findBy waits
beforeAll(() => Promise.all([import('../views/altron/Rooms'), import('../views/altron/PcRooms')]), 30000)
afterEach(() => {
  vi.mocked(api).mockReset()
  sessionStorage.clear()
})

const STATUS = {
  database: { ok: true, ms: 1 },
  brain: { ok: true, detail: 'test model' },
  voice: { ok: true, detail: 'Natural voice ready' },
  automation: { ok: true, detail: 'Scheduler running', active: 2, scheduled: 1 },
  paused: false,
  counts: { chats: 1, memories: 2, log: 3 },
}
/** A small server: what is asked of it is kept in `calls`. */
function server(more = {}) {
  const calls = []
  const settings = { voice: { muted: true, wake_word: 'altron' }, paused: false, keep_history: true, ...more.settings }
  const map = {
    'GET /api/altron/settings': () => settings,
    'PUT /api/altron/settings': (_, j) => Object.assign(settings, j),
    'GET /api/altron/status': () => STATUS,
    'POST /api/altron/log': () => ({}),
    'POST /api/altron/chats': () => ({ id: 'c1' }),
    'POST /api/altron/chats/c1/turns': () => ({ id: `t${calls.length}` }),
    'GET /api/altron/chats': () => [],
    'GET /api/jarvis/hud': () => ({ engines: { cloud: { ok: true } }, halt: { on: false } }),
    'GET /api/jarvis/computer/status': () => ({ enabled: false, local: true, apps: [], reason: 'PC control is off.' }),
    'GET /api/jarvis/mail/status': () => ({ enabled: false }),
    'GET /api/social/accounts': () => [],
    'POST /api/jarvis/ask': (_, j) => ({ reply: `About ${j.text}.`, actions: [], trace: {} }),
    ...more.routes,
  }
  vi.mocked(api).mockImplementation(async (path, init) => {
    const key = `${init?.method || 'GET'} ${path.split('?')[0]}`
    calls.push([key, init?.json, path])
    if (!map[key]) throw new Error(`unexpected ${key}`)
    return map[key](path, init?.json)
  })
  return calls
}
const type = (t) => {
  const box = document.querySelector('.al-ask input:not([type=file])')
  fireEvent.change(box, { target: { value: t } })
  fireEvent.submit(box.form)
}
const sent = (calls, key) => calls.filter(([k]) => k === key).map(([, j]) => j)

describe('ALTRON sections', () => {
  it('has all fifteen pages, each with its own address', () => {
    const names = SECTIONS.map((s) => s.name)
    for (const n of [
      'Intelligence Core',
      'AI Conversation',
      'Voice Intelligence',
      'PC Intelligence',
      'Application Manager',
      'File Intelligence',
      'Browser Intelligence',
      'Automation Center',
      'AI Agents',
      'Knowledge Base',
      'Memory Center',
      'System Monitor',
      'Activity Logs',
      'Security Center',
      'Settings',
    ])
      expect(names).toContain(n)
    expect(sectionId('speed')).toBe('monitor')
    expect(sectionId('nonsense')).toBe('core')
  })

  it('opens by voice, and leaves "open files" and "open browser" to the PC', () => {
    expect(sectionFrom('open the memory center').id).toBe('memory')
    expect(sectionFrom('go to voice').id).toBe('voice')
    expect(sectionFrom('show me the agents page').id).toBe('agents')
    expect(sectionFrom('open settings').id).toBe('settings')
    for (const t of ['open files', 'open browser', 'open apps', 'what is memory', 'open chrome', 'open the door'])
      expect(sectionFrom(t)).toBeNull()
  })

  it('reads "create a Python project" as one step for this PC', () => {
    expect(pcPlan('create a Python project', { at: true })).toEqual([{ do: 'newproject', kind: 'python', name: '' }])
    expect(pcPlan('create a new website project called Bakery', { at: true })).toEqual([
      { do: 'newproject', kind: 'web', name: 'Bakery' },
    ])
  })
})

describe('ALTRON keeps its own conversation and log', () => {
  it('saves one conversation with both answers, and writes each into the log', async () => {
    const calls = server()
    render(<Altron go={vi.fn()} />)
    await screen.findByText(/Good (morning|afternoon|evening), Aamir\./)
    type('tell me a joke')
    await screen.findByText('About tell me a joke.')
    type('go to the conversation page')
    await screen.findByPlaceholderText('Search conversations')
    await waitFor(() => expect(sent(calls, 'POST /api/altron/chats/c1/turns')).toHaveLength(2))
    expect(sent(calls, 'POST /api/altron/chats')).toHaveLength(1)
    expect(sent(calls, 'POST /api/altron/chats/c1/turns')[0]).toMatchObject({
      question: 'tell me a joke',
      reply: 'About tell me a joke.',
    })
    expect(sent(calls, 'POST /api/altron/log').map((x) => [x.kind, x.title])).toEqual([
      ['answer', 'tell me a joke'],
      ['action', 'go to the conversation page'],
    ])
  })

  it('answers again in place of the old answer', async () => {
    let n = 0
    const calls = server({
      routes: {
        'POST /api/jarvis/ask': () => ({ reply: `Answer ${++n}.`, actions: [], trace: {} }),
        'DELETE /api/altron/chats/c1/turns/t9': () => ({}),
        'POST /api/altron/chats/c1/turns': () => ({ id: 't9' }),
      },
    })
    render(<Altron go={vi.fn()} section="chat" />)
    await screen.findByPlaceholderText('Search conversations')
    type('tell me a joke')
    await screen.findByText('Answer 1.')
    await waitFor(() => expect(sent(calls, 'POST /api/altron/chats/c1/turns')).toHaveLength(1))
    fireEvent.click(screen.getByText('Answer again'))
    await screen.findByText('Answer 2.')
    expect(screen.queryByText('Answer 1.')).toBeNull()
    expect(sent(calls, 'DELETE /api/altron/chats/c1/turns/t9')).toHaveLength(1)
  })

  it('opens, renames and deletes a saved conversation, and asks before deleting', async () => {
    let list = [{ id: 'c7', title: 'Holiday', updated_at: '2026-12-30T10:00:00Z' }]
    const calls = server({
      routes: {
        'GET /api/altron/chats': () => list,
        'GET /api/altron/chats/c7': () => ({
          id: 'c7',
          turns: [{ id: 't1', question: 'Where to go?', reply: 'Goa is warm.', data: { topic: 'general' } }],
        }),
        'PATCH /api/altron/chats/c7': (_, j) => (list = [{ ...list[0], title: j.title }]),
        'DELETE /api/altron/chats/c7': () => (list = []),
      },
    })
    render(<Altron go={vi.fn()} section="chat" />)
    fireEvent.click(await screen.findByText('Holiday'))
    await screen.findByText('Goa is warm.')
    fireEvent.click(screen.getByRole('button', { name: 'Rename Holiday' }))
    fireEvent.change(screen.getByLabelText('Name of the conversation'), { target: { value: 'Goa' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save the name' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Goa' }))
    expect(sent(calls, 'DELETE /api/altron/chats/c7')).toHaveLength(0)
    fireEvent.click(screen.getByText('Delete'))
    await waitFor(() => expect(screen.queryByText('Goa is warm.')).toBeNull())
    expect(sent(calls, 'POST /api/altron/log')).toHaveLength(0) // opening an old answer is not new work
  })

  it('does nothing while it is switched off', async () => {
    const calls = server({ settings: { paused: true } })
    render(<Altron go={vi.fn()} />)
    await screen.findByText(/It answers nothing and does nothing/)
    type('tell me a joke')
    await new Promise((r) => setTimeout(r, 30))
    expect(sent(calls, 'POST /api/jarvis/ask')).toHaveLength(0)
    fireEvent.click(screen.getByText('Switch on'))
    await waitFor(() => expect(screen.queryByText(/It answers nothing/)).toBeNull())
    type('tell me a joke')
    await screen.findByText('About tell me a joke.')
  })

  it('says so when a conversation cannot be saved', async () => {
    server({
      routes: {
        'POST /api/altron/chats': () => {
          throw new Error('no connection')
        },
      },
    })
    render(<Altron go={vi.fn()} section="chat" />)
    await screen.findByPlaceholderText('Search conversations')
    type('tell me a joke')
    await screen.findByText('This conversation is not being saved: no connection')
  })
})

describe('ALTRON pages', () => {
  it('memory: adds, and deletes only after a second press', async () => {
    let rows = [{ id: 'm1', kind: 'fact', content: 'My dog is Rex' }]
    const calls = server({
      routes: {
        'GET /api/altron/memories': () => rows,
        'POST /api/altron/memories': (_, j) => (rows = [{ id: 'm2', ...j }, ...rows]),
        'DELETE /api/altron/memories/m1': () => (rows = rows.filter((r) => r.id !== 'm1')),
      },
    })
    render(<MemoryRoom prefs={{}} updatePrefs={() => {}} openGraph={() => {}} />)
    await screen.findByText('My dog is Rex')
    fireEvent.change(screen.getByLabelText('Something to remember'), { target: { value: 'Always answer briefly' } })
    fireEvent.click(screen.getByText('Remember'))
    await screen.findByText('Always answer briefly')
    expect(sent(calls, 'POST /api/altron/memories')).toEqual([
      { content: 'Always answer briefly', kind: 'instruction' },
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Delete: My dog is Rex' }))
    expect(sent(calls, 'DELETE /api/altron/memories/m1')).toHaveLength(0)
    fireEvent.click(screen.getByText('Delete'))
    await waitFor(() => expect(screen.queryByText('My dog is Rex')).toBeNull())
  })

  it('log: filters on the server and marks what failed', async () => {
    const line = { id: 'l1', kind: 'action', title: 'Open Chrome', detail: 'Not found', ok: false, ms: 1200 }
    const calls = server({
      routes: { 'GET /api/altron/log': () => [{ ...line, created_at: '2026-12-31T10:00:00Z' }] },
    })
    render(<LogRoom openAudit={() => {}} />)
    const row = (await screen.findByText('Open Chrome')).closest('li')
    expect(within(row).getByText('Failed 1.2 s')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Failed' }))
    await waitFor(() => expect(calls.at(-1)[2]).toContain('kind=failed'))
  })

  it('security: the emergency stop needs a second press and reaches the server', async () => {
    let on = false
    const calls = server({
      routes: {
        'GET /api/jarvis/hud': () => ({ halt: { on } }),
        'POST /api/control/emergency-stop': () => ((on = true), {}),
        'POST /api/control/resume': () => ((on = false), {}),
      },
    })
    const stopNow = vi.fn()
    render(
      <SecurityRoom
        core={{ paused: false, change: vi.fn() }}
        stopNow={stopNow}
        go={() => {}}
        setHandsFree={() => {}}
      />,
    )
    fireEvent.click(await screen.findByText('Emergency stop'))
    expect(stopNow).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Yes, stop everything'))
    fireEvent.click(await screen.findByText('Resume background work'))
    await screen.findByText('Emergency stop')
    expect(stopNow).toHaveBeenCalledTimes(1)
    expect(sent(calls, 'POST /api/control/resume')).toHaveLength(1)
  })

  it('browser: reads an address, searches words, and hands a page over to be summarised', async () => {
    const page = { url: 'https://example.com', title: 'Shop', text: 'Open 9 to 5', cut: false }
    server({ routes: { 'GET /api/jarvis/research/reports': () => [], 'POST /api/altron/page': () => page } })
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const ask = vi.fn()
    render(<BrowserRoom send={() => {}} ask={ask} speak={() => {}} openResearch={() => {}} />)
    const box = screen.getByLabelText('An address, or words to search for')
    fireEvent.change(box, { target: { value: 'best tea shops' } })
    fireEvent.click(screen.getByText('Search the web'))
    expect(open.mock.calls[0][0]).toBe('https://www.google.com/search?q=best%20tea%20shops')
    fireEvent.change(box, { target: { value: 'example.com' } })
    fireEvent.click(screen.getByText('Read this page here'))
    await screen.findByText('Open 9 to 5')
    fireEvent.click(screen.getByText('Summarise'))
    expect(ask).toHaveBeenCalledWith(page, expect.stringContaining('Summarise'))
    open.mockRestore()
  })
})

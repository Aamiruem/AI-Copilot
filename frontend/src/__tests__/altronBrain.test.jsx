import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({
  api: vi.fn(),
  apiBlob: vi.fn(),
  apiStream: vi.fn((_path, _body, { fallback }) => fallback()),
  currentUser: () => ({ name: 'aamir hussain' }),
}))

import { api } from '../lib/api'
import { Access } from '../views/altron/Access'
import { Altron } from '../views/altron/Altron'
import { csvRows, csvToJson, jsonToCsv, targets } from '../views/altron/attach'
import { Automate } from '../views/altron/Automate'
import { BrainRoom, Team, trace } from '../views/altron/Brain'
import { phaseOf, STOP_ALL } from '../views/altron/logic'
import { MemoryRoom } from '../views/altron/Rooms'

beforeAll(() => Promise.all([import('../views/altron/Rooms'), import('../views/altron/PcRooms')]), 30000)
afterEach(() => {
  vi.mocked(api).mockReset()
  sessionStorage.clear()
  localStorage.clear()
})

const LIVE = {
  tasks: [{ id: 'j1', title: 'Compare tools', status: 'running', agent: 'ma-research' }],
  task_count: 1,
  approvals: 2,
  model: { name: 'test-model', policy: 'cloud_first', problem: '' },
  memory: { total: 3, project: 'The bakery site', latest: [] },
  activity: [],
  halted: false,
}
const PLAN = {
  title: 'Organizes my downloads',
  when: 'every day at 19:00',
  steps: ['Sort the files in Downloads into folders'],
  notes: ['It never deletes, and every run can be undone.'],
}
function server(routes = {}) {
  const calls = []
  const map = {
    'GET /api/altron/settings': () => ({
      voice: { muted: true, wake_word: 'altron' },
      paused: false,
      keep_history: false,
    }),
    'GET /api/altron/live': () => LIVE,
    'GET /api/jarvis/computer/status': () => ({ enabled: false, local: true, apps: [] }),
    'POST /api/altron/log': () => ({}),
    'POST /api/jarvis/ask': (_, j) => ({ reply: `About ${j.text}.`, actions: [], trace: {} }),
    ...routes,
  }
  vi.mocked(api).mockImplementation(async (path, init) => {
    const key = `${init?.method || 'GET'} ${path.split('?')[0]}`
    calls.push([key, init?.json, path])
    if (!map[key]) throw new Error(`unexpected ${key}`)
    return map[key](path, init?.json)
  })
  return calls
}
const sent = (calls, key) => calls.filter(([k]) => k === key).map(([, j]) => j)
const type = (t) => {
  const box = document.querySelector('.al-ask input:not([type=file])')
  fireEvent.change(box, { target: { value: t } })
  fireEvent.submit(box.form)
}
const ready = () => screen.findByText(/Good (morning|afternoon|evening), Aamir\./)

describe('the state line', () => {
  it('names what really happens, a question first', () => {
    expect(phaseOf({})[0]).toBe('idle')
    expect(phaseOf({ working: true })[0]).toBe('thinking')
    expect(phaseOf({ working: true, writing: true })[0]).toBe('processing')
    expect(phaseOf({ working: true, executing: true, waiting: true })[0]).toBe('waiting')
    expect(phaseOf({ ended: { ok: false } })[0]).toBe('error')
    expect(phaseOf({ ended: { ok: true }, working: true })[0]).toBe('thinking') // the next work has begun
  })

  it('knows "stop everything", and leaves other sentences alone', () => {
    for (const t of ['Stop everything.', 'stop all running tasks', 'cancel all my background jobs', 'stop all'])
      expect(t).toMatch(STOP_ALL)
    for (const t of ['stop', 'stop the server', 'stop all publishing', 'how do I stop all emails'])
      expect(t).not.toMatch(STOP_ALL)
  })
})

describe('the command center', () => {
  it('shows the live panel, and stops the background tasks when told to', async () => {
    const calls = server({ 'POST /api/altron/stop': () => ({ stopped: 1 }) })
    const go = vi.fn()
    render(<Altron go={go} />)
    await ready()
    const panel = screen.getByLabelText('Live status')
    fireEvent.click(await within(panel).findByText('Details'))
    expect(within(panel).getByText('The bakery site')).toBeTruthy()
    expect(within(panel).getByText('test-model')).toBeTruthy()
    fireEvent.click(within(panel).getByText(/2 requests wait for your/))
    expect(go).toHaveBeenCalledWith('approvals')
    type('Stop everything.')
    await screen.findByText('Everything is stopped, with 1 background task.')
    expect(sent(calls, 'POST /api/altron/stop')).toHaveLength(1)
    expect(sent(calls, 'POST /api/jarvis/ask')).toHaveLength(0)
  })

  it('shows a failure to stop as a failure', async () => {
    server({
      'POST /api/altron/stop': () => {
        throw new Error('The server did not answer.')
      },
    })
    render(<Altron go={vi.fn()} />)
    await ready()
    type('stop everything')
    await screen.findByText('The server did not answer.')
    expect(screen.getByText('ERROR')).toBeTruthy()
  })

  it('sends the chosen model with the question', async () => {
    const calls = server({
      'GET /api/jarvis/engines': () => ({
        brains: [
          { id: 'gemini', name: 'Gemini' },
          { id: 'claude', name: 'Claude' },
        ],
      }),
    })
    render(<Altron go={vi.fn()} />)
    await ready()
    fireEvent.change(await screen.findByLabelText('AI model for the answers'), { target: { value: 'claude' } })
    type('tell me a joke')
    await screen.findByText('About tell me a joke.')
    expect(sent(calls, 'POST /api/jarvis/ask')[0].engine).toBe('claude')
  })

  it('makes an automation from a sentence only after the yes', async () => {
    const calls = server({
      'POST /api/altron/automations/plan': () => PLAN,
      'POST /api/altron/automations': () => ({ say: 'Done. It runs every day at 19:00.' }),
      'GET /api/altron/automations/pc': () => [],
    })
    render(<Altron go={vi.fn()} />)
    await ready()
    type('ALTRON, create an automation that organizes my downloads every evening.')
    await screen.findByRole('alertdialog', { name: 'ALTRON needs your yes' })
    expect(screen.getByText('WAITING FOR YOU')).toBeTruthy()
    expect(sent(calls, 'POST /api/altron/automations')).toHaveLength(0)
    type('yes')
    await waitFor(() => expect(sent(calls, 'POST /api/altron/automations')).toHaveLength(1))
    expect(sent(calls, 'POST /api/altron/automations')[0].text).toMatch(/organizes my downloads every evening/)
  })

  it('reads a Word file on the server and asks about it', async () => {
    const calls = server({ 'POST /api/altron/read-file': () => ({ name: 'plan.docx', text: 'The plan is ready.' }) })
    render(<Altron go={vi.fn()} />)
    await ready()
    fireEvent.change(document.querySelector('.al-ask input[type=file]'), {
      target: { files: [new File(['x'], 'plan.docx')] },
    })
    await screen.findByText(/18 characters/)
    type('what does it say')
    await screen.findByText('About what does it say.')
    expect(sent(calls, 'POST /api/jarvis/ask')[0].context).toContain('The plan is ready.')
  })
})

describe('the Super Brain page', () => {
  const last = {
    q: 'I am tired, open my notes',
    topic: 'pc',
    done: true,
    reply: 'Opened.',
    reading: { tone: 'tired', agent: 'pc', notes: 2 },
    results: [
      { ok: true, text: 'a' },
      { ok: false, text: 'b' },
    ],
    allowed: true,
    ms: 1500,
  }
  const AGENTS = [
    { id: 'pc', name: 'PC Control Agent', about: '', fleet: '', page: 'pc', working: 0, done: 0, failed: 0 },
    {
      id: 'research',
      name: 'Research Agent',
      about: '',
      fleet: 'ma-research',
      page: '',
      working: 1,
      done: 0,
      failed: 0,
    },
  ]
  const BRAIN = {
    model: 'm-1',
    parts: {
      reasoning: { ok: true },
      emotion: { ok: true },
      context: { ok: false, notes: 0, turns: 0 },
      prediction: { ok: true, found: 1 },
      checking: { ok: true, ran: 4, failed: 1 },
    },
    agents: AGENTS,
    items: [
      { kind: 'chain', text: 'You did a and then b 3 times.', offer: 'Make it one phrase', fill: 'When I say go' },
    ],
    next: '',
  }

  it('traces ten real steps and never calls a failure a success', () => {
    const t = trace(last, { agents: AGENTS })
    expect(t).toHaveLength(10)
    expect(t[0][2]).toContain('your words sounded tired')
    expect(t[1][2]).toContain('2 notes from memory')
    expect(t[4]).toEqual(['Ask permission', 'done', 'You said yes'])
    expect(t[7]).toEqual(['Check the result', 'fail', '1 of 2 failed'])
    expect(trace({ ...last, results: [], allowed: undefined }, { keep: false }).map((x) => x[1])).toEqual([
      'done',
      'done',
      'done',
      'skip',
      'skip',
      'skip',
      'done',
      'skip',
      'done',
      'skip',
    ])
  })

  it('offers a habit for the person to finish, and runs nothing', async () => {
    server({ 'GET /api/altron/brain': () => BRAIN })
    const [fill, send] = [vi.fn(), vi.fn()]
    render(<BrainRoom last={last} keep fill={fill} send={send} />)
    fireEvent.click(await screen.findByText('Make it one phrase'))
    expect(fill).toHaveBeenCalledWith('When I say go')
    expect(send).not.toHaveBeenCalled()
    expect(screen.getByText('Memory is switched off')).toBeTruthy()
  })

  it('gives a task to the chosen agent, or opens the page that does the work', async () => {
    const calls = server({ 'GET /api/altron/brain': () => BRAIN, 'POST /api/fleet/tasks': () => ({ id: 'x' }) })
    const open = vi.fn()
    render(<Team open={open} onTask={() => {}} />)
    fireEvent.click(await screen.findByText('PC Control Agent'))
    expect(open).toHaveBeenCalledWith('pc')
    fireEvent.click(screen.getByText('Research Agent'))
    fireEvent.change(screen.getByLabelText('Task for the agents'), { target: { value: 'Compare three tools' } })
    fireEvent.click(screen.getByText('Start'))
    await waitFor(() => expect(sent(calls, 'POST /api/fleet/tasks')[0].agent).toBe('ma-research'))
  })
})

describe('automations, memory and access', () => {
  it('shows the plan, creates it after the button, and can switch a job off', async () => {
    let jobs = []
    const job = { id: 'a1', label: 'Sort Downloads', on: true, next: '2027-01-02T13:30:00+00:00', last: '', said: '' }
    const calls = server({
      'POST /api/altron/automations/plan': () => PLAN,
      'POST /api/altron/automations': () => ((jobs = [job]), { say: 'Done.' }),
      'GET /api/altron/automations/pc': () => jobs,
      'POST /api/altron/automations/pc/a1': (_, j) => (jobs = [{ ...job, on: j.on }]),
    })
    render(<Automate onMade={() => {}} />)
    fireEvent.change(screen.getByLabelText('What should happen, and when'), {
      target: { value: 'organize my downloads every evening' },
    })
    fireEvent.click(screen.getByText('Show the plan'))
    await screen.findByText('Runs every day at 19:00')
    expect(sent(calls, 'POST /api/altron/automations')).toHaveLength(0)
    fireEvent.click(screen.getByText('Create it'))
    fireEvent.click(await screen.findByRole('switch', { name: 'Sort Downloads' }))
    await screen.findByText('Switched off')
  })

  it('finds a note by meaning and filters by kind', async () => {
    const rows = [
      { id: 'm1', kind: 'fact', content: 'I drink green tea' },
      { id: 'm2', kind: 'project', content: 'My car shop' },
    ]
    server({
      'GET /api/altron/memories': () => rows,
      'GET /api/altron/memories/search': () => ({ how: 'meaning', items: [rows[0]] }),
    })
    render(<MemoryRoom prefs={{}} updatePrefs={() => {}} openGraph={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Project' }))
    expect(screen.queryByText('I drink green tea')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    fireEvent.change(screen.getByLabelText('Search the memory'), { target: { value: 'favourite beverage' } })
    await screen.findByText('Found by meaning, the closest first.')
    expect(screen.getByText('I drink green tea')).toBeTruthy()
    expect(screen.queryByText('My car shop')).toBeNull()
  })

  it('lists all eleven kinds of access with a real switch for this PC', async () => {
    server({
      'GET /api/jarvis/settings': () => ({ policy: 'local_only' }),
      'GET /api/jarvis/mail/status': () => ({ enabled: false }),
      'GET /api/social/accounts': () => [],
    })
    const permit = vi.fn(async () => {})
    const desk = { rules: { rules: [{ id: 'terminal', on: true }] }, permit }
    render(<Access desk={desk} enabled open={() => {}} go={() => {}} />)
    expect(document.querySelectorAll('.al-access li')).toHaveLength(11)
    fireEvent.click(screen.getByRole('switch', { name: 'Terminal' }))
    expect(permit).toHaveBeenCalledWith('terminal', false)
    await screen.findByText('Only this PC')
    expect(screen.getByText('Not possible')).toBeTruthy()
  })
})

describe('file conversion', () => {
  it('keeps quotes, commas and line breaks both ways', () => {
    const csv = 'name,note\n"Shah, Priya","said ""hi""\nagain"\nRavi,ok\n'
    expect(csvRows(csv)).toHaveLength(3)
    const json = csvToJson(csv)
    expect(JSON.parse(json)[0]).toEqual({ name: 'Shah, Priya', note: 'said "hi"\nagain' })
    expect(csvRows(jsonToCsv(json))).toEqual(csvRows(csv))
    expect(() => jsonToCsv('{"a":1}')).toThrow(/another shape/)
    expect(() => jsonToCsv('nope')).toThrow(/not valid JSON/)
  })
  it('offers only what it can really make', () => {
    expect(targets('a.JPEG')).toEqual(['png', 'webp'])
    expect(targets('b.pdf')).toEqual(['txt'])
    expect(targets('c.zip')).toEqual([])
  })
})

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({
  api: vi.fn(),
  apiStream: vi.fn((_path, _json, { onEvent }) => {
    onEvent({ type: 'topic', topic: 'learning', written: true })
    onEvent({ type: 'delta', text: '**RAG** finds' })
    return api('/api/ultron/command', { method: 'POST', json: _json })
  }),
}))
const { ultronSpeak } = vi.hoisted(() => ({ ultronSpeak: vi.fn() }))
vi.mock('../lib/jarvisVoice', async (original) => ({
  ...(await original()),
  useJarvisVoice: () => ({
    speak: ultronSpeak,
    speakStream: () => ({ push: vi.fn(), end: vi.fn(), cancel: vi.fn() }),
    stop: vi.fn(),
    unlock: vi.fn(),
    speaking: false,
    analyser: () => null,
  }),
}))
vi.mock('../lib/live', () => ({ live: { on: () => () => {}, emit: () => {} } }))

const { mockUseVoiceCommand } = vi.hoisted(() => ({ mockUseVoiceCommand: vi.fn() }))
vi.mock('../lib/useVoiceCommand', () => ({ useVoiceCommand: mockUseVoiceCommand }))

import { api } from '../lib/api'
import { CyberAlerts, mergeAlerts } from '../views/cyber/CyberAlerts'
import { AgentNetwork, visibleIds } from '../views/fleet/AgentNetwork'
import { UltronCore, coreChecks } from '../views/ultron/UltronCore'
import { VoiceInterface, voiceState } from '../views/jarvis/VoiceInterface'

afterEach(() => {
  vi.mocked(api).mockReset()
  mockUseVoiceCommand.mockReset()
  sessionStorage.clear()
  localStorage.removeItem('ultron.focus')
})

beforeEach(() => {
  mockUseVoiceCommand.mockImplementation(() => ({
    sttSupported: false,
    ttsSupported: true,
    listening: false,
    speaking: false,
    interim: '',
    error: '',
    listenOnce: vi.fn(),
    stopListening: vi.fn(),
    speak: vi.fn(),
  }))
})

function route(map) {
  vi.mocked(api).mockImplementation((path, init) => {
    const method = init?.method || 'GET'
    for (const [prefix, value] of map) {
      const [m, p] = prefix.includes(' ') ? prefix.split(' ') : ['GET', prefix]
      if (m === method && path.startsWith(p))
        return Promise.resolve(typeof value === 'function' ? value(path, init) : value)
    }
    return Promise.reject(new Error(`unexpected ${method} ${path}`))
  })
}

const MONITOR = {
  at: '2026-12-04T10:00:00Z',
  alerts: [
    { severity: 'high', type: 'Failed sign-ins', detail: '9 failed sign-ins in the last 24 h on this platform.' },
    { severity: 'medium', type: 'Resource', detail: 'CPU at 97%' },
  ],
}
const OVERVIEW = {
  alerts_by_day: [{ day: '2026-12-04', critical: 1, high: 0, medium: 2, low: 0 }],
  incidents: [
    {
      id: 'f1',
      title: 'SMB exposed',
      host: '10.0.0.5',
      severity: 'critical',
      category: 'exposure',
      created_at: '2026-12-04T09:00:00Z',
    },
  ],
}

describe('Critical alerts wall', () => {
  it('merges live alerts and findings worst-first', () => {
    const a = mergeAlerts(MONITOR, OVERVIEW)
    expect(a.map((x) => x.severity)).toEqual(['critical', 'high', 'medium'])
    expect(mergeAlerts(null, null)).toEqual([])
  })

  it('shows real counts, filters by family and opens an incident with the right playbook', async () => {
    let posted = null
    route([
      ['/api/cyber/monitor', MONITOR],
      ['/api/cyber/overview', OVERVIEW],
      [
        'POST /api/cyber/incidents',
        (_p, init) => {
          posted = init.json
          return { id: 'i1' }
        },
      ],
      ['/api/cyber/incidents', { items: [{ id: 'i0', title: 'Old', severity: 'low', stage: 'closed' }] }],
    ])
    const go = vi.fn()
    render(<CyberAlerts go={go} />)
    expect(await screen.findByText('3 alerts · 2 severe')).toBeInTheDocument()
    const list = screen.getByLabelText('Alerts')
    // closed incidents do not count as active
    expect(screen.getByText('active incidents').previousSibling).toHaveTextContent('0')
    fireEvent.click(screen.getByRole('button', { name: /Breach attempt/ }))
    await waitFor(() => expect(within(list).queryByText('Resource')).not.toBeInTheDocument())
    fireEvent.click(within(list).getByText('Failed sign-ins'))
    fireEvent.click(await screen.findByRole('button', { name: /Open incident/ }))
    await waitFor(() => expect(posted).toMatchObject({ severity: 'high', playbook: 'brute_force' }))
  })

  it('says all clear when nothing was detected', async () => {
    route([
      ['/api/cyber/monitor', { alerts: [] }],
      ['/api/cyber/overview', { alerts_by_day: [], incidents: [] }],
      ['/api/cyber/incidents', { items: [] }],
    ])
    render(<CyberAlerts go={vi.fn()} />)
    expect(await screen.findByText('ALL CLEAR')).toBeInTheDocument()
  })
})

const TOPO = {
  nodes: [
    {
      id: 'ma-orchestrator',
      label: 'Central Orchestrator',
      type: 'agent',
      health: 'healthy',
      issues: [],
      activity: 0,
      status: 'idle',
      number: 1,
    },
    {
      id: 'ma-research',
      label: 'Research Agent',
      type: 'agent',
      health: 'critical',
      issues: ['Last task failed: boom'],
      activity: 3,
      status: 'failed',
      number: 2,
    },
    {
      id: 'ma-idle',
      label: 'Idle Agent',
      type: 'agent',
      health: 'healthy',
      issues: [],
      activity: 0,
      status: 'idle',
      number: 3,
    },
    {
      id: 'model:gemini-2.5-flash',
      label: 'gemini-2.5-flash',
      type: 'model',
      health: 'healthy',
      issues: [],
      calls: 8,
      avg_ms: 900,
      default: true,
    },
    {
      id: 'rag',
      label: 'Knowledge (RAG)',
      type: 'rag',
      health: 'warning',
      issues: ['Embeddings are off'],
      docs: 0,
      chunks: 0,
      embedded: 0,
    },
  ],
  links: [{ source: 'ma-orchestrator', target: 'ma-research', kind: 'message', count: 3 }],
  summary: { healthy: 3, warning: 1, critical: 1 },
  flow: { messages_24h: 3, model_calls_24h: 8, model_errors_24h: 0, avg_step_ms: 1200 },
  system: { halted: false, llm: { available: true, model: 'gemini-2.5-flash' } },
}

describe('Agent network', () => {
  it('draws only agents that did something unless asked for all', () => {
    expect(visibleIds(TOPO, false).has('ma-idle')).toBe(false)
    expect(visibleIds(TOPO, true).has('ma-idle')).toBe(true)
    expect(visibleIds(TOPO, false).has('ma-research')).toBe(true)
  })

  it('lists health, shows issues and links to the right page', async () => {
    route([['/api/fleet/topology', TOPO]])
    const go = vi.fn()
    render(<AgentNetwork go={go} />)
    expect(await screen.findByText('Critical (1)')).toBeInTheDocument()
    fireEvent.click(screen.getAllByText('Research Agent')[0])
    expect(await screen.findByText('Last task failed: boom')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Open in Multi-Agent Control/ }))
    expect(go).toHaveBeenCalledWith('agent-control')
    fireEvent.change(screen.getByLabelText('Search the network'), { target: { value: 'zzz' } })
    expect(screen.getByText('Nothing matches “zzz”.')).toBeInTheDocument()
  })
})

const HUD = {
  host: { os: 'Windows 11', cpu: 31, mem: { percent: 62 }, disk: { percent: 40 }, uptime_s: 7200 },
  engines: { cloud: { ok: true, model: 'gemini-2.5-flash' }, local: { ok: false, models: [] } },
  tasks: {
    counts: { running: 1, completed: 3, failed: 1 },
    items: [{ id: 'j1', title: 'Write report', status: 'running' }],
  },
  activity: [{ id: 't1', query: 'what time is it', reply: 'Noon', created_at: '2026-12-04T12:00:00Z' }],
  workers: [{ name: 'jobs', label: 'Jobs', state: 'running' }],
  halt: { on: false },
  approvals: 2,
}

describe('ULTRON core', () => {
  beforeEach(() => sessionStorage.setItem('ultron.view', 'core')) // these cover the Core tab; Dashboard is the default

  it('computes the power core from named checks', () => {
    const checks = coreChecks(HUD, { kpis: { failed: 1 } }, { alerts: [{ severity: 'high' }] })
    expect(checks.filter((c) => !c.ok).map((c) => c.id)).toEqual(['agents', 'threats'])
    expect(
      coreChecks(HUD)
        .filter((c) => c.ok === null)
        .map((c) => c.id),
    ).toEqual(['agents', 'threats'])
    expect(coreChecks(null)).toEqual([])
  })

  it('shows live state and hands an objective to the orchestrator', async () => {
    let task = null
    route([
      ['/api/jarvis/hud', HUD],
      ['/api/fleet/overview', { kpis: { total: 27, busy: 1, failed: 0 } }],
      ['/api/cyber/monitor', { alerts: [] }],
      ['/health', { version: '2.1.0' }],
      [
        'POST /api/fleet/tasks',
        (_p, init) => {
          task = init.json
          return { id: 'j2' }
        },
      ],
    ])
    localStorage.setItem('ultron.focus', 'autonomous') // this mode gives the goal to the agent team
    const go = vi.fn()
    render(<UltronCore go={go} />)
    expect(screen.getByRole('tab', { name: 'Core' })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByText('EXECUTING')).toBeInTheDocument()
    expect(screen.getByText('Write report')).toBeInTheDocument()
    expect(await screen.findByText('Version 2.1.0')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Objective'), { target: { value: 'Summarise open incidents' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send objective' }))
    await waitFor(() => expect(task).toMatchObject({ agent: 'ma-orchestrator', prompt: 'Summarise open incidents' }))
    fireEvent.click(screen.getByRole('button', { name: 'Voice' }))
    expect(sessionStorage.getItem('jarvis.tab')).toBe('interface')
    expect(go).toHaveBeenCalledWith('jarvis')
    fireEvent.click(screen.getByRole('button', { name: 'Automation center' }))
    expect(go).toHaveBeenCalledWith('jobs')
  })

  it('answers in the chosen mode, shows every agent and offers Gemini when no model is connected', async () => {
    let sent = null
    route([
      ['/api/jarvis/hud', HUD],
      ['/api/fleet/overview', { kpis: { total: 27, busy: 0, failed: 0 } }],
      ['/api/cyber/monitor', { alerts: [] }],
      ['/health', { version: '2.3.6' }],
      [
        '/api/ultron/agents',
        {
          ready: 1,
          total: 2,
          model: '',
          halted: false,
          greeting: 'ULTRON CORE ONLINE. 1 of 2 agents are ready. My language model is not connected yet.',
          agents: [
            { id: 'core', name: 'Central Core', duty: 'Plans', view: 'agent-control', state: 'offline', detail: 'x' },
            { id: 'memory', name: 'Memory Agent', duty: 'Keeps', view: 'memory', state: 'online', detail: '2 saved' },
          ],
        },
      ],
      [
        'POST /api/ultron/command',
        (_p, init) => {
          sent = init.json
          return { kind: 'chat', status: 'ok', hud: 'SEARCH', reply: '**RAG** finds facts first.', used: 'learning' }
        },
      ],
    ])
    const go = vi.fn()
    render(<UltronCore go={go} />)
    fireEvent.click(await screen.findByRole('button', { name: /Connect free Gemini/ }))
    expect(go).toHaveBeenCalledWith('models')
    fireEvent.click(screen.getByRole('button', { name: /Memory Agent/ }))
    expect(go).toHaveBeenCalledWith('memory')
    fireEvent.click(screen.getByRole('radio', { name: 'Learning' }))
    expect(localStorage.getItem('ultron.focus')).toBe('learning')
    fireEvent.change(screen.getByLabelText('Objective'), { target: { value: 'Teach me RAG' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send objective' }))
    await waitFor(() => expect(sent).toMatchObject({ text: 'Teach me RAG', focus: 'learning' }))
    // the result card loads on first use, which can be slow on a busy CI machine
    expect(await screen.findByText('RAG', {}, { timeout: 10000 })).toBeInTheDocument() // markdown, not raw asterisks
    expect(screen.getByText('Answered in Learning mode')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: 'Vision' }))
    expect(screen.getByRole('button', { name: /Analyse an image/ })).toBeInTheDocument()
  }, 20000)

  it('does not present failed live sources as healthy', async () => {
    route([
      ['/api/jarvis/hud', HUD],
      ['/api/fleet/overview', () => Promise.reject(new Error('Fleet API unavailable'))],
      ['/api/cyber/monitor', () => Promise.reject(new Error('Monitor API unavailable'))],
      ['/health', { version: '2.1.0' }],
    ])
    render(<UltronCore go={vi.fn()} />)
    expect(await screen.findByText('Some live checks are unavailable.')).toBeInTheDocument()
    expect(screen.getByText('Agent fleet: Fleet API unavailable')).toBeInTheDocument()
    expect(screen.queryByText('Checking every system…')).toBeNull() // no agent report: says so, never hangs
    expect(screen.getByText('Threat monitor: Monitor API unavailable')).toBeInTheDocument()
    const powerChecks = screen.getByRole('img', { name: /Power core/ }).parentElement
    expect(within(powerChecks).getByText(/No failed agents/)).toHaveClass('unknown')
    expect(within(powerChecks).getByText(/No severe threats/)).toHaveClass('unknown')
  })

  it('dictates a reviewable objective and speaks confirmation when enabled', async () => {
    let task = null
    let taskStatus = 'queued'
    const speak = vi.fn()
    mockUseVoiceCommand.mockImplementation(({ onCommand }) => ({
      sttSupported: true,
      ttsSupported: true,
      listening: false,
      speaking: false,
      interim: '',
      error: '',
      listenOnce: () => onCommand('Summarize my active tasks', 'voice'),
      stopListening: vi.fn(),
      speak,
    }))
    route([
      [
        '/api/jarvis/hud',
        () => ({
          ...HUD,
          tasks: {
            ...HUD.tasks,
            items: [...HUD.tasks.items, { id: 'j3', title: 'Summarize my active tasks', status: taskStatus }],
          },
        }),
      ],
      ['/api/fleet/overview', { kpis: { total: 27, busy: 1, failed: 0 } }],
      ['/api/cyber/monitor', { alerts: [] }],
      ['/health', { version: '2.1.0' }],
      [
        'POST /api/fleet/tasks',
        (_p, init) => {
          task = init.json
          taskStatus = 'running'
          return { id: 'j3', status: 'queued' }
        },
      ],
    ])
    localStorage.setItem('ultron.focus', 'autonomous')
    render(<UltronCore go={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Speak objective' }))
    expect(screen.getByLabelText('Objective')).toHaveValue('Summarize my active tasks')
    fireEvent.click(screen.getByRole('checkbox', { name: /Speak confirmations and progress/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Send objective' }))
    await waitFor(() => expect(task).toMatchObject({ agent: 'ma-orchestrator', prompt: 'Summarize my active tasks' }))
    expect(await screen.findByText('Summarize my active tasks')).toBeInTheDocument()
    expect(ultronSpeak).toHaveBeenCalledWith('Objective accepted. The orchestrator is planning your task.')
    await waitFor(() => expect(ultronSpeak).toHaveBeenCalledWith('Your objective is now running.'))
  })

  it('supports hands-free wake-word follow-ups while staging rather than submitting objectives', async () => {
    route([
      ['/api/jarvis/hud', HUD],
      ['/api/fleet/overview', { kpis: { total: 27, busy: 1, failed: 0 } }],
      ['/api/cyber/monitor', { alerts: [] }],
      ['/health', { version: '2.1.0' }],
    ])
    mockUseVoiceCommand.mockImplementation(() => ({
      sttSupported: true,
      ttsSupported: true,
      listening: true,
      speaking: false,
      interim: '',
      error: '',
      listenOnce: vi.fn(),
      stopListening: vi.fn(),
      speak: vi.fn(),
    }))
    render(<UltronCore go={vi.fn()} />)
    fireEvent.click(await screen.findByRole('checkbox', { name: /Hands-free voice/ }))

    const options = mockUseVoiceCommand.mock.calls[mockUseVoiceCommand.mock.calls.length - 1][0]
    expect(options).toMatchObject({ wakeWord: 'ultron', handsFree: true, followUpMs: 20000 })
    act(() => options.onCommand('Check my active tasks', 'voice'))
    expect(screen.getByLabelText('Objective')).toHaveValue('Check my active tasks')
    expect(api).not.toHaveBeenCalledWith('/api/fleet/tasks', expect.anything())
  })
})

describe('JARVIS voice interface', () => {
  const setup = (status, props = {}) => {
    const bridge = Object.fromEntries(
      ['send', 'listen', 'setHandsFree', 'setWakeNeeded', 'setNoisy', 'sendIgnored', 'dropIgnored'].map((k) => [
        k,
        vi.fn(),
      ]),
    )
    const all = {
      jv: { speaking: false, stop: vi.fn(), analyser: () => null },
      prefs: { muted: false },
      updatePrefs: vi.fn(),
      phase: 'idle',
      transcript: [],
      onYes: vi.fn(),
      onNo: vi.fn(),
      onStop: vi.fn(),
      onClear: vi.fn(),
      onHelp: vi.fn(),
      onSettings: vi.fn(),
      ...props,
    }
    render(
      <VoiceInterface {...all} status={{ handsFree: true, listening: true, ...status }} bridge={{ current: bridge }} />,
    )
    return { ...all, bridge }
  }
  const press = (name) => fireEvent.click(screen.getByRole('button', { name }))

  it('names the state in priority order', () => {
    expect(voiceState({ speaking: true, listening: true })).toBe('speaking')
    expect(voiceState({ pushing: true, busy: true })).toBe('listening')
    expect(voiceState({ listening: true, busy: true })).toBe('thinking') // the open microphone is always listening
    expect(voiceState({ phase: 'processing' })).toBe('thinking')
    expect(voiceState({})).toBe('standby')
  })

  it('shows the answer, sends typed commands, mutes and interrupts', () => {
    const jv = { speaking: true, stop: vi.fn(), analyser: () => null }
    const { bridge, updatePrefs } = setup(
      {},
      { jv, transcript: [{ q: "How's it going?", r: { reply: 'All systems running.' }, at: 1 }] },
    )
    expect(screen.getAllByText('All systems running.')).toHaveLength(2) // the caption and the conversation
    expect(screen.getByRole('status')).toHaveTextContent('Speaking')
    fireEvent.change(screen.getByLabelText('Type a command to JARVIS'), { target: { value: 'open youtube' } })
    press('Send')
    expect(bridge.send).toHaveBeenCalledWith('open youtube')
    press('Interrupt')
    expect(jv.stop).toHaveBeenCalled()
    press('Voice on')
    expect(updatePrefs).toHaveBeenCalledWith({ muted: true })
    press('Tap to talk')
    expect(bridge.listen).toHaveBeenCalled()
  })

  it('shows the words as they are heard, and only the controls that apply', () => {
    const { bridge } = setup({ interim: 'open you' })
    expect(screen.getByText('open you')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Listening. Just speak')
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Clear the conversation' })).toBeNull()
    press('Mic on')
    expect(bridge.setHandsFree).toHaveBeenCalledWith(false)
    press('Sleep')
    expect(bridge.setWakeNeeded).toHaveBeenCalledWith(true)
  })

  it('shows what it heard and left alone, and does it when told', () => {
    const { bridge } = setup({ ignored: 'the blue one' })
    expect(screen.getByText(/I heard “the blue one”/)).toBeInTheDocument()
    press('Do it')
    expect(bridge.sendIgnored).toHaveBeenCalled()
    press('Leave it')
    expect(bridge.dropIgnored).toHaveBeenCalled()
  })

  it('asks before a risky step, stops running work and says when it cannot hear', () => {
    const { onYes, onStop, bridge } = setup(
      { busy: true, blocked: 'The microphone is blocked.' },
      { pending: { label: 'Delete the file?' } },
    )
    press('Yes')
    expect(onYes).toHaveBeenCalled()
    press('Stop')
    expect(onStop).toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('The microphone is blocked.')
    press('Try again')
    expect(bridge.listen).toHaveBeenCalled()
  })
})

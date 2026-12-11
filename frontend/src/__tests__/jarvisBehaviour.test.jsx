import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({ api: vi.fn() }))
vi.mock('../lib/toast', () => ({ toast: { ok: vi.fn(), err: vi.fn() } }))

import { api } from '../lib/api'
import { toast } from '../lib/toast'
import {
  ASK_FIRST,
  CAPABILITIES,
  CONNECT_COMMAND,
  Capabilities,
  ConnectGuide,
  ConversationPanel,
  GreetingCard,
  briefingGroups,
  SafetyPanel,
} from '../views/jarvis/Behaviour'

afterEach(() => {
  vi.mocked(api).mockReset()
  vi.mocked(toast.ok).mockReset()
  vi.mocked(toast.err).mockReset()
})

describe('JARVIS behaviour panels', () => {
  it('changes the conversation style and reply language', () => {
    const updatePrefs = vi.fn()
    render(<ConversationPanel prefs={{ style: 'normal', reply_lang: 'auto' }} updatePrefs={updatePrefs} />)
    expect(screen.getByRole('radio', { name: /Normal/ }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('radio', { name: /Quick/ }))
    fireEvent.click(screen.getByRole('radio', { name: 'Hinglish' }))
    expect(updatePrefs).toHaveBeenCalledWith({ style: 'quick' })
    expect(updatePrefs).toHaveBeenCalledWith({ reply_lang: 'hinglish' })
  })

  it('sets the autonomy level, personalization and greeting, and opens memory', async () => {
    vi.mocked(api).mockResolvedValue({ halt: { on: false } })
    const updatePrefs = vi.fn()
    const go = vi.fn()
    const onGreet = vi.fn()
    render(
      <SafetyPanel
        prefs={{ autonomy: 2, personalize: true, greet: true }}
        updatePrefs={updatePrefs}
        go={go}
        onGreet={onGreet}
      />,
    )
    expect(screen.getByRole('radio', { name: /^Level 2/ }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('radio', { name: /^Level 1/ }))
    expect(updatePrefs).toHaveBeenCalledWith({ autonomy: 1 })
    fireEvent.click(screen.getByRole('checkbox', { name: /Personalization/ }))
    expect(updatePrefs).toHaveBeenCalledWith({ personalize: false })
    fireEvent.click(screen.getByRole('checkbox', { name: /Greet me when JARVIS opens/ }))
    expect(updatePrefs).toHaveBeenCalledWith({ greet: false })
    fireEvent.click(screen.getByRole('button', { name: 'Greet me now' }))
    expect(onGreet).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /View, edit or delete memory/ }))
    expect(go).toHaveBeenCalledWith('memory')
  })

  it('asks before the emergency stop and reports a missing permission', async () => {
    vi.mocked(api).mockImplementation(async (path) => {
      if (path === '/api/jarvis/hud') return { halt: { on: false } }
      const e = new Error('forbidden')
      e.status = 403
      throw e
    })
    render(<SafetyPanel prefs={{}} updatePrefs={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /Stop all background work/ }))
    expect(vi.mocked(api).mock.calls.some(([p]) => p === '/api/control/emergency-stop')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Yes, stop everything' }))
    await waitFor(() => expect(toast.err).toHaveBeenCalledWith('Only an administrator can stop all background work.'))
    expect(api).toHaveBeenCalledWith('/api/control/emergency-stop', expect.objectContaining({ method: 'POST' }))
  })

  it('shows a stopped platform and resumes it', async () => {
    let on = true
    vi.mocked(api).mockImplementation(async (path) => {
      if (path === '/api/control/resume') on = false
      return { halt: { on, by: 'owner@example.com' } }
    })
    render(<SafetyPanel prefs={{}} updatePrefs={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Resume background work' }))
    await waitFor(() => expect(screen.getByRole('button', { name: /Stop all background work/ })).toBeTruthy())
    expect(toast.ok).toHaveBeenCalledWith('Background work resumed.')
  })

  it('shows the greeting with a link to the fixes when a check failed', () => {
    const openDoctor = vi.fn()
    const onClose = vi.fn()
    render(
      <GreetingCard
        greeting={{ text: 'Good evening, Sir. JARVIS is online.', report: { fail: 1 } }}
        onClose={onClose}
        onSpeak={vi.fn()}
        openDoctor={openDoctor}
      />,
    )
    expect(screen.getByText('Good evening, Sir. JARVIS is online.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /See the fixes/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss the greeting' }))
    expect(openDoctor).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('groups the start-up briefing into good, fixed, PC and needs-you', () => {
    const go = vi.fn()
    const openTab = vi.fn()
    const g = {
      text: 'Good evening, Sir.',
      report: { fail: 0 },
      good: [{ check: 'Internet' }],
      pc: { good: ['memory 40% used'], issues: [{ title: 'System drive almost full', text: 'C: 95%', level: 'high' }] },
      fixes: [
        { issue: 'Workflow scheduler stopped responding', action: 'Restarted it', result: 'fixed', link: '' },
        { issue: '2 background tasks failed today', action: 'Not retried', result: 'needs_you', link: 'jobs' },
      ],
      attention: [],
    }
    const groups = briefingGroups(g)
    expect(groups.good).toEqual(['memory 40% used', 'Internet'])
    expect(groups.fixed).toHaveLength(1)
    render(<GreetingCard greeting={g} onClose={vi.fn()} onSpeak={vi.fn()} openTab={openTab} go={go} />)
    expect(screen.getByText('Workflow scheduler stopped responding: restarted it')).toBeTruthy()
    expect(screen.getByText('System drive almost full')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '2 background tasks failed today' }))
    expect(go).toHaveBeenCalledWith('jobs')
    fireEvent.click(screen.getByRole('button', { name: /PC details/ }))
    expect(openTab).toHaveBeenCalledWith('pc')
  })

  it('lists what JARVIS still needs and says when the browser is holding the sound back', () => {
    const g = {
      text: 'Good evening, Aamir.',
      report: { fail: 1 },
      requirements: [
        { check: 'Cloud engine', status: 'fail', fix: 'Add LLM_API_KEY', detail: '' },
        { check: 'Gmail', status: 'warn', fix: '', detail: 'not connected' },
      ],
      attention: [{ check: 'Cloud engine', status: 'fail', fix: 'Add LLM_API_KEY', detail: '' }],
      client: ['the microphone is blocked: allow it from the lock icon in the address bar'],
      waitingForSound: true,
    }
    const { setup, needs } = briefingGroups(g)
    expect(setup).toEqual([{ title: 'Gmail', text: 'not connected' }])
    expect(needs.map((n) => n.title)).toContain('Cloud engine')
    render(<GreetingCard greeting={g} onClose={vi.fn()} onSpeak={vi.fn()} openDoctor={vi.fn()} />)
    expect(screen.getByRole('status').textContent).toContain('Click anywhere or press any key')
    expect(screen.getByText('To set up (optional)')).toBeTruthy()
    expect(screen.getByText(/The microphone is blocked/)).toBeTruthy()
  })

  it('says when the voice is muted and unmutes on request', () => {
    const onUnmute = vi.fn()
    render(
      <GreetingCard
        greeting={{ text: 'Good evening, Aamir. Welcome back.', short: true }}
        onClose={vi.fn()}
        onSpeak={vi.fn()}
        muted
        onUnmute={onUnmute}
      />,
    )
    expect(screen.getByRole('status').textContent).toContain("JARVIS's voice is muted")
    fireEvent.click(screen.getByRole('button', { name: 'Unmute and speak' }))
    expect(onUnmute).toHaveBeenCalled()
  })

  it('maps capabilities honestly and opens each feature', () => {
    const go = vi.fn()
    const openTab = vi.fn()
    render(<Capabilities go={go} openTab={openTab} />)
    expect(screen.getAllByRole('article')).toHaveLength(CAPABILITIES.length)
    expect(screen.getByText(/no Android companion app yet/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Doctor/ }))
    expect(openTab).toHaveBeenCalledWith('doctor')
    fireEvent.click(screen.getByRole('button', { name: /Creator Studio/ }))
    expect(go).toHaveBeenCalledWith('creator')
  })

  it('explains how to connect the AI model and re-checks the server', async () => {
    vi.mocked(api).mockResolvedValue({ model_available: true, model: 'gemini-2.5-flash' })
    const onClose = vi.fn()
    const onConnected = vi.fn()
    render(
      <ConnectGuide
        system={{ model_available: false, model_setup: 'LLM_API_KEY is empty on this server.' }}
        onClose={onClose}
        onConnected={onConnected}
      />,
    )
    expect(screen.getByRole('dialog', { name: 'Connect the AI model' })).toBeTruthy()
    expect(screen.getByText('LLM_API_KEY is empty on this server.')).toBeTruthy()
    expect(screen.getByText(CONNECT_COMMAND)).toBeTruthy()
    expect(CONNECT_COMMAND).toBe('powershell -ExecutionPolicy Bypass -File .\\connect-ai-model.ps1')
    fireEvent.click(screen.getByRole('button', { name: /Check again/ }))
    await waitFor(() => expect(onConnected).toHaveBeenCalled())
    expect(api).toHaveBeenCalledWith('/api/system')
    expect(onClose).toHaveBeenCalled()
  })

  it('words the Level 1 confirmations', () => {
    expect(ASK_FIRST.open_url({ url: 'https://www.youtube.com/watch?v=1' })).toBe('Open youtube.com')
    expect(ASK_FIRST.launch_app({ app: 'calculator', label: 'Calculator' })).toBe('Open Calculator on this PC')
  })
})

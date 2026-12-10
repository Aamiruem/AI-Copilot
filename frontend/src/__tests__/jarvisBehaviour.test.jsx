import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({ api: vi.fn() }))
vi.mock('../lib/toast', () => ({ toast: { ok: vi.fn(), err: vi.fn() } }))

import { api } from '../lib/api'
import { toast } from '../lib/toast'
import {
  ASK_FIRST,
  CAPABILITIES,
  Capabilities,
  ConversationPanel,
  GreetingCard,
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

  it('words the Level 1 confirmations', () => {
    expect(ASK_FIRST.open_url({ url: 'https://www.youtube.com/watch?v=1' })).toBe('Open youtube.com')
    expect(ASK_FIRST.launch_app({ app: 'calculator', label: 'Calculator' })).toBe('Open Calculator on this PC')
  })
})

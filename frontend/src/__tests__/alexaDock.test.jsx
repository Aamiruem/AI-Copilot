import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  apiStream: vi.fn(),
  speak: vi.fn(),
}))

vi.mock('../lib/api', () => ({ api: mocks.api, apiStream: mocks.apiStream }))
vi.mock('../lib/toast', () => ({ toast: { ok: vi.fn(), err: vi.fn() } }))
vi.mock('../lib/useVoiceCommand', () => ({
  useVoiceCommand: () => ({
    sttSupported: false,
    listening: false,
    speaking: false,
    interim: '',
    speak: mocks.speak,
    silence: vi.fn(),
  }),
}))
vi.mock('../lib/jarvisCommands', () => ({
  JARVIS_DOCK_BUTTONS: [],
  runJarvisActions: vi.fn(() => []),
}))

import { JarvisDock } from '../components/JarvisDock'

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Alexa quick panel', () => {
  it('opens from the Alexa launch request and sends requests through the assistant API', async () => {
    mocks.apiStream.mockResolvedValue({
      reply: 'It is 3 PM.',
      actions: [],
      trace: { engine: 'builtin', latency_ms: 2 },
    })
    const go = vi.fn()
    render(<JarvisDock go={go} hidden alexaOpen onAlexaClose={vi.fn()} />)

    expect(await screen.findByRole('dialog', { name: 'Alexa quick panel' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Ask Alexa'), { target: { value: 'Alexa, what time is it?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => expect(mocks.apiStream).toHaveBeenCalled())
    expect(mocks.apiStream.mock.calls[0][0]).toBe('/api/jarvis/ask/stream')
    expect(mocks.apiStream.mock.calls[0][1]).toMatchObject({
      text: 'what time is it?',
      assistant_name: 'alexa',
      history: [],
    })
    expect(await screen.findByText('It is 3 PM.')).toBeTruthy()
  })
})

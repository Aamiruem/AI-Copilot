import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, currentUser, streamChat } from '../lib/api'
import { NovaAI } from '../views/NovaAI'

vi.mock('../lib/api', () => ({
  api: vi.fn(),
  currentUser: vi.fn(() => ({ id: 'nova-test-user' })),
  streamChat: vi.fn(),
}))

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  currentUser.mockReturnValue({ id: 'nova-test-user' })
  api.mockResolvedValue({ documents: 3 })
  streamChat.mockImplementation(async (_request, onEvent) => {
    onEvent({ type: 'token', data: { text: 'Nova answer' } })
    return {
      type: 'final',
      data: { conversation_id: 'nova-conversation-1', message_id: 'nova-message-1', response: 'Nova answer' },
    }
  })
})

describe('Nova AI standalone chat', () => {
  it('filters Nova conversation history by title', () => {
    localStorage.setItem(
      'copilot.nova.history.nova-test-user',
      JSON.stringify([
        { id: 'research', title: 'Research notes', updated_at: '2026-12-01T10:00:00.000Z' },
        { id: 'planning', title: 'Project plan', updated_at: '2026-12-02T10:00:00.000Z' },
      ]),
    )
    render(<NovaAI go={() => {}} health="online" />)
    expect(screen.getByText('Nova', { exact: true })).toBeInTheDocument()

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search Nova conversations' }), {
      target: { value: 'research' },
    })

    expect(screen.getByRole('button', { name: /Research notes/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Project plan/ })).toBeNull()
  })

  it('runs its own agentic chat with knowledge retrieval and saves Nova-only history', async () => {
    render(<NovaAI go={() => {}} health="online" />)

    expect(screen.getByRole('heading', { name: 'Nova history' })).toBeInTheDocument()
    fireEvent.change(screen.getByRole('textbox', { name: 'Message Nova' }), {
      target: { value: 'Compare my project notes and make a plan.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send message to Nova' }))

    await screen.findByText('Nova answer')
    expect(streamChat).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Compare my project notes and make a plan.',
        mode: 'agentic',
        use_knowledge: true,
        conversation_id: null,
      }),
      expect.any(Function),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
    await waitFor(() => expect(screen.getByRole('button', { name: /Compare my project notes/ })).toBeInTheDocument())
    expect(JSON.parse(localStorage.getItem('copilot.nova.history.nova-test-user'))).toEqual([
      expect.objectContaining({ id: 'nova-conversation-1' }),
    ])
  })

  it('sends the selected research and retrieval settings to the backend', async () => {
    render(<NovaAI go={() => {}} health="online" />)
    fireEvent.click(screen.getByRole('switch', { name: /Knowledge retrieval/ }))
    fireEvent.click(screen.getByRole('switch', { name: /Agentic workflow/ }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Message Nova' }), {
      target: { value: 'What is new on the web?' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send message to Nova' }))

    await waitFor(() =>
      expect(streamChat).toHaveBeenCalledWith(
        expect.objectContaining({ mode: 'research', use_knowledge: false }),
        expect.any(Function),
        expect.any(Object),
      ),
    )
  })
})

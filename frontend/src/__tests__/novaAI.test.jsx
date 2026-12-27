import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, currentUser, streamChat } from '../lib/api'
import { NovaAI } from '../views/NovaAI'

vi.mock('../lib/api', async (original) => ({
  ...(await original()),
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

describe('Nova inside Autopilot', () => {
  it('filters Nova conversation history by title', () => {
    localStorage.setItem(
      'copilot.nova.history.nova-test-user',
      JSON.stringify([
        { id: 'research', title: 'Research notes', updated_at: '2026-12-01T10:00:00.000Z' },
        { id: 'planning', title: 'Project plan', updated_at: '2026-12-02T10:00:00.000Z' },
      ]),
    )
    render(<NovaAI go={() => {}} health="online" />)
    expect(screen.getByText('Chatbot', { exact: true })).toBeInTheDocument()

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

  const ask = async (text) => {
    fireEvent.change(screen.getByRole('textbox', { name: 'Message Nova' }), { target: { value: text } })
    fireEvent.click(screen.getByRole('button', { name: 'Send message to Nova' }))
    await screen.findByText('Nova answer')
    await screen.findByRole('button', { name: 'Send message to Nova' })
  }

  it('keeps the chat while other sections are open', async () => {
    render(<NovaAI go={() => {}} health="online" />)
    await ask('First question')
    fireEvent.click(screen.getByRole('tab', { name: 'Settings' }))
    expect(screen.getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByRole('textbox', { name: 'Message Nova' })).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'Chat' }))
    expect(screen.getByText('Nova answer')).toBeInTheDocument()
  })

  it('lets a chosen specialist decide the mode', async () => {
    render(<NovaAI go={() => {}} health="online" />)
    fireEvent.click(screen.getByRole('radio', { name: 'Code & SQL' }))
    expect(screen.getByRole('switch', { name: 'Agentic workflow' })).toBeDisabled()
    await ask('Write a query')
    expect(streamChat.mock.calls[0][0].mode).not.toMatch(/agentic|research/)
  })

  it('regenerates and edits the last question without adding a second one', async () => {
    render(<NovaAI go={() => {}} health="online" />)
    await ask('First question')
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate answer' }))
    await waitFor(() => expect(streamChat).toHaveBeenCalledTimes(2))
    expect(streamChat.mock.calls[1][0]).toMatchObject({
      message: 'First question',
      regenerate: true,
      conversation_id: 'nova-conversation-1',
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Edit message' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Edit your message' }), { target: { value: 'Better one' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save and send' }))
    await waitFor(() => expect(streamChat).toHaveBeenCalledTimes(3))
    expect(streamChat.mock.calls[2][0]).toMatchObject({ message: 'Better one', edit: true })
    await screen.findByRole('button', { name: 'Regenerate answer' })
    expect(screen.getAllByText('Nova answer')).toHaveLength(1)
    expect(document.querySelectorAll('.nv-bubble')).toHaveLength(1)
  })

  it('shows the problem and tries the same question again', async () => {
    streamChat.mockRejectedValueOnce(new Error('The AI model is busy'))
    render(<NovaAI go={() => {}} health="online" />)
    fireEvent.change(screen.getByRole('textbox', { name: 'Message Nova' }), { target: { value: 'Hello' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send message to Nova' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The AI model is busy')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('Nova answer')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(document.querySelectorAll('.nv-bubble')).toHaveLength(1)
  })

  it('renames and deletes conversations on the server', async () => {
    localStorage.setItem(
      'copilot.nova.history.nova-test-user',
      JSON.stringify([{ id: 'c1', title: 'Old name', updated_at: '2026-12-01T10:00:00.000Z' }]),
    )
    render(<NovaAI go={() => {}} health="online" />)
    fireEvent.click(screen.getByRole('button', { name: 'Rename conversation' }))
    const box = screen.getByRole('textbox', { name: 'Conversation name' })
    fireEvent.change(box, { target: { value: 'New name' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    await screen.findByText('New name')
    expect(api).toHaveBeenCalledWith('/api/conversations/c1', { method: 'PATCH', json: { title: 'New name' } })

    fireEvent.click(screen.getByRole('button', { name: 'Delete conversation' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByText('New name')).toBeNull())
    expect(api).toHaveBeenCalledWith('/api/conversations/c1', { method: 'DELETE' })
  })
})

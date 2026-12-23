import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, streamChat } from '../lib/api'
import { FREEFALL_PROJECT, FreefallAI } from '../views/freefall-ai/FreefallAI'

vi.mock('../lib/api', async (original) => ({
  ...(await original()),
  api: vi.fn(),
  streamChat: vi.fn(),
}))

const user = { name: 'Aamir', email: 'aamir@example.com' }

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  api.mockImplementation(async (path, opts) => {
    if (path.startsWith('/api/conversations?project='))
      return [{ id: 'old-1', title: 'Earlier idea', preview: 'notes', project: FREEFALL_PROJECT }]
    if (path === '/api/conversations/old-1')
      return { id: 'old-1', title: 'Earlier idea', messages: [{ role: 'user', content: 'Old question' }] }
    return opts?.method ? {} : []
  })
  streamChat.mockImplementation(async (_req, onEvent) => {
    onEvent({ type: 'token', data: { text: 'Freefall answer' } })
    return { type: 'final', data: { conversation_id: 'new-1', message_id: 'm-1', response: 'Freefall answer' } }
  })
})

describe('Freefall AI workspace', () => {
  it('lists only its own conversations and opens one', async () => {
    render(<FreefallAI user={user} />)
    expect(screen.getByRole('heading', { name: /What can we\s*create today\?/ })).toBeInTheDocument()
    expect(api).toHaveBeenCalledWith(`/api/conversations?project=${encodeURIComponent(FREEFALL_PROJECT)}`)
    fireEvent.click(await screen.findByRole('button', { name: 'Earlier idea' }))
    expect(await screen.findByText('Old question')).toBeInTheDocument()
  })

  it('streams an answer in the chosen mode and files the new conversation under Freefall AI', async () => {
    render(<FreefallAI user={user} />)
    fireEvent.click(screen.getByRole('radio', { name: 'Code' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Message Freefall AI' }), {
      target: { value: 'Review my function' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    // the streamed text is replaced by the finished answer, with its tools
    expect(await screen.findByRole('button', { name: 'Copy answer' })).toBeInTheDocument()
    expect(screen.getByText('Freefall answer')).toBeInTheDocument()
    expect(streamChat).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Review my function', mode: 'coding', conversation_id: null }),
      expect.any(Function),
      expect.any(Object),
    )
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/api/conversations/new-1', {
        method: 'PATCH',
        json: { project: FREEFALL_PROJECT, title: 'Review my function' },
      }),
    )
    expect(localStorage.getItem('copilot.freefall-ai.mode')).toBe('coding')
  })

  it('a suggestion sends right away', async () => {
    render(<FreefallAI user={user} />)
    fireEvent.click(screen.getByRole('button', { name: /Help me plan an AI project/ }))
    // the streamed text is replaced by the finished answer, with its tools
    expect(await screen.findByRole('button', { name: 'Copy answer' })).toBeInTheDocument()
    expect(screen.getByText('Freefall answer')).toBeInTheDocument()
    expect(streamChat.mock.calls[0][0].message).toBe('Help me plan an AI project')
  })
})

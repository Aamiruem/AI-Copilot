import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { ConnectBrains } from '../views/ConnectBrains'

vi.mock('../lib/api', async (original) => ({ ...(await original()), api: vi.fn() }))

const brain = (id, name, more) => ({
  id,
  name,
  connected: false,
  needs_reconnect: false,
  model: '',
  base_url: '',
  key_hint: '',
  models: [],
  updated_at: null,
  ...more,
})
const OFF = {
  main: '',
  brains: [
    brain('claude', 'Claude', { model: 'claude-opus-5-6' }),
    brain('openai', 'ChatGPT'),
    brain('gateway', 'AI gateway', { model: 'anthropic/claude-haiku-5.5', base_url: 'https://api.cantrustai.xyz/v1' }),
  ],
}
const ON = {
  main: '',
  brains: [OFF.brains[0], OFF.brains[1], { ...OFF.brains[2], connected: true, key_hint: 'WXYZ', updated_at: 'now' }],
}

beforeEach(() => vi.clearAllMocks())

describe('More brains for JARVIS', () => {
  it('checks a gateway key, hides it, and can make it the main brain', async () => {
    api
      .mockResolvedValueOnce(OFF)
      .mockResolvedValueOnce(ON)
      .mockResolvedValueOnce({ ...ON, main: 'gateway' })
    render(<ConnectBrains />)
    let form = within(await screen.findByRole('form', { name: 'AI gateway' }))
    expect(form.getByText(/can read everything JARVIS sends/)).toBeInTheDocument()
    expect(form.getByLabelText('Address')).toHaveValue('https://api.cantrustai.xyz/v1')
    expect(form.getByRole('button', { name: 'Check and save' })).toBeDisabled()
    const field = form.getByLabelText('AI gateway key')
    expect(field).toHaveAttribute('type', 'password')
    fireEvent.change(field, { target: { value: ' my-key-000000WXYZ ' } })
    fireEvent.click(form.getByRole('button', { name: 'Check and save' }))
    const main = await screen.findByRole('button', { name: 'Use as main brain' })
    expect(api.mock.calls[1]).toEqual([
      '/api/admin/ai-brains/gateway',
      expect.objectContaining({
        method: 'PUT',
        json: {
          key: 'my-key-000000WXYZ',
          model: 'anthropic/claude-haiku-5.5',
          base_url: 'https://api.cantrustai.xyz/v1',
        },
      }),
    ])
    expect(screen.queryByDisplayValue(/my-key/)).not.toBeInTheDocument()
    fireEvent.click(main)
    expect(await screen.findByRole('button', { name: /stop using/ })).toHaveAttribute('aria-pressed', 'true')
    expect(api.mock.calls[2][1].json).toEqual({ main: 'gateway' })
  })

  it('keeps the form and shows why a key was refused', async () => {
    api.mockResolvedValueOnce(OFF).mockRejectedValueOnce(new Error('Claude did not accept this key.'))
    render(<ConnectBrains />)
    const form = within(await screen.findByRole('form', { name: 'Claude' }))
    fireEvent.change(form.getByLabelText('Claude key'), { target: { value: 'wrong-key-123456' } })
    fireEvent.click(form.getByRole('button', { name: 'Check and save' }))
    expect(await form.findByRole('alert')).toHaveTextContent('Claude did not accept this key.')
    expect(form.getByDisplayValue('wrong-key-123456')).toBeInTheDocument()
  })

  it('stays out of the way on a server without this feature', async () => {
    api.mockResolvedValueOnce({ connected: true })
    const { container } = render(<ConnectBrains />)
    await waitFor(() => expect(api).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })
})

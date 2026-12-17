import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { ConnectGemini } from '../views/ConnectGemini'

vi.mock('../lib/api', async (original) => ({ ...(await original()), api: vi.fn() }))

const OFF = { connected: false, model: '', source: '', needs_reconnect: false, key_hint: '', models: [] }
const ON = { ...OFF, connected: true, model: 'gemini-2.5-flash', source: 'app', key_hint: 'WXYZ', limited: false }

beforeEach(() => vi.clearAllMocks())

describe('Connect Gemini', () => {
  it('checks the pasted key, then shows the connected model and only the end of the key', async () => {
    const onChanged = vi.fn()
    api.mockResolvedValueOnce(OFF).mockResolvedValueOnce(ON)
    render(<ConnectGemini onChanged={onChanged} />)
    const field = await screen.findByLabelText('Paste the key here.')
    expect(field).toHaveAttribute('type', 'password')
    expect(screen.getByRole('link', { name: /Get a free key/ })).toHaveAttribute(
      'href',
      'https://aistudio.google.com/apikey',
    )
    fireEvent.change(field, { target: { value: '  my-test-key-000000WXYZ ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Check and connect' }))
    expect(await screen.findByText('AI model connected')).toBeInTheDocument()
    expect(api.mock.calls[1][1].json).toEqual({ key: 'my-test-key-000000WXYZ' })
    expect(screen.getByText(/Key ending in WXYZ/)).toBeInTheDocument()
    expect(screen.queryByDisplayValue(/my-test-key/)).not.toBeInTheDocument()
    expect(onChanged).toHaveBeenCalled()
  })

  it('keeps the form and shows why when Google refuses the key', async () => {
    api.mockResolvedValueOnce(OFF).mockRejectedValueOnce(new Error('Google did not accept this key.'))
    render(<ConnectGemini />)
    fireEvent.change(await screen.findByLabelText('Paste the key here.'), { target: { value: 'wrong-key' } })
    fireEvent.click(screen.getByRole('button', { name: 'Check and connect' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Google did not accept this key.')
    expect(screen.getByDisplayValue('wrong-key')).toBeInTheDocument()
  })

  it('stays out of the way on a server without this feature', async () => {
    api.mockRejectedValueOnce(new Error('Not Found'))
    const { container } = render(<ConnectGemini />)
    await waitFor(() => expect(container).toBeEmptyDOMElement())
  })
})

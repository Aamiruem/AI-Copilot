import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { SignInSetup } from '../views/SignInSetup'

vi.mock('../lib/api', async (original) => ({ ...(await original()), api: vi.fn() }))

const off = { ready: false, source: '', needs_reconnect: false, provider: '', key_hint: '', sender: '' }
const STATUS = {
  sections: { email: off, sms: off, whatsapp: off, google: off },
  verification_required: false,
  gmail_possible: false,
  google_redirect_uri: 'https://api.example.com/api/auth/oauth/google/callback',
}
const withOn = (id, provider) => ({
  ...STATUS,
  sections: { ...STATUS.sections, [id]: { ...off, ready: true, source: 'app', provider, key_hint: 'a1a1' } },
})
const me = { email: 'boss@example.com', phone: '' }

beforeEach(() => vi.resetAllMocks())

it('sends a real test code and turns email codes on only when it is typed back', async () => {
  api
    .mockResolvedValueOnce(STATUS)
    .mockResolvedValueOnce({ sent_to: me.email, expires_in: 600 })
    .mockRejectedValueOnce(new Error('That is not the code that was sent.'))
    .mockResolvedValueOnce(withOn('email', 'Brevo'))
  render(<SignInSetup me={me} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Set up Email codes' }))
  expect(screen.queryByRole('radio', { name: 'Gmail' })).toBeNull() // not possible on an online server
  fireEvent.change(screen.getByLabelText(/Sender address/), { target: { value: 'codes@example.com' } })
  const key = screen.getByLabelText('API key')
  expect(key).toHaveAttribute('type', 'password')
  fireEvent.change(key, { target: { value: 'xkeysib-1' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send test code' }))

  const code = await screen.findByLabelText('Code you received')
  expect(api.mock.calls[1][1].json).toEqual({
    provider: 'brevo',
    values: { smtp_from: 'codes@example.com', brevo_api_key: 'xkeysib-1' },
    destination: me.email,
  })
  fireEvent.change(code, { target: { value: '111111' } })
  fireEvent.click(screen.getByRole('button', { name: 'Turn on' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('not the code')
  fireEvent.change(code, { target: { value: '123456' } })
  fireEvent.click(screen.getByRole('button', { name: 'Turn on' }))
  expect(await screen.findByText('Brevo · key ending in a1a1')).toBeInTheDocument()
  expect(api.mock.calls[3][1].json).toEqual({ code: '123456', require_verification: false })
})

it('shows the address Google needs and checks the keys', async () => {
  api.mockResolvedValueOnce(STATUS).mockResolvedValueOnce(withOn('google', 'Google'))
  render(<SignInSetup me={me} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Set up Continue with Google' }))
  expect(screen.getByText(STATUS.google_redirect_uri)).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Client ID'), { target: { value: 'x.apps.googleusercontent.com' } })
  fireEvent.change(screen.getByLabelText('Client secret'), { target: { value: 'GOCSPX-1' } })
  fireEvent.click(screen.getByRole('button', { name: 'Check and turn on' }))
  const row = (await screen.findByText('Google · key ending in a1a1')).closest('.sis-row')
  expect(within(row).getByText('On')).toBeInTheDocument()
})

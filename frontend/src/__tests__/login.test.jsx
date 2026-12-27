import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { Login } from '../views/Login'

beforeEach(() => {
  localStorage.clear()
  globalThis.fetch = vi.fn(async () =>
    Response.json({
      has_users: true,
      registration_open: true,
      auth_configured: true,
      otp_channels: { email: true, sms: false, whatsapp: false },
    }),
  )
})

it('offers password, email, SMS and WhatsApp, and says when one is not set up', async () => {
  render(<Login />)
  expect(await screen.findByRole('button', { name: 'Email' })).toBeInTheDocument()
  expect(screen.getByLabelText(/Password/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'WhatsApp' }))
  expect(screen.getByRole('status')).toHaveTextContent('WhatsApp codes are not set up')
  expect(screen.getByRole('button', { name: /Send code/ })).toBeDisabled()
  fireEvent.click(screen.getByRole('radio', { name: /Email/ }))
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.getByRole('button', { name: /Send code/ })).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: /no code/ }))
  expect(screen.getByLabelText(/Password/)).toBeInTheDocument()
})

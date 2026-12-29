import { fireEvent, render, screen, waitFor } from '@testing-library/react'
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

it('offers password, email, SMS, WhatsApp and Google, and says when one is not set up', async () => {
  render(<Login />)
  fireEvent.click(await screen.findByRole('button', { name: /Continue with Google/ }))
  expect(screen.getByRole('status')).toHaveTextContent('Google sign-in is not set up')
  expect(screen.getByRole('radio', { name: 'Password' })).toBeChecked()
  for (const name of ['SMS', 'WhatsApp']) {
    fireEvent.click(screen.getByRole('radio', { name }))
    expect(screen.getByText(new RegExp(`${name} codes are not set up`))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Send code/ })).toBeDisabled()
  }
  fireEvent.click(screen.getByRole('radio', { name: 'Email' }))
  expect(screen.queryByText(/codes are not set up/)).toBeNull()
  expect(screen.getByRole('button', { name: /Send code/ })).toBeEnabled()
  fireEvent.click(screen.getByRole('radio', { name: 'Password' }))
  const password = document.getElementById('login-password')
  expect(password).toHaveAttribute('type', 'password')
  fireEvent.click(screen.getByRole('button', { name: 'Show characters' }))
  expect(password).toHaveAttribute('type', 'text')
})

it('counts down after too many tries, then lets the person try again', async () => {
  const config = globalThis.fetch
  render(<Login />)
  await screen.findByRole('button', { name: /Continue with Google/ })
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@example.com' } })
  fireEvent.change(document.getElementById('login-password'), { target: { value: 'wrong-password-1' } })
  globalThis.fetch = vi.fn(async () =>
    Response.json(
      { detail: 'Too many attempts. Try again in 2 seconds.' },
      { status: 429, headers: { 'Retry-After': '2' } },
    ),
  )
  const button = screen.getAllByRole('button', { name: 'Sign in' }).at(-1)
  fireEvent.click(button)
  expect(await screen.findByRole('alert')).toHaveTextContent('try again in 2 seconds')
  expect(button).toBeDisabled()
  await waitFor(() => expect(button).toBeEnabled(), { timeout: 4000 })
  expect(screen.queryByRole('alert')).toBeNull()
  globalThis.fetch = config
})

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { adoptSession, currentUser } from '../lib/api'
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

const NEW_SITE = { has_users: false, setup_code_needed: true, registration_open: true, auth_configured: true }
function signUpServer(sent) {
  return vi.fn(async (url, init) => {
    if (!String(url).endsWith('/register')) return Response.json(NEW_SITE)
    sent.push(JSON.parse(init.body))
    return Response.json({ detail: 'stop here' }, { status: 403 })
  })
}
function fillIn(buttonName) {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@example.com' } })
  fireEvent.change(document.getElementById('login-password'), { target: { value: 'Long-enough-1' } })
  fireEvent.click(screen.getByRole('button', { name: buttonName }))
}

it('signs up on a new site with name, email and password only', async () => {
  const sent = []
  globalThis.fetch = signUpServer(sent)
  render(<Login />)
  await screen.findByLabelText(/Name/)
  expect(screen.queryByLabelText(/Setup code/)).toBeNull()
  fillIn('Create account')
  await screen.findByText('stop here')
  expect(sent[0]).not.toHaveProperty('setup_code')
})

it('makes the owner from the private link, without typing the code', async () => {
  const sent = []
  globalThis.fetch = signUpServer(sent)
  window.history.replaceState(null, '', '/register#setup=ab-C_9')
  vi.resetModules()
  const { Login: FromLink } = await import('../views/Login')
  render(<FromLink initialMode="register" />)
  await screen.findByText(/private owner link is in use/)
  fillIn('Create the Super Admin account')
  await waitFor(() => expect(sent[0]?.setup_code).toBe('ab-C_9'))
  window.history.replaceState(null, '', '/')
})

it('uses the new online server when a browser remembers the retired one', async () => {
  const { getApiBase } = await import('../lib/api')
  localStorage.setItem('copilot.apiBase', 'https://aamir-ai-api.onrender.com')
  expect(getApiBase()).not.toMatch(/onrender/)
  expect(localStorage.getItem('copilot.apiBase')).toBeNull()
})

it('opens the app without an account, also before the server has an owner, and only when allowed', async () => {
  const calls = []
  let allowed = false
  globalThis.fetch = vi.fn(async (url, init) => {
    if (String(url).endsWith('/guest')) {
      calls.push(init.method)
      return Response.json({ access_token: 'a', refresh_token: 'r', user: { id: 'g', role: 'guest' } }, { status: 201 })
    }
    return Response.json({
      has_users: false,
      setup_code_needed: true,
      registration_open: true,
      auth_configured: true,
      guest_enabled: allowed,
    })
  })
  const { unmount } = render(<Login />)
  await screen.findByLabelText(/Name/)
  expect(screen.queryByRole('button', { name: 'Continue without an account' })).toBeNull()
  unmount()
  allowed = true
  render(<Login />)
  fireEvent.click(await screen.findByRole('button', { name: 'Continue without an account' }))
  await waitFor(() => expect(currentUser()?.role).toBe('guest'))
  expect(calls).toEqual(['POST'])
  adoptSession({ refresh_token: null })
})

it('always shows Log in, Sign up and Google, also before the first account exists', async () => {
  globalThis.fetch = vi.fn(async () =>
    Response.json({ has_users: false, setup_code_needed: true, registration_open: true, auth_configured: true }),
  )
  render(<Login />)
  await screen.findByLabelText(/Name/)
  expect(screen.getByRole('button', { name: 'Sign up' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: /Continue with Google/ })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Log in' }))
  expect(screen.queryByLabelText(/Name/)).toBeNull()
  expect(screen.getByText(/no account yet/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Sign up' }))
  expect(screen.getByLabelText(/Name/)).toBeInTheDocument()
})

it('moves a login on a site without accounts to Sign up, keeping what was typed', async () => {
  const sent = []
  globalThis.fetch = vi.fn(async (url, init) => {
    if (String(url).endsWith('/login'))
      return Response.json({ detail: 'Incorrect email or password.' }, { status: 401 })
    if (String(url).endsWith('/register')) {
      sent.push(JSON.parse(init.body))
      return Response.json({ detail: 'stop here' }, { status: 403 })
    }
    return Response.json(NEW_SITE)
  })
  render(<Login />)
  await screen.findByLabelText(/Name/)
  fireEvent.click(screen.getByRole('button', { name: 'Log in' }))
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@example.com' } })
  fireEvent.change(document.getElementById('login-password'), { target: { value: 'Long-enough-1' } })
  fireEvent.click(screen.getAllByRole('button', { name: 'Sign in' }).at(-1))
  expect(await screen.findByText(/create yours now/)).toBeInTheDocument()
  expect(screen.queryByText('Incorrect email or password.')).toBeNull()
  const create = screen.getByRole('button', { name: 'Create account' })
  await waitFor(() => expect(create).toBeEnabled())
  fireEvent.click(create)
  await waitFor(() => expect(sent[0]).toMatchObject({ email: 'a@example.com', password: 'Long-enough-1' }))
})

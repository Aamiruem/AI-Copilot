import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls = []
vi.mock('../lib/api', async (orig) => ({
  ...(await orig()),
  api: vi.fn(async (path, opts) => {
    calls.push([path, opts])
    if (path === '/api/social/platforms')
      return {
        platforms: [
          {
            id: 'linkedin',
            name: 'LinkedIn',
            publish: true,
            max_chars: 3000,
            max_hashtags: 5,
            verify: '',
            metrics: '',
            docs: 'https://learn.microsoft.com/linkedin/',
            connect: [
              { key: 'access_token', label: 'Access token (w_member_social; openid profile)', secret: true },
              { key: 'organization_id', label: 'Organization ID (optional, to post as a company page)' },
            ],
          },
        ],
      }
    if (path === '/api/social/accounts' && !opts) return []
    return { status: 'connected', handle: 'me' }
  }),
}))

const { SocialAccounts } = await import('../views/social/SocialAccounts')
const { fieldProblem } = await import('../views/social/tokenSetup')

describe('connecting a social account', () => {
  beforeEach(() => (calls.length = 0))

  it('spots a password or other wrong value in each kind of field', () => {
    expect(fieldProblem('access_token', 'MyPassword12!')).toMatch(/not an access token/)
    expect(fieldProblem('access_token', 'someone@gmail.com')).toMatch(/not an access token/)
    expect(fieldProblem('access_token', 'A'.repeat(350))).toBe('')
    expect(fieldProblem('app_password', 'hunter2hunter2')).toMatch(/app password/)
    expect(fieldProblem('app_password', 'abcd-efgh-ijkl-mnop')).toBe('')
    expect(fieldProblem('organization_id', 'my company')).toMatch(/number/)
    expect(fieldProblem('organization_id', '')).toBe('')
  })

  it('shows the steps and never sends a password typed as a token', async () => {
    render(<SocialAccounts />)
    fireEvent.click(await screen.findByRole('button', { name: /Connect/ }))
    expect(screen.getByText('How to get these, step by step')).toBeTruthy()
    expect(screen.getByText(/OAuth token generator/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/Access token/), { target: { value: 'MyPassword12!' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect and verify' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(calls.some(([p, o]) => p === '/api/social/accounts' && o?.method === 'POST')).toBe(false)

    fireEvent.change(screen.getByLabelText(/Access token/), { target: { value: 'A'.repeat(350) } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect and verify' }))
    await waitFor(() => expect(calls.some(([p, o]) => p === '/api/social/accounts' && o?.method === 'POST')).toBe(true))
  })
})

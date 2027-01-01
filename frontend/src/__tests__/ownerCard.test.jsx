import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { Profile } from '../views/Profile'

const ME = { id: 'u', email: 'a@example.com', name: 'A', role: 'user', has_password: true }

it('lets a signed-in person claim a site without an owner, and is hidden otherwise', async () => {
  let unclaimed = true
  const sent = []
  globalThis.fetch = vi.fn(async (url, init) => {
    if (String(url).endsWith('/claim-owner')) {
      sent.push(JSON.parse(init.body))
      return sent.length === 1
        ? Response.json({ detail: 'That is not the setup code.' }, { status: 403 })
        : Response.json({ ...ME, role: 'super_admin' })
    }
    return Response.json({ setup_code_needed: unclaimed, otp_channels: {} })
  })
  const onUpdated = vi.fn()
  const { unmount } = render(<Profile me={ME} onUpdated={onUpdated} />)
  fireEvent.change(await screen.findByLabelText('Setup code'), {
    target: { value: 'https://site.example/register#setup=ab-C_9' },
  })
  fireEvent.click(screen.getByRole('button', { name: /Become the owner/ }))
  expect(await screen.findByText('That is not the setup code.')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /Become the owner/ }))
  await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(expect.objectContaining({ role: 'super_admin' })))
  expect(sent[1].setup_code).toBe('ab-C_9')
  unmount()
  unclaimed = false
  render(<Profile me={ME} onUpdated={onUpdated} />)
  await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled())
  expect(screen.queryByText('Is this your site?')).toBeNull()
})

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { PcTools } from '../views/skydive/PcTools'

vi.mock('../lib/api', async (original) => ({ ...(await original()), api: vi.fn() }))

const PROGRAMS = {
  total: 3,
  found: 3,
  items: [
    {
      pid: 9,
      name: 'powershell.exe',
      cpu: 12,
      memory_mb: 90,
      started: 5.5,
      own: false,
      can_end: true,
      detail: 'a.ps1',
    },
    { pid: 2, name: 'lsass.exe', cpu: 0, memory_mb: 20, started: 1, own: false, can_end: false, detail: '' },
    { pid: 3, name: 'python.exe', cpu: 1, memory_mb: 2048, started: 1, own: true, can_end: false, detail: '' },
  ],
}
const calls = (part) => api.mock.calls.filter(([u, o]) => o?.method === 'POST' && u.includes(part))
beforeEach(() => api.mockReset())

it('ends a program only after a yes, and protects Windows and Autopilot', async () => {
  api.mockResolvedValue(PROGRAMS)
  render(<PcTools />)
  fireEvent.click(await screen.findByRole('button', { name: 'End powershell.exe 9' }))
  expect(screen.getByText('Protected')).toBeInTheDocument()
  expect(screen.getByText('Autopilot')).toBeInTheDocument()
  expect(screen.getAllByRole('button', { name: /^End .* \d+$/ })).toHaveLength(1)
  expect(calls('/end')).toHaveLength(0)
  fireEvent.click(await screen.findByRole('button', { name: 'End program' }))
  await waitFor(() => expect(calls('/programs/9/end')[0][1].json).toEqual({ started: 5.5 }))
})

it('asks before a command that can change the PC', async () => {
  api.mockImplementation(async (url) => {
    if (url.endsWith('/confirm')) return { command: 'New-Item x', status: 'ok', output: 'made it' }
    if (url.endsWith('/command'))
      return { command: 'New-Item x', status: 'waiting', id: 'abc', reason: 'Can change this PC.' }
    return PROGRAMS
  })
  render(<PcTools />)
  fireEvent.click(screen.getByRole('tab', { name: 'Commands' }))
  const submit = () => {
    fireEvent.change(screen.getByLabelText('PowerShell command'), { target: { value: 'New-Item x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
  }
  submit()
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
  expect(await screen.findByText('Not run')).toBeInTheDocument()
  expect(calls('/confirm')).toHaveLength(0)
  submit()
  fireEvent.click(await screen.findByRole('button', { name: 'Run it' }))
  expect(await screen.findByText('made it')).toBeInTheDocument()
  expect(calls('/command/abc/confirm')).toHaveLength(1)
})

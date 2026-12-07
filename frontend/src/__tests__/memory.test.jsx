import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({
  api: vi.fn(),
  download: vi.fn(),
  getApiBase: vi.fn(() => 'http://api.test'),
}))

import { api } from '../lib/api'
import { Memory, checkMemory, guessKind } from '../views/Memory'

afterEach(() => vi.mocked(api).mockReset())

const now = new Date().toISOString()
const ITEMS = [
  { id: 'm1', kind: 'preference', content: 'Use British English spelling', created_at: now },
  { id: 'm2', kind: 'instruction', content: 'Always cite sources for numbers', created_at: now },
]

describe('Memory smart checks', () => {
  it('suggests the type from the wording', () => {
    expect(guessKind('Always ask before booking')).toBe('instruction')
    expect(guessKind('Never send emails without asking')).toBe('instruction')
    expect(guessKind('I run a candle shop in Pune')).toBe('fact')
    expect(guessKind('Bullet points over long prose')).toBe('preference')
    expect(guessKind('')).toBe(null)
  })

  it('finds duplicates, conflicts and private data', () => {
    expect(checkMemory('use british english spelling!', ITEMS)[0]).toMatchObject({ level: 'dup', id: 'm1' })
    expect(checkMemory('Write in American English', ITEMS)[0]).toMatchObject({ level: 'conflict', id: 'm1' })
    expect(checkMemory('My password is hunter2', ITEMS).some((i) => i.level === 'private')).toBe(true)
    expect(checkMemory('Email me at me@example.com', ITEMS).some((i) => i.level === 'private')).toBe(true)
    expect(checkMemory('Prefer dark mode screenshots', ITEMS)).toEqual([])
  })
})

describe('Memory page', () => {
  function route(items, onPost) {
    vi.mocked(api).mockImplementation((path, init) => {
      const method = init?.method || 'GET'
      if (path === '/api/memories/context')
        return Promise.resolve({ text: items.length ? '- x' : '', count: items.length, limit: 50, approx_tokens: 3 })
      if (path === '/api/memories' && method === 'GET') return Promise.resolve(items)
      if (path === '/api/memories' && method === 'POST') {
        onPost?.(init.json)
        return Promise.resolve({ id: 'n', ...init.json, created_at: now })
      }
      if (path.startsWith('/api/memories/') && method === 'DELETE') return Promise.resolve({ deleted: 'm1' })
      return Promise.reject(new Error(`unexpected ${method} ${path}`))
    })
  }

  it('suggests the type, warns about a conflict and saves with the suggested type', async () => {
    let posted = null
    route(ITEMS, (j) => (posted = j))
    render(<Memory />)
    expect(await screen.findByText('Use British English spelling')).toBeInTheDocument()
    expect(screen.getByText('What agents see')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Memory'), { target: { value: 'Never use American English' } })
    expect(screen.getByText(/May conflict with/)).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /Standing instruction/ })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('button', { name: /Remember/ }))
    await waitFor(() => expect(posted).toEqual({ content: 'Never use American English', kind: 'instruction' }))
  })

  it('forgets a memory and can undo it', async () => {
    let posted = null
    route(ITEMS, (j) => (posted = j))
    render(<Memory />)
    fireEvent.click((await screen.findAllByRole('button', { name: 'Forget this' }))[0])
    fireEvent.click(await screen.findByRole('button', { name: /Undo/ }))
    await waitFor(() => expect(posted).toEqual({ content: 'Use British English spelling', kind: 'preference' }))
  })
})

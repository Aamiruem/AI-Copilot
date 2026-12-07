import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({
  api: vi.fn(),
  download: vi.fn(),
  getApiBase: vi.fn(() => 'http://api.test'),
}))

import { api } from '../lib/api'
import { Knowledge } from '../views/Knowledge'

afterEach(() => vi.mocked(api).mockReset())

const now = new Date().toISOString()
const DOCS = [
  {
    id: 'd1',
    title: 'Refund policy',
    source: 'upload:refunds.pdf',
    filename: 'refunds.pdf',
    size_bytes: 20480,
    chars: 5000,
    chunks: 4,
    embedded: false,
    preview: 'Customers can request a refund within 30 days.',
    created_at: now,
  },
  {
    id: 'd2',
    title: 'Warranty terms',
    source: 'url:https://example.com/warranty',
    filename: 'example.com',
    size_bytes: 9000,
    chars: 2000,
    chunks: 2,
    embedded: false,
    preview: 'Two year warranty.',
    created_at: now,
  },
]
const STATUS = {
  semantic_search: false,
  embedding_model: '',
  documents: 2,
  embedded_documents: 0,
  passages: 6,
  total_bytes: 29480,
  supported_types: ['.pdf', '.txt'],
  max_upload_mb: 10,
}

function route(map) {
  vi.mocked(api).mockImplementation((path, init) => {
    const method = init?.method || 'GET'
    for (const [key, value] of map) {
      const [m, p] = key.includes(' ') ? key.split(' ') : ['GET', key]
      if (m === method && path.startsWith(p))
        return Promise.resolve(typeof value === 'function' ? value(path, init) : value)
    }
    return Promise.reject(new Error(`unexpected ${method} ${path}`))
  })
}

describe('Knowledge base', () => {
  it('shows library stats, filters by type, opens the viewer and renames a document', async () => {
    let renamed = null
    route([
      ['/api/knowledge/status', STATUS],
      [
        '/api/knowledge/d1/detail',
        {
          ...DOCS[0],
          content: 'Customers can request a refund within 30 days.',
          passages: [{ idx: 0, text: 'Customers can request a refund within 30 days.' }],
        },
      ],
      [
        'PATCH /api/knowledge/d1',
        (_p, init) => {
          renamed = init.json
          return { ...DOCS[0], title: init.json.title }
        },
      ],
      ['/api/knowledge', DOCS],
    ])
    render(<Knowledge />)
    expect(await screen.findByText('Passages indexed')).toBeInTheDocument()
    expect(screen.getByText('Keyword search only')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Summarise “Refund policy”/ })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: 'Web 1' }))
    expect(screen.queryByRole('button', { name: 'Refund policy' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Warranty terms' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: 'All 2' }))

    fireEvent.click(screen.getByRole('button', { name: 'View Refund policy' }))
    const dialog = await screen.findByRole('dialog', { name: 'Refund policy' })
    expect(within(dialog).getByText(/Passages \(1\)/)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Rename Refund policy' }))
    fireEvent.change(screen.getByLabelText('New title'), { target: { value: 'Refunds 2026' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(renamed).toEqual({ title: 'Refunds 2026' }))
  })

  it('imports a web page from the Web page tab', async () => {
    let body = null
    route([
      ['/api/knowledge/status', { ...STATUS, documents: 0, passages: 0, total_bytes: 0 }],
      [
        'POST /api/knowledge/import-url',
        (_p, init) => {
          body = init.json
          return { ...DOCS[1] }
        },
      ],
      ['/api/knowledge', []],
    ])
    render(<Knowledge />)
    expect(await screen.findByText('Your library is empty')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: /Web page/ }))
    fireEvent.change(screen.getByLabelText('Page address'), { target: { value: 'https://example.com/warranty' } })
    fireEvent.click(screen.getByRole('button', { name: /Import page/ }))
    await waitFor(() => expect(body).toEqual({ url: 'https://example.com/warranty', title: '' }))
  })
})

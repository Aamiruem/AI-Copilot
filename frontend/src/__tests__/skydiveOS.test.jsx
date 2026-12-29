import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { SKYDIVE_URL, SkydiveOS } from '../views/skydive/SkydiveOS'

afterEach(() => vi.unstubAllGlobals())

it('shows the Skydive app once it answers', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({}))
  render(<SkydiveOS />)
  expect((await screen.findByTitle('Skydive OS')).getAttribute('src')).toBe(SKYDIVE_URL)
})

it('says so when Skydive is not running', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('refused')))
  render(<SkydiveOS />)
  expect(await screen.findByText(/not running yet/)).toBeInTheDocument()
  expect(screen.queryByTitle('Skydive OS')).toBeNull()
})

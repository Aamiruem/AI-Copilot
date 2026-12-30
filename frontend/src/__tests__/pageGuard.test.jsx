import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { loadPage, PageGuard } from '../components/PageGuard'

afterEach(() => vi.restoreAllMocks())

it('tries a failed page download again before giving up', async () => {
  const load = vi.fn().mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue({ Page: 1 })
  expect(await loadPage(load, [1, 1])).toEqual({ Page: 1 })
  expect(load).toHaveBeenCalledTimes(2)
  const never = vi.fn().mockRejectedValue(new TypeError('gone'))
  await expect(loadPage(never, [1, 1])).rejects.toThrow('gone')
  expect(never).toHaveBeenCalledTimes(3)
})

it('shows what happened instead of a blank app, and another page still opens', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const Broken = () => {
    throw new TypeError('Failed to fetch dynamically imported module: /assets/SkyDive.js')
  }
  const App = ({ page }) => (
    <>
      <nav>Menu</nav>
      <PageGuard key={page}>{page === 'bad' ? <Broken /> : <p>Tasks page</p>}</PageGuard>
    </>
  )
  const { rerender } = render(<App page="bad" />)
  expect(screen.getByRole('alert')).toHaveTextContent('This page did not download')
  expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
  expect(screen.getByText('Menu')).toBeInTheDocument()
  rerender(<App page="good" />)
  expect(screen.getByText('Tasks page')).toBeInTheDocument()
})

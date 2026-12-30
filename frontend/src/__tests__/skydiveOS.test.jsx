import { act, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { SKYDIVE_URL, SkydiveOS } from '../views/skydive/SkydiveOS'

afterEach(() => vi.unstubAllGlobals())

it('shows the Skydive app once it answers', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({}))
  render(<SkydiveOS section="pc" />)
  expect((await screen.findByTitle('SkyDive on this PC')).getAttribute('src')).toBe(`${SKYDIVE_URL}?embed=pc`)
})

it('changes section without loading again, and follows the height and the jumps of the app inside', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({}))
  const onSection = vi.fn()
  const { rerender } = render(<SkydiveOS section="pc" onSection={onSection} />)
  const frame = await screen.findByTitle('SkyDive on this PC')
  const sent = vi.spyOn(frame.contentWindow, 'postMessage').mockImplementation(() => {})
  rerender(<SkydiveOS section="social" onSection={onSection} />)
  expect(sent).toHaveBeenCalledWith({ skydive: 1, show: 'social' }, 'http://127.0.0.1:8010')
  expect(frame.getAttribute('src')).toBe(`${SKYDIVE_URL}?embed=pc`)
  const tell = (data, origin = 'http://127.0.0.1:8010') => {
    const e = new MessageEvent('message', { data, origin })
    Object.defineProperty(e, 'source', { value: frame.contentWindow })
    act(() => void window.dispatchEvent(e))
  }
  tell({ skydive: 1, height: 1234 })
  tell({ skydive: 1, height: 50 }, 'https://other.example')
  expect(frame.style.height).toBe('1234px')
  tell({ skydive: 1, tab: 'rag' })
  expect(onSection).toHaveBeenCalledWith('rag')
})

it('says so when Skydive is not running', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('refused')))
  render(<SkydiveOS />)
  expect(await screen.findByText(/not running yet/)).toBeInTheDocument()
  expect(screen.queryByTitle('SkyDive on this PC')).toBeNull()
})

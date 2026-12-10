import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({ api: vi.fn(() => Promise.resolve({})), apiStream: vi.fn() }))
vi.mock('../lib/toast', () => ({ toast: { ok: vi.fn(), err: vi.fn() } }))

import { TabBanner } from '../views/jarvis/Jarvis'

describe('JARVIS tab banner', () => {
  it('shows every tab with its description and artwork', () => {
    for (const [tab, title] of [
      ['hud', 'Command Center'],
      ['pc', 'PC Intelligence'],
      ['interface', 'Voice HUD'],
      ['console', 'Console'],
      ['monitors', 'Monitors'],
    ]) {
      const { unmount, container } = render(<TabBanner tab={tab} />)
      expect(screen.getByRole('heading', { name: title })).toBeTruthy()
      expect(container.querySelector('.jv-hero-art img').getAttribute('src')).toMatch(/^\/images\/[a-z0-9-]+\.webp$/)
      unmount()
    }
  })

  it('opens the full-size picture and closes it with Escape or the Close button', () => {
    render(<TabBanner tab="monitors" />)
    fireEvent.click(screen.getByRole('button', { name: 'View the Monitors picture full size' }))
    const dialog = screen.getByRole('dialog', { name: 'Monitors picture' })
    expect(dialog.querySelector('img').getAttribute('src')).toBe('/images/agent-metrics.webp')
    expect(screen.getByRole('link', { name: /Open original/ }).getAttribute('href')).toBe('/images/agent-metrics.webp')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'View the Monitors picture full size' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

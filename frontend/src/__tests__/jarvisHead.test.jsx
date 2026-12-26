import { fireEvent, render, screen, within } from '@testing-library/react'
import { Gauge, Monitor, Stethoscope } from 'lucide-react'
import { describe, expect, it, vi } from 'vitest'

import { JarvisBrand, JarvisTabs } from '../views/jarvis/JarvisHead'

const TABS = [
  ['hud', 'Dashboard', Gauge, '#22d3ee', 'x', 'The mainframe.'],
  ['pc', 'PC Intelligence', Monitor, '#3b82f6', 'x', 'Your computer.'],
  ['doctor', 'Doctor', Stethoscope, '#22c55e', 'x', 'Checks every system.'],
]

describe('JARVIS header', () => {
  it('shows the J.A.R.V.I.S wordmark with the live state', () => {
    render(<JarvisBrand state="listening" />)
    expect(screen.getByRole('heading', { name: 'JARVIS' })).toHaveTextContent('J.A.R.V.I.S')
    expect(screen.getByText(/Listening · personal AI/)).toBeInTheDocument()
  })

  it('keeps the daily sections on the bar and the rest in a More menu', () => {
    const setTab = vi.fn()
    const { rerender } = render(<JarvisTabs tabs={TABS} tab="hud" setTab={setTab} />)
    const bar = within(screen.getByRole('tablist', { name: 'JARVIS tools' }))
    expect(bar.getByRole('tab', { name: 'Dashboard' })).toHaveAttribute('aria-selected', 'true')
    expect(bar.getByRole('tab', { name: 'PC Intelligence' })).toBeInTheDocument()
    expect(bar.queryByRole('tab', { name: 'Doctor' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'More tools' }))
    const menu = within(screen.getByRole('menu', { name: 'More JARVIS tools' }))
    expect(menu.getByText('Checks every system.')).toBeInTheDocument()
    fireEvent.click(menu.getByRole('menuitem', { name: /Doctor/ }))
    expect(setTab).toHaveBeenCalledWith('doctor')
    expect(screen.queryByRole('menu')).toBeNull()

    // a tab from the menu shows its name on the More button
    rerender(<JarvisTabs tabs={TABS} tab="doctor" setTab={setTab} />)
    expect(screen.getByRole('button', { name: 'Doctor' })).toHaveAttribute('aria-haspopup', 'menu')
    fireEvent.click(screen.getByRole('button', { name: 'Doctor' }))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
  })
})

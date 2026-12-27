import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PublicSite } from '../site/PublicSite'
import { planCommand } from '../site/landing/CommandDemo'
import { INTEGRATIONS } from '../site/landing/landingData'
import { PROFILE, PROJECTS } from '../site/portfolio/data'

afterEach(() => vi.useRealTimers())

describe('homepage command planner', () => {
  it('splits one request into steps and names the agent for each', () => {
    const steps = planCommand(
      "Organize my files, prepare today's schedule, summarize my emails, and create a task report.",
    )
    expect(steps.map((s) => s.text)).toEqual([
      'Organize my files',
      "Prepare today's schedule",
      'Summarize my emails',
      'Create a task report',
    ])
    expect(steps.map((s) => s.agent)).toEqual(['Files agent', 'Planner agent', 'Mail agent', 'Writer agent'])
    expect(planCommand('Research a topic')).toEqual([{ text: 'Research a topic', agent: 'Research agent' }])
    expect(planCommand('   ')).toEqual([])
  })
})

describe('public homepage', () => {
  it('shows the hero, runs a suggested command as a labelled demo and links to the real app', () => {
    vi.useFakeTimers()
    window.history.replaceState(null, '', '/')
    render(<PublicSite user={null} />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Your digital world.On Autopilot.')
    const launch = screen.getAllByRole('link', { name: /Launch Autopilot/ })
    expect(launch[0].getAttribute('href')).toBe('/login')

    fireEvent.click(within(screen.getByRole('list', { name: 'Suggested commands' })).getByText('Research a topic'))
    act(() => vi.advanceTimersByTime(3000))
    expect(screen.getByText('Plan complete')).toBeInTheDocument()
    expect(screen.getByText(/Demo run: nothing was changed/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Run it in Autopilot/ }))
    expect(window.location.pathname).toBe('/register')
  }, 15000) // renders the whole homepage: slow when the machine is busy

  it('never shows a planned integration as available, and labels demo data and placeholder prices', () => {
    window.history.replaceState(null, '', '/')
    render(<PublicSite user={null} />)
    const planned = INTEGRATIONS.flatMap(([, apps]) => apps).filter(([, , s]) => s === 'planned')
    expect(planned.length).toBeGreaterThan(5)
    const section = within(document.getElementById('integrations'))
    for (const [name] of planned) {
      const row = section.getByText(name).closest('li')
      expect(within(row).getByText('Planned')).toBeInTheDocument()
    }
    expect(within(section.getByText('Gmail').closest('li')).getByText(/Built in/)).toBeInTheDocument()
    expect(screen.getAllByText('Demo data').length).toBeGreaterThan(0)
    expect(screen.getByText(/Paid plans are not on sale yet/)).toBeInTheDocument()
    expect(screen.getAllByText(/Placeholder until real customer feedback/).length).toBe(1)
  })

  it('opens a menu dropdown and shows the founder poster in full', () => {
    window.history.replaceState(null, '', '/')
    render(<PublicSite user={{ id: 1, name: 'A' }} />)
    const about = screen.getByRole('button', { name: /^About/ })
    fireEvent.click(about)
    expect(about).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('link', { name: /Documentation.*Install/ })).toHaveAttribute('href', '/docs')
    const poster = screen.getByAltText(/Aamir Hussain Azad/)
    expect(poster.getAttribute('src')).toMatch(/founder-poster\.webp$/)
    // signed in: Launch goes straight to the app and there is no Sign in link
    expect(screen.getAllByRole('link', { name: /Launch Autopilot/ })[0].getAttribute('href')).toBe('/app')
    expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull()
  })

  it('links the portfolio from the menu and shows the real apps with filters', () => {
    window.history.replaceState(null, '', '/')
    render(<PublicSite user={null} />)
    fireEvent.click(screen.getByRole('button', { name: 'My portfolio' }))
    expect(screen.getByRole('link', { name: /Portfolio website/ })).toHaveAttribute('href', PROFILE.links.portfolio)
    const apps = () => within(screen.getByRole('list', { name: 'Apps' })).getAllByRole('article')
    expect(apps()).toHaveLength(8)
    fireEvent.click(screen.getByRole('button', { name: `Show all ${PROJECTS.length} apps` }))
    expect(apps()).toHaveLength(PROJECTS.length)
    // only projects that are really online offer "Open app"
    const online = PROJECTS.filter((p) => p.links.demo)
    expect(
      screen
        .getAllByText('Open app')
        .map((a) => a.getAttribute('href'))
        .sort(),
    ).toEqual(online.map((p) => p.links.demo).sort())
    fireEvent.click(screen.getByRole('button', { name: /^Live now/ }))
    expect(apps()).toHaveLength(PROJECTS.filter((p) => p.status === 'live').length)
  })
})

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AreaChart } from '../components/AreaChart'
import { emptyTrace, reduceTrace, runStatus } from '../lib/events'
import { setLang, t } from '../lib/i18n'
import { Link, navigate, usePath } from '../lib/router'
import { PublicSite } from '../site/PublicSite'

function mockFetch(routes) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init = {}) => {
    const path = new URL(url).pathname
    const handler = routes[`${init.method || 'GET'} ${path}`]
    if (!handler) return new Response(JSON.stringify({ detail: 'not mocked' }), { status: 404 })
    const [status, body] = handler(init)
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  })
}

describe('router', () => {
  function Where() {
    return <span data-testid="path">{usePath()}</span>
  }
  it('navigates with links without reloading and trims trailing slashes', () => {
    render(
      <>
        <Where />
        <Link to="/pricing">Pricing</Link>
      </>,
    )
    expect(screen.getByTestId('path')).toHaveTextContent('/')
    fireEvent.click(screen.getByText('Pricing'))
    expect(screen.getByTestId('path')).toHaveTextContent('/pricing')
    act(() => navigate('/blog/'))
    expect(screen.getByTestId('path')).toHaveTextContent('/blog')
  })
})

describe('public website', () => {
  it('Back goes to the parent page when the page was opened directly, and the pager links the next page', async () => {
    mockFetch({})
    window.history.replaceState(null, '', '/docs')
    render(<PublicSite user={null} />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Get started and go further')
    const pager = screen.getByRole('navigation', { name: 'Previous and next page' })
    expect(pager).toHaveTextContent('Blog')
    expect(pager).toHaveTextContent('About')
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }))
    expect(window.location.pathname).toBe('/')
  })

  it('Back returns to the page you came from', async () => {
    mockFetch({})
    window.history.replaceState(null, '', '/features')
    render(<PublicSite user={null} />)
    fireEvent.click(screen.getByRole('link', { name: /Next page.*AI solutions/ }))
    expect(window.location.pathname).toBe('/solutions')
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }))
    await waitFor(() => expect(window.location.pathname).toBe('/features'))
  })

  it('blog explains a failed load and loads the articles on Try again', async () => {
    let calls = 0
    const post = {
      slug: 'hello',
      title: 'Hello guide',
      summary: 'A short guide.',
      tags: ['voice'],
      reading_minutes: 2,
      published_at: '2026-12-01T09:00:00+00:00',
      cover: 'voiceAssistant',
    }
    mockFetch({
      'GET /api/site/posts': () =>
        ++calls === 1 ? [422, { detail: 'busy' }] : [200, { items: [post], total: 1, page: 1, pages: 1 }],
    })
    window.history.replaceState(null, '', '/blog')
    render(<PublicSite user={null} />)
    expect(await screen.findByText('The articles could not be loaded')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Try again/ }))
    expect(await screen.findByRole('link', { name: 'Hello guide' })).toHaveAttribute('href', '/blog/hello')
  })

  it('shows a 404 page for unknown addresses', () => {
    mockFetch({ 'GET /api/site/facts': () => [200, { agents: 27, tools: 30, languages: ['English', 'Hindi'] }] })
    window.history.replaceState(null, '', '/no-such-page')
    render(<PublicSite user={null} />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent("This page doesn't exist")
    expect(document.querySelector('meta[name="robots"]').getAttribute('content')).toContain('noindex')
  })

  it('home page shows real counts from the API and sets the title', async () => {
    mockFetch({ 'GET /api/site/facts': () => [200, { agents: 27, tools: 31, languages: ['English', 'Hindi'] }] })
    render(<PublicSite user={null} />)
    expect(await screen.findByText('31')).toBeInTheDocument()
    expect(document.title).toContain('Autopilot')
    expect(screen.getAllByRole('link', { name: /Get started|Start free/ }).length).toBeGreaterThan(0)
  })

  it('contact form validates, keeps the honeypot hidden and confirms success', async () => {
    const sent = []
    mockFetch({
      'POST /api/site/contact': (init) => {
        sent.push(JSON.parse(init.body))
        return [201, { ok: true, id: 'm1' }]
      },
    })
    window.history.replaceState(null, '', '/contact')
    render(<PublicSite user={null} />)
    const button = screen.getByRole('button', { name: /Send message/ })
    expect(button).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Ravi Kumar' } })
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ravi@example' } })
    expect(screen.getByText('Enter a valid email address.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ravi@example.com' } })
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'We need AI voice support.' } })
    expect(button).toBeEnabled()
    fireEvent.click(button)
    expect(await screen.findByText('Message sent')).toBeInTheDocument()
    expect(sent[0]).toMatchObject({ name: 'Ravi Kumar', email: 'ravi@example.com', website: '' })
  })
})

describe('problem-solving trace', () => {
  it('derives Pending → Planning → Running → Waiting for approval → Completed', () => {
    let tr = reduceTrace(emptyTrace(), { type: 'run_started', run_id: 'r1', data: {} })
    expect(runStatus(tr)).toBe('planning')
    tr = reduceTrace(tr, { type: 'plan', data: { steps: [{ id: 's1', agent: 'general', task: 'x' }] } })
    expect(tr.steps[0].status).toBe('pending')
    tr = reduceTrace(tr, { type: 'phase', data: { phase: 'execute' } })
    tr = reduceTrace(tr, { type: 'step_started', data: { index: 0 } })
    expect(runStatus(tr)).toBe('running')
    tr = reduceTrace(tr, { type: 'approval_required', data: { step_id: 's1', agent: 'general', tool: 'run_python' } })
    tr = reduceTrace(tr, { type: 'step_completed', data: { index: 0 } })
    expect(tr.steps[0].status).toBe('approval')
    tr = reduceTrace(tr, { type: 'final', data: { status: 'completed', pending_approvals: [] } })
    expect(runStatus(tr)).toBe('completed')
  })

  it('a run that asked questions is "needs your input"', () => {
    const tr = reduceTrace(emptyTrace(), { type: 'run_started', run_id: 'r2', data: {} })
    expect(runStatus(reduceTrace(tr, { type: 'final', data: { status: 'needs_clarification' } }))).toBe('needs_input')
  })
})

describe('charts and language', () => {
  it('area chart shows the latest value, a table view, and an empty state', () => {
    const { rerender } = render(
      <AreaChart
        title="Throughput"
        points={[
          { label: 'Mon', value: 2 },
          { label: 'Tue', value: null },
          { label: 'Wed', value: 5 },
        ]}
      />,
    )
    expect(screen.getByRole('img', { name: /Throughput: latest 5/ })).toBeInTheDocument()
    expect(screen.getAllByRole('row')).toHaveLength(3)
    rerender(<AreaChart title="Errors" points={[{ label: 'Mon', value: null }]} emptyText="Nothing yet" />)
    expect(screen.getByText('Nothing yet')).toBeInTheDocument()
  })

  it('translates to Hindi and falls back to English', async () => {
    setLang('hi')
    expect(t('Send')).toBe('भेजें')
    expect(t('An untranslated sentence')).toBe('An untranslated sentence')
    setLang('en')
    await waitFor(() => expect(t('Send')).toBe('Send'))
  })
})

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

let calls, posts
vi.mock('../components/PageHeader', () => ({ PageHeader: () => null }))
vi.mock('../lib/toast', () => ({ toast: { ok: vi.fn(), err: vi.fn() } }))
vi.mock('../lib/api', async (orig) => ({
  ...(await orig()),
  api: vi.fn(async (path, opts) => {
    calls.push([opts?.method || 'GET', path, opts?.json])
    if (path === '/api/social/platforms')
      return {
        platforms: [{ id: 'x', name: 'X', publish: true, max_chars: 280, best_hashtags: [1, 2], max_hashtags: 5 }],
        categories: ['educational'],
        sizes: [],
      }
    if (path === '/api/social/accounts') return [{ id: 'a1', platform: 'x', status: 'connected' }]
    if (path === '/api/social/check') return { ok: true, errors: [], warnings: [], length: 5, limit: 280 }
    if (path === '/api/social/brand') return { pillars: [], website: '' }
    if (path.startsWith('/api/social/calendar')) return posts
    if (path === '/api/social/generate')
      return {
        title: 'Slow APIs',
        variants: [{ platform: 'x', caption: 'Set a timeout.', hashtags: [], link: '', extra: {} }],
        graphic: { template: 'tips', headline: 'Set timeouts', subline: '', points: ['One'], label: 'Tip' },
        alt_text: 'A tip',
        generated_by: 'ai',
      }
    if (path === '/api/social/media' && opts)
      return { id: 'm1', slides: ['/0.png'], alt_text: 'A tip', width: 1, height: 1 }
    if (path === '/api/social/posts') return [{ id: 'p1', status: 'pending_approval' }]
    if (path.startsWith('/api/social/analytics')) return { published: 0, failed: 0, leads: 0, engagement: 0 }
    return []
  }),
}))
const { SocialCalendar } = await import('../views/social/SocialCalendar')
const { SocialCreate } = await import('../views/social/SocialCreate')
const { SocialAnalytics } = await import('../views/social/SocialAnalytics')
const { toast } = await import('../lib/toast')
const sent = (method, path) => calls.filter(([m, p]) => m === method && p === path)

beforeEach(() => {
  calls = []
  posts = []
  vi.clearAllMocks()
})

describe('planning posts', () => {
  it('moves a scheduled post to another day at the same time, never into the past', async () => {
    const now = new Date()
    const next = new Date(now.getFullYear(), now.getMonth() + 1, 10, 9, 30)
    posts = [
      {
        id: 'p1',
        title: 'Tip',
        platform: 'x',
        platform_name: 'X',
        status: 'scheduled',
        scheduled_at: next.toISOString(),
      },
    ]
    render(<SocialCalendar go={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }))
    await screen.findAllByText(/Tip/)
    const cell = (day) =>
      screen
        .getAllByRole('gridcell')
        .find((c) => !c.className.includes('outside') && c.querySelector('.cal-day').textContent === String(day))
    const dataTransfer = { getData: () => 'p1', setData: vi.fn() }
    fireEvent.drop(cell(12), { dataTransfer })
    await waitFor(() => expect(sent('POST', '/api/social/posts/p1/schedule')).toHaveLength(1))
    const at = new Date(sent('POST', '/api/social/posts/p1/schedule')[0][2].at)
    expect([at.getDate(), at.getHours(), at.getMinutes()]).toEqual([12, 9, 30])
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }))
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }))
    fireEvent.drop(cell(1), { dataTransfer })
    await waitFor(() => expect(toast.err).toHaveBeenCalled())
    expect(sent('POST', '/api/social/posts/p1/schedule')).toHaveLength(1)
  })

  it('writes, designs and plans a post for the day picked in the calendar', async () => {
    const day = new Date(Date.now() + 5 * 86400000)
    const go = vi.fn()
    render(<SocialCreate go={go} target={{ day: day.toISOString() }} />)
    fireEvent.change(await screen.findByLabelText('Topic or idea'), { target: { value: 'timeouts' } })
    await waitFor(() => expect(screen.getByRole('button', { name: /Write and design/ }).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: /Write and design/ }))
    await waitFor(() => expect(sent('POST', '/api/social/media')[0]?.[2].headline).toBe('Set timeouts'))
    const button = await screen.findByRole('button', { name: /Save and send for/ })
    await waitFor(() => expect(button.disabled).toBe(false))
    fireEvent.click(button)
    await waitFor(() => expect(go).toHaveBeenCalled())
    const body = sent('POST', '/api/social/posts')[0][2]
    expect(body.media_id).toBe('m1')
    expect([new Date(body.planned_at).getDate(), new Date(body.planned_at).getHours()]).toEqual([day.getDate(), 10])
  })

  it('shows what to do instead of a page of zeros', async () => {
    const go = vi.fn()
    render(<SocialAnalytics go={go} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Make a video' }))
    expect(go).toHaveBeenCalledWith('social-video')
    expect(screen.queryByText('By platform')).toBeNull()
  })
})

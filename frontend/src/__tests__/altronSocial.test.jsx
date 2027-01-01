import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({ api: vi.fn(), getApiBase: () => '' }))
vi.mock('../lib/toast', () => ({ toast: { ok: vi.fn(), err: vi.fn() } }))

import { api } from '../lib/api'
import { AltronSocial } from '../views/altron/AltronSocial'
import { socialOrder } from '../views/altron/logic'

afterEach(() => vi.mocked(api).mockReset())

describe('one social order', () => {
  it('turns an order into a topic and the channels it names', () => {
    expect(socialOrder('post about our new AI feature on Instagram and LinkedIn')).toEqual({
      topic: 'our new AI feature',
      platforms: ['instagram', 'linkedin'],
    })
    expect(socialOrder('post on instagram, facebook and x about our launch.')).toEqual({
      topic: 'our launch',
      platforms: ['instagram', 'facebook', 'x'],
    })
    expect(socialOrder('make content on AI tools')).toEqual({ topic: 'AI tools', platforms: [] })
    expect(socialOrder('Make an instagram post')).toEqual({ topic: '', platforms: ['instagram'] })
  })

  it('leaves questions and other requests to the normal pipeline', () => {
    expect(socialOrder('how do I post on instagram?')).toBeNull()
    expect(socialOrder('analyze my engagement on instagram')).toBeNull()
    expect(socialOrder('open vs code')).toBeNull()
    expect(socialOrder('stop all publishing on facebook')).toBeNull()
  })
})

const HUB = {
  channels: [
    {
      id: 'instagram',
      name: 'Instagram (professional)',
      state: 'not_connected',
      kind: 'post',
      accounts: [],
      can_publish: true,
      connect: [
        { key: 'ig_user_id', label: 'Instagram professional account ID' },
        { key: 'access_token', label: 'Access token', secret: true },
      ],
      docs: 'https://example.test/ig',
      note: '',
    },
    { id: 'youtube', name: 'YouTube', state: 'manual', kind: 'post', accounts: [], can_publish: false, connect: [] },
    {
      id: 'telegram',
      name: 'Telegram channel',
      state: 'connected',
      kind: 'post',
      can_publish: true,
      connect: [],
      accounts: [{ id: 'a1', handle: '@mychan' }],
      metrics: 'Not available',
    },
    {
      id: 'whatsapp',
      name: 'WhatsApp Business',
      state: 'not_connected',
      kind: 'messages',
      accounts: [],
      can_publish: false,
      connect: [],
      docs: 'https://example.test/wa',
      note: 'No Status API.',
    },
  ],
  settings: {
    mode: 'approval',
    autopilot_enabled: false,
    autopilot_time: '09:00',
    autopilot_ideas: 2,
    publishing_paused: false,
  },
  waiting: [
    {
      id: 'p1',
      platform: 'telegram',
      platform_name: 'Telegram channel',
      title: 'Release checks',
      caption: 'Three checks before every release.',
      can_publish: true,
      checks: { errors: [] },
      risk_flags: [],
    },
  ],
  upcoming: [],
  problems: 0,
  results: { published: 0, engagement: 0, reach: null, insights: [], best_times: [], top_posts: [] },
  llm_available: true,
}

describe('ALTRON social room', () => {
  it('shows every channel honestly, runs one order and approves a waiting post', async () => {
    const calls = []
    vi.mocked(api).mockImplementation((path, init) => {
      calls.push([init?.method || 'GET', path, init?.json])
      if (path === '/api/social/hub') return Promise.resolve(HUB)
      if (path === '/api/social/autopilot/run')
        return Promise.resolve({ posts: 2, awaiting_approval: 2, scheduled: 0, platforms: ['telegram'], skipped: [] })
      if (path.endsWith('/approve')) return Promise.resolve({})
      if (path.endsWith('/schedule')) return Promise.resolve({ scheduled_at: '2026-12-28T09:00:00Z' })
      return Promise.reject(new Error(`unexpected ${path}`))
    })
    const onCounts = vi.fn()
    render(<AltronSocial go={() => {}} mailStatus={{ enabled: true }} onOpenMail={() => {}} onCounts={onCounts} />)
    expect(await screen.findByText('Instagram (professional)')).toBeTruthy()
    expect(screen.getByText(/Video upload is manual/)).toBeTruthy()
    expect(screen.getByText(/Not set up on the server yet/)).toBeTruthy()
    expect(screen.getByText('Gmail')).toBeTruthy()
    expect(onCounts).toHaveBeenCalledWith({ waiting: 1, connected: 1 })

    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect(screen.getByLabelText('Instagram professional account ID')).toBeTruthy()
    expect(screen.getByText(/Access Token Debugger/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Instagram professional account ID'), { target: { value: 'my name' } })
    fireEvent.blur(screen.getByLabelText('Instagram professional account ID'))
    expect(await screen.findByText(/This should be a number/)).toBeTruthy()
    expect(calls.some((c) => c[1] === '/api/social/accounts')).toBe(false)

    fireEvent.change(screen.getByLabelText('What should ALTRON post about?'), {
      target: { value: 'post about release checks on telegram' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Make posts/ }))
    expect(await screen.findByText(/2 posts written for 1 channel/)).toBeTruthy()
    expect(calls.find((c) => c[1] === '/api/social/autopilot/run')[2]).toEqual({
      topic: 'release checks',
      platforms: ['telegram'],
    })

    fireEvent.click(screen.getByRole('button', { name: /Approve & schedule/ }))
    await waitFor(() => expect(calls.some((c) => c[1] === '/api/social/posts/p1/schedule')).toBe(true))
    expect(calls.some((c) => c[1] === '/api/social/posts/p1/approve')).toBe(true)
  })

  it('runs an order handed over from the Command tab once', async () => {
    vi.mocked(api).mockImplementation((path) =>
      Promise.resolve(
        path === '/api/social/hub'
          ? HUB
          : { posts: 1, awaiting_approval: 1, scheduled: 0, platforms: ['telegram'], skipped: ['Instagram'] },
      ),
    )
    const order = { id: '1', topic: 'AI tools', platforms: ['telegram', 'instagram'] }
    const { rerender } = render(<AltronSocial go={() => {}} order={order} onSpeak={() => {}} />)
    expect(await screen.findByText(/Not connected, skipped: Instagram/)).toBeTruthy()
    rerender(<AltronSocial go={() => {}} order={order} onSpeak={() => {}} />)
    const runs = vi.mocked(api).mock.calls.filter(([p]) => p === '/api/social/autopilot/run')
    expect(runs).toHaveLength(1)
  })
})

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({
  api: vi.fn(),
  apiBlob: vi.fn(),
  getBlob: vi.fn(),
  download: vi.fn(),
  getApiBase: () => 'http://api.test',
}))
vi.mock('../lib/toast', () => ({ toast: { ok: vi.fn(), err: vi.fn() } }))

import { api } from '../lib/api'
import { runJarvisActions } from '../lib/jarvisCommands'
import { toast } from '../lib/toast'
import { CommandCenter } from '../views/creator/CommandCenter'
import { Publishing } from '../views/creator/Publishing'
import { Setup } from '../views/creator/Setup'

afterEach(() => {
  vi.mocked(api).mockReset()
  vi.mocked(toast.ok).mockReset()
  localStorage.clear()
})

const next = () => fireEvent.click(screen.getByRole('button', { name: /^(Next|Review)/ }))
const rec = () => fireEvent.click(screen.getByRole('button', { name: 'Use recommended' }))

describe('Guided setup', () => {
  it('asks one question at a time with a recommendation, then saves every answer', async () => {
    const calls = []
    vi.mocked(api).mockImplementation(async (path, opts = {}) => {
      calls.push([path, opts])
      if (path === '/api/creator/setup' && !opts.method)
        return { setup: { setup_done: false }, profile: { configured: false } }
      if (path === '/api/social/accounts') return []
      if (path === '/api/creator/setup')
        return { profile: { configured: true }, setup: { setup_done: true }, policy: { active: false } }
      throw new Error(`unexpected ${path}`)
    })
    const onDone = vi.fn()
    render(<Setup profile={{ configured: false }} onDone={onDone} />)
    fireEvent.click(await screen.findByRole('button', { name: /Start setup/ }))

    expect(screen.getByText('Question 1 of 13')).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Next/ }).disabled).toBe(true) // a name is needed
    fireEvent.change(screen.getByRole('textbox', { name: /channel or brand name/ }), {
      target: { value: 'Tech With Aamir' },
    })
    next()
    expect(screen.getByText('Question 2 of 13')).toBeTruthy()
    expect(screen.getByText(/I recommend: YouTube, Instagram/)).toBeTruthy()
    rec()
    next() // platforms
    rec()
    next() // niche
    fireEvent.click(screen.getByRole('button', { name: 'Students and developers in India learning AI' }))
    next() // audience
    rec()
    next() // language
    rec()
    next() // content types
    expect(screen.getByText(/Editing your own footage on a timeline is not built yet/)).toBeTruthy()
    rec()
    next() // visual style
    rec()
    next() // voice
    rec()
    expect(screen.getByRole('img', { name: 'Thumbnail color preview' })).toBeTruthy()
    next() // colors
    fireEvent.click(screen.getByRole('radio', { name: /5 a week/ }))
    next() // cadence
    expect(await screen.findByText(/No accounts connected yet/)).toBeTruthy()
    next() // accounts
    rec()
    next() // budget
    fireEvent.click(screen.getByRole('radio', { name: /Automatic after I authorise a policy/ }))
    next() // publishing -> review

    expect(screen.getByText(/Here’s your content agency/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Save setup/ }))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    const body = calls.find(([p, o]) => p === '/api/creator/setup' && o.method === 'POST')[1].json
    expect(body).toMatchObject({
      brand_name: 'Tech With Aamir',
      platforms: ['youtube', 'instagram'],
      niche: 'AI tools',
      audience: 'Students and developers in India learning AI',
      language: 'hinglish',
      content_types: ['long', 'shorts', 'reels', 'tutorials'],
      visual_style: 'generated',
      voice: 'natural',
      colors: { primary: '#22D3EE', secondary: '#2563EB' },
      cadence: 5,
      budget: 'free',
      publish_mode: 'policy',
    })
    expect(await screen.findByText('Your content agency is set up.')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Set the publishing policy/ })).toBeTruthy()
    expect(localStorage.getItem('creator.setup.draft')).toBeNull()
  })
})

const POLICY = (paused, extra = {}) => ({
  policy: {
    mode: 'approve_each',
    platforms: ['instagram'],
    max_per_day: 1,
    min_quality: 85,
    active: false,
    confirmed_at: '',
    confirmed_by: '',
    ...extra,
  },
  publishing: { publishing_paused: paused, paused_at: paused ? new Date().toISOString() : null, paused_by: 'me' },
  sensitive: [
    { code: 'political', label: 'Political, religious or controversial' },
    { code: 'medical', label: 'Medical or health advice' },
  ],
})

describe('Publishing', () => {
  it('stops at once, but resuming needs a confirmation', async () => {
    let paused = false
    const calls = []
    vi.mocked(api).mockImplementation(async (path, opts = {}) => {
      calls.push([path, opts])
      if (path === '/api/creator/policy' && !opts.method) return POLICY(paused)
      if (path === '/api/social/publishing') {
        paused = opts.json.paused
        return {}
      }
      throw new Error(`unexpected ${path}`)
    })
    render(<Publishing />)
    expect(await screen.findByText('Publishing is on')).toBeTruthy()
    expect(screen.getByText(/political, religious or controversial, medical or health advice/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Stop all publishing/ }))
    expect(await screen.findByText('All publishing is stopped')).toBeTruthy()
    expect(calls.find(([p]) => p === '/api/social/publishing')[1].json).toEqual({ paused: true })

    fireEvent.click(screen.getByRole('button', { name: /Resume publishing…/ }))
    expect(paused).toBe(true) // nothing happens before the confirmation
    fireEvent.click(screen.getByRole('button', { name: /Yes, resume publishing/ }))
    expect(await screen.findByText('Publishing is on')).toBeTruthy()
    expect(paused).toBe(false)
  })

  it('a policy can only be saved with its explicit authorisation', async () => {
    const calls = []
    vi.mocked(api).mockImplementation(async (path, opts = {}) => {
      calls.push([path, opts])
      if (path === '/api/creator/policy' && !opts.method) return POLICY(false)
      if (path === '/api/creator/policy') return { ...opts.json, active: true }
      throw new Error(`unexpected ${path}`)
    })
    render(<Publishing />)
    fireEvent.click(await screen.findByRole('radio', { name: /Automatic within a policy/ }))
    const save = screen.getByRole('button', { name: /^Save$/ })
    expect(save.disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: /I authorise automatic approval/ }))
    expect(save.disabled).toBe(false)
    fireEvent.click(save)
    await waitFor(() => expect(calls.some(([p, o]) => p === '/api/creator/policy' && o.method === 'PUT')).toBe(true))
    const body = calls.find(([p, o]) => p === '/api/creator/policy' && o.method === 'PUT')[1].json
    expect(body).toMatchObject({ mode: 'policy', platforms: ['instagram'], max_per_day: 1, confirm: true })
  })
})

describe('Command center', () => {
  it('lists every section with its true state and links to it', async () => {
    const sections = [
      { id: 'overview', label: 'Overview', state: 'ready', detail: 'Real counts.', tab: 'overview' },
      { id: 'editor', label: 'Video Editor', state: 'partial', detail: 'Not a timeline editor yet.', tab: 'pipeline' },
      { id: 'accounts', label: 'Social Media Accounts', state: 'setup', detail: 'None.', view: 'social-accounts' },
      { id: 'scheduler', label: 'Publishing Scheduler', state: 'stopped', detail: 'Stopped.', tab: 'publishing' },
    ]
    vi.mocked(api).mockResolvedValue({ sections, setup_done: false, paused: true })
    const onTab = vi.fn()
    const go = vi.fn()
    render(<CommandCenter refreshKey={0} onTab={onTab} go={go} />)
    expect(await screen.findByText('Command center · 4 sections')).toBeTruthy()
    expect(screen.getByText('Needs setup')).toBeTruthy()
    expect(screen.getByText('Stopped')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Social Media Accounts/ }))
    expect(go).toHaveBeenCalledWith('social-accounts')
    fireEvent.click(screen.getByRole('button', { name: /Start guided setup/ }))
    expect(onTab).toHaveBeenCalledWith('setup')
  })
})

describe('JARVIS', () => {
  it('"stop all publishing" stops it on the server', async () => {
    vi.mocked(api).mockResolvedValue({})
    runJarvisActions([{ type: 'publishing_stop' }], { go: vi.fn(), toast })
    await waitFor(() => expect(toast.ok).toHaveBeenCalledWith('All publishing stopped.'))
    expect(api).toHaveBeenCalledWith('/api/social/publishing', { method: 'POST', json: { paused: true } })
  })
})

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const PLATFORMS = ['youtube', 'instagram', 'x'].map((id) => ({
  id,
  name: { youtube: 'YouTube', instagram: 'Instagram', x: 'X' }[id],
  video: true,
  video_seconds: id === 'x' ? 140 : 900,
  max_chars: 280,
  times: ['09:00'],
  connect: [],
}))
const OPTIONS = {
  formats: [
    { id: 'vertical', width: 1080, height: 1920, label: 'Vertical 9:16', use: 'Reels' },
    { id: 'wide', width: 1920, height: 1080, label: 'Wide 16:9', use: 'YouTube' },
  ],
  languages: [{ id: 'en', label: 'English' }],
  voices: [{ id: 'female', label: 'Female voice' }],
  max_scenes: 14,
  max_upload_mb: 300,
  ffmpeg: true,
  llm: true,
}
const VIDEO = {
  id: 'v1',
  kind: 'video',
  title: 'Timeouts',
  topic: 'timeouts',
  state: 'ready',
  percent: 100,
  origin: 'ai',
  video: '/api/social/public-media/t/video.mp4?v=1',
  slides: ['/api/social/public-media/t/0.png?v=1'],
  seconds: 30,
  width: 1080,
  height: 1920,
  bytes: 2_000_000,
  scenes: [{ headline: 'Set a timeout', say: 'Every call needs one.', media_id: '' }],
  format: 'vertical',
  language: 'en',
  voice: 'female',
  captions: true,
}
const PLAN = {
  enabled: false,
  time: '08:00',
  platforms: [],
  format: 'vertical',
  language: 'en',
  voice: 'female',
  seconds: 35,
  topics: ['First topic'],
}
const waiting = (id, extra) => ({
  id,
  platform: 'x',
  platform_name: 'X',
  title: `Post ${id}`,
  caption: 'Hello',
  status: 'pending_approval',
  risk_flags: [],
  account_id: 'a1',
  can_publish: true,
  ...extra,
})

let calls, videos, flags, overview
vi.mock('../lib/api', async (orig) => ({
  ...(await orig()),
  api: vi.fn(async (path, opts) => {
    calls.push([opts?.method || 'GET', path, opts?.json])
    if (path === '/api/social/platforms') return { platforms: PLATFORMS, categories: ['educational'] }
    if (path === '/api/social/accounts')
      return PLATFORMS.map((p) => ({ id: `a-${p.id}`, platform: p.id, status: 'connected' }))
    if (path === '/api/social/videos' && !opts) return { items: videos, options: OPTIONS }
    if (path === '/api/social/videos/script') return { title: 'Slow APIs', scenes: VIDEO.scenes }
    if (path === '/api/social/videos') return { ...VIDEO, id: 'v2', state: 'rendering' }
    if (path === '/api/social/overview') return overview
    if (path === '/api/social/settings')
      return { mode: 'approval', video_plan: { ...PLAN, ...opts?.json?.video_plan }, utc_offset_minutes: 330 }
    if (path === '/api/social/posts')
      return opts.json.variants.map((v) => ({
        id: `p-${v.platform}`,
        platform: v.platform,
        status: 'pending_approval',
        risk_flags: flags,
      }))
    if (path.endsWith('/approve')) return { status: 'approved' }
    if (path.endsWith('/publish')) return { status: 'publishing' }
    if (path.endsWith('/schedule')) return { status: 'scheduled', scheduled_at: '2030-01-01T09:00:00Z' }
    return []
  }),
}))

const { SocialVideo } = await import('../views/social/SocialVideo')
const { SocialOverview } = await import('../views/social/SocialOverview')
const { DailyVideoForm } = await import('../views/social/DailyVideo')
const { fieldProblem } = await import('../views/social/tokenSetup')
const sent = (method, path) => calls.filter(([m, p]) => m === method && p === path)

beforeEach(() => {
  calls = []
  videos = [VIDEO]
  flags = []
  overview = {
    by_status: { pending_approval: 2, failed: 0 },
    accounts: [],
    mode: 'approval',
    autopilot_enabled: false,
    video_plan: PLAN,
    waiting: [waiting('safe'), waiting('risky', { risk_flags: [{ code: 'pricing' }] })],
    upcoming: [],
    activity: [],
    llm_available: true,
  }
})

describe('video studio', () => {
  it('makes a video from a topic in one press', async () => {
    render(<SocialVideo go={() => {}} />)
    fireEvent.change(await screen.findByLabelText('What is the video about?'), { target: { value: 'Slow APIs' } })
    await waitFor(() => expect(screen.getByRole('button', { name: /Make my video/ }).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: /Make my video/ }))
    await waitFor(() => expect(sent('POST', '/api/social/videos')).toHaveLength(1))
    expect(sent('POST', '/api/social/videos')[0][2]).toMatchObject({
      title: 'Slow APIs',
      format: 'vertical',
      voice: 'female',
      scenes: VIDEO.scenes,
    })
  })

  it('lets the script be changed before the video is made', async () => {
    render(<SocialVideo go={() => {}} />)
    fireEvent.change(await screen.findByLabelText('What is the video about?'), { target: { value: 'Slow APIs' } })
    await waitFor(() => expect(screen.getByRole('button', { name: /script first/ }).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: /script first/ }))
    fireEvent.change(await screen.findByLabelText('Scene 1: words on screen'), { target: { value: 'New hook' } })
    fireEvent.click(screen.getByRole('button', { name: /Add scene/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Move scene 2 up' }))
    fireEvent.click(screen.getByRole('button', { name: /Make the video/ }))
    await waitFor(() => expect(sent('POST', '/api/social/videos')).toHaveLength(1))
    expect(sent('POST', '/api/social/videos')[0][2].scenes.map((s) => s.headline)).toEqual(['', 'New hook'])
  })

  it('posts to every connected platform, and never past a risk flag', async () => {
    const { unmount } = render(<SocialVideo go={() => {}} target={{ video: 'v1' }} />)
    fireEvent.click(await screen.findByRole('button', { name: /Post now/ }))
    await waitFor(() => expect(calls.filter(([, p]) => p.endsWith('/publish'))).toHaveLength(3))
    const body = sent('POST', '/api/social/posts')[0][2]
    expect(body.media_id).toBe('v1')
    expect(body.variants.find((v) => v.platform === 'youtube').extra.video_title).toBe('Timeouts')
    unmount()

    calls = []
    flags = [{ code: 'pricing' }]
    render(<SocialVideo go={() => {}} target={{ video: 'v1' }} />)
    fireEvent.click(await screen.findByRole('button', { name: /Post now/ }))
    expect((await screen.findAllByText(/sensitive wording/)).length).toBe(3)
    expect(calls.some(([, p]) => /\/(approve|publish)$/.test(p))).toBe(false)
  })

  it('stops a video that is too long for a platform until that platform is left out', async () => {
    videos = [{ ...VIDEO, seconds: 200 }]
    render(<SocialVideo go={() => {}} target={{ video: 'v1' }} />)
    expect(await screen.findByText(/takes videos up to 2:20/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Post now/ }).disabled).toBe(true)
    fireEvent.click(within(screen.getByRole('group', { name: 'Platforms' })).getByRole('button', { name: /X$/ }))
    expect(screen.getByRole('button', { name: /Post now/ }).disabled).toBe(false)
  })

  it('sends a clip edit with the chosen trim', async () => {
    videos = [{ ...VIDEO, origin: 'upload', scenes: [], source_seconds: 60, edit: { start: 0, end: 60 } }]
    render(<SocialVideo go={() => {}} target={{ video: 'v1' }} />)
    fireEvent.click(await screen.findByRole('tab', { name: 'Edit' }))
    fireEvent.change(screen.getByLabelText(/^Start:/), { target: { value: '5' } })
    fireEvent.change(screen.getByLabelText(/^End:/), { target: { value: '20' } })
    fireEvent.click(screen.getByLabelText(/Remove the sound/))
    fireEvent.click(screen.getByRole('button', { name: /Apply edit/ }))
    await waitFor(() => expect(sent('POST', '/api/social/videos/v1/edit')).toHaveLength(1))
    expect(sent('POST', '/api/social/videos/v1/edit')[0][2]).toMatchObject({ start: 5, end: 20, mute: true })
  })
})

describe('studio home', () => {
  it('approves and schedules a safe post, but asks for a review of a flagged one', async () => {
    render(<SocialOverview go={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Approve Post safe' }))
    await waitFor(() => expect(sent('POST', '/api/social/posts/safe/schedule')).toHaveLength(1))
    expect(screen.queryByRole('button', { name: 'Approve Post risky' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Review' })).toBeTruthy()
  })

  it('hides numbers that are zero and turns the daily video on with one switch', async () => {
    render(<SocialOverview go={() => {}} />)
    const daily = await screen.findByRole('switch', { name: 'Daily video' })
    expect(screen.queryByText('Failed')).toBeNull()
    fireEvent.click(daily)
    await waitFor(() => expect(sent('PUT', '/api/social/settings')[0][2]).toEqual({ video_plan: { enabled: true } }))
  })
})

describe('automation and connecting', () => {
  it('saves only the video plan', async () => {
    const onSaved = vi.fn()
    render(<DailyVideoForm settings={{ mode: 'approval', video_plan: PLAN }} onSaved={onSaved} />)
    fireEvent.click(screen.getByRole('switch'))
    fireEvent.change(screen.getByLabelText(/Topic queue/), { target: { value: 'One\n\nTwo' } })
    fireEvent.click(screen.getByRole('button', { name: /Save daily video/ }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    const body = sent('PUT', '/api/social/settings')[0][2]
    expect(Object.keys(body)).toEqual(['video_plan'])
    expect(body.video_plan).toMatchObject({ enabled: true, topics: ['One', 'Two'] })
  })

  it('spots wrong Google values before they are sent', () => {
    expect(fieldProblem('client_id', 'me@gmail.com')).toMatch(/Google client ID/)
    expect(fieldProblem('client_id', '123-abc.apps.googleusercontent.com')).toBe('')
    expect(fieldProblem('client_secret', 'password1')).toMatch(/not a client secret/)
    expect(fieldProblem('client_secret', `GOCSPX-${'a'.repeat(28)}`)).toBe('')
  })
})

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({
  api: vi.fn(),
  getBlob: vi.fn(async () => new Blob(['mp3'])),
  download: vi.fn(),
  getApiBase: () => 'http://api.test',
}))
vi.mock('../lib/toast', () => ({ toast: { ok: vi.fn(), err: vi.fn() } }))

import { api } from '../lib/api'
import { toast } from '../lib/toast'
import { CreatorStudio } from '../views/creator/CreatorStudio'

afterEach(() => vi.mocked(api).mockReset())

const STATUS = (llm) => ({
  sources: [
    { id: 'youtube_suggest', label: 'YouTube search suggestions', connected: true, measures: 'search interest' },
    { id: 'wikipedia', label: 'Wikipedia page views', connected: true, measures: 'demand' },
    {
      id: 'youtube_api',
      label: 'YouTube Data API',
      connected: false,
      measures: 'competition',
      setup: 'Set YOUTUBE_API_KEY in backend/.env',
    },
    { id: 'web', label: 'Web search', connected: true, measures: 'sources' },
  ],
  llm: { available: llm, model: llm ? 'gemini-2.5-flash' : 'none' },
  voice: true,
  video_render: false,
  publishing: 'drafts only — you review and publish from Social; YouTube upload is manual',
})
const PROFILE = {
  configured: true,
  niche: 'python programming',
  audience: '',
  pillars: [],
  channel_url: '',
  language: 'en',
  region: 'IN',
  tone: '',
  address_as: 'Sir',
  voice: 'professional',
  daily: true,
}
const crit = (score, basis, note) => ({ score, basis, note })
const REPORT = {
  id: 'r1',
  niche: 'python programming',
  origin: 'manual',
  created_at: new Date().toISOString(),
  notes: [],
  text: 'Sir, I found one content opportunity for python programming.\n1. ...',
  opportunities: [
    {
      topic: 'python on mobile',
      score: 67,
      confidence: 0.48,
      confidence_label: 'medium',
      format: 'Long video (8-12 min) + 1 Short + 1 Reel',
      sources: [{ title: 'YouTube search: python on mobile', url: 'https://www.youtube.com/results?search_query=x' }],
      signals: { views_per_day: 3500, growth: -0.1, suggestions: 2, wiki_article: 'Python (programming language)' },
      criteria: {
        audience_demand: crit(75, 'measured', 'Wikipedia: ~3.5k views/day'),
        search_interest: crit(64, 'measured', '#2 of 14 YouTube suggestions'),
        competition: crit(null, 'unknown', 'Add YOUTUBE_API_KEY to count recent videos on this topic.'),
        growth_potential: crit(40, 'measured', 'Wikipedia interest falling: -10%'),
        audience_relevance: crit(null, 'unknown', 'Describe your audience'),
        channel_relevance: crit(80, 'estimate', '2 keyword(s) shared'),
        originality: crit(65, 'estimate', 'Not in your past packages'),
        production_difficulty: crit(80, 'estimate', 'Rule on the wording: explainer'),
      },
    },
  ],
}
const PACKAGE = {
  id: 'p1',
  topic: 'python on mobile',
  status: 'draft',
  title: 'Learn Python on your phone',
  has_voice: false,
  has_thumbnail: false,
  est_seconds: 340,
  model: 'gemini-2.5-flash',
  sources: [{ title: 'Python docs', url: 'https://docs.python.org' }],
  checks: {
    ok: true,
    errors: [],
    warnings: ['Check facts, numbers and claims against the sources before you publish.'],
  },
  thumbnail: null,
  subtitles: '',
  voice_seconds: null,
  content: {
    title: 'Learn Python on your phone',
    titles: ['Learn Python on your phone', 'Python without a laptop'],
    hook: 'You can learn Python on your phone.',
    sections: [{ heading: 'Pick an app', text: 'Install an app.' }],
    cta: 'Subscribe.',
    description: 'Set up Python on a phone.',
    tags: ['python', 'mobile'],
    hashtags: ['python'],
    chapters: [
      { time: '0:00', seconds: 0, title: 'Intro' },
      { time: '0:12', seconds: 12, title: 'Pick an app' },
    ],
    est_seconds: 340,
    word_count: 850,
    thumbnail: { headline: 'Python on mobile', subline: 'No laptop', label: 'Beginner' },
    short: { title: 'Python on mobile', script: 'Fast setup…' },
    reel: { script: 'Three steps…', caption: 'Python on your phone', hashtags: ['python'] },
    pinned_comment: '',
    publishing_notes: '',
  },
}

function routes({ profile = PROFILE, report = REPORT, llm = true, packages = [] } = {}) {
  vi.mocked(api).mockImplementation(async (path, opts = {}) => {
    if (path === '/api/creator/status') return STATUS(llm)
    if (path === '/api/creator/profile' && !opts.method) return profile
    if (path === '/api/creator/profile') return { ...PROFILE, ...opts.json, configured: true }
    if (path === '/api/creator/reports/latest') return { report }
    if (path === '/api/creator/scan') return REPORT
    if (path === '/api/creator/packages' && !opts.method) return { packages }
    if (path === '/api/creator/packages') return PACKAGE
    if (path === '/api/creator/packages/p1') return PACKAGE
    if (path === '/api/creator/packages/p1/approve')
      return { ...PACKAGE, status: 'approved', drafts: [{ id: 'a' }, { id: 'b' }] }
    throw new Error(`unexpected ${path}`)
  })
}

describe('Creator Studio', () => {
  it('starts with channel settings and scans after saving the niche', async () => {
    routes({ profile: { ...PROFILE, configured: false, niche: '' }, report: null })
    render(<CreatorStudio />)
    expect(await screen.findByText(/Tell me what your channel is about/)).toBeTruthy()
    fireEvent.change(screen.getByPlaceholderText('python programming'), { target: { value: 'python programming' } })
    fireEvent.click(screen.getByRole('button', { name: /Save and find opportunities/ }))
    await waitFor(() =>
      expect(vi.mocked(api)).toHaveBeenCalledWith('/api/creator/scan', {
        method: 'POST',
        json: { niche: 'python programming' },
      }),
    )
    expect(await screen.findByText('python on mobile')).toBeTruthy()
  })

  it('shows scores with what was measured, estimated or missing', async () => {
    routes({ llm: false })
    render(<CreatorStudio />)
    expect(await screen.findByText(/Sir, I found one content opportunity/)).toBeTruthy()
    expect(screen.getByText('67')).toBeTruthy()
    expect(screen.getByText('medium confidence')).toBeTruthy()
    expect(screen.getAllByText('Measured')).toHaveLength(3)
    expect(screen.getAllByText('Estimate')).toHaveLength(3)
    expect(screen.getAllByText('No data')).toHaveLength(2)
    expect(screen.getByText('-10%')).toBeTruthy()
    // honest capability strip: the API key and video rendering are not connected
    expect(screen.getByText(/Set YOUTUBE_API_KEY/)).toBeTruthy()
    expect(screen.getByText(/not built in/)).toBeTruthy()
    const create = screen.getByRole('button', { name: /Create content package/ })
    expect(create.disabled).toBe(true)
    expect(create.title).toMatch(/language model/)
  })

  it('creates a package, shows its checks and chapters, and approves it into drafts', async () => {
    routes({
      packages: [{ id: 'p1', topic: 'python on mobile', title: PACKAGE.title, status: 'draft', est_seconds: 340 }],
    })
    render(<CreatorStudio />)
    fireEvent.click(await screen.findByRole('button', { name: /Create content package/ }))
    expect(await screen.findByRole('heading', { name: 'Learn Python on your phone' })).toBeTruthy()
    expect(screen.getByText(/Check facts, numbers and claims/)).toBeTruthy()
    expect(screen.getAllByText('0:12').length).toBeGreaterThan(0)
    expect(screen.getByText(/Nothing is uploaded or published/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Approve → drafts/ }))
    await waitFor(() => expect(toast.ok).toHaveBeenCalledWith('2 drafts created in Social'))
    expect(await screen.findByText(/Nothing has been published/)).toBeTruthy()
  })
})

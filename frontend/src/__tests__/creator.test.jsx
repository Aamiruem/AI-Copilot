import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
import { agentStates } from '../views/creator/shared'

afterEach(() => {
  vi.mocked(api).mockReset()
  vi.mocked(toast.ok).mockReset()
  sessionStorage.clear()
})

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
  video_detail: 'FFmpeg not found: install imageio-ffmpeg',
  publishing: 'drafts only — you approve, then review and publish from Social; YouTube upload is manual',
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
  instagram_niche: '',
  brand_style: '',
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
const CONTENT = {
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
}
const log = (stage, agent, detail) => ({ stage, agent, detail, level: 'info', at: new Date().toISOString() })
const PACKAGE = {
  id: 'p1',
  topic: 'python on mobile',
  status: 'draft',
  stage: 'waiting_for_approval',
  title: CONTENT.title,
  language: 'en',
  full: false,
  version: 2,
  score: 67,
  has_voice: false,
  has_thumbnail: false,
  videos: [],
  video_meta: {},
  est_seconds: 340,
  model: 'gemini-2.5-flash',
  sources: [{ title: 'Python docs', url: 'https://docs.python.org' }],
  thumbnail: null,
  subtitles: '',
  voice_seconds: null,
  posts: [],
  post_ids: [],
  resume_from: null,
  running: false,
  error: '',
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  quality_status: 'warn',
  quality_score: 95,
  quality: {
    status: 'warn',
    score: 95,
    critical: 0,
    warnings: 1,
    ai_reviewed: true,
    items: [
      { area: 'Sources', level: 'warning', text: 'Only one source: verify the facts.', how: 'rule' },
      { area: 'Copyright', level: 'ok', text: 'Original wording.', how: 'rule' },
    ],
  },
  stage_log: [
    log('researching', 'Research agent', 'Found 1 source.'),
    log('generating', 'Script agent', 'Wrote 850 words.'),
    log('validating', 'QA agent', 'Quality 95/100.'),
    log('waiting_for_approval', 'Orchestrator', 'Ready for your approval.'),
  ],
  content: CONTENT,
}
const LIST_ROW = (p) => ({ ...p, content: undefined })
const OVERVIEW = {
  stages: { waiting_for_approval: 1, generating: 1, failed: 1 },
  in_progress: 1,
  waiting: 1,
  needs_revision: 0,
  approved: 0,
  published: 0,
  packages: 3,
  approvals: 0,
  drafts: {},
  avg_quality: 95,
  per_day: Array.from({ length: 14 }, (_, i) => ({
    day: `2026-11-${String(23 + i).padStart(2, '0')}`,
    packages: i === 13 ? 3 : 0,
  })),
  report: {
    id: 'r1',
    niche: 'python programming',
    at: new Date().toISOString(),
    text: REPORT.text,
    top: [{ topic: 'python on mobile', score: 67, confidence: 'medium', format: 'Long video' }],
  },
}

function routes({ profile = PROFILE, report = REPORT, llm = true, packages = [], pkg = PACKAGE, calls = [] } = {}) {
  vi.mocked(api).mockImplementation(async (path, opts = {}) => {
    calls.push([path, opts])
    if (path === '/api/creator/status') return STATUS(llm)
    if (path === '/api/creator/profile' && !opts.method) return profile
    if (path === '/api/creator/profile') return { ...PROFILE, ...opts.json, configured: true }
    if (path === '/api/creator/reports/latest') return { report }
    if (path === '/api/creator/overview') return OVERVIEW
    if (path === '/api/creator/scan') return REPORT
    if (path === '/api/creator/packages' && !opts.method) return { packages }
    if (path === '/api/creator/packages') return { ...pkg, stage: 'understanding', running: true }
    if (path === '/api/creator/packages/p1') return pkg
    if (path === '/api/creator/packages/p1/approvals')
      return {
        approvals: [
          {
            id: 'a1',
            version: 1,
            decision: 'superseded',
            reason: 'Content edited after approval by qa@example.com.',
            actor: 'qa@example.com',
            platforms: ['youtube'],
            post_ids: [],
            at: new Date().toISOString(),
            matches_current: false,
          },
        ],
      }
    if (path === '/api/creator/packages/p1/approve')
      return { ...pkg, stage: 'approved', status: 'approved', drafts: [{ id: 'a', platform: 'youtube' }] }
    throw new Error(`unexpected ${path}`)
  })
  return calls
}

describe('Creator Studio', () => {
  it('starts with the identity settings, fills the AI & technology preset and scans the channel', async () => {
    const calls = routes({ profile: { ...PROFILE, configured: false, niche: '' }, report: null })
    render(<CreatorStudio />)
    // a new creator lands on the guided setup; the full identity form is one tab away
    expect(await screen.findByRole('button', { name: /Start setup/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: /Settings/ }))
    expect(await screen.findByText(/Tell me what your channel is about/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Use the AI & technology identity/ }))
    fireEvent.click(screen.getByRole('button', { name: /Save and find opportunities/ }))
    await waitFor(() => expect(calls.some(([p]) => p === '/api/creator/scan')).toBe(true))
    const put = calls.find(([p, o]) => p === '/api/creator/profile' && o.method === 'PUT')[1].json
    expect(put).toMatchObject({ niche: 'AI tools', language: 'hinglish', voice: 'deep' })
    expect(put.pillars.slice(0, 2)).toEqual(['AI agents', 'Python machine learning'])
    expect(put.instagram_niche).toMatch(/Reels/)
    expect(put.brand_style).toMatch(/cyan/)
    // an empty niche scans the saved channel (niche + first two pillars) on the server
    expect(calls.find(([p]) => p === '/api/creator/scan')[1].json).toEqual({ niche: '' })
    expect(await screen.findByText('python on mobile')).toBeTruthy()
  })

  it('overview shows only real counts, with a readable chart and honest systems', async () => {
    routes()
    render(<CreatorStudio />)
    expect(await screen.findByText(/Sir, I found one content opportunity/)).toBeTruthy()
    expect(screen.getByRole('img', { name: '3 packages started in the last 14 days' })).toBeTruthy()
    const kpi = screen.getByText('Average QA score').closest('.cs-kpi')
    expect(within(kpi).getByText('95')).toBeTruthy()
    expect(screen.getByText(/1 stopped \(1 failed\)/)).toBeTruthy()
    expect(screen.getByText(/Set YOUTUBE_API_KEY/)).toBeTruthy()
    expect(screen.getByText(/FFmpeg not found/)).toBeTruthy()
  })

  it('shows scores with what was measured, estimated or missing, and needs a model to prepare', async () => {
    sessionStorage.setItem('creator.tab', 'opps')
    routes({ llm: false })
    render(<CreatorStudio />)
    expect(await screen.findByText(/Sir, I found one content opportunity/)).toBeTruthy()
    expect(screen.getByText('67')).toBeTruthy()
    expect(screen.getByText('medium confidence')).toBeTruthy()
    expect(screen.getAllByText('Measured')).toHaveLength(3)
    expect(screen.getAllByText('Estimate')).toHaveLength(3)
    expect(screen.getAllByText('No data')).toHaveLength(2)
    expect(screen.getByText('-10%')).toBeTruthy()
    const prepare = screen.getByRole('button', { name: /Prepare this/ })
    expect(prepare.disabled).toBe(true)
    expect(prepare.title).toMatch(/language model/)
  })

  it('starts a Hindi full-production package and shows the agents working on it', async () => {
    sessionStorage.setItem('creator.tab', 'opps')
    const running = {
      ...PACKAGE,
      stage: 'generating',
      running: true,
      full: true,
      version: 1,
      quality: {},
      content: {},
      stage_log: PACKAGE.stage_log.slice(0, 1),
    }
    const calls = routes({ pkg: running, packages: [LIST_ROW(running)] })
    render(<CreatorStudio />)
    await screen.findByText('python on mobile')
    fireEvent.change(screen.getByRole('combobox', { name: 'Language' }), { target: { value: 'hi' } })
    fireEvent.click(screen.getByRole('button', { name: /Prepare this/ }))
    await waitFor(() => expect(calls.some(([p, o]) => p === '/api/creator/packages' && o.method === 'POST')).toBe(true))
    const body = calls.find(([p, o]) => p === '/api/creator/packages' && o.method === 'POST')[1].json
    expect(body).toMatchObject({ topic: 'python on mobile', report_id: 'r1', language: 'hi', full: true })
    const agents = await screen.findByRole('region', { name: 'Agents' })
    const card = (name) => within(agents).getAllByText(name)[0].closest('li.cs-agent')
    expect(card('Research agent').className).toContain('done')
    expect(card('Planning agent').className).toContain('done')
    expect(card('Script agent').className).toContain('active')
    expect(card('Media agent').className).toContain('pending')
    expect(within(card('Research agent')).getByText('Found 1 source.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy() // the pipeline control
    expect(screen.getByRole('button', { name: 'Pause python on mobile' })).toBeTruthy() // the live task monitor
    expect(screen.getByRole('region', { name: 'Live tasks' })).toBeTruthy()
    expect(screen.getByText(/still writing/)).toBeTruthy()
    expect(toast.ok).toHaveBeenCalledWith(expect.stringMatching(/nothing is published/))
  })

  it('approves one version for the chosen platform only, from the Approval Center', async () => {
    sessionStorage.setItem('creator.tab', 'approvals')
    const calls = routes({ packages: [LIST_ROW(PACKAGE)] })
    render(<CreatorStudio />)
    expect(await screen.findByRole('heading', { name: 'Learn Python on your phone' })).toBeTruthy()
    expect(screen.getByText('Only one source: verify the facts.')).toBeTruthy()
    expect(await screen.findByText(/v1 superseded/)).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: /Instagram/ }))
    fireEvent.click(screen.getByRole('button', { name: /Approve version 2/ }))
    await waitFor(() => expect(toast.ok).toHaveBeenCalledWith(expect.stringMatching(/Version 2 approved: 1 draft/)))
    const approve = calls.find(([p]) => p === '/api/creator/packages/p1/approve')[1]
    expect(approve.json).toEqual({ platforms: ['youtube'] })
    expect(await screen.findByText(/Nothing is published until you publish it there/)).toBeTruthy()
  })

  it('starts a package handed over by JARVIS', async () => {
    sessionStorage.setItem('creator.start', JSON.stringify({ topic: 'AI agents', language: 'hinglish', full: true }))
    sessionStorage.setItem('creator.tab', 'pipeline')
    const calls = routes({ packages: [] })
    render(<CreatorStudio />)
    await waitFor(() => expect(calls.some(([p, o]) => p === '/api/creator/packages' && o.method === 'POST')).toBe(true))
    const posts = calls.filter(([p, o]) => p === '/api/creator/packages' && o.method === 'POST')
    expect(posts).toHaveLength(1)
    expect(posts[0][1].json).toMatchObject({ topic: 'AI agents', language: 'hinglish', full: true })
    expect(sessionStorage.getItem('creator.start')).toBeNull()
  })
})

describe('agentStates', () => {
  it('maps the state machine onto the agents', () => {
    expect(agentStates({ stage: 'paused', resume_from: 'editing', full: false })).toEqual([
      'done',
      'done',
      'done',
      'paused',
      'skipped',
      'pending',
      'pending',
    ])
    expect(agentStates({ stage: 'failed', resume_from: 'producing', full: true })[4]).toBe('failed')
    expect(agentStates({ stage: 'needs_revision', full: true })).toEqual([
      'done',
      'done',
      'done',
      'done',
      'done',
      'done',
      'active',
    ])
    expect(agentStates({ stage: 'published', full: true })[6]).toBe('done')
    expect(agentStates({ stage: 'rejected', full: true })[6]).toBe('failed')
  })
})

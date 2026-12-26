import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls = []
vi.mock('../lib/api', () => ({
  api: vi.fn(async (path, init) => {
    calls.push({ path, init })
    if (path.startsWith('/api/visionx/stats'))
      return {
        days: 7,
        results: 3,
        objects: 12,
        avg_confidence: 0.82,
        avg_detect_ms: 41,
        avg_fps: 9.5,
        categories: { bottle: 7, person: 5 },
        sources: { image: 2, camera: 1 },
        per_day: [{ date: '2026-12-26', results: 3, objects: 12, checks: 2 }],
        checks: { total: 2, verified: 1, not_verified: 0, needs_review: 1, pending: 1 },
      }
    if (path.startsWith('/api/visionx/records')) return { total: 0, items: [] }
    if (path.startsWith('/api/visionx/checks?'))
      return [
        {
          id: 'c1',
          name: 'Shelf 3',
          status: 'NEEDS_REVIEW',
          confidence: 0.6,
          reasons: [{ level: 'review', text: 'Bottle found once at 70%.' }],
          evidence: {},
          review: '',
          created_at: '2026-12-26T10:00:00Z',
        },
      ]
    if (path.endsWith('/review')) return { id: 'c1', review: 'approved' }
    return {}
  }),
  download: vi.fn(),
}))
vi.mock('../lib/vision/models', () => ({
  loadObjects: vi.fn(async () => ({
    task: { detectForVideo: () => ({ detections: [] }), close() {} },
    delegate: 'CPU',
  })),
}))

import { ask, qualityOf, similarity, summarise, toDets } from '../lib/visionx'
import { VisionX } from '../views/visionx/VisionX'

beforeEach(() => {
  calls.length = 0
  sessionStorage.clear()
})

describe('VisionX helpers', () => {
  it('turns detector output into 0..1 boxes, mirrored when asked', () => {
    const res = {
      detections: [
        {
          boundingBox: { originX: 100, originY: 50, width: 200, height: 100 },
          categories: [{ categoryName: 'cup', score: 0.9 }],
        },
      ],
    }
    expect(toDets(res, 1000, 500)[0]).toEqual({ label: 'cup', score: 0.9, box: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } })
    expect(toDets(res, 1000, 500, true)[0].box.x).toBeCloseTo(0.7)
  })

  it('measures sharpness and brightness from pixels', () => {
    const flat = new Float32Array(32 * 32).fill(0.5)
    expect(qualityOf(flat, 32, 32)).toEqual({ brightness: 0.5, sharpness: 0 })
    const checker = Float32Array.from({ length: 32 * 32 }, (_, i) => ((i % 32) + Math.floor(i / 32)) % 2)
    expect(qualityOf(checker, 32, 32).sharpness).toBe(1)
  })

  it('scores identical pictures as fully similar and opposite ones low', () => {
    const a = { hist: Float32Array.from({ length: 64 }, (_, i) => (i === 0 ? 1 : 0)), bits: Array(64).fill(1) }
    const b = { hist: Float32Array.from({ length: 64 }, (_, i) => (i === 63 ? 1 : 0)), bits: Array(64).fill(0) }
    expect(similarity(a, a)).toBe(1)
    expect(similarity(a, b)).toBe(0)
  })

  it('answers questions from the detections only, and refuses to judge damage', () => {
    const objs = [
      { label: 'bottle', score: 0.91, box: { x: 0.1, y: 0.1, w: 0.2, h: 0.4 } },
      { label: 'bottle', score: 0.7, box: { x: 0.5, y: 0.1, w: 0.2, h: 0.4 } },
      { label: 'cup', score: 0.8, box: { x: 0.7, y: 0.5, w: 0.1, h: 0.2 } },
    ]
    expect(summarise(objs).counts).toEqual({ bottle: 2, cup: 1 })
    expect(ask('How many bottles?', objs)).toBe('2 bottles detected.')
    expect(ask('Which has the highest confidence?', objs)).toMatch(/bottle.*91%/)
    expect(ask('Is there a dog?', objs)).toBe('No dog detected.')
    expect(ask('What is missing?', objs, [{ label: 'person', min: 1 }])).toBe('Missing: person.')
    expect(ask('Is it damaged?', objs)).toMatch(/cannot see damage/)
    expect(ask('anything?', [])).toMatch(/Nothing is detected yet/)
  })
})

describe('VisionX page', () => {
  it('shows measured totals, verification outcomes and categories on the overview', async () => {
    render(<VisionX />)
    expect(await screen.findByText('12')).toBeInTheDocument()
    expect(screen.getByText('82%')).toBeInTheDocument()
    expect(screen.getByText('1 waiting for you')).toBeInTheDocument()
    expect(screen.getByText('bottle')).toBeInTheDocument()
    expect(calls.some((c) => c.path === '/api/visionx/stats?days=7')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '30 days' }))
    await waitFor(() => expect(calls.some((c) => c.path === '/api/visionx/stats?days=30')).toBe(true))
  })

  it('loads the detector for Verify and lets a person approve a waiting check', async () => {
    render(<VisionX />)
    fireEvent.click(screen.getByRole('tab', { name: /Verify/ }))
    expect(await screen.findByText(/EfficientDet Lite0 ready · CPU/)).toBeInTheDocument()
    expect(await screen.findByText('Shelf 3')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Approve/ }))
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/api/visionx/checks/c1/review' && c.init.json.decision === 'approved')).toBe(
        true,
      ),
    )
  })
})

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({ api: vi.fn(), getApiBase: () => 'http://api.test', logout: vi.fn() }))
vi.mock('../lib/live', () => ({ live: { on: () => () => {}, emit: () => {} } }))

import { api } from '../lib/api'
import { CourseCatalog, courseProgress } from '../views/cyber/CyberCourses'
import { SubnetCalculator } from '../views/cyber/CyberLibrary'
import { macVendor } from '../views/cyber/shared'
import { split, subnet } from '../views/cyber/subnet'

afterEach(() => vi.mocked(api).mockReset())

describe('subnet calculator', () => {
  it('computes a /27 exactly', () => {
    const r = subnet('192.168.10.37/27')
    expect(r).toMatchObject({
      cidr: '192.168.10.32/27',
      network: '192.168.10.32',
      broadcast: '192.168.10.63',
      mask: '255.255.255.224',
      wildcard: '0.0.0.31',
      first: '192.168.10.33',
      last: '192.168.10.62',
      addresses: 32,
      usable: 30,
      cls: 'C',
      scope: 'private (RFC 1918)',
      binaryMask: '11111111.11111111.11111111.11100000',
    })
  })

  it('accepts a dotted mask, handles /31, /32, /0 and rejects bad input', () => {
    expect(subnet('10.1.2.3 255.255.0.0')).toMatchObject({ cidr: '10.1.0.0/16', usable: 65534, cls: 'A' })
    expect(subnet('172.20.0.1/12').scope).toBe('private (RFC 1918)')
    expect(subnet('8.8.8.8').cidr).toBe('8.8.8.8/32')
    expect(subnet('8.8.8.8').scope).toBe('public')
    expect(subnet('10.0.0.0/31')).toMatchObject({ usable: 2, broadcast: null, first: '10.0.0.0', last: '10.0.0.1' })
    expect(subnet('1.2.3.4/0')).toMatchObject({ network: '0.0.0.0', addresses: 4294967296 })
    expect(subnet('127.0.0.1/8').scope).toBe('loopback')
    expect(subnet('300.1.1.1/24').error).toMatch(/not a valid IPv4/)
    expect(subnet('10.0.0.1/33').error).toMatch(/not a valid prefix/)
    expect(subnet('10.0.0.1 255.0.255.0').error).toMatch(/not a valid prefix or subnet mask/)
    expect(subnet('').error).toBeTruthy()
  })

  it('splits a network into equal subnets', () => {
    const r = split('192.168.10.0/24', 2)
    expect(r.total).toBe(4)
    expect(r.subnets.map((s) => `${s.cidr} ${s.first}-${s.last}`)).toEqual([
      '192.168.10.0/26 192.168.10.1-192.168.10.62',
      '192.168.10.64/26 192.168.10.65-192.168.10.126',
      '192.168.10.128/26 192.168.10.129-192.168.10.190',
      '192.168.10.192/26 192.168.10.193-192.168.10.254',
    ])
    expect(split('10.0.0.0/31', 2).error).toBeTruthy()
  })

  it('renders live results as you type', () => {
    render(<SubnetCalculator />)
    expect(screen.getByTestId('subnet-cidr').textContent).toBe('192.168.10.32/27')
    fireEvent.change(screen.getByLabelText('IPv4 address with prefix or mask'), { target: { value: '10.0.0.9/30' } })
    expect(screen.getByTestId('subnet-usable').textContent).toBe('2')
    expect(screen.getByTestId('subnet-last').textContent).toBe('10.0.0.10')
  })
})

describe('MAC vendor', () => {
  it('shows the manufacturer, a randomized note or nothing', () => {
    expect(macVendor({ mac: '3c:22:fb:00:00:01', vendor: 'Apple, Inc.', randomized: false })).toBe('Apple, Inc.')
    expect(macVendor({ mac: 'da:a1:19:00:00:01', vendor: null, randomized: true })).toMatch(/randomized/)
    expect(macVendor({ mac: '00:11:22:33:44:55', vendor: null })).toBe('')
    expect(macVendor({})).toBe('')
  })
})

const QUIZ = [
  { q: 'Q1?', options: ['a', 'b'] },
  { q: 'Q2?', options: ['c', 'd'] },
]
function academy(over = {}) {
  return {
    pass_mark: 80,
    lessons: [
      {
        id: 'py-sec',
        title: 'Python security scripting',
        track: 'Python',
        minutes: 20,
        body: 'Python is the glue.',
        commands: ['bandit -r .'],
        exercise: 'Write a scope-checked scanner.',
        scenario: 'A scanner without a scope check.',
        done: false,
      },
    ],
    courses: [
      {
        id: 'python-security',
        n: 6,
        title: 'Python for cybersecurity',
        level: 'intermediate',
        summary: 'Sockets and safe automation.',
        lessons: ['py-sec'],
        project: 'Build a port checker.',
        quiz: QUIZ,
        lessons_done: 0,
        quiz_passed: false,
        complete: false,
        certified: false,
        ...over,
      },
    ],
  }
}

describe('courses', () => {
  it('reports progress over lessons plus the quiz', () => {
    expect(courseProgress({ lessons: ['a', 'b', 'c'], lessons_done: 3, quiz_passed: false })).toBe(75)
    expect(courseProgress({ lessons: ['a'], lessons_done: 1, quiz_passed: true })).toBe(100)
  })

  it('opens a course, shows the lesson content and grades the quiz on the server', async () => {
    const data = academy()
    const setData = vi.fn()
    vi.mocked(api).mockResolvedValue({
      ...data,
      score: 50,
      passed: false,
      results: [
        { correct: true, answer: 1, why: 'Because b.' },
        { correct: false, answer: 1, why: 'Because d.' },
      ],
    })
    render(<CourseCatalog data={data} setData={setData} go={() => {}} />)
    expect(screen.getByRole('progressbar', { name: 'Python for cybersecurity progress' })).toBeTruthy()
    fireEvent.click(screen.getByText('Python for cybersecurity'))
    expect(screen.getByText('Python is the glue.')).toBeTruthy() // first unfinished lesson opens
    expect(screen.getByText('bandit -r .')).toBeTruthy()
    expect(screen.getByText(/Write a scope-checked scanner/)).toBeTruthy()
    expect(screen.getByText(/Complete all 1 lessons and pass the quiz/)).toBeTruthy()

    const submit = screen.getByRole('button', { name: 'Submit answers' })
    expect(submit.disabled).toBe(true) // every question must be answered
    fireEvent.click(screen.getByLabelText('b'))
    fireEvent.click(screen.getByLabelText('c'))
    fireEvent.click(screen.getByRole('button', { name: 'Submit answers' }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/api/cyber/academy/courses/python-security/quiz', {
        method: 'POST',
        json: { answers: [1, 0] },
      }),
    )
    expect(await screen.findByText(/Score 50% — not passed yet/)).toBeTruthy()
    expect(screen.getByText('Because d.')).toBeTruthy()
  })

  it('issues a printable certificate with a verification link once complete', async () => {
    const data = academy({ lessons_done: 1, quiz_passed: true, complete: true })
    vi.mocked(api).mockImplementation((path) =>
      Promise.resolve(
        path.endsWith('/certificate')
          ? {
              holder: 'Aamir',
              course: 'Python for cybersecurity',
              level: 'intermediate',
              lessons: 1,
              issued: '2026-12-05T10:00:00Z',
              verification_id: 'ABCDEF0123456789ABCD',
            }
          : data,
      ),
    )
    render(<CourseCatalog data={data} setData={() => {}} go={() => {}} />)
    fireEvent.click(screen.getByText('Python for cybersecurity'))
    fireEvent.click(screen.getByRole('button', { name: 'Get my certificate' }))
    const dialog = await screen.findByRole('dialog', { name: 'Course certificate' })
    expect(dialog.textContent).toContain('Aamir')
    expect(dialog.textContent).toContain('Verification ID: ABCDEF0123456789ABCD')
    expect(dialog.textContent).toContain('http://api.test/api/cyber/academy/verify/ABCDEF0123456789ABCD')
  })
})

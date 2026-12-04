import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({ api: vi.fn(), download: vi.fn(), getBlob: vi.fn() }))

import { api } from '../lib/api'
import { AssistantDashboard } from '../views/assistant/AssistantDashboard'
import { CallAnalytics } from '../views/assistant/CallAnalytics'
import { CallHistory } from '../views/assistant/CallHistory'
import { FollowUpRow } from '../views/assistant/FollowUps'
import { LiveControls } from '../views/assistant/LiveControls'

afterEach(() => vi.mocked(api).mockReset())

const status = (patch = {}) => ({
  enabled: false,
  assistant_name: 'Autopilot',
  telephony: { configured: false, missing: ['TWILIO_ACCOUNT_SID'] },
  inbound_number: '',
  ready: false,
  missing: ['Twilio account: set TWILIO_ACCOUNT_SID in the server environment.'],
  active_calls: 0,
  agents: { total: 0, available: 0 },
  recording_enabled: false,
  pending_followups: 2,
  unread: 0,
  ...patch,
})
const analytics = (kpis = {}) => ({
  days: 7,
  kpis: { total_calls: 0, ai_resolved: 0, transferred: 0, missed: 0, ...kpis },
  daily: [
    { date: '2026-12-02', total: 0, ai_resolved: 0, transferred: 0, missed: 0 },
    { date: '2026-12-03', total: 3, ai_resolved: 1, transferred: 1, missed: 1 },
  ],
  languages: { en: 2, hi: 1 },
  categories: { support: 3 },
  outcomes: { resolved: 1 },
  sentiment: { neutral: 3 },
  purposes: {},
})

function route(map) {
  vi.mocked(api).mockImplementation((path, init) => {
    for (const [prefix, value] of map) {
      if (path.startsWith(prefix)) return Promise.resolve(typeof value === 'function' ? value(path, init) : value)
    }
    return Promise.reject(new Error(`unexpected ${path}`))
  })
}

describe('AI call assistant', () => {
  it('dashboard shows what is missing and activates through the API', async () => {
    route([
      ['/api/call-assistant/status', status()],
      ['/api/call-assistant/analytics', analytics({ total_calls: 3 })],
      ['/api/support/calls', []],
      ['/api/call-assistant/toggle', (_p, init) => status({ enabled: init.json.enabled })],
    ])
    render(<AssistantDashboard go={vi.fn()} />)
    expect(await screen.findByText(/Autopilot is OFF/)).toBeTruthy()
    expect(screen.getByText(/Twilio account: set TWILIO_ACCOUNT_SID/)).toBeTruthy()
    expect(screen.getByText(/not connected yet/)).toBeTruthy() // never pretends calls work
    fireEvent.click(screen.getByRole('button', { name: /ACTIVATE AI CALL ASSISTANT/ }))
    expect(await screen.findByText(/Autopilot is ON/)).toBeTruthy()
    expect(vi.mocked(api)).toHaveBeenCalledWith('/api/call-assistant/toggle', {
      method: 'POST',
      json: { enabled: true },
    })
  })

  it('history filters go to the server and bulk actions send the selected ids', async () => {
    const call = {
      id: 'c1',
      customer: { name: 'Priya', phone: '+91******3210' },
      direction: 'inbound',
      mode: 'phone',
      language: 'hi',
      category: 'delivery',
      urgency: 'high',
      intent: 'Delivery status',
      outcome: 'resolved',
      status: 'completed',
      voicemail: false,
      read: false,
      created_at: '2026-12-03T10:00:00Z',
      duration_seconds: 65,
      last_line: 'Thank you',
      transcript: [],
    }
    route([
      ['/api/call-assistant/calls/bulk', { done: 1, skipped: [], note: '' }],
      ['/api/call-assistant/calls?', { items: [call], total: 1, page: 1, pages: 1 }],
    ])
    render(<CallHistory />)
    expect(await screen.findByText('Priya')).toBeTruthy()
    expect(screen.getByText('urgent')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'delivery' } })
    await waitFor(() =>
      expect(vi.mocked(api).mock.calls.some(([p]) => p.includes('category=delivery') && p.includes('box=inbox'))).toBe(
        true,
      ),
    )
    fireEvent.click(await screen.findByLabelText('Select call from Priya'))
    fireEvent.click(screen.getByRole('button', { name: /Archive/ }))
    await waitFor(() =>
      expect(vi.mocked(api)).toHaveBeenCalledWith('/api/call-assistant/calls/bulk', {
        method: 'POST',
        json: { ids: ['c1'], action: 'archive' },
      }),
    )
  })

  it('analytics renders real numbers with a chart and a table view', async () => {
    route([['/api/call-assistant/analytics', analytics({ total_calls: 3, resolution_rate: 33.3 })]])
    render(<CallAnalytics />)
    expect(await screen.findByText('33.3%')).toBeTruthy()
    expect(screen.getByRole('img', { name: /3 in total/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Table/ }))
    expect(screen.getByRole('columnheader', { name: 'Resolved by AI' })).toBeTruthy()
    expect(screen.getByText('2026-12-03')).toBeTruthy()
  })

  it('a follow-up needing approval can be approved; the result comes from the server', async () => {
    const onChanged = vi.fn()
    route([[`/api/call-assistant/followups/f1/approve`, { status: 'done', result: 'SMS sent (Twilio SM1).' }]])
    render(
      <FollowUpRow
        f={{
          id: 'f1',
          kind: 'sms',
          title: 'Send a confirmation SMS',
          status: 'proposed',
          payload: { to: '+919876543210', body: 'Hi' },
          created_at: '2026-12-03T10:00:00Z',
        }}
        onChanged={onChanged}
      />,
    )
    expect(screen.getByText('Waiting for approval')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Approve & send/ }))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
  })

  it('live controls pause the AI and are honest about live listening', async () => {
    const onCall = vi.fn()
    route([
      ['/api/call-assistant/agents', []],
      ['/api/call-assistant/calls/c1/pause', { id: 'c1', paused: true }],
    ])
    render(<LiveControls call={{ id: 'c1', mode: 'phone', paused: false, operator_notes: [] }} onCall={onCall} />)
    expect(screen.getByText(/Media Streams, which isn't connected/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Pause AI/ }))
    await waitFor(() => expect(onCall).toHaveBeenCalledWith({ id: 'c1', paused: true }))
  })
})

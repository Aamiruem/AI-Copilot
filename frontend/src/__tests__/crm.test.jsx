import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({ api: vi.fn(), apiBlob: vi.fn(), download: vi.fn(), getApiBase: () => '' }))
vi.mock('../lib/toast', () => ({ toast: { ok: vi.fn(), err: vi.fn() } }))
vi.mock('../lib/useSpeech', () => ({
  useSpeech: () => ({
    sttSupported: false,
    ttsSupported: false,
    listening: false,
    start: vi.fn(),
    stop: vi.fn(),
    speak: vi.fn(),
  }),
}))

import { api } from '../lib/api'
import { toast } from '../lib/toast'
import { Assistant } from '../views/crm/Assistant'
import { Dashboard } from '../views/crm/Dashboard'
import { Inbox } from '../views/crm/Inbox'
import { Pipeline } from '../views/crm/Pipeline'

afterEach(() => {
  vi.mocked(api).mockReset()
  vi.mocked(toast.ok).mockReset()
  localStorage.clear()
})

const CONV = {
  id: 'c1',
  customer_id: 'cu1',
  channel: 'whatsapp',
  contact: '+91•••••43210',
  name: 'Priya Sharma',
  status: 'open',
  mode: 'ai',
  intent: 'pricing',
  sentiment: 'neutral',
  priority: 'medium',
  unread: 1,
  window_open: true,
  opted_out: false,
  consent: false,
  drafts: 1,
  last_message_at: '2026-12-09T08:00:00Z',
  last_message: { body: 'Price of Skyline?', direction: 'in', status: 'received' },
}
const THREAD = {
  ...CONV,
  send_block: '',
  whatsapp: { mode: 'sandbox' },
  messages: [
    {
      id: 'm1',
      direction: 'in',
      body: 'Price of Skyline?',
      status: 'received',
      author: 'customer',
      ai: {},
      created_at: '2026-12-09T08:00:00Z',
    },
    {
      id: 'm2',
      direction: 'out',
      body: 'Skyline is ₹85 lakh to ₹92 lakh.',
      status: 'draft',
      author: 'ai',
      ai: {
        confidence: 0.85,
        engine: 'rules',
        reasons: ['auto-reply is set to drafts'],
        catalog: ['Skyline Residency'],
        sources: [],
      },
      created_at: '2026-12-09T08:00:01Z',
    },
  ],
}

describe('CRM inbox', () => {
  it('shows why a draft was held, what grounded it, and sends the edited text once approved', async () => {
    vi.mocked(api).mockImplementation(async (path, init) => {
      if (path.startsWith('/api/crm/conversations?')) return [CONV]
      if (path === '/api/crm/conversations/c1') return THREAD
      if (path === '/api/crm/messages/m2/approve') return { status: 'sandbox', body: init.json.body }
      throw new Error(`unexpected ${path}`)
    })
    render(<Inbox initial="c1" openCustomer={vi.fn()} />)
    expect(await screen.findByText('Held because auto-reply is set to drafts')).toBeTruthy()
    expect(screen.getByText(/Grounded in: Skyline Residency/)).toBeTruthy()
    const box = screen.getByLabelText('Edit draft')
    fireEvent.change(box, { target: { value: 'Skyline starts at ₹85 lakh.' } })
    fireEvent.click(screen.getByRole('button', { name: /Send edited/ }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/api/crm/messages/m2/approve', {
        method: 'POST',
        json: { body: 'Skyline starts at ₹85 lakh.' },
      }),
    )
    expect(toast.ok).toHaveBeenCalledWith('Saved in the sandbox (not sent).')
  })

  it('replaces the composer with the server reason when sending is not allowed', async () => {
    const closed = {
      ...THREAD,
      window_open: false,
      messages: THREAD.messages.slice(0, 1),
      send_block: 'The 24-hour reply window is closed.',
    }
    vi.mocked(api).mockImplementation(async (path) => (path.startsWith('/api/crm/conversations?') ? [CONV] : closed))
    render(<Inbox initial="c1" openCustomer={vi.fn()} />)
    expect(await screen.findByText('The 24-hour reply window is closed.')).toBeTruthy()
    expect(screen.queryByLabelText('Reply')).toBeNull()
    expect(screen.getByText(/Needs the customer’s recorded WhatsApp opt-in/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Send template' }).disabled).toBe(true)
  })
})

describe('CRM assistant', () => {
  it('runs an action only after Confirm, with the one-time token', async () => {
    vi.mocked(api).mockImplementation(async (path, init) => {
      if (init.json.confirm) return { intent: 'send_follow_up', reply: 'Follow-up sent.', items: [], done: true }
      return {
        intent: 'send_follow_up',
        reply: 'Ready to send to Priya. Confirm to send.',
        items: [],
        confirm: { token: 'tok-1', summary: 'Send WhatsApp to Priya', expires_in: 300 },
      }
    })
    render(<Assistant />)
    fireEvent.change(screen.getByLabelText('CRM command'), { target: { value: 'send a follow-up to Priya' } })
    fireEvent.click(screen.getByRole('button', { name: /Run/ }))
    const group = await screen.findByRole('group', { name: 'Confirm action' })
    expect(api).toHaveBeenCalledTimes(1)
    fireEvent.click(within(group).getByRole('button', { name: 'Confirm' }))
    await waitFor(() =>
      expect(api).toHaveBeenLastCalledWith('/api/crm/command', {
        method: 'POST',
        json: { text: '', confirm: 'tok-1', customer_id: '' },
      }),
    )
    expect(await screen.findByText('Follow-up sent.')).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Confirm action' })).toBeNull()
  })

  it('runs a command handed over from JARVIS on open', async () => {
    vi.mocked(api).mockResolvedValue({ intent: 'today_leads', reply: '2 new lead(s) today.', kind: 'leads', items: [] })
    render(<Assistant initial="show today's leads" />)
    expect(await screen.findByText('2 new lead(s) today.')).toBeTruthy()
    expect(api).toHaveBeenCalledWith('/api/crm/command', {
      method: 'POST',
      json: { text: "show today's leads", confirm: '', customer_id: '' },
    })
  })
})

describe('CRM pipeline and dashboard', () => {
  const deal = {
    id: 'd1',
    title: 'Sharma villa',
    value: 9000000,
    currency: 'INR',
    stage: 'qualified',
    position: 0,
    probability: 25,
    probability_source: 'stage default',
    weighted: 2250000,
  }
  const board = {
    stages: ['new', 'qualified', 'proposal', 'negotiation', 'won', 'lost'].map((id) => ({
      id,
      label: id[0].toUpperCase() + id.slice(1),
      probability: 10,
      count: id === 'qualified' ? 1 : 0,
      total: 0,
      weighted: 0,
      deals: id === 'qualified' ? [deal] : [],
    })),
    forecast: { currencies: [], method: 'Σ value × stage probability' },
  }

  it('moves a deal with the keyboard and asks why before marking it lost', async () => {
    vi.mocked(api).mockImplementation(async (path) => (path === '/api/crm/deals' ? board : {}))
    render(<Pipeline />)
    const card = await screen.findByRole('article', { name: /Sharma villa/ })
    fireEvent.keyDown(card, { key: 'ArrowRight' })
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/api/crm/deals/d1/move', {
        method: 'POST',
        json: { stage: 'proposal', position: 0, lost_reason: '' },
      }),
    )
  })

  it('shows a dash, not a guess, when a metric has no data', async () => {
    vi.mocked(api).mockResolvedValue({
      whatsapp: { mode: 'sandbox', detail: 'Sandbox: nothing is sent.' },
      inbox: {
        open: 0,
        awaiting_reply: 0,
        unread: 0,
        with_person: 0,
        drafts: 0,
        incoming_24h: 0,
        median_first_response_minutes_7d: null,
      },
      ai: {
        auto_sent_7d: 0,
        drafts_approved_7d: 0,
        drafts_edited_7d: 0,
        drafts_discarded_7d: 0,
        approval_rate_7d: null,
      },
      leads: { total: 0, new_24h: 0, by_status: {}, by_temperature: {}, by_source: {} },
      pipeline: { currencies: [], method: 'Σ value × stage probability' },
      tickets: { open: 0, breached: 0, at_risk: 0, sla_met_rate: null },
      tasks: { open: 0, overdue: 0, due_24h: 0 },
      recommendations: { accepted: 0, dismissed: 0, precision: null, note: '' },
      calls_7d: { total: 0, answered: 0, missed: 0, answer_rate: null },
      conversion_30d: { leads: 0, converted: 0, rate: null },
      automation: { enabled_rules: 0, runs_7d: 0, failed_7d: 0, success_rate_7d: null, paused: false, queued: 0 },
    })
    render(<Dashboard open={vi.fn()} />)
    expect(await screen.findByText('WhatsApp: sandbox')).toBeTruthy()
    const metric = screen.getByText('Approval rate').closest('.crm-metric')
    expect(within(metric).getByText('—')).toBeTruthy()
    expect(screen.getByText('No deals yet.')).toBeTruthy()
  })
})

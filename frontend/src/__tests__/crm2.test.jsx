import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({ api: vi.fn(), apiBlob: vi.fn(), download: vi.fn(), getApiBase: () => '' }))
vi.mock('../lib/toast', () => ({ toast: { ok: vi.fn(), err: vi.fn() } }))
vi.mock('../lib/useSpeech', () => ({
  useSpeech: () => ({ sttSupported: false, ttsSupported: false, listening: false, start: vi.fn(), stop: vi.fn() }),
}))

import { api, download } from '../lib/api'
import { toast } from '../lib/toast'
import { Assistant } from '../views/crm/Assistant'
import { Automations } from '../views/crm/Automations'
import { Campaigns } from '../views/crm/Campaigns'
import { Inbox } from '../views/crm/Inbox'
import { Settings } from '../views/crm/Settings'

afterEach(() => {
  vi.mocked(api).mockReset()
  vi.mocked(toast.ok).mockReset()
  vi.mocked(toast.err).mockReset()
  vi.restoreAllMocks()
})

class ApiErr extends Error {
  constructor(message, status) {
    super(message)
    this.status = status
  }
}

const PROFILE = {
  customer: {
    id: 'cu1',
    name: 'Priya Sharma',
    phone_masked: '+91•••••43210',
    email: '',
    company: 'Sharma Foods',
    location: 'Pune',
    category: '',
    owner: 'Asha',
    lifecycle: 'prospect',
    tags: ['bakery'],
  },
  lead: {
    id: 'l1',
    status: 'new',
    score: 30,
    temperature: 'cold',
    score_reasons: ['+20 stated what they need'],
    requirements: [
      { field: 'service', label: 'Service needed', value: 'website' },
      { field: 'business_type', label: 'Business type', value: '' },
    ],
    missing: ['Business type'],
    next_question: 'Could you tell me what type of business you run?',
    interests: [],
    owner: '',
    source: 'whatsapp',
  },
  tickets: [],
  deals: [],
  won_value: 0,
  next_task: null,
  next_appointment: null,
  call: {
    allowed: false,
    can_schedule: false,
    reasons: ['No recorded consent for voice calls.', 'Phone calling is not configured (Twilio).'],
  },
}
const THREAD = {
  id: 'c1',
  customer_id: 'cu1',
  channel: 'whatsapp',
  contact: '+91•••••43210',
  name: 'Priya Sharma',
  status: 'open',
  mode: 'ai',
  intent: 'service_request',
  sentiment: 'neutral',
  priority: 'medium',
  window_open: true,
  consent: false,
  send_block: '',
  messages: [
    {
      id: 'v1',
      direction: 'in',
      kind: 'audio',
      body: '',
      media: { stt: 'Awaiting credentials: STT_API_KEY. A person should listen to it.' },
      status: 'received',
      author: 'customer',
      ai: {},
      created_at: '2026-12-09T08:00:00Z',
    },
  ],
  profile: PROFILE,
}

describe('CRM inbox profile panel', () => {
  it('shows the lead score with its reasons, the next question and why a call is blocked', async () => {
    const ctx = vi.fn()
    vi.mocked(api).mockImplementation(async (path) => (path.startsWith('/api/crm/conversations?') ? [] : THREAD))
    render(<Inbox initial="c1" openCustomer={vi.fn()} setContext={ctx} />)
    const panel = await screen.findByRole('complementary', { name: 'Customer profile' })
    expect(within(panel).getByLabelText('Score 30 out of 100')).toBeTruthy()
    expect(within(panel).getByText('+20 stated what they need')).toBeTruthy()
    expect(within(panel).getByText('not stated yet')).toBeTruthy()
    expect(within(panel).getByText(/what type of business you run/)).toBeTruthy()
    expect(within(panel).getByText('No recorded consent for voice calls.')).toBeTruthy()
    expect(within(panel).queryByRole('button', { name: /Call now/ })).toBeNull()
    expect(screen.getByText(/Awaiting credentials: STT_API_KEY/)).toBeTruthy()
    expect(ctx).toHaveBeenCalledWith('cu1')
  })
})

describe('CRM automations', () => {
  const CAT = {
    triggers: [{ id: 'message_received', label: 'A WhatsApp message arrives', fields: ['text'] }],
    ops: [{ id: 'contains', label: 'contains' }],
    actions: [{ id: 'send_reply', label: 'Send a WhatsApp reply', params: ['text'], external: true }],
    placeholders: ['{customer_name}'],
  }
  const RULE = {
    id: 'a1',
    name: 'Thanks',
    trigger: 'message_received',
    trigger_label: 'A WhatsApp message arrives',
    conditions: [],
    actions: [{ type: 'send_reply', text: 'Hi' }],
    enabled: false,
    version: 1,
    external: true,
    versions: [{ version: 1, saved_at: '2026-12-09T08:00:00Z', saved_by: 'me' }],
    runs: 0,
    failures: 0,
    success_rate: null,
  }
  it('asks for confirmation before enabling a rule that messages customers', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    vi.mocked(api).mockImplementation(async (path, init) => {
      if (path === '/api/crm/automations/catalog') return CAT
      if (path === '/api/crm/automations') return [RULE]
      if (path === '/api/crm/automations/a1/enable') {
        if (!init.json.confirm) throw new ApiErr('This rule sends WhatsApp messages to customers. Confirm…', 428)
        return { ...RULE, enabled: true }
      }
      throw new Error(path)
    })
    render(<Automations />)
    fireEvent.click(await screen.findByRole('button', { name: /Enable/ }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/api/crm/automations/a1/enable', {
        method: 'POST',
        json: { enabled: true, confirm: true },
      }),
    )
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/sends WhatsApp messages/))
    expect(toast.ok).toHaveBeenCalledWith('Enabled.')
  })
})

describe('CRM campaigns', () => {
  it('shows who is excluded and only sends after Confirm', async () => {
    const camp = {
      id: 'k1',
      name: 'Diwali',
      template: 'diwali_offer',
      segment: {},
      status: 'draft',
      per_minute: 20,
      recipients: {},
      delivery: {},
      mode: 'sandbox',
    }
    vi.mocked(api).mockImplementation(async (path, init) => {
      if (path === '/api/crm/campaigns') return [camp]
      if (path === '/api/crm/campaigns/k1/start' && !init.json.confirm)
        return {
          confirm_required: true,
          count: 1,
          excluded: { 'no WhatsApp opt-in': 2 },
          minutes: 1,
          note: 'WhatsApp is not connected: messages will be stored as sandbox and NOT sent.',
          sample: [{ name: 'Asha' }],
        }
      if (path === '/api/crm/campaigns/k1/start') return { ...camp, status: 'sending' }
      throw new Error(path)
    })
    render(<Campaigns />)
    fireEvent.click(await screen.findByRole('button', { name: /Start/ }))
    const box = await screen.findByRole('group', { name: 'Audience' })
    expect(within(box).getByText(/excluded: 2 no WhatsApp opt-in/)).toBeTruthy()
    expect(within(box).getByText(/NOT sent/)).toBeTruthy()
    expect(api).toHaveBeenCalledTimes(2)
    fireEvent.click(within(box).getByRole('button', { name: 'Confirm and send' }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/api/crm/campaigns/k1/start', { method: 'POST', json: { confirm: true } }),
    )
  })
})

describe('CRM assistant phase 2', () => {
  it('passes the open customer as context, offers undo and downloads exports', async () => {
    vi.mocked(api).mockImplementation(async (path, init) => {
      if (path === '/api/crm/commands/l9/undo') return { undone: true, reply: 'Cancelled the task.' }
      if (init?.json?.text?.startsWith('export'))
        return {
          intent: 'export',
          reply: 'Your leads export is ready to download.',
          items: [],
          download: { kind: 'leads', format: 'xlsx', since: '' },
          log_id: 'l8',
          can_undo: false,
        }
      return { intent: 'follow_up_task', reply: 'Follow-up set.', items: [], done: true, log_id: 'l9', can_undo: true }
    })
    render(<Assistant context="cu1" />)
    fireEvent.change(screen.getByLabelText('CRM command'), { target: { value: 'create a follow-up for the customer' } })
    fireEvent.click(screen.getByRole('button', { name: /Run/ }))
    await screen.findByText('Follow-up set.')
    expect(api).toHaveBeenCalledWith('/api/crm/command', {
      method: 'POST',
      json: { text: 'create a follow-up for the customer', confirm: '', customer_id: 'cu1' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(toast.ok).toHaveBeenCalledWith('Cancelled the task.'))
    expect(await screen.findByText('Undone.')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('CRM command'), { target: { value: 'export leads to excel' } })
    fireEvent.click(screen.getByRole('button', { name: /Run/ }))
    fireEvent.click(await screen.findByRole('button', { name: /Download Excel/ }))
    await waitFor(() =>
      expect(download).toHaveBeenCalledWith('/api/crm/export?kind=leads&format=xlsx', 'crm-leads.xlsx'),
    )
  })
})

describe('CRM settings emergency stop', () => {
  const S = {
    auto_reply: 'auto',
    min_confidence: 0.75,
    greeting: '',
    away_message: '',
    business_hours: { days: [0], start: '09:30', end: '18:30' },
    utc_offset_minutes: 330,
    sla_hours: { critical: 1, high: 4, medium: 24, low: 72 },
    follow_up_hours: 24,
    wa_phone_number_id: '',
    whatsapp: { mode: 'sandbox', detail: 'Sandbox.', webhook_verified: false },
    automation_paused: true,
    paused_by: 'Asha',
    voice_notes: { configured: false, missing: ['STT_API_KEY'], detail: 'Awaiting credentials.' },
    calls: { configured: false, missing: ['TWILIO_ACCOUNT_SID'], number: '' },
  }
  it('resumes only after a second, explicit confirmation and lists missing credentials', async () => {
    vi.mocked(api).mockImplementation(async (path, init) =>
      init?.method === 'PUT' ? { ...S, automation_paused: false, paused_by: '' } : S,
    )
    render(<Settings openInbox={vi.fn()} />)
    expect(await screen.findByText('Automatic actions are paused')).toBeTruthy()
    expect(screen.getByText(/STT_API_KEY/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Resume/ }))
    expect(api).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: /Confirm resume/ }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/api/crm/settings', { method: 'PUT', json: { automation_paused: false } }),
    )
    expect(await screen.findByText('Emergency stop')).toBeTruthy()
  })
})

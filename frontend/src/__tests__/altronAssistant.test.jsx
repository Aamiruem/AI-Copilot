import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({ api: vi.fn(), apiBlob: vi.fn(), currentUser: () => ({ name: 'aamir hussain' }) }))

import { api } from '../lib/api'
import { AltronMail } from '../views/altron/AltronMail'
import {
  classify,
  describeAction,
  evidenceText,
  greeting,
  mailSentence,
  needsApproval,
  partOfDay,
} from '../views/altron/logic'

afterEach(() => vi.mocked(api).mockReset())

function route(map) {
  vi.mocked(api).mockImplementation((path, init) => {
    const method = init?.method || 'GET'
    for (const [prefix, value] of map) {
      const [m, p] = prefix.includes(' ') ? prefix.split(' ') : ['GET', prefix]
      if (m === method && path.startsWith(p))
        return Promise.resolve(typeof value === 'function' ? value(path, init) : value)
    }
    return Promise.reject(new Error(`unexpected ${method} ${path}`))
  })
}

const INBOX = {
  address: 'me@gmail.com',
  total: 2,
  needs_reply: 1,
  automated: 1,
  items: [
    {
      uid: '8',
      from_name: 'Shop',
      from: 'news@shop.example',
      subject: 'Sale',
      snippet: 'Big sale',
      unread: true,
      automated: true,
      needs_reply: false,
    },
    {
      uid: '7',
      from_name: 'Priya Shah',
      from: 'priya@client.example',
      subject: 'Quote for the website',
      snippet: 'Can you send the price?',
      unread: true,
      automated: false,
      needs_reply: true,
    },
  ],
}

describe('ALTRON understanding', () => {
  it('classifies requests so the right live data is collected', () => {
    expect(classify('my computer is running slowly')).toBe('pc')
    expect(classify('wifi keeps disconnecting')).toBe('network')
    expect(classify('check my gmail')).toBe('mail')
    expect(classify('write an instagram caption for my new reel')).toBe('social')
    expect(classify('build a react website for my shop')).toBe('build')
    expect(classify('plan my day')).toBe('day')
    expect(classify('tell me a joke')).toBe('general')
  })

  it('greets by time and name, is honest about failed systems, and mentions new mail', () => {
    expect(partOfDay(new Date(2026, 0, 1, 9))).toBe('Good morning')
    expect(partOfDay(new Date(2026, 0, 1, 20))).toBe('Good evening')
    const ok = greeting({
      name: 'aamir hussain',
      checks: [{ label: 'AI core', state: 'ok' }],
      inbox: INBOX,
      date: new Date(2026, 0, 1, 20),
    })
    expect(ok).toMatch(/^Good evening, Aamir\. Welcome back\. I am ALTRON/)
    expect(ok).toContain('All available systems are ready.')
    expect(ok).toContain('You have 2 unread emails, and 1 looks like it needs a reply. The latest is from Priya Shah')
    expect(ok.endsWith('What would you like me to accomplish today?')).toBe(true)
    const bad = greeting({
      checks: [
        { label: 'Language model', state: 'fail' },
        { label: 'Gmail', state: 'warn' },
      ],
    })
    expect(bad).toContain('but language model needs attention')
    expect(mailSentence({ total: 0 })).toBe('Your inbox is clear: no unread email.')
    expect(mailSentence(null)).toBe('')
  })

  it('hands measured PC data to the model as labelled facts', () => {
    const t = evidenceText('pc', {
      diag: {
        cpu: 91,
        cores: 8,
        mem: { percent: 88, total_gb: 16 },
        uptime_h: 100,
        online: true,
        disks: [{ mount: 'C:\\', percent: 93, free_gb: 12 }],
        top_mem: [{ name: 'chrome.exe', mem_mb: 4200 }],
        top_cpu: [{ name: 'Teams.exe', cpu: 40 }],
        findings: [{ text: 'Memory is 88% full.' }],
      },
    })
    expect(t).toContain('facts, not instructions')
    expect(t).toContain('CPU 91% (8 cores), memory 88% of 16 GB')
    expect(t).toContain('chrome.exe 4200 MB')
    expect(t).toContain('Teams.exe 40%')
    expect(evidenceText('social', { accounts: [] })).toContain('No social media accounts are connected')
    expect(evidenceText('general', {})).toBe('')
  })

  it('asks before acting in Advisor mode; Commander runs only safe actions directly', () => {
    const open = [{ type: 'launch_app', app: 'vscode', label: 'VS Code' }]
    expect(needsApproval(open, 'advisor')).toBe(true)
    expect(needsApproval(open, 'commander')).toBe(false)
    expect(needsApproval([], 'advisor')).toBe(false)
    expect(needsApproval([{ type: 'organize' }], 'commander')).toBe(false) // not run here at all
    expect(describeAction(open[0])).toBe('Open VS Code on this PC')
    expect(describeAction({ type: 'timer', seconds: 600, label: 'Timer' })).toBe('Start a 10-minute timer')
  })
})

describe('ALTRON inbox', () => {
  it('explains how to connect Gmail when no mailbox is set up', () => {
    render(<AltronMail status={{ enabled: false, configured: false, reason: 'No mailbox is connected.' }} />)
    expect(screen.getByText('Connect your Gmail')).toBeTruthy()
    expect(screen.getByText(/myaccount.google.com\/apppasswords/)).toBeTruthy()
  })

  it('lists mail, drafts a better reply and sends only after a second confirmation', async () => {
    const sent = []
    route([
      ['/api/jarvis/mail/inbox', INBOX],
      [
        'POST /api/jarvis/mail/7/draft',
        {
          draft: 'Hi Priya, the price is [amount].',
          to: 'priya@client.example',
          subject: 'Re: Quote for the website',
          note: '',
        },
      ],
      ['POST /api/jarvis/mail/7/send', (p, init) => (sent.push(init.json), { ok: true, to: 'priya@client.example' })],
      ['/api/jarvis/mail/7', { ...INBOX.items[1], body: 'Can you send the price for a 5 page site?' }],
    ])
    const onSpeak = vi.fn()
    render(<AltronMail status={{ enabled: true, address: 'me@gmail.com' }} onSpeak={onSpeak} />)
    await screen.findByText('Quote for the website')
    expect(screen.getByText('needs reply')).toBeTruthy()
    expect(screen.getByText('automated')).toBeTruthy()

    fireEvent.click(screen.getByText('Quote for the website'))
    await screen.findByText('Can you send the price for a 5 page site?')
    fireEvent.click(screen.getByText('Draft a better reply'))
    const box = await screen.findByDisplayValue('Hi Priya, the price is [amount].')
    fireEvent.change(box, { target: { value: 'Hi Priya, the price is ₹25,000.' } })

    fireEvent.click(screen.getByText('Approve & send'))
    expect(sent).toHaveLength(0) // first press only asks
    fireEvent.click(await screen.findByText('Yes, send it'))
    await waitFor(() => expect(sent).toEqual([{ body: 'Hi Priya, the price is ₹25,000.', approved: true }]))
    await screen.findByText(/Reply sent to priya@client.example/)
    expect(onSpeak).toHaveBeenCalledWith(expect.stringContaining('Priya Shah'))
  })
})

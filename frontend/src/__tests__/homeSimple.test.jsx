import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { brief, HomeSimple, nextStep, upNext } from '../views/home/HomeSimple'

const SUMMARY = {
  conversations: [{ id: 'c1', title: 'Forward deployed engineer roadmap', updated_at: new Date().toISOString() }],
  tasks: { open: 2, done: 5 },
  approvals_pending: 1,
  jobs: { counts: { running: 0, queued: 0 } },
  notifications_unread: 0,
  automations: [],
}

describe('simple home', () => {
  it('shows the hero with live counts, the ask box, the apps, recent chats and what is up next', () => {
    const go = vi.fn()
    const openConversation = vi.fn()
    render(
      <HomeSimple
        user={{ name: 'Aamir Hussain' }}
        summary={{ ...SUMMARY, stats: { conversations_week: 17 } }}
        go={go}
        openConversation={openConversation}
        composer={<textarea aria-label="Message JARVIS" />}
        agentCount={27}
      />,
    )
    expect(screen.getByText(/, Aamir$/)).toBeTruthy()
    expect(screen.getByLabelText('Message JARVIS')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Alexa' }))
    expect(go).toHaveBeenCalledWith('alexa')
    fireEvent.click(screen.getByRole('button', { name: /Forward deployed engineer roadmap/ }))
    expect(openConversation).toHaveBeenCalledWith('c1')
    expect(screen.getByRole('button', { name: '27 AI agents' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '2 Open tasks' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '17 Chats this week' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '1 Approvals' }))
    expect(go).toHaveBeenCalledWith('approvals')
    expect(screen.getByText('1 waiting for your approval')).toBeTruthy()
    expect(screen.queryByText(/Show full dashboard/)).toBeNull()
  })

  it('shows a dash for counts until the summary arrives', () => {
    render(<HomeSimple user={{ name: 'A' }} summary={null} go={() => {}} composer={null} agentCount={3} />)
    expect(screen.getByRole('button', { name: '3 AI agents' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '– Open tasks' })).toBeTruthy()
  })

  it('names Autopilot, shows whether the AI is ready and opens the page that fixes it', () => {
    const go = vi.fn()
    const base = { user: { name: 'A' }, summary: SUMMARY, go, composer: null }
    const { rerender } = render(<HomeSimple {...base} llm={{ available: true, model: 'gemini-2.5-flash' }} />)
    expect(screen.getByRole('heading', { name: 'Tell Autopilot what to do' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Ready · AI connected/ })).toBeTruthy()
    rerender(<HomeSimple {...base} llm={{ available: false }} />)
    fireEvent.click(screen.getByRole('button', { name: /Connect an AI model/ }))
    expect(go).toHaveBeenCalledWith('models')
    rerender(<HomeSimple {...base} llm={null} health="offline" />)
    expect(screen.getByRole('button', { name: /Server offline/ })).toBeTruthy()
  })

  it('puts what is late first and says the day in one sentence, from real data only', () => {
    const now = new Date('2026-12-30T10:00:00')
    const summary = {
      ...SUMMARY,
      tasks: {
        open: 4,
        due: [
          { id: '1', title: 'Send invoice', due: '2026-12-29T18:00' },
          { id: '2', title: 'Call Ravi', due: '2026-12-30T12:00' },
          { id: '3', title: 'Any time today', due: '2026-12-30' },
          { id: '4', title: 'Someday', due: 'next week' },
        ],
      },
      jobs: { counts: {}, recent: [{ title: 'Report', status: 'failed', finished_at: '2026-12-30T08:00:00' }] },
    }
    expect(upNext(summary, now).map(([, text]) => text)).toEqual([
      'Late: Send invoice',
      '1 waiting for your approval',
      'Did not finish: Report',
      'Call Ravi · in 2 h',
    ])
    expect(brief(summary, now)).toBe(
      'You have 1 late task, 2 tasks due today, 1 approval waiting and 1 job to look at. Tell me what to do first.',
    )
    expect(brief({ ...SUMMARY, approvals_pending: 0 }, now)).toBe('')
    expect(upNext(null)).toEqual([])
  })

  it('suggests one useful next step and hides apps the account cannot open', () => {
    expect(nextStep({ automations: [] })).toMatchObject({ view: 'jobs' })
    expect(nextStep({ automations: [{ id: 1 }], documents: [] })).toMatchObject({ view: 'knowledge' })
    expect(nextStep({ automations: [{ id: 1 }], documents: [{ id: 1 }] })).toBeNull()
    render(
      <HomeSimple
        user={{ name: 'A', permissions: [] }}
        summary={{ ...SUMMARY, tasks: { open: 0 }, approvals_pending: 0 }}
        go={() => {}}
        composer={null}
      />,
    )
    expect(screen.getByText('You’re all caught up. Nothing is waiting for you.')).toBeTruthy()
    expect(screen.getByText('Get a daily briefing every morning')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'AI Workspace' })).toBeTruthy()
  })
})

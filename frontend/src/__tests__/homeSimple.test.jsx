import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { HomeSimple } from '../views/home/HomeSimple'

const SUMMARY = {
  conversations: [{ id: 'c1', title: 'Forward deployed engineer roadmap', updated_at: new Date().toISOString() }],
  tasks: { open: 2, done: 5 },
  approvals_pending: 1,
  jobs: { counts: { running: 0, queued: 0 } },
  notifications_unread: 0,
  automations: [],
}

describe('simple home', () => {
  it('shows only the ask box, shortcuts, recent chats and what is waiting today', () => {
    const go = vi.fn()
    const openConversation = vi.fn()
    const onFull = vi.fn()
    render(
      <HomeSimple
        user={{ name: 'Aamir Hussain' }}
        summary={SUMMARY}
        go={go}
        openConversation={openConversation}
        composer={<textarea aria-label="Message JARVIS" />}
        onFull={onFull}
      />,
    )
    expect(screen.getByText(/, Aamir$/)).toBeTruthy()
    expect(screen.getByLabelText('Message JARVIS')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Alexa' }))
    expect(go).toHaveBeenCalledWith('alexa')
    fireEvent.click(screen.getByRole('button', { name: /Forward deployed engineer roadmap/ }))
    expect(openConversation).toHaveBeenCalledWith('c1')
    expect(screen.getByText('2 open tasks')).toBeTruthy()
    expect(screen.getByText('1 waiting for your approval')).toBeTruthy()
    expect(screen.queryByText(/running/)).toBeNull() // nothing running: no empty row
    fireEvent.click(screen.getByRole('button', { name: /Show full dashboard/ }))
    expect(onFull).toHaveBeenCalled()
  })
})

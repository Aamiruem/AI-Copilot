import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { UserMessage } from '../components/chat/ChatMessage'

const msg = { id: 1, role: 'user', content: 'Plan my day', created_at: new Date().toISOString() }

describe('edit and resend', () => {
  it('opens a wide box with the cursor at the end and resends on Ctrl+Enter', () => {
    const onEdit = vi.fn()
    const { container } = render(<UserMessage m={msg} canEdit onEdit={onEdit} onZoom={() => {}} initial="A" />)
    fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
    const box = screen.getByRole('textbox', { name: 'Edit your message' })
    expect(container.querySelector('.ac-msg-col.is-editing')).toBeTruthy()
    expect(document.activeElement).toBe(box)
    expect(box.selectionStart).toBe('Plan my day'.length)
    fireEvent.change(box, { target: { value: 'Plan my week' } })
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true })
    expect(onEdit).toHaveBeenCalledWith('Plan my week')
    expect(screen.queryByRole('textbox', { name: 'Edit your message' })).toBeNull()
  })

  it('Esc cancels and an empty message is not sent', () => {
    const onEdit = vi.fn()
    render(<UserMessage m={msg} canEdit onEdit={onEdit} onZoom={() => {}} initial="A" />)
    fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
    const box = screen.getByRole('textbox', { name: 'Edit your message' })
    fireEvent.change(box, { target: { value: '   ' } })
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true })
    expect(onEdit).not.toHaveBeenCalled()
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'Edit your message' })).toBeNull()
  })
})

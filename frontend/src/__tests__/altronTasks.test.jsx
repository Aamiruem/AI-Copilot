import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { LOW_CONFIDENCE, looksMulti, needsConfirm, taskSummary } from '../views/altron/logic'
import { HeardCheck, TaskBoard } from '../views/altron/TaskBoard'

const TASKS = [
  {
    id: 'T1',
    n: 1,
    text: 'research solar panels',
    status: 'failed',
    depends_on: [],
    priority: 'normal',
    reply: 'Failed: timed out',
    verify: 'Not done.',
    ms: 1200,
  },
  {
    id: 'T2',
    n: 2,
    text: 'summarize it',
    status: 'blocked',
    depends_on: ['T1'],
    priority: 'normal',
    reply: 'Not started: it needs task T1, which did not finish.',
    verify: 'Not run: its input task did not finish.',
  },
  {
    id: 'T3',
    n: 3,
    text: 'urgently check the weather',
    status: 'done',
    depends_on: [],
    priority: 'high',
    reply: 'Sunny, 31 °C.',
    verify: 'Done by a built-in skill.',
    ms: 300,
  },
]
const SUMMARY = { done: 1, failed: 1, blocked: 1, total: 3, parallel: 2, sequential: 1 }

describe('ALTRON task board', () => {
  it('shows every task in order with its state, dependency, priority and check', () => {
    render(<TaskBoard tasks={TASKS} summary={SUMMARY} />)
    const items = screen.getAllByRole('listitem')
    expect(items.map((li) => li.querySelector('b').textContent)).toEqual(TASKS.map((t) => t.text))
    expect(screen.getByText('Completed')).toBeTruthy()
    expect(screen.getByText('Failed')).toBeTruthy()
    expect(screen.getByText('Blocked')).toBeTruthy()
    expect(screen.getByText(/After T1 — did not run/)).toBeTruthy()
    expect(screen.getByText('High priority')).toBeTruthy()
    expect(screen.getByText('Done by a built-in skill.')).toBeTruthy()
    expect(
      screen.getByText(
        '1 of 3 completed · 1 failed · 1 blocked · 2 ran at the same time, 1 waited for an earlier task',
      ),
    ).toBeTruthy()
  })

  it('renders nothing for a single-task reply', () => {
    const { container } = render(<TaskBoard tasks={null} />)
    expect(container.innerHTML).toBe('')
  })

  it('summarises a fully parallel run', () => {
    expect(taskSummary({ done: 2, failed: 0, blocked: 0, total: 2, parallel: 2, sequential: 0 })).toBe(
      '2 of 2 completed · all ran at the same time',
    )
    expect(taskSummary({ done: 4, failed: 0, blocked: 0, total: 4, parallel: 1, sequential: 3 })).toBe(
      '4 of 4 completed · ran one after another, in your order',
    )
  })

  it('routes multi-command sentences to the task engine', () => {
    expect(looksMulti('research solar panels then summarize it')).toBe(true)
    expect(looksMulti('open youtube, check the weather')).toBe(true)
    expect(looksMulti('research the best solar panels in India')).toBe(false)
  })
})

describe('ALTRON unclear speech', () => {
  it('asks only when the recogniser reports low confidence', () => {
    expect(needsConfirm(0.3)).toBe(true)
    expect(needsConfirm(LOW_CONFIDENCE)).toBe(false)
    expect(needsConfirm(0.92)).toBe(false)
    expect(needsConfirm(0)).toBe(false) // the browser did not report one
    expect(needsConfirm(undefined)).toBe(false)
  })

  it('confirms, corrects or ignores what it heard', () => {
    const onYes = vi.fn()
    const onEdit = vi.fn()
    const onCancel = vi.fn()
    render(
      <HeardCheck heard={{ text: 'open you tube', conf: 0.42 }} onYes={onYes} onEdit={onEdit} onCancel={onCancel} />,
    )
    expect(screen.getByRole('alertdialog', { name: 'Confirm what you said' })).toBeTruthy()
    expect(screen.getByText('open you tube')).toBeTruthy()
    expect(screen.getByText('Speech confidence 42%')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Yes, do it/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Let me correct it' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ignore it' }))
    expect(onYes).toHaveBeenCalled()
    expect(onEdit).toHaveBeenCalled()
    expect(onCancel).toHaveBeenCalled()
  })
})

import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HISTORY_KEY, clearHistory, loadHistory, saveHistory } from '../lib/vision/engine'
import { UNSURE, answer, describe as describeScene, needsLook } from '../lib/vision/scene'
import { VisionHistory } from '../views/jarvis/Eyes'

const obj = (id, label, score, box = { x: 0.4, y: 0.4, w: 0.2, h: 0.2 }) => ({ id, label, score, box, motion: 'still' })
const state = (objects) => ({ objects, people: 0, hands: [], poses: [], faces: [], events: [], live: true })

afterEach(() => localStorage.clear())

describe('vision: honest descriptions', () => {
  it('never states an uncertain detection as fact', () => {
    const s = state([
      obj(1, 'laptop', 0.92),
      obj(2, 'cell phone', 0.81, { x: 0.7, y: 0.5, w: 0.08, h: 0.1 }),
      obj(3, 'keyboard', 0.77),
      obj(4, 'book', 0.41),
    ])
    const text = describeScene(s)
    expect(text).toMatch(/^I can see a laptop, a mobile phone and a keyboard\./)
    expect(text).toContain("Possibly a book, but I'm not sure.")
    expect(text).toContain("That's three clearly visible objects.")
    expect(UNSURE).toBe(0.6)
    expect(describeScene(state([obj(1, 'cup', 0.3)]))).toMatch(
      /^I can't clearly make out any objects yet\. Possibly a cup/,
    )
  })

  it('sends questions about looks, condition and how things work to the vision model', () => {
    for (const q of [
      'is this object damaged',
      'compare these two objects',
      'explain how this device works',
      'describe the room',
      'what colour is the cup',
    ])
      expect(needsLook(q)).toBe(true)
    for (const q of ['what can you see', 'how many people are there', 'read this']) expect(needsLook(q)).toBe(false)
    const r = answer('Is this object damaged?', state([obj(1, 'laptop', 0.9)]))
    expect(r.actions).toEqual([{ type: 'describe_detail' }])
    expect(answer('detect all objects', state([obj(1, 'laptop', 0.9)])).reply).toContain('a laptop')
  })
})

describe('vision: history on this device', () => {
  it('stores text events only when asked, and deletes them', () => {
    saveHistory({ t: 1, kind: 'object', text: 'Laptop #1 appeared.' })
    expect(JSON.parse(localStorage.getItem(HISTORY_KEY))).toHaveLength(1)
    clearHistory()
    expect(loadHistory()).toEqual([])
  })

  it('lets the user turn history on, see the count and delete it', () => {
    saveHistory({ t: 1, kind: 'object', text: 'Cup #2 appeared.' })
    const updateVision = vi.fn()
    render(<VisionHistory vision={{ keep_history: false }} updateVision={updateVision} />)
    expect(screen.getByText('1 saved event')).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: /Keep vision history on this device/ }))
    expect(updateVision).toHaveBeenCalledWith({ keep_history: true })
    fireEvent.click(screen.getByRole('button', { name: /Delete saved history/ }))
    expect(screen.getByText('0 saved events')).toBeTruthy()
    expect(loadHistory()).toEqual([])
  })
})

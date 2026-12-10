import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useVoiceCommand } from '../lib/useVoiceCommand'

// a stand-in for the browser's speech recognition: the test decides what it "hears"
let rec = null
class FakeRecognition {
  constructor() {
    rec = this
  }
  start() {}
  stop() {
    this.onend?.()
  }
  abort() {}
}
const hear = (transcript) =>
  act(() => rec.onresult({ resultIndex: 0, results: [Object.assign([{ transcript }], { isFinal: true })] }))

afterEach(() => {
  delete window.SpeechRecognition
  rec = null
  vi.useRealTimers()
})

describe('open-mic voice commands', () => {
  it('runs every phrase without a wake word, ignores one-word noise and never obeys its own voice', () => {
    window.SpeechRecognition = FakeRecognition
    const onCommand = vi.fn()
    const { rerender } = renderHook((p) => useVoiceCommand({ onCommand, wakeWord: '', handsFree: true, ...p }), {
      initialProps: { paused: false, minWords: 2 },
    })
    expect(rec).not.toBeNull() // listening started by itself, no button
    hear('hmm')
    expect(onCommand).not.toHaveBeenCalled()
    hear('status report')
    expect(onCommand).toHaveBeenLastCalledWith('status report', 'voice')

    // while the assistant speaks, what the microphone hears is its own voice: dropped
    rerender({ paused: true, minWords: 2 })
    hear('open gmail and check my emails')
    expect(onCommand).toHaveBeenCalledTimes(1)

    // and for a short echo tail after it stops; then the user is heard again
    vi.useFakeTimers()
    rerender({ paused: false, minWords: 2 })
    hear('volume forty please')
    expect(onCommand).toHaveBeenCalledTimes(1)
    act(() => vi.advanceTimersByTime(1000))
    hear('volume forty please')
    expect(onCommand).toHaveBeenLastCalledWith('volume forty please', 'voice')
  })

  it('wake-word mode only acts on phrases that start with the name', () => {
    window.SpeechRecognition = FakeRecognition
    const onCommand = vi.fn()
    renderHook(() => useVoiceCommand({ onCommand, wakeWord: 'ultron', handsFree: true }))
    hear('what a nice day')
    expect(onCommand).not.toHaveBeenCalled()
    hear('hey ultron status report')
    expect(onCommand).toHaveBeenCalledWith('status report', 'voice')
  })
})

import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stillToDo, useVoiceCommand } from '../lib/useVoiceCommand'
import { echoOf } from '../lib/jarvisVoice'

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
const hear = (transcript, confidence) =>
  act(() => rec.onresult({ resultIndex: 0, results: [Object.assign([{ transcript, confidence }], { isFinal: true })] }))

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
    expect(onCommand).toHaveBeenLastCalledWith('status report', 'voice', 1)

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
    expect(onCommand).toHaveBeenLastCalledWith('volume forty please', 'voice', 1)
  })

  it('passes the recogniser confidence along so the page can ask "did you say …?"', () => {
    window.SpeechRecognition = FakeRecognition
    const onCommand = vi.fn()
    renderHook(() => useVoiceCommand({ onCommand, wakeWord: '', handsFree: true }))
    hear('open you tube', 0.41)
    expect(onCommand).toHaveBeenLastCalledWith('open you tube', 'voice', 0.41)
  })

  it('gives the other readings too, and finds the wake word in any of them', () => {
    window.SpeechRecognition = FakeRecognition
    const onCommand = vi.fn()
    renderHook(() => useVoiceCommand({ onCommand, wakeWord: 'skydive', handsFree: true }))
    const phrase = ['hey sky dye open crome', 'hey skydive open chrome'].map((transcript) => ({
      transcript,
      confidence: 0.6,
    }))
    act(() => rec.onresult({ resultIndex: 0, results: [Object.assign(phrase, { isFinal: true })] }))
    expect(onCommand).toHaveBeenCalledWith('open chrome', 'voice', 0.6, ['open chrome', 'hey sky dye open crome'])
  })

  it('wake-word mode only acts on phrases that start with the name', () => {
    window.SpeechRecognition = FakeRecognition
    const onCommand = vi.fn()
    renderHook(() => useVoiceCommand({ onCommand, wakeWord: 'ultron', handsFree: true }))
    hear('what a nice day')
    expect(onCommand).not.toHaveBeenCalled()
    hear('hey ultron status report')
    expect(onCommand).toHaveBeenCalledWith('status report', 'voice', 1)
  })

  it('says which phrase it heard but did not act on in wake-word mode', () => {
    window.SpeechRecognition = FakeRecognition
    const onCommand = vi.fn()
    const onIgnored = vi.fn()
    renderHook(() => useVoiceCommand({ onCommand, onIgnored, wakeWord: 'jarvis', handsFree: true }))
    hear('open youtube')
    expect(onCommand).not.toHaveBeenCalled()
    expect(onIgnored).toHaveBeenCalledWith('open youtube')
    hear('jarvis open youtube')
    expect(onCommand).toHaveBeenCalledWith('open youtube', 'voice', 1)
    expect(onIgnored).toHaveBeenCalledTimes(1)
  })

  it('after the wake word, follow-up phrases need no wake word until a quiet gap', () => {
    vi.useFakeTimers()
    window.SpeechRecognition = FakeRecognition
    const onCommand = vi.fn()
    const { rerender } = renderHook((p) => useVoiceCommand({ onCommand, wakeWord: 'jarvis', handsFree: true, ...p }), {
      initialProps: { paused: false, followUpMs: 8000 },
    })
    hear('random chatter in the room')
    expect(onCommand).not.toHaveBeenCalled()
    hear('hey jarvis what is the weather')
    expect(onCommand).toHaveBeenLastCalledWith('what is the weather', 'voice', 1)
    // JARVIS works and answers; then the user follows up without saying the name
    rerender({ paused: true, followUpMs: 8000 })
    rerender({ paused: false, followUpMs: 8000 })
    act(() => vi.advanceTimersByTime(1000))
    hear('and tomorrow')
    expect(onCommand).toHaveBeenLastCalledWith('and tomorrow', 'voice', 1)
    // after a long silence the conversation is over: the wake word is needed again
    rerender({ paused: true, followUpMs: 8000 })
    rerender({ paused: false, followUpMs: 8000 })
    act(() => vi.advanceTimersByTime(12000))
    hear('this is someone else talking')
    expect(onCommand).toHaveBeenCalledTimes(2)
  })

  it('after the start-up greeting the user can simply answer, no wake word', () => {
    vi.useFakeTimers()
    window.SpeechRecognition = FakeRecognition
    const onCommand = vi.fn()
    const { result, rerender } = renderHook(
      (p) => useVoiceCommand({ onCommand, wakeWord: 'jarvis', handsFree: true, followUpMs: 8000, ...p }),
      { initialProps: { paused: false } },
    )
    act(() => result.current.engage(15000)) // JARVIS is about to speak its briefing
    rerender({ paused: true }) // speaking: its own voice is ignored
    hear('good evening sir jarvis is online')
    expect(onCommand).not.toHaveBeenCalled()
    rerender({ paused: false })
    act(() => vi.advanceTimersByTime(12000)) // still inside the longer 15 s window
    hear('open my calendar')
    expect(onCommand).toHaveBeenLastCalledWith('open my calendar', 'voice', 1)
  })

  it('never lets its own voice (saying its own name) interrupt it or count as a command', () => {
    window.SpeechRecognition = FakeRecognition
    const onCommand = vi.fn()
    const onBargeIn = vi.fn()
    const spoken = 'Good evening, Aamir. Welcome back. JARVIS is online and at your service.'
    const isEcho = (t) => echoOf(t, spoken)
    const { result } = renderHook(() =>
      useVoiceCommand({ onCommand, onBargeIn, isEcho, wakeWord: 'jarvis', handsFree: true, followUpMs: 8000 }),
    )
    const interim = (transcript) =>
      act(() => rec.onresult({ resultIndex: 0, results: [Object.assign([{ transcript }], { isFinal: false })] }))
    interim('jarvis is online and at your service') // the speakers, heard by the microphone
    expect(onBargeIn).not.toHaveBeenCalled()
    expect(result.current.interim).toBe('') // and it is not written into the command box
    hear('welcome back jarvis is online')
    expect(onCommand).not.toHaveBeenCalled()
    interim('jarvis stop') // the user really interrupting
    expect(result.current.interim).toBe('jarvis stop')
    expect(onBargeIn).toHaveBeenCalled()
  })

  it('tells its own words from the user', () => {
    const said = 'Good afternoon, Aamir. JARVIS is online. One moment while I check everything for you.'
    expect(echoOf('jarvis is online one moment', said)).toBe(true)
    expect(echoOf('jarvis stop', said)).toBe(false)
    expect(echoOf('open youtube', said)).toBe(false)
    expect(echoOf('jarvis is online', said, 60000)).toBe(false) // long after it spoke
  })
})

describe('steady microphone', () => {
  const starts = []
  class LoopingRecognition extends FakeRecognition {
    start() {
      starts.push(this)
    }
    abort() {
      setTimeout(() => this.onend?.(), 0) // browsers report the end of an aborted session later
    }
  }
  const setup = (props) => {
    starts.length = 0
    vi.useFakeTimers()
    window.SpeechRecognition = LoopingRecognition
    const seen = []
    const hook = renderHook(
      (p) => {
        const v = useVoiceCommand({ onCommand: vi.fn(), handsFree: true, ...p })
        seen.push(v.listening)
        return v
      },
      { initialProps: props },
    )
    return { ...hook, seen }
  }

  it('starts one new session when the language changes instead of restarting forever', () => {
    const { rerender } = setup({ lang: 'en-IN' })
    rerender({ lang: 'hi-IN' })
    act(() => vi.advanceTimersByTime(5000))
    expect(starts).toHaveLength(2)
  })

  it('keeps showing "listening" while the browser renews a hands-free session', () => {
    const { result, seen } = setup({ lang: 'en-IN' })
    act(() => vi.advanceTimersByTime(6000)) // a normal session: silence, then the browser ends it
    seen.length = 0
    act(() => rec.onend())
    act(() => vi.advanceTimersByTime(300))
    expect(starts).toHaveLength(2)
    expect(result.current.listening).toBe(true)
    expect(seen).not.toContain(false)
  })

  it('slows down when sessions die at once', () => {
    setup({ lang: 'en-IN' })
    for (let t = 0; t < 10000; t += 50) {
      act(() => {
        rec.onerror?.({ error: 'network' })
        if (rec.ended !== true) {
          rec.ended = true
          rec.onend()
        }
        vi.advanceTimersByTime(50)
      })
    }
    expect(starts.length).toBeLessThan(8)
  })

  it('returns to hands-free after a push-to-talk phrase', () => {
    const { result } = setup({ lang: 'en-IN' })
    act(() => result.current.listenOnce())
    expect(result.current.pushing).toBe(true)
    act(() => rec.onend())
    act(() => vi.advanceTimersByTime(300))
    expect(result.current.pushing).toBe(false)
    expect(result.current.listening).toBe(true)
    act(() => result.current.stopListening())
    act(() => vi.advanceTimersByTime(60000))
    expect(result.current.listening).toBe(false)
  })
})

describe('commands done before the phrase is final', () => {
  const words = (transcript, isFinal) =>
    act(() =>
      rec.onresult({ resultIndex: 0, results: [Object.assign([{ transcript, confidence: 0.9 }], { isFinal })] }),
    )
  const start = (early) => {
    vi.useFakeTimers()
    window.SpeechRecognition = FakeRecognition
    const onCommand = vi.fn()
    const hook = renderHook((p) => useVoiceCommand({ onCommand, wakeWord: 'jiwa', handsFree: true, early, ...p }), {
      initialProps: { paused: false },
    })
    return { onCommand, ...hook }
  }
  const said = (fn) => fn.mock.calls.map((c) => c[0])

  it('waits until the words stand still, needs the wake word, and does what follows "and"', () => {
    const { onCommand } = start((t) => /^volume \d\d$/.test(t))
    words('volume 40', false) // no wake word
    act(() => vi.advanceTimersByTime(400))
    expect(onCommand).not.toHaveBeenCalled()
    words('jiwa volume 40', false)
    act(() => vi.advanceTimersByTime(200))
    expect(onCommand).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(150))
    expect(said(onCommand)).toEqual(['volume 40'])
    words('Jiwa volume 40 and open chrome', true)
    expect(said(onCommand)).toEqual(['volume 40', 'open chrome'])
    words('jiwa volume 40', true) // said again later: done again
    expect(said(onCommand)).toEqual(['volume 40', 'open chrome', 'volume 40'])
  })

  it('never takes its own spoken reply for more of the command', () => {
    const { onCommand, rerender } = start(() => true)
    words('jiwa volume 40', false)
    act(() => vi.advanceTimersByTime(400))
    rerender({ paused: true })
    words('jiwa volume 40 volume set to 40%', true)
    expect(said(onCommand)).toEqual(['volume 40'])
  })

  it('knows what is still to do', () => {
    expect(stillToDo('Volume 40%.', 'volume 40')).toBe('')
    expect(stillToDo('mute aur chrome kholo', 'mute')).toBe('chrome kholo')
    expect(stillToDo('volume 100', 'volume 10')).toBe('volume 100')
    expect(stillToDo('mute the tab', 'mute')).toBeNull()
  })
})

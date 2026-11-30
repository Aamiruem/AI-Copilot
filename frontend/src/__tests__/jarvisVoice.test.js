import { describe, expect, it } from 'vitest'
import { BOOST, chunkSentences, speakable } from '../lib/jarvisVoice'

describe('JARVIS voice text pipeline', () => {
  it('strips markdown, code and URLs before speaking', () => {
    expect(speakable('**Done.** See [the docs](https://x.y) or https://a.b\n```js\nx=1\n```')).toBe(
      'Done. See the docs or link (code omitted)',
    )
  })

  it('starts with a short first chunk so speech begins quickly, keeping every word', () => {
    const text =
      'All systems are online. ' +
      'Your calendar is clear until three. '.repeat(8) +
      'Shall I prepare the interview plan now? नमस्ते सर। आप कैसे हैं?'
    const chunks = chunkSentences(text)
    expect(chunks.length).toBeGreaterThan(2)
    expect(chunks[0]).toBe('All systems are online.')
    expect(chunks.every((c) => c.length <= 1400)).toBe(true)
    expect(chunks.join(' ').replace(/\s+/g, ' ')).toBe(text.trim().replace(/\s+/g, ' '))
  })

  it('has increasing loudness boost levels', () => {
    expect(BOOST.normal).toBeLessThan(BOOST.loud)
    expect(BOOST.loud).toBeLessThan(BOOST.max)
  })
})

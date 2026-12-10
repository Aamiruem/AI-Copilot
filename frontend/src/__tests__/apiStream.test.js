import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiStream } from '../lib/api'

const ndjson = (lines) => {
  const enc = new TextEncoder()
  // split mid-line on purpose: the reader must join partial chunks
  const text = lines.map((l) => JSON.stringify(l)).join('\n') + '\n'
  const cut = Math.floor(text.length / 2)
  return new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(enc.encode(text.slice(0, cut)))
        c.enqueue(enc.encode(text.slice(cut)))
        c.close()
      },
    }),
    { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } },
  )
}

afterEach(() => vi.restoreAllMocks())

describe('apiStream', () => {
  it('delivers deltas and resets in order and resolves with the final result', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      ndjson([
        { type: 'delta', text: 'Hel' },
        { type: 'reset' },
        { type: 'delta', text: 'Hello ' },
        { type: 'delta', text: 'Sir.' },
        { type: 'done', result: { reply: 'Hello Sir.' } },
      ]),
    )
    const seen = []
    const r = await apiStream('/api/jarvis/ask/stream', { text: 'hi' }, { onEvent: (e) => seen.push(e.type) })
    expect(seen).toEqual(['delta', 'reset', 'delta', 'delta'])
    expect(r).toEqual({ reply: 'Hello Sir.' })
  })

  it('falls back to the plain endpoint on an older server', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"detail":"Not Found"}', { status: 404 }))
    const r = await apiStream('/api/jarvis/ask/stream', {}, { fallback: async () => ({ reply: 'plain' }) })
    expect(r).toEqual({ reply: 'plain' })
  })

  it('reports a server error line', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(ndjson([{ type: 'error', detail: 'JARVIS hit an error' }]))
    await expect(apiStream('/x', {})).rejects.toThrow('JARVIS hit an error')
  })
})

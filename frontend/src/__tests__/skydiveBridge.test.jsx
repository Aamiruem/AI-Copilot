import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { listenToSkydive, skydiveCalls } from '../views/skydive/skydiveBridge'
import { SkydiveOS } from '../views/skydive/SkydiveOS'

vi.mock('../lib/api', async (original) => ({ ...(await original()), api: vi.fn() }))

const ORIGIN = 'http://127.0.0.1:8010'
const POST = {
  id: 'p1',
  platform: 'x',
  platform_name: 'X',
  caption: 'Hello',
  status: 'pending_approval',
  status_label: 'Waiting',
}
const sent = () => api.mock.calls.map(([url, init]) => `${init?.method || 'GET'} ${url}`)

beforeEach(() => api.mockReset())
afterEach(() => vi.unstubAllGlobals())

it('publishes only after the person confirms', async () => {
  const confirm = vi.fn().mockResolvedValue(false)
  const calls = skydiveCalls({ confirm })
  expect(await calls.send({ platform: 'x', caption: 'Hello', when: 'now' })).toEqual({ cancelled: true })
  expect(api).not.toHaveBeenCalled()

  confirm.mockResolvedValue(true)
  api.mockImplementation(async (url) => {
    if (url === '/api/social/posts') return [POST]
    if (url.endsWith('/approve')) return { ...POST, status: 'approved' }
    return { ...POST, status: 'success', status_label: 'SUCCESS' }
  })
  const r = await calls.send({ platform: 'x', caption: 'Hello', when: 'now' })
  expect(r.post.status).toBe('success')
  expect(sent()).toEqual([
    'POST /api/social/posts',
    'POST /api/social/posts/p1/approve',
    'POST /api/social/posts/p1/publish',
  ])
  expect(confirm.mock.calls[1][0].body).toContain('Hello')
})

it('saves for approval without publishing, and schedules at the chosen time', async () => {
  const confirm = vi.fn().mockResolvedValue(true)
  const calls = skydiveCalls({ confirm })
  api.mockResolvedValue([POST])
  await calls.send({ platform: 'x', caption: 'Hello', when: '' })
  expect(confirm).not.toHaveBeenCalled()
  expect(sent()).toEqual(['POST /api/social/posts'])

  api.mockReset()
  api.mockImplementation(async (url) => (url === '/api/social/posts' ? [POST] : { ...POST, status: 'scheduled' }))
  const at = '2099-01-01T10:00:00.000Z'
  expect((await calls.send({ platform: 'x', caption: 'Hello', when: at })).post.status).toBe('scheduled')
  expect(api.mock.calls[0][1].json.planned_at).toBe(at)
  expect(sent()).toEqual(['POST /api/social/posts', 'POST /api/social/posts/p1/approve'])
})

it('ignores other windows and addresses, and unknown requests', async () => {
  const frame = { postMessage: vi.fn() }
  const hello = vi.fn().mockResolvedValue({ ok: true })
  const stop = listenToSkydive({ frame: () => frame, origin: ORIGIN, calls: { hello } })
  const say = (origin, source, data) => {
    const e = new MessageEvent('message', { data, origin })
    Object.defineProperty(e, 'source', { value: source })
    window.dispatchEvent(e)
  }
  say('https://other.example', frame, { skydive: 1, id: 1, call: 'hello' })
  say(ORIGIN, { postMessage: vi.fn() }, { skydive: 1, id: 2, call: 'hello' })
  expect(hello).not.toHaveBeenCalled()
  say(ORIGIN, frame, { skydive: 1, id: 3, call: 'constructor' })
  say(ORIGIN, frame, { skydive: 1, id: 4, call: 'hello' })
  await waitFor(() => expect(frame.postMessage).toHaveBeenCalledTimes(2))
  const answers = Object.fromEntries(frame.postMessage.mock.calls.map(([m, to]) => [m.id, [m.ok, to]]))
  expect(answers).toEqual({ 3: [false, ORIGIN], 4: [true, ORIGIN] })
  stop()
})

it('asks in the Autopilot page itself when Skydive wants to publish', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({}))
  render(<SkydiveOS go={vi.fn()} />)
  const frame = await screen.findByTitle('SkyDive on this PC')
  const reply = vi.spyOn(frame.contentWindow, 'postMessage').mockImplementation(() => {})
  const e = new MessageEvent('message', {
    data: { skydive: 1, id: 9, call: 'send', args: { platform: 'x', caption: 'My words', when: 'now' } },
    origin: ORIGIN,
  })
  Object.defineProperty(e, 'source', { value: frame.contentWindow })
  act(() => void window.dispatchEvent(e))
  expect(await screen.findByRole('alertdialog')).toHaveTextContent('My words')
  fireEvent.click(screen.getByText('Cancel'))
  await waitFor(() => expect(reply).toHaveBeenCalled())
  expect(reply.mock.calls[0][0]).toMatchObject({ id: 9, ok: true, result: { cancelled: true } })
  expect(api).not.toHaveBeenCalled()
})

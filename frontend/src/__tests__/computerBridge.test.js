import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', async (orig) => ({
  ...(await orig()),
  api: vi.fn(async () => ({ enabled: false, local: false, reason: 'This is the online site' })),
  freshAccessToken: vi.fn(async () => 'token-0123456789'),
  getApiBase: () => 'https://aamir-ai-api.onrender.com',
}))

const { computerStatus, launchOnPc, pcViaBridge } = await import('../lib/computer')

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })

describe('computer control on the online site', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('uses the PC bridge on this computer, signed in, when the server cannot reach the PC', async () => {
    const fetch = vi.fn(async (url) =>
      url.endsWith('/computer/status') ? reply({ enabled: true, local: true, apps: ['notepad'] }) : reply({ ok: true }),
    )
    vi.stubGlobal('fetch', fetch)
    const s = await computerStatus()
    expect(s.enabled).toBe(true)
    expect(pcViaBridge()).toBe(true)
    await launchOnPc('notepad')
    const [url, opts] = fetch.mock.calls.at(-1)
    expect(url).toBe('http://127.0.0.1:8765/bridge/desk/computer/launch')
    expect(opts.headers.Authorization).toBe('Bearer token-0123456789')
    expect(JSON.parse(opts.body)).toEqual({ app: 'notepad' })
  })

  it('says why when the bridge is missing or refuses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    const down = await computerStatus()
    expect(down.enabled).toBe(false)
    expect(pcViaBridge()).toBe(false)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply({ detail: 'Your role cannot run desktop agents. Ask an admin.' }, 403)),
    )
    const refused = await computerStatus()
    expect(refused.bridgeReason).toMatch(/role/)
  })
})

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({ api: vi.fn() }))
vi.mock('../lib/toast', () => ({ toast: { ok: vi.fn(), err: vi.fn() } }))

import { api } from '../lib/api'
import { PcIntel } from '../views/jarvis/PcIntel'

afterEach(() => vi.mocked(api).mockReset())

const LIVE = {
  at: '2026-12-06T07:00:00Z',
  cpu: { percent: 22.4, per_core: [20, 25, 21, 24], mhz: 1190 },
  mem: { percent: 88, used_gb: 10.4, available_gb: 1.4, total_gb: 11.8, swap_percent: 5, swap_used_gb: 0.2 },
  system_disk: { mount: 'C:\\', percent: 97, free_gb: 7.2, total_gb: 220.3 },
  volumes: [],
  net: { rx_kbps: 1500, tx_kbps: 40 },
  gpu: { util: 3 },
  battery: { percent: 96, plugged: true, minutes_left: null },
  uptime_h: 30.5,
  processes: 312,
}
const PROCS = {
  count: 312,
  programs: 90,
  by_cpu: [{ name: 'python.exe', cpu: 11.5, mem_mb: 55, count: 2 }],
  by_mem: [{ name: 'chrome.exe', cpu: 2, mem_mb: 1956, count: 24 }],
}
const SPECS = {
  manufacturer: 'Dell Inc.',
  model: 'Inspiron 3501',
  hostname: 'desk',
  os: { name: 'Microsoft Windows 11 Home', build: '26300', arch: '64-bit' },
  cpu: { name: 'Intel Core i3-1005G1', cores: 2, threads: 4, max_mhz: 1190 },
  gpus: [{ name: 'Intel UHD Graphics', shared: true, vram_gb: 1, resolution: '1920 × 1080', refresh_hz: 60 }],
  ram: { total_gb: 11.8, modules: [] },
  drives: [{ name: 'NVMe KIOXIA', size_gb: 238, type: 'SSD', health: 'Healthy' }],
  volumes: [{ mount: 'C:\\', free_gb: 7.2, total_gb: 220.3 }],
  board: {},
  bios: {},
  audio: [{ name: 'Realtek Audio' }],
  cameras: [],
  boot_time: '2026-12-05T01:00:00Z',
  source: 'cim',
}
const ANALYSIS = {
  findings: [
    { level: 'high', title: 'System drive almost full', text: 'C:\\ is 97% full (7.2 GB free).', kind: 'fact' },
    { level: 'medium', title: 'Many startup apps', text: '10 programs start with Windows.', kind: 'suggestion' },
  ],
}
const HISTORY = {
  points: [
    { at: '2026-12-06T06:58:00Z', cpu: 30, mem: 80, gpu: null, top_app: 'chrome.exe' },
    { at: '2026-12-06T06:59:00Z', cpu: 50, mem: 82, gpu: null, top_app: 'Code.exe' },
  ],
  busiest_apps: [{ name: 'chrome.exe', samples: 1 }],
}
const STARTUP = {
  supported: true,
  count: 1,
  apps: [{ name: 'Teams', program: 'ms-teams.exe', where: 'Registry (you)' }],
}

function routes(status) {
  vi.mocked(api).mockImplementation(async (path, opts) => {
    if (path === '/api/jarvis/pc/status') return status
    if (path === '/api/jarvis/pc/overview') return { live: LIVE, processes: PROCS }
    if (path.startsWith('/api/jarvis/pc/specs')) return SPECS
    if (path === '/api/jarvis/pc/analyze') return ANALYSIS
    if (path.startsWith('/api/jarvis/pc/history')) return HISTORY
    if (path === '/api/jarvis/pc/startup') return STARTUP
    if (path === '/api/jarvis/ask') return { reply: `answer to ${opts.json.text}`, intent: 'pc_ram' }
    throw new Error(`unexpected ${path}`)
  })
}

const HOSTED = { enabled: false, hosted: true, reason: "I'm connected to a hosted server, so I can't see your PC." }
const BRIDGE_DATA = {
  '/bridge/pc/status': { enabled: true, bridge: true, hosted: false, sampling: true, interval_s: 60 },
  '/bridge/pc/overview': { live: LIVE, processes: PROCS },
  '/bridge/pc/specs': SPECS,
  '/bridge/pc/analyze': ANALYSIS,
  '/bridge/pc/history': HISTORY,
  '/bridge/pc/startup': STARTUP,
}
function bridge(up) {
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) => {
      calls.push(url)
      if (!up) throw new TypeError('Failed to fetch')
      const u = new URL(url)
      if (u.pathname === '/bridge/pc/answer') return Response.json({ reply: 'You have 1.4 GB of RAM free.' })
      return Response.json(BRIDGE_DATA[u.pathname])
    }),
  )
  return calls
}

describe('PC Intelligence', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('explains why it is off instead of showing empty numbers', async () => {
    routes({ enabled: false, hosted: false, reason: 'PC Intelligence is switched off (JARVIS_PC_INSIGHT=false).' })
    const calls = bridge(true)
    render(<PcIntel />)
    expect(await screen.findByText(/isn't available here/)).toBeTruthy()
    expect(screen.getByText(/switched off/)).toBeTruthy()
    expect(vi.mocked(api).mock.calls.every(([p]) => p === '/api/jarvis/pc/status')).toBe(true)
    expect(calls).toHaveLength(0) // a backend on this PC answers for itself: no bridge lookup
  })

  it('on a hosted server, reads this PC through the local bridge and answers PC questions from it', async () => {
    routes(HOSTED)
    const calls = bridge(true)
    const speak = vi.fn()
    render(<PcIntel jv={{ speak }} />)
    expect(await screen.findByText('88%')).toBeTruthy()
    expect(screen.getByText(/via the PC bridge on this computer/)).toBeTruthy()
    expect(calls.every((u) => u.startsWith('http://127.0.0.1:8765/bridge/pc/'))).toBe(true)
    expect(vi.mocked(api).mock.calls.map(([p]) => p)).toEqual(['/api/jarvis/pc/status'])
    fireEvent.click(await screen.findByRole('button', { name: 'How much RAM is available?' }))
    await waitFor(() => expect(speak).toHaveBeenCalledWith('You have 1.4 GB of RAM free.'))
  })

  it('on a hosted server without the bridge, shows the one-time setup', async () => {
    routes(HOSTED)
    bridge(false)
    render(<PcIntel />)
    expect(await screen.findByText('Connect this PC')).toBeTruthy()
    expect(screen.getByText(/install-pc-bridge\.ps1/)).toBeTruthy()
    expect(screen.getByText(/connects by itself as soon as it starts/)).toBeTruthy()
  })

  it('shows measured tiles, findings, history, hardware and startup apps', async () => {
    routes({ enabled: true, sampling: true, interval_s: 60 })
    render(<PcIntel />)
    expect(await screen.findByText('88%')).toBeTruthy() // memory tile
    expect(screen.getByText('1.4 GB free', { exact: false })).toBeTruthy()
    expect(screen.getAllByText('High').length).toBeGreaterThan(0) // status is a word, not colour alone
    expect(await screen.findByText('System drive almost full')).toBeTruthy()
    expect(screen.getByText('Measured')).toBeTruthy()
    expect(screen.getByText('Suggestion')).toBeTruthy()
    expect(await screen.findByText(/avg 40% · max 50%/)).toBeTruthy() // CPU trend summary
    expect(await screen.findByText(/Intel Core i3-1005G1 · 2 cores \/ 4 threads/)).toBeTruthy()
    expect(await screen.findByText('ms-teams.exe')).toBeTruthy() // explorer opens on startup apps
    fireEvent.click(screen.getByRole('button', { name: 'Memory', pressed: false }))
    expect(screen.getByText('1,956 MB')).toBeTruthy()
  })

  it('asks JARVIS and speaks the measured answer', async () => {
    routes({ enabled: true, sampling: true, interval_s: 60 })
    const speak = vi.fn()
    render(<PcIntel jv={{ speak }} />)
    fireEvent.click(await screen.findByRole('button', { name: 'How much RAM is available?' }))
    await waitFor(() => expect(speak).toHaveBeenCalledWith('answer to How much RAM is available?'))
    expect(screen.getByText('answer to How much RAM is available?')).toBeTruthy()
  })
})

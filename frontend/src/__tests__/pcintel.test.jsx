import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({ api: vi.fn() }))
vi.mock('../lib/computer', () => ({
  computerStatus: vi.fn(async () => ({ enabled: true })),
  closeProgram: vi.fn(async () => ({ closed: true, text: 'Closed SSMS.exe, freeing about 500 MB of memory.' })),
  launchOnPc: vi.fn(async () => ({ ok: true })),
  largestFiles: vi.fn(async () => ({
    text: 'The largest files in Downloads:',
    items: [{ name: 'a.iso', meta: '4 GB' }],
  })),
}))
vi.mock('../lib/toast', () => ({ toast: { ok: vi.fn(), err: vi.fn() } }))

import { api } from '../lib/api'
import { closeProgram, computerStatus, launchOnPc } from '../lib/computer'
import { ownBrowser, readingsText } from '../views/jarvis/PcHealth'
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
  by_mem: [
    { name: 'chrome.exe', cpu: 2, mem_mb: 1956, count: 24, closable: true },
    { name: 'SSMS.exe', cpu: 0, mem_mb: 568, count: 1, closable: true },
    { name: 'svchost.exe', cpu: 0, mem_mb: 400, count: 90, closable: false },
  ],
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
  score: 65,
  verdict: 'Fine, with a few things to fix',
  findings: [
    {
      level: 'high',
      title: 'System drive almost full',
      text: 'C:\\ is 97% full (7.2 GB free).',
      kind: 'fact',
      fixes: [
        { kind: 'open', app: 'storage', label: 'Open Storage settings' },
        { kind: 'files', folder: 'downloads', label: 'Show my largest downloads' },
      ],
    },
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
const WATCH = {
  rules: [{ id: 'disk', label: 'System drive is 90% full or more', minutes: 0, on: true, active: true }],
  events: [{ at: '2026-12-06T06:00:00Z', rule: 'disk', title: 'Drive', text: 'The system drive is 97% full.' }],
}
const STARTUP = {
  supported: true,
  count: 1,
  apps: [{ name: 'Teams', program: 'ms-teams.exe', where: 'Registry (you)' }],
}

let watchOn = true
function routes(status) {
  watchOn = true
  vi.mocked(api).mockImplementation(async (path, opts) => {
    if (path === '/api/jarvis/pc/status') return status
    if (path === '/api/jarvis/pc/overview') return { live: LIVE, processes: PROCS }
    if (path.startsWith('/api/jarvis/pc/specs')) return SPECS
    if (path === '/api/jarvis/pc/analyze') return ANALYSIS
    if (path.startsWith('/api/jarvis/pc/history')) return HISTORY
    if (path === '/api/jarvis/pc/startup') return STARTUP
    if (path === '/api/jarvis/pc/watch') {
      if (opts?.json) watchOn = opts.json.on
      return { ...WATCH, rules: [{ ...WATCH.rules[0], on: watchOn }] }
    }
    if (path.startsWith('/api/jarvis/pc/answer'))
      return { reply: path.includes('storage') ? 'C: has 7.2 GB free.' : null }
    if (path === '/api/jarvis/pc/explain') return { reply: `because of ${opts.json.readings.match(/chrome\.exe/)[0]}` }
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
  '/bridge/pc/watch': WATCH,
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
    fireEvent.click(await screen.findByRole('button', { name: 'How much storage is remaining?' }))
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

  const ON = { enabled: true, sampling: true, interval_s: 60 }

  it('shows the health check, measured tiles, programs and history, and details only when opened', async () => {
    routes(ON)
    render(<PcIntel />)
    expect(await screen.findByText('88%')).toBeTruthy() // memory tile
    expect(await screen.findByText('Fine, with a few things to fix: 2 things to look at')).toBeTruthy()
    expect(screen.getByText('65')).toBeTruthy()
    expect(screen.getAllByText('High').length).toBeGreaterThan(0) // status is a word, not colour alone
    expect(screen.getByText('System drive almost full')).toBeTruthy()
    expect(await screen.findByText(/avg 40% · max 50%/)).toBeTruthy() // CPU trend summary
    expect(screen.queryByText('Graphics', { selector: 'figcaption b' })).toBeNull() // no graphics samples, no empty chart
    expect(screen.getByText(/1,956 MB/)).toBeTruthy()
    const asked = () => vi.mocked(api).mock.calls.some(([p]) => p === '/api/jarvis/pc/startup')
    expect(asked()).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: /More details/ }))
    expect(await screen.findByText('ms-teams.exe')).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: 'Hardware' }))
    expect(screen.getByText(/Intel Core i3-1005G1 · 2 cores \/ 4 threads/)).toBeTruthy()
  })

  it('answers from the readings first, and gives why-questions to the AI with the readings', async () => {
    routes(ON)
    const speak = vi.fn()
    render(<PcIntel jv={{ speak }} />)
    await screen.findByText('88%')
    fireEvent.click(screen.getByRole('button', { name: 'How much storage is remaining?' }))
    expect(await screen.findByText('C: has 7.2 GB free.')).toBeTruthy()
    expect(screen.getByText('Measured on this PC')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Why is my PC slow?' }))
    expect(await screen.findByText('because of chrome.exe')).toBeTruthy()
    expect(screen.getByText(/AI answer from the readings/)).toBeTruthy()
    expect(speak).toHaveBeenLastCalledWith('because of chrome.exe')
  })

  it('closes a program only after a yes, and never offers Windows programs', async () => {
    routes(ON)
    render(<PcIntel />)
    const button = await screen.findByRole('button', { name: 'Close SQL Server Studio' })
    expect(screen.queryByRole('button', { name: 'Close Windows services' })).toBeNull()
    fireEvent.click(button)
    fireEvent.click(screen.getByRole('button', { name: 'No' }))
    expect(closeProgram).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Question about this PC'), { target: { value: 'close ssms' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, close it' }))
    await waitFor(() => expect(closeProgram).toHaveBeenCalledWith('SSMS.exe'))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  })

  it('opens the right Windows page and lists the largest downloads', async () => {
    routes(ON)
    render(<PcIntel />)
    fireEvent.click(await screen.findByRole('button', { name: 'Open Storage settings' }))
    await waitFor(() => expect(launchOnPc).toHaveBeenCalledWith('storage'))
    fireEvent.click(screen.getByRole('button', { name: 'Show my largest downloads' }))
    expect(await screen.findByText('a.iso')).toBeTruthy()
  })

  it('hides the fix buttons and says why when PC control is off', async () => {
    routes(ON)
    vi.mocked(computerStatus).mockResolvedValueOnce({ enabled: false, reason: 'Control is off.' })
    render(<PcIntel />)
    expect(await screen.findByText(/fix buttons are hidden: Control is off/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Open Storage settings' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Close / })).toBeNull()
  })

  it('switches an auto-watch rule and shows what was noticed', async () => {
    routes(ON)
    render(<PcIntel />)
    const sw = await screen.findByRole('switch', { name: 'System drive is 90% full or more' })
    expect(sw.getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText('The system drive is 97% full.')).toBeTruthy()
    fireEvent.click(sw)
    await waitFor(() => expect(sw.getAttribute('aria-checked')).toBe('false'))
  })

  it('knows its own browser and describes the readings as text', () => {
    expect(ownBrowser('Mozilla Chrome/140 Safari Edg/140')).toBe('msedge.exe')
    expect(ownBrowser('Mozilla Chrome/140 Safari')).toBe('chrome.exe')
    const t = readingsText({ live: LIVE, processes: PROCS, specs: SPECS, analysis: ANALYSIS, history: null })
    expect(t).toContain('memory 88%')
    expect(t).toContain('SSMS.exe 0% CPU 568 MB (can be closed from this page)')
  })
})

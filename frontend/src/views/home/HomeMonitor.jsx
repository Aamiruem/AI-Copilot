// Live system monitoring. Every number is read from the server (/api/control/health, /api/jobs-stats) or the
// browser (network state); anything the server cannot measure says so instead of showing a made-up value.
import { Activity, Cpu, Gauge, HardDrive, MemoryStick, Network, Plug, Server, Sparkles, Wifi } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { Sparkline } from '../../components/Sparkline'
import { Card, ErrorNote, Meter, Pill, Skeleton, bytes } from './kit'

const KEEP = 40 // samples kept for the trend lines (since this page opened)
const rate = (n) => (n == null ? '—' : `${bytes(Math.max(0, Math.round(n)))}/s`)

function useNetworkInfo() {
  const read = () => {
    const c = navigator.connection
    return { online: navigator.onLine, type: c?.effectiveType || '', downlink: c?.downlink, rtt: c?.rtt }
  }
  const [info, setInfo] = useState(read)
  useEffect(() => {
    const update = () => setInfo(read())
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    navigator.connection?.addEventListener?.('change', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
      navigator.connection?.removeEventListener?.('change', update)
    }
  }, [])
  return info
}

export function HomeMonitor({ refresh = 5, feed, go }) {
  const [h, setH] = useState(null)
  const [jobs, setJobs] = useState(null)
  const [error, setError] = useState(null)
  const [latency, setLatency] = useState(null)
  const [hist, setHist] = useState({ cpu: [], mem: [], gpu: [], down: [], up: [] })
  const last = useRef(null)
  const net = useNetworkInfo()

  const load = useCallback(async () => {
    try {
      const t0 = performance.now()
      const [health, stats] = await Promise.all([api('/api/control/health'), api('/api/jobs-stats')])
      setLatency(Math.round(performance.now() - t0))
      const r = health.resources || {}
      const now = Date.now()
      let down = null
      let up = null
      if (r.net && last.current?.net) {
        const dt = (now - last.current.at) / 1000
        down = (r.net.bytes_recv - last.current.net.bytes_recv) / dt
        up = (r.net.bytes_sent - last.current.net.bytes_sent) / dt
      }
      last.current = { at: now, net: r.net }
      const push = (arr, v) => (v == null ? arr : [...arr, v].slice(-KEEP))
      setHist((x) => ({
        cpu: push(x.cpu, r.available ? r.cpu_percent : null),
        mem: push(x.mem, r.available ? r.memory_percent : null),
        gpu: push(x.gpu, r.gpu?.available ? r.gpu.percent : null),
        down: push(x.down, down),
        up: push(x.up, up),
      }))
      setH(health)
      setJobs(stats)
      setError(null)
    } catch (e) {
      setError(e)
      setLatency(null)
    }
  }, [])
  useEffect(() => {
    void load()
    const id = setInterval(() => document.visibilityState === 'visible' && void load(), Math.max(3, refresh) * 1000)
    return () => clearInterval(id)
  }, [load, refresh])

  const r = h?.resources || {}
  const gpu = r.gpu || {}
  const lastOf = (a) => (a.length ? a[a.length - 1] : null)
  const trend = (a, label) =>
    a.length > 1 ? (
      <span
        className="jh-trend"
        title={`${label}: low ${Math.round(Math.min(...a))}, high ${Math.round(Math.max(...a))}, last ${Math.round(a[a.length - 1])} (${a.length} readings since you opened this page)`}
      >
        <Sparkline data={a} color="var(--jh-cyan)" height={30} />
      </span>
    ) : null
  const workersUp = (h?.workers || []).filter((w) => w.state === 'running').length
  return (
    <Card
      id="jh-monitor"
      title="Live system monitoring"
      icon={Gauge}
      sub={
        h
          ? `Read from the server every ${Math.max(3, refresh)} s · last ${new Date(h.checked_at).toLocaleTimeString()}`
          : 'Connecting to the server…'
      }
      actions={
        <button className="jh-btn ghost sm" onClick={() => go('control')}>
          Full health view
        </button>
      }
    >
      <ErrorNote error={error} onRetry={load} />
      {!h && !error ? (
        <Skeleton rows={4} height={26} />
      ) : h ? (
        <>
          <div className="jh-monitor-grid">
            <div className="jh-stat">
              <Cpu size={16} aria-hidden="true" />
              <Meter
                label={r.available ? `CPU · ${r.cpu_count} cores` : 'CPU'}
                value={r.cpu_percent}
                unavailable={!r.available}
                detail={!r.available ? r.reason || 'Not measured on this server' : null}
              />
              {trend(hist.cpu, 'CPU %')}
            </div>
            <div className="jh-stat">
              <MemoryStick size={16} aria-hidden="true" />
              <Meter
                label="RAM"
                value={r.memory_percent}
                unavailable={!r.available}
                detail={
                  r.available
                    ? `${(r.memory_used_mb / 1024).toFixed(1)} of ${(r.memory_total_mb / 1024).toFixed(1)} GB`
                    : 'Not measured on this server'
                }
              />
              {trend(hist.mem, 'RAM %')}
            </div>
            <div className="jh-stat">
              <Sparkles size={16} aria-hidden="true" />
              <Meter
                label={gpu.available ? `GPU · ${gpu.name}` : 'GPU'}
                value={gpu.percent}
                unavailable={!gpu.available}
                detail={
                  gpu.available
                    ? `${(gpu.memory_used_mb / 1024).toFixed(1)} of ${(gpu.memory_total_mb / 1024).toFixed(1)} GB VRAM`
                    : gpu.reason || 'No GPU reading on this server'
                }
              />
              {trend(hist.gpu, 'GPU %')}
            </div>
            <div className="jh-stat">
              <HardDrive size={16} aria-hidden="true" />
              <Meter
                label="Storage"
                value={r.disk_percent}
                unavailable={!r.available}
                detail={
                  r.available
                    ? `${r.disk_free_gb} GB free${r.disk_total_gb ? ` of ${r.disk_total_gb} GB` : ''}`
                    : 'Not measured on this server'
                }
              />
            </div>
          </div>
          <div className="jh-status-grid">
            <div>
              <Wifi size={15} aria-hidden="true" />
              <span>Network</span>
              <Pill tone={net.online ? 'ok' : 'bad'}>{net.online ? 'Online' : 'Offline'}</Pill>
              <small className="jh-muted">
                {[
                  net.type && `${net.type.toUpperCase()}`,
                  net.downlink && `${net.downlink} Mb/s`,
                  r.net && hist.down.length ? `server ↓ ${rate(lastOf(hist.down))} ↑ ${rate(lastOf(hist.up))}` : '',
                ]
                  .filter(Boolean)
                  .join(' · ') || 'Browser reports no connection details'}
              </small>
            </div>
            <div>
              <Server size={15} aria-hidden="true" />
              <span>Backend</span>
              <Pill tone={h.status === 'ok' ? 'ok' : h.status === 'halted' ? 'warn' : 'bad'}>
                {h.status === 'ok' ? 'Connected' : h.status === 'halted' ? 'Halted' : 'Degraded'}
              </Pill>
              <small className="jh-muted">
                {latency != null ? `${latency} ms round trip` : '—'} · database{' '}
                {h.database.ok ? `${h.database.latency_ms} ms` : 'unreachable'}
              </small>
            </div>
            <div>
              <Sparkles size={15} aria-hidden="true" />
              <span>AI model</span>
              <Pill tone={h.llm.available ? 'ok' : 'warn'}>{h.llm.available ? 'Ready' : 'Demo mode'}</Pill>
              <small className="jh-muted">
                {h.llm.available ? `${h.llm.provider} · ${h.llm.model}` : 'No model configured'}
              </small>
            </div>
            <div>
              <Plug size={15} aria-hidden="true" />
              <span>API & live events</span>
              <Pill tone={feed === 'live' ? 'ok' : 'warn'}>{feed === 'live' ? 'Streaming' : 'Polling only'}</Pill>
              <small className="jh-muted">
                REST API answered · live event stream{' '}
                {feed === 'live' ? 'connected' : 'reconnecting — pages refresh on a timer'}
              </small>
            </div>
            <div>
              <Network size={15} aria-hidden="true" />
              <span>Active processes</span>
              <Pill tone={workersUp ? 'ok' : 'warn'}>
                {workersUp}/{h.workers.length} workers
              </Pill>
              <small className="jh-muted">
                {r.process_count != null ? `${r.process_count} processes on the server` : 'Process count not available'}
              </small>
            </div>
            <div>
              <Activity size={15} aria-hidden="true" />
              <span>Running tasks</span>
              <Pill tone={jobs?.running_now ? 'info' : 'off'}>{jobs?.running_now ?? 0} running</Pill>
              <small className="jh-muted">
                {(jobs?.by_status?.queued || 0) + (jobs?.by_status?.paused || 0)} waiting · server limit{' '}
                {jobs?.concurrency ?? '—'} at once
              </small>
            </div>
          </div>
        </>
      ) : null}
    </Card>
  )
}

// ALTRON's Speed tab: live readings of this PC, what makes it slow, and what ALTRON may do about it. Nothing is closed
// or deleted here before the owner says yes (`confirm` opens the same question as every other step).
import { Eraser, Gauge, Loader2, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { closeProgram, diagnosePc, onPc } from '../../lib/computer'
import { pcGet } from '../../lib/pcSource'
import { joinList } from '../../lib/vision/scene'
import { currentBrowserExe, programName } from './logic'

const EVERY = 3000
const size = (mb) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`)
const rate = (kbps) =>
  kbps == null ? 'measuring' : kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} Mbps` : `${Math.round(kbps)} kbps`
const temp = (sure) => onPc('/temp', { method: 'POST', json: { sure }, timeout: 300000 })

/** The check behind the button and the words "speed up my PC". Lives in the page, so both show the same result. */
export function useSpeed(confirm) {
  const [busy, setBusy] = useState(false)
  const [found, setFound] = useState(null) // { cpu, mem, findings, programs, temp }
  const [did, setDid] = useState([])

  const check = useCallback(async () => {
    setBusy(true)
    try {
      const [d, t] = await Promise.all([diagnosePc(), temp(false).catch(() => null)])
      const mine = currentBrowserExe()
      const programs = (d.closable || []).filter((g) => g.name.toLowerCase() !== mine && g.mem_mb >= 200).slice(0, 3)
      const ask = t && !t.done ? t.ask : ''
      setFound({ cpu: d.cpu, mem: d.mem.percent, findings: d.findings || [], programs, temp: ask })
      const can = [
        ...(programs.length ? [`close ${programs.map((g) => programName(g.name)).join(' or ')}`] : []),
        ...(ask ? ['clear the old temporary files'] : []),
      ]
      return `The processor is ${Math.round(d.cpu)}% busy and memory is ${Math.round(d.mem.percent)}% full. ${
        can.length ? `I can ${joinList(can)}. Tell me which.` : 'I found nothing to close or clear.'
      }`
    } finally {
      setBusy(false)
    }
  }, [])

  const clear = () =>
    confirm(found.temp, async () => {
      const { say } = await temp(true)
      setFound((f) => f && { ...f, temp: '' })
      setDid((l) => [...l, say])
      return say
    })
  const close = (name) =>
    confirm(`Close ${programName(name)}. It can still ask you to save`, async () => {
      const r = await closeProgram(name)
      if (r.closed) setFound((f) => f && { ...f, programs: f.programs.filter((g) => g.name !== name) })
      setDid((l) => [...l, r.text])
      return r.text
    })
  return { busy, found, did, check, clear, close }
}

function Meter({ label, value, note }) {
  const known = value != null
  return (
    <div className={`al-meter ${known && value >= 90 ? 'high' : known && value >= 75 ? 'warm' : ''}`}>
      <span>{label}</span>
      <b>{known ? `${Math.round(value)}%` : 'Not measured'}</b>
      <i>
        <i style={{ transform: `scaleX(${known ? Math.min(100, value) / 100 : 0})` }} />
      </i>
      <small>{note}</small>
    </div>
  )
}

export function Speed({ speed, enabled, reason, speak }) {
  const [now, setNow] = useState(null)
  const [error, setError] = useState('')
  const first = useRef(null) // the reading when the tab was opened
  useEffect(() => {
    if (!enabled) return undefined
    let on = true
    let timer = 0
    const read = async () => {
      if (!document.hidden)
        try {
          const r = await pcGet('/api/jarvis/pc/overview')
          if (!on) return
          first.current ??= r.live.mem.percent
          setNow(r)
          setError('')
        } catch (e) {
          if (on) setError(e.message)
        }
      if (on) timer = setTimeout(read, EVERY)
    }
    void read()
    return () => {
      on = false
      clearTimeout(timer)
    }
  }, [enabled])

  if (!enabled)
    return (
      <div className="al-speed">
        <h2>Speed</h2>
        <p>{reason || 'I can measure only your own Windows PC. Start the PC bridge on it.'}</p>
      </div>
    )
  const live = now?.live
  const { busy, found, did } = speed
  const mine = currentBrowserExe()
  const run = () => speed.check().then(speak, (e) => setError(e.message))
  return (
    <div className="al-speed">
      <header>
        <h2>Speed</h2>
        <button className="al-primary" onClick={run} disabled={busy}>
          {busy ? <Loader2 size={17} className="al-spin" /> : <Gauge size={17} />}
          {busy ? 'Measuring…' : 'Speed up my PC'}
        </button>
      </header>
      {error && <p className="al-error">{error}</p>}
      <div className="al-meters">
        <Meter
          label="Processor"
          value={live?.cpu.percent}
          note={live ? `${live.cpu.per_core.length} cores, ${live.processes} processes` : 'Reading…'}
        />
        <Meter
          label="Memory"
          value={live?.mem.percent}
          note={live ? `${live.mem.available_gb} GB free of ${live.mem.total_gb} GB` : 'Reading…'}
        />
        <Meter
          label="Graphics"
          value={live?.gpu?.util}
          note={live?.gpu?.vram_total_gb ? `${live.gpu.vram_used_gb} of ${live.gpu.vram_total_gb} GB used` : 'Load now'}
        />
        <Meter
          label={`Disk ${live?.system_disk?.mount || ''}`}
          value={live?.system_disk?.percent}
          note={live?.system_disk ? `${live.system_disk.free_gb} GB free` : 'Reading…'}
        />
      </div>
      {live && (
        <p className="al-sub">
          Internet: {rate(live.net.rx_kbps)} down, {rate(live.net.tx_kbps)} up.
          {live.battery
            ? ` Battery ${live.battery.percent}%${live.battery.plugged ? ', charging or plugged in' : ''}.`
            : ''}
        </p>
      )}

      {found && (
        <section aria-label="What I can do now">
          <h3>What I can do now</h3>
          <ul className="al-gains">
            {found.programs.map((g) => (
              <li key={g.name}>
                <span>
                  <b>{programName(g.name)}</b> uses {size(g.mem_mb)}
                </span>
                <button onClick={() => speed.close(g.name)}>
                  <X size={15} /> Close
                </button>
              </li>
            ))}
            {found.temp && (
              <li>
                <span>{found.temp}.</span>
                <button onClick={speed.clear}>
                  <Eraser size={15} /> Clear
                </button>
              </li>
            )}
            {!found.programs.length && !found.temp && <li>Nothing to close or clear.</li>}
          </ul>
          {found.findings.map((f) => (
            <p key={f.text}>{f.text}</p>
          ))}
        </section>
      )}
      {did.length > 0 && (
        <section aria-label="Done">
          <h3>Done</h3>
          {did.map((t, i) => (
            <p key={i}>{t}</p>
          ))}
          {live && (
            <p>
              Memory was {first.current}% full when you opened this tab. It is {live.mem.percent}% now.
            </p>
          )}
        </section>
      )}

      {now && (
        <section>
          <h3>Programs using the most memory</h3>
          <table>
            <thead>
              <tr>
                <th>Program</th>
                <th>Memory</th>
                <th>Processor</th>
                <th aria-label="Action" />
              </tr>
            </thead>
            <tbody>
              {now.processes.by_mem.slice(0, 7).map((g) => (
                <tr key={g.name}>
                  <td>{programName(g.name)}</td>
                  <td>{size(g.mem_mb)}</td>
                  <td>{g.cpu}%</td>
                  <td>
                    {g.name.toLowerCase() === mine ? (
                      <small>this browser</small>
                    ) : (
                      g.closable && <button onClick={() => speed.close(g.name)}>Close</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  )
}

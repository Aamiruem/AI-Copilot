// The working parts of PC Intelligence: the health check with its fixes, the question box, running programs and the
// auto-watch. Every button calls a real route; closing a program always asks first. Prefix: pi-.
import {
  AlertTriangle,
  BellRing,
  Bot,
  CheckCircle2,
  FileSearch,
  Gauge,
  ListTree,
  RefreshCw,
  Search,
  Settings2,
  Volume2,
  X,
} from 'lucide-react'
import { useState } from 'react'
import { closeProgram, largestFiles, launchOnPc } from '../../lib/computer'
import { pcAnswer, pcExplain } from '../../lib/pcSource'
import { toast } from '../../lib/toast'

const LEVEL = { high: 'High', medium: 'Medium', low: 'Low', ok: 'OK' }
const KIND = { fact: 'Measured', estimate: 'Estimate', suggestion: 'Suggestion' }
const QUESTIONS = [
  'Why is my PC slow?',
  'What should I close?',
  'How much storage is remaining?',
  'Am I connected to Wi-Fi?',
  'What errors have occurred recently?',
]
const NAMES = {
  msedge: 'Edge',
  chrome: 'Chrome',
  firefox: 'Firefox',
  opera: 'Opera',
  code: 'VS Code',
  msedgewebview2: 'Edge WebView',
  winword: 'Word',
  excel: 'Excel',
  powerpnt: 'PowerPoint',
  svchost: 'Windows services',
  msmpeng: 'Windows Security',
  explorer: 'File Explorer',
  ssms: 'SQL Server Studio',
}
const nice = (exe) => NAMES[exe.replace(/\.exe$/i, '').toLowerCase()] || exe.replace(/\.exe$/i, '')

/** The browser that shows this page: closing it would close JARVIS too, so the page never offers that. */
export function ownBrowser(ua = navigator.userAgent) {
  if (/Electron\//.test(ua)) return ''
  if (/Edg\//.test(ua)) return 'msedge.exe'
  if (/OPR\//.test(ua)) return 'opera.exe'
  if (/Firefox\//.test(ua)) return 'firefox.exe'
  return /Chrome\//.test(ua) ? 'chrome.exe' : ''
}

/** Everything the page has measured, as short plain text for the AI model. */
export function readingsText({ live: l, processes: p, specs: s, analysis: a, history: h }) {
  const out = []
  if (s)
    out.push(
      `Computer: ${[s.manufacturer, s.model].filter(Boolean).join(' ')}, ${s.os.name}, ${s.cpu.name}, ${s.ram.total_gb} GB RAM, ` +
        `graphics ${s.gpus.map((g) => g.name).join(' + ')}, drives ${s.drives.map((d) => `${d.name} ${d.type} ${d.health}`).join(' + ')}`,
    )
  if (l)
    out.push(
      `Now: CPU ${l.cpu.percent}%, memory ${l.mem.percent}% (${l.mem.available_gb} of ${l.mem.total_gb} GB free), page file ` +
        `${l.mem.swap_percent}%, GPU ${l.gpu?.util ?? 'not read'}%, volumes ${(l.volumes || []).map((v) => `${v.mount} ${v.free_gb} GB free, ${v.percent}% used`).join('; ')}, ` +
        `battery ${l.battery ? `${l.battery.percent}% ${l.battery.plugged ? 'plugged in' : 'on battery'}` : 'none'}, on for ${l.uptime_h} hours`,
    )
  if (p) {
    const row = (r) => `${r.name} ${r.cpu}% CPU ${r.mem_mb} MB${r.closable ? ' (can be closed from this page)' : ''}`
    out.push(`Busiest programs: ${p.by_cpu.map(row).join('; ')}`, `Largest in memory: ${p.by_mem.map(row).join('; ')}`)
  }
  if (a) out.push(`Findings: ${a.findings.map((f) => `[${f.level}] ${f.title}: ${f.text}`).join(' ')}`)
  if (h?.summary?.cpu)
    out.push(`Last ${h.hours} hours: CPU average ${h.summary.cpu.avg}%, memory average ${h.summary.mem?.avg}%`)
  return out.join('\n').slice(0, 7900)
}

// ---------------------------------------------------------------- health
export function Health({ analysis, busy, error, machine, onCheck, onSpeak, children }) {
  const score = analysis?.score
  const t = score == null ? 'off' : score >= 90 ? 'ok' : score >= 65 ? 'warn' : 'high'
  const todo = (analysis?.findings || []).filter((f) => f.level === 'high' || f.level === 'medium').length
  const R = 44
  const C = 2 * Math.PI * R
  return (
    <section className={`pi-hero ${t}`} aria-labelledby="pi-h">
      <div className="pi-ring">
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r={R} className="bg" />
          <circle
            cx="50"
            cy="50"
            r={R}
            className="fg"
            strokeDasharray={`${((score ?? 0) / 100) * C} ${C}`}
            transform="rotate(-90 50 50)"
          />
        </svg>
        <div title="100 minus 25 for each high, 10 for each medium and 3 for each low finding">
          <b>{score ?? '…'}</b>
          <small>health</small>
        </div>
      </div>
      <div className="pi-hero-text">
        <h2 id="pi-h">PC Intelligence</h2>
        <p className="pi-verdict" role="status">
          {error
            ? error
            : !analysis
              ? 'Checking your PC…'
              : `${analysis.verdict}${todo ? `: ${todo} thing${todo === 1 ? '' : 's'} to look at` : ''}`}
        </p>
        <p className="jv-dim jv-small">{machine}</p>
      </div>
      <div className="jv-row pi-hero-acts">
        <button className="jv-btn sm" onClick={onCheck} disabled={busy}>
          <RefreshCw size={13} aria-hidden="true" className={busy ? 'pi-spin' : ''} />{' '}
          {busy ? 'Checking…' : 'Check again'}
        </button>
        {onSpeak && (
          <button className="jv-btn sm" onClick={onSpeak} disabled={!analysis}>
            <Volume2 size={13} aria-hidden="true" /> Read it to me
          </button>
        )}
      </div>
      {children}
    </section>
  )
}

// ---------------------------------------------------------------- ask
const WHY = /^(why|should|can i|could i|is it (safe|ok|okay)|what (should|can|could) i|how (can|do|could|should) i)\b/i
const CLOSE = /^(?:please )?(?:close|quit|exit) (?:the )?(.+?)(?: please)?[.!]?$/i

export function AskPc({ jv, facts, programs, canControl, onClose }) {
  const [q, setQ] = useState('')
  const [a, setA] = useState(null)
  const [busy, setBusy] = useState(false)

  const answer = async (t) => {
    const close = CLOSE.exec(t)
    if (close) {
      const want = close[1].toLowerCase().replace(/\.exe$/, '')
      const said = want.replace(/^(google|microsoft) /, '')
      const hit = programs.find((p) =>
        [nice(p.name).toLowerCase(), p.name.toLowerCase().replace(/\.exe$/, '')].includes(said),
      )
      if (!canControl) return { reply: 'PC control is switched off, so I cannot close programs from here.' }
      if (!hit) return { reply: `I don't see ${close[1]} among the largest running programs.` }
      if (hit.name.toLowerCase() === ownBrowser())
        return { reply: `${nice(hit.name)} is showing this page, so closing it would close JARVIS too.` }
      if (!hit.closable)
        return { reply: `${nice(hit.name)} has no window I may close: it belongs to Windows or Autopilot.` }
      onClose(hit)
      return { reply: `Shall I close ${nice(hit.name)}? Press Yes in the box that opened.` }
    }
    const measured = async () => {
      const r = await pcAnswer(t).catch(() => null)
      return r?.reply ? { reply: r.reply, from: 'Measured on this PC' } : null
    }
    const first = WHY.test(t) ? null : await measured()
    if (first) return first
    try {
      const r = await pcExplain(t, facts())
      return { reply: r.reply, from: 'AI answer from the readings on this page' }
    } catch (e) {
      const m = await measured() // the AI model is not available: say at least what was measured
      if (m) return m
      throw e
    }
  }
  const ask = async (text) => {
    const t = (text ?? q).trim()
    if (t.length < 2 || busy) return
    setBusy(true)
    setQ(t)
    try {
      const r = await answer(t)
      setA({ q: t, ...r })
      jv?.speak?.(r.reply)
    } catch (e) {
      setA({ q: t, reply: e.message, failed: true })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="pi-askbox">
      <form
        className="pi-ask"
        onSubmit={(e) => {
          e.preventDefault()
          void ask()
        }}
      >
        <Search size={16} aria-hidden="true" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          maxLength={500}
          placeholder="Ask about this PC, or say what to close"
          aria-label="Question about this PC"
        />
        <button className="jv-btn sm primary" disabled={busy || q.trim().length < 2}>
          {busy ? 'Thinking…' : 'Ask'}
        </button>
      </form>
      <div className="pi-chips">
        {QUESTIONS.map((x) => (
          <button key={x} className="jv-btn sm ghost" onClick={() => void ask(x)} disabled={busy}>
            {x}
          </button>
        ))}
      </div>
      {a && (
        <div className={`pi-answer ${a.failed ? 'failed' : ''}`} aria-live="polite">
          <button className="pi-x" onClick={() => setA(null)} aria-label="Close the answer">
            <X size={14} />
          </button>
          <small className="jv-dim">{a.q}</small>
          <p>{a.reply}</p>
          {a.from && (
            <small className="pi-from">
              {a.from.startsWith('AI') ? <Bot size={12} aria-hidden="true" /> : <Gauge size={12} aria-hidden="true" />}{' '}
              {a.from}
            </small>
          )}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- what to fix
export function Fixes({ analysis, control, onClose }) {
  const [files, setFiles] = useState(null) // {id, text, items}
  const [busy, setBusy] = useState('')
  const own = ownBrowser()
  const run = async (f, fix) => {
    if (fix.kind === 'close') {
      onClose(fix)
      return
    }
    setBusy(f.id + fix.label)
    try {
      if (fix.kind === 'open') {
        await launchOnPc(fix.app)
        toast.ok('Opened in Windows Settings')
      } else setFiles({ id: f.id || f.title, ...(await largestFiles(fix.folder)) })
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  return (
    <section className="jv-panel" aria-labelledby="pi-find-h">
      <div className="jv-ph">
        <AlertTriangle size={15} aria-hidden="true" />
        <h3 id="pi-find-h">What to fix</h3>
      </div>
      {!analysis ? (
        <div className="jv-empty">Checking memory, processor, drives and startup apps…</div>
      ) : (
        <ul className="pi-findings">
          {analysis.findings.map((f) => {
            const all = f.fixes || []
            const fixes = control.enabled ? all.filter((x) => x.name?.toLowerCase() !== own || !own).slice(0, 2) : []
            const mine = own && all.some((x) => x.name?.toLowerCase() === own)
            return (
              <li key={f.id || f.title} className={f.level}>
                <span className="pi-badge">{LEVEL[f.level]}</span>
                <div>
                  <b>{f.title}</b>
                  <p>{f.text}</p>
                  {mine && <p>{nice(own)} is showing this page: close the tabs you do not need.</p>}
                  {fixes.length > 0 && (
                    <div className="jv-row pi-fixes">
                      {fixes.map((x) => (
                        <button
                          key={x.label}
                          className="jv-btn sm"
                          onClick={() => void run(f, x)}
                          disabled={busy === f.id + x.label}
                        >
                          {x.kind === 'close' ? (
                            <X size={13} aria-hidden="true" />
                          ) : x.kind === 'files' ? (
                            <FileSearch size={13} aria-hidden="true" />
                          ) : (
                            <Settings2 size={13} aria-hidden="true" />
                          )}
                          {x.kind === 'close' ? `Close ${nice(x.name)}` : x.label}
                        </button>
                      ))}
                    </div>
                  )}
                  {files && files.id === (f.id || f.title) && (
                    <div className="pi-files">
                      <p>{files.text}</p>
                      <ul>
                        {files.items.slice(0, 8).map((x) => (
                          <li key={x.name}>
                            <span>{x.name}</span>
                            <em>{x.meta}</em>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
                {f.level !== 'ok' && <small className="pi-kind">{KIND[f.kind] || f.kind}</small>}
              </li>
            )
          })}
        </ul>
      )}
      {control.checked && !control.enabled && (
        <p className="jv-dim jv-small">The fix buttons are hidden: {control.reason || 'PC control is switched off.'}</p>
      )}
    </section>
  )
}

/** Asks before a program is closed, then says what happened. */
export function CloseBar({ program, onDone, jv }) {
  const [busy, setBusy] = useState(false)
  if (!program) return null
  const go = async () => {
    setBusy(true)
    try {
      const r = await closeProgram(program.name)
      ;(r.closed ? toast.ok : toast.err)(r.text)
      jv?.speak?.(r.text)
      onDone(true)
    } catch (e) {
      toast.err(e)
      onDone(false)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="pi-confirm" role="alertdialog" aria-label={`Close ${nice(program.name)}?`}>
      <p>
        <b>Close {nice(program.name)}?</b> It uses {program.mem_mb.toLocaleString()} MB. All its windows close the
        normal way, so it can still ask you to save.
      </p>
      <button className="jv-btn sm primary" onClick={() => void go()} disabled={busy} autoFocus>
        {busy ? 'Closing…' : 'Yes, close it'}
      </button>
      <button className="jv-btn sm ghost" onClick={() => onDone(false)} disabled={busy}>
        No
      </button>
    </div>
  )
}

// ---------------------------------------------------------------- running programs
export function Programs({ procs, canControl, onClose }) {
  const [by, setBy] = useState('mem')
  const own = ownBrowser()
  const rows = (procs ? (by === 'cpu' ? procs.by_cpu : procs.by_mem) : []).slice(0, 8)
  const top = Math.max(1, ...rows.map((r) => (by === 'cpu' ? r.cpu : r.mem_mb)))
  return (
    <section className="jv-panel" aria-labelledby="pi-top-h">
      <div className="jv-ph">
        <ListTree size={15} aria-hidden="true" />
        <h3 id="pi-top-h">Running programs</h3>
        {procs && <span className="jv-dim jv-small">{procs.programs} running</span>}
        <span className="sp" />
        <div className="pi-seg" role="group" aria-label="Sort by">
          {[
            ['mem', 'Memory'],
            ['cpu', 'CPU'],
          ].map(([k, l]) => (
            <button key={k} className={by === k ? 'on' : ''} aria-pressed={by === k} onClick={() => setBy(k)}>
              {l}
            </button>
          ))}
        </div>
      </div>
      {!procs ? (
        <div className="jv-empty">Measuring…</div>
      ) : (
        <ul className="pi-progs">
          {rows.map((r) => (
            <li key={r.name}>
              <div>
                <b title={r.name}>{nice(r.name)}</b>
                <span>
                  {r.mem_mb.toLocaleString()} MB · {r.cpu}% CPU
                </span>
                <i style={{ width: `${((by === 'cpu' ? r.cpu : r.mem_mb) / top) * 100}%` }} aria-hidden="true" />
              </div>
              {r.name.toLowerCase() === own ? (
                <small className="jv-dim">this page</small>
              ) : r.closable && canControl ? (
                <button className="jv-btn sm ghost" onClick={() => onClose(r)} aria-label={`Close ${nice(r.name)}`}>
                  Close
                </button>
              ) : (
                <small />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

// ---------------------------------------------------------------- auto-watch
export function Watch({ data, error, sampling, onSwitch }) {
  const [busy, setBusy] = useState('')
  const flip = async (r) => {
    setBusy(r.id)
    try {
      await onSwitch(r.id, !r.on)
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  return (
    <section className="jv-panel" aria-labelledby="pi-watch-h">
      <div className="jv-ph">
        <BellRing size={15} aria-hidden="true" />
        <h3 id="pi-watch-h">Auto-watch</h3>
      </div>
      <p className="jv-dim jv-small pi-lead">
        {sampling === false
          ? 'Sampling is off (JARVIS_PC_SAMPLE_SECONDS=0), so nothing is being watched.'
          : 'JARVIS checks every minute, even when this page is closed, and sends you a notification.'}
      </p>
      {error && <div className="pi-error">{error}</div>}
      <ul className="pi-rules">
        {(data?.rules || []).map((r) => (
          <li key={r.id}>
            <span>
              {r.label}
              {r.minutes > 0 && <small className="jv-dim"> for {r.minutes} minutes</small>}
              {r.active && r.on && <em>happening now</em>}
            </span>
            <button
              role="switch"
              aria-checked={r.on}
              aria-label={r.label}
              className={`pi-switch ${r.on ? 'on' : ''}`}
              disabled={busy === r.id}
              onClick={() => void flip(r)}
            >
              <i />
            </button>
          </li>
        ))}
      </ul>
      {data &&
        (data.events.length ? (
          <ul className="pi-events">
            {data.events.slice(0, 4).map((e) => (
              <li key={e.at + e.rule}>
                <time dateTime={e.at}>
                  {new Date(e.at).toLocaleString([], {
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </time>
                <span>{e.text}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="jv-small pi-calm">
            <CheckCircle2 size={14} aria-hidden="true" /> Nothing to report so far.
          </p>
        ))}
    </section>
  )
}

// SkyDive's PC tools (from the standalone Skydive app): running programs, a guarded PowerShell console and tidying
// Downloads. Shown only on the user's own PC, to an admin. The backend decides what may run; this page shows it.
import { FolderOpen, Loader2, Play, RefreshCw, Search, Terminal, Undo2, Wrench } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useConfirm } from '../../components/chat/ChatModal'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'

const post = (url, json = {}) => api(url, { method: 'POST', json })
const TABS = [
  ['programs', 'Programs'],
  ['command', 'Commands'],
  ['files', 'Tidy Downloads'],
]
const READY = [
  ['Network address', 'ipconfig'],
  ['Disk space', 'Get-Volume | Select-Object DriveLetter,FileSystemLabel,SizeRemaining,Size | Format-Table'],
  [
    'Biggest memory users',
    'Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 10 Name,Id,WorkingSet64',
  ],
  ['Windows version', "systeminfo | Select-String 'OS Name|OS Version|System Boot Time'"],
]

export function PcTools() {
  const [tab, setTab] = useState('programs')
  return (
    <section className="sd-panel" aria-label="PC tools">
      <div className="sd-panel-head">
        <h2>
          <Wrench size={16} aria-hidden="true" /> PC tools
        </h2>
        <div className="sd-tabs" role="tablist" aria-label="PC tools">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? 'on' : ''}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {tab === 'programs' && <Programs />}
      {tab === 'command' && <Commands />}
      {tab === 'files' && <Downloads />}
    </section>
  )
}

function Programs() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [sort, setSort] = useState('cpu')
  const [q, setQ] = useState('')
  const [loading, setLoading] = useState(false)
  const [dialog, confirm] = useConfirm()

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setData(await api(`/api/skydive/pc/programs?sort=${sort}&q=${encodeURIComponent(q)}`))
      setError('')
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [sort, q])
  useEffect(() => {
    const first = setTimeout(load, q ? 300 : 0)
    const id = setInterval(() => !document.hidden && load(), 15000)
    return () => {
      clearTimeout(first)
      clearInterval(id)
    }
  }, [load, q])

  const end = async (p) => {
    const ok = await confirm({
      title: `End ${p.name}?`,
      body: `Unsaved work in it is lost.${p.detail ? ` It is running: ${p.detail}` : ''}`,
      confirmLabel: 'End program',
      danger: true,
    })
    if (!ok) return
    try {
      await post(`/api/skydive/pc/programs/${p.pid}/end`, { started: p.started })
      toast.ok(`${p.name} ended`)
    } catch (e) {
      toast.err(e.message)
    }
    void load()
  }

  return (
    <>
      {dialog}
      <div className="sd-inline">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Find a program"
          aria-label="Find a program"
        />
        <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort programs by">
          <option value="cpu">Most processor</option>
          <option value="memory">Most memory</option>
        </select>
        <button type="button" className="sd-icon" onClick={load} title="Refresh" disabled={loading}>
          <RefreshCw size={14} className={loading ? 'sd-spin' : ''} />
        </button>
      </div>
      {error && <p className="t-fail">{error}</p>}
      {!data && !error && <p className="sd-muted">Reading the running programs…</p>}
      {data && (
        <>
          <div className="sd-table">
            <table>
              <thead>
                <tr>
                  <th>Program</th>
                  <th>Processor</th>
                  <th>Memory</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.items.map((p) => (
                  <tr key={`${p.pid}-${p.started}`}>
                    <td>
                      <b>{p.name}</b> <small>{p.pid}</small>
                      {p.detail && <small title={p.detail}>{p.detail}</small>}
                    </td>
                    <td className={p.cpu >= 10 ? 't-warn' : ''}>{p.cpu}%</td>
                    <td>{p.memory_mb >= 1024 ? `${(p.memory_mb / 1024).toFixed(1)} GB` : `${p.memory_mb} MB`}</td>
                    <td>
                      {p.can_end ? (
                        <button
                          type="button"
                          className="sd-btn"
                          onClick={() => end(p)}
                          aria-label={`End ${p.name} ${p.pid}`}
                        >
                          End
                        </button>
                      ) : (
                        <small>{p.own ? 'Autopilot' : 'Protected'}</small>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="sd-muted">
            {data.items.length} of {data.found} shown · refreshes every 15 s
          </p>
        </>
      )}
    </>
  )
}

function Commands() {
  const [cmd, setCmd] = useState('')
  const [busy, setBusy] = useState(false)
  const [runs, setRuns] = useState([])
  const [dialog, confirm] = useConfirm()

  const run = async (raw) => {
    const command = raw.trim()
    if (!command || busy) return
    setBusy(true)
    try {
      let r = await post('/api/skydive/pc/command', { command })
      if (r.status === 'waiting') {
        const ok = await confirm({
          title: 'Run this command?',
          body: `${r.command} — ${r.reason}`,
          confirmLabel: 'Run it',
          danger: true,
        })
        r = ok ? await post(`/api/skydive/pc/command/${r.id}/confirm`) : { ...r, status: 'not run' }
      }
      setRuns((x) => [{ ...r, key: Date.now() }, ...x].slice(0, 8))
      setCmd('')
    } catch (e) {
      toast.err(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {dialog}
      <form
        className="sd-inline"
        onSubmit={(e) => {
          e.preventDefault()
          void run(cmd)
        }}
      >
        <input
          value={cmd}
          onChange={(e) => setCmd(e.target.value)}
          placeholder="PowerShell command, e.g. Get-Date"
          aria-label="PowerShell command"
          maxLength={2000}
          spellCheck={false}
        />
        <button type="submit" className="sd-btn" disabled={busy || !cmd.trim()}>
          {busy ? <Loader2 size={14} className="sd-spin" /> : <Play size={14} />} Run
        </button>
      </form>
      <div className="sd-row sd-wrap">
        {READY.map(([label, c]) => (
          <button key={label} type="button" className="sd-btn" disabled={busy} onClick={() => run(c)}>
            <Terminal size={13} /> {label}
          </button>
        ))}
      </div>
      <p className="sd-muted">
        Commands that only read run at once. Anything else asks you first, and commands that wipe data are refused.
      </p>
      {runs.map((r) => (
        <div key={r.key} className="sd-run">
          <code>{r.command}</code>
          <em className={r.status === 'ok' ? 't-ok' : 't-warn'}>
            {{ ok: 'Done', failed: 'Failed', refused: 'Refused', 'not run': 'Not run' }[r.status]}
          </em>
          {r.status === 'refused' && <p className="sd-muted">{r.reason}</p>}
          {(r.output || r.error) && <pre>{[r.output, r.error].filter(Boolean).join('\n')}</pre>}
          {r.status === 'ok' && !r.output && !r.error && <p className="sd-muted">It finished without any output.</p>}
          {r.cut && <p className="sd-muted">The output was long, so only the start is shown.</p>}
        </div>
      ))}
    </>
  )
}

function Downloads() {
  const [plan, setPlan] = useState(null)
  const [done, setDone] = useState(null)
  const [busy, setBusy] = useState(false)
  const act = async (fn) => {
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      toast.err(e.message)
    } finally {
      setBusy(false)
    }
  }
  const base = '/api/jarvis/computer/organize'
  const preview = () =>
    act(async () => {
      setDone(null)
      setPlan(await post(`${base}/plan`))
    })
  const apply = () =>
    act(async () => {
      setDone(await post(`${base}/${plan.id}/apply`))
      setPlan(null)
    })
  const undo = () =>
    act(async () => {
      const r = await post(`${base}/${done.id}/undo`)
      setDone(null)
      toast.ok(`${r.restored} files put back`)
    })
  return (
    <>
      <p className="sd-muted">
        Sorts loose files in Downloads into folders such as Images and Documents. You see the plan first, and can undo
        it.
      </p>
      <div className="sd-row sd-wrap">
        <button type="button" className="sd-btn" onClick={preview} disabled={busy}>
          {busy ? <Loader2 size={14} className="sd-spin" /> : <Search size={14} />} Preview
        </button>
        {plan?.count > 0 && (
          <button type="button" className="sd-btn" onClick={apply} disabled={busy}>
            <FolderOpen size={14} /> Move {plan.count} files
          </button>
        )}
        {done?.moved > 0 && (
          <button type="button" className="sd-btn" onClick={undo} disabled={busy}>
            <Undo2 size={14} /> Undo
          </button>
        )}
      </div>
      {plan && (
        <>
          <p>
            {plan.count
              ? Object.entries(plan.groups)
                  .map(([k, n]) => `${k}: ${n}`)
                  .join(' · ')
              : 'Downloads is already tidy.'}
          </p>
          <ul className="sd-files">
            {plan.sample.map((m) => (
              <li key={m.src}>
                <span>{m.src}</span> <small>to {m.category}</small>
              </li>
            ))}
          </ul>
          {plan.count > plan.sample.length && (
            <p className="sd-muted">and {plan.count - plan.sample.length} more files</p>
          )}
        </>
      )}
      {done && (
        <p>
          {done.moved} files moved
          {done.failed.length > 0 && `, ${done.failed.length} left in place (open in another program or changed)`}.
        </p>
      )}
    </>
  )
}

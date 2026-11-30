// Sandboxed security terminal: multiple sessions, history (↑/↓), Tab autocomplete, syntax highlighting,
// copy/export. Commands run on the server through an allowlist — this is not a host shell.
// The command reference on the right is educational only and is never executed.
import { BookOpen, Copy, Download, Plus, Terminal, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { CyberFrame, Panel, useCyberData } from './shared'

const BUILTINS = [
  'help',
  'targets',
  'scans',
  'findings',
  'alerts',
  'tools',
  'stop',
  'scan',
  'dns',
  'headers',
  'tls',
  'ports',
  'nmap',
  'hash',
  'hashid',
  'pwcheck',
  'crack-md5',
  'b64',
  'hex',
  'rot13',
  'ioc',
  'attack',
  'explain',
  'learn',
  'whoami',
  'date',
  'clear',
]
const SUGGEST = [
  'help',
  'targets',
  'tools',
  'dns 127.0.0.1',
  'ports 127.0.0.1',
  'tls 127.0.0.1:443',
  'alerts',
  'attack T1110',
]
let nextId = 2

function Highlight({ line }) {
  const parts = line.split(/(\s+)/)
  return parts.map((p, i) =>
    i === 0 ? (
      <span key={i} className="tok-cmd">
        {p}
      </span>
    ) : /^--?[\w-]+/.test(p) ? (
      <span key={i} className="tok-flag">
        {p}
      </span>
    ) : /^(\d{1,3}\.){3}\d{1,3}|^[\w-]+\.[\w.-]+|^https?:/.test(p) ? (
      <span key={i} className="tok-host">
        {p}
      </span>
    ) : (
      <span key={i}>{p}</span>
    ),
  )
}

export function CyberTerminal({ go }) {
  const [sessions, setSessions] = useState([{ id: 1, name: 'session 1', lines: [], history: [] }])
  const [active, setActive] = useState(1)
  const [input, setInput] = useState('')
  const [hIdx, setHIdx] = useState(-1)
  const [busy, setBusy] = useState(false)
  const outRef = useRef(null)
  const inRef = useRef(null)
  const { data: cat } = useCyberData('/api/cyber/catalog', { events: false })
  const s = sessions.find((x) => x.id === active) || sessions[0]

  useEffect(() => {
    const el = outRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [s.lines.length])

  const update = (fn) => setSessions((all) => all.map((x) => (x.id === s.id ? fn(x) : x)))
  const run = async (line) => {
    const cmd = line.trim()
    if (!cmd) return
    setInput('')
    setHIdx(-1)
    if (cmd === 'clear') return update((x) => ({ ...x, lines: [], history: [...x.history, cmd] }))
    update((x) => ({ ...x, lines: [...x.lines, { kind: 'cmd', text: cmd }], history: [...x.history, cmd].slice(-200) }))
    setBusy(true)
    try {
      const r = await api('/api/cyber/terminal', { method: 'POST', json: { line: cmd } })
      update((x) => ({ ...x, lines: [...x.lines, { kind: r.ok ? 'out' : 'err', text: r.output || '(no output)' }] }))
    } catch (e) {
      update((x) => ({ ...x, lines: [...x.lines, { kind: 'err', text: e.message }] }))
    } finally {
      setBusy(false)
      inRef.current?.focus()
    }
  }
  const onKey = (e) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      const i = hIdx < 0 ? s.history.length - 1 : Math.max(0, hIdx - 1)
      if (s.history[i] !== undefined) {
        setHIdx(i)
        setInput(s.history[i])
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      const i = hIdx + 1
      if (i >= s.history.length) {
        setHIdx(-1)
        setInput('')
      } else {
        setHIdx(i)
        setInput(s.history[i])
      }
    } else if (e.key === 'Tab') {
      e.preventDefault()
      const m = BUILTINS.filter((b) => b.startsWith(input.trim()))
      if (m.length === 1) setInput(`${m[0]} `)
      else if (m.length > 1) update((x) => ({ ...x, lines: [...x.lines, { kind: 'out', text: m.join('   ') }] }))
    }
  }
  const transcript = () => s.lines.map((l) => (l.kind === 'cmd' ? `$ ${l.text}` : l.text)).join('\n')
  const exportLog = () => {
    const url = URL.createObjectURL(new Blob([transcript()], { type: 'text/plain' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: `cyber-terminal-${s.name}.txt` })
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }
  const suggestions = input.trim()
    ? BUILTINS.filter((b) => b.startsWith(input.trim().split(' ')[0])).slice(0, 8)
    : SUGGEST
  return (
    <CyberFrame view="cyber-terminal" go={go} title="Security terminal (sandboxed)">
      <div className="cy-grid wide">
        <Panel
          title="Terminal"
          icon={Terminal}
          className="glow-cyan"
          right={
            <span className="cy-row">
              <button
                className="cy-btn sm ghost"
                onClick={() => navigator.clipboard?.writeText(transcript()).then(() => toast.ok('Copied'))}
              >
                <Copy size={13} /> Copy
              </button>
              <button className="cy-btn sm ghost" onClick={exportLog}>
                <Download size={13} /> Export
              </button>
              <button className="cy-btn sm ghost" onClick={() => update((x) => ({ ...x, lines: [] }))}>
                <Trash2 size={13} /> Clear
              </button>
            </span>
          }
        >
          <div className="cy-row" style={{ marginBottom: 8 }}>
            {sessions.map((x) => (
              <span key={x.id} className={`cy-tab ${x.id === active ? 'on' : ''}`} onClick={() => setActive(x.id)}>
                {x.name}
                {sessions.length > 1 && (
                  <X
                    size={12}
                    onClick={(e) => {
                      e.stopPropagation()
                      setSessions((all) => all.filter((y) => y.id !== x.id))
                      if (active === x.id) setActive(sessions.find((y) => y.id !== x.id).id)
                    }}
                  />
                )}
              </span>
            ))}
            <button
              className="cy-btn sm ghost"
              onClick={() => {
                const id = nextId++
                setSessions((all) => [...all, { id, name: `session ${id}`, lines: [], history: [] }])
                setActive(id)
              }}
            >
              <Plus size={13} /> New session
            </button>
          </div>
          <div className="cy-console term" ref={outRef} onClick={() => inRef.current?.focus()}>
            <div className="l-dim">
              Autopilot Cyber Command terminal — type “help”. Commands are allowlisted and scope-checked.
            </div>
            {s.lines.map((l, i) =>
              l.kind === 'cmd' ? (
                <div key={i}>
                  <span className="l-ok">$ </span>
                  <Highlight line={l.text} />
                </div>
              ) : (
                <div key={i} className={l.kind === 'err' ? 'l-error' : ''}>
                  {l.text}
                </div>
              ),
            )}
            {busy && <span className="cy-pulse">▌</span>}
          </div>
          <form
            className="term-input"
            onSubmit={(e) => {
              e.preventDefault()
              void run(input)
            }}
          >
            <span>$</span>
            <input
              ref={inRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKey}
              placeholder="help"
              aria-label="Terminal command"
              autoComplete="off"
              spellCheck={false}
            />
          </form>
          <div className="suggest">
            {suggestions.map((c) => (
              <button key={c} onClick={() => setInput(c.includes(' ') ? c : `${c} `)}>
                {c}
              </button>
            ))}
          </div>
        </Panel>
        <Panel title="Command reference (educational — not executed)" icon={BookOpen} className="glow">
          <div className="cy-scroll" style={{ maxHeight: 620 }}>
            {Object.entries(cat?.commands || {}).map(([group, rows]) => (
              <div key={group} style={{ marginBottom: 12 }}>
                <b className="cy-small" style={{ color: 'var(--cy-violet)' }}>
                  {group}
                </b>
                {rows.map(([c, d]) => (
                  <div key={c} className="cy-item" style={{ alignItems: 'flex-start' }}>
                    <div className="grow">
                      <code className="mono cy-small" style={{ color: 'var(--cy-cyan)', wordBreak: 'break-all' }}>
                        {c}
                      </code>
                      <div className="s">{d}</div>
                    </div>
                    <button
                      className="cy-btn sm ghost"
                      title="Copy example"
                      onClick={() => navigator.clipboard?.writeText(c).then(() => toast.ok('Copied example'))}
                    >
                      <Copy size={12} />
                    </button>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </Panel>
      </div>
    </CyberFrame>
  )
}

// Lab Center: isolated practice containers (Docker/Podman) and the local analysis toolkit.
import {
  Box,
  ExternalLink,
  FlaskConical,
  Hash,
  KeyRound,
  Loader2,
  Mail,
  Play,
  RotateCcw,
  ScrollText,
  Search,
  Square,
  Trash2,
  Wand2,
} from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { CyberFrame, FindingCard, Panel, St, useCyberData } from './shared'

const TOOLS = [
  { id: 'password', label: 'Password strength', icon: KeyRound },
  { id: 'hash', label: 'Hash identifier / JWT', icon: Hash },
  { id: 'encode', label: 'Encode / decode', icon: Wand2 },
  { id: 'ioc', label: 'IOC extractor', icon: Search },
  { id: 'phishing', label: 'Phishing analyzer', icon: Mail },
  { id: 'logs', label: 'Log analyzer', icon: ScrollText },
  { id: 'filehash', label: 'File integrity', icon: FlaskConical },
]

export function CyberLab({ go }) {
  const { data: labs, reload } = useCyberData('/api/cyber/labs', { events: false })
  const [busy, setBusy] = useState('')
  const [tool, setTool] = useState('password')
  const act = async (id, op) => {
    setBusy(id + op)
    try {
      await api(`/api/cyber/labs/${id}/${op}`, { method: 'POST', timeout: 900000 })
      toast.ok(`Lab ${op}: ${id}`)
      void reload()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  return (
    <CyberFrame view="cyber-lab" go={go} title="Lab Center — isolated practice environments & toolkit">
      <Panel
        title="Practice labs"
        icon={Box}
        className="glow-cyan"
        right={
          labs && (
            <span className="cy-small cy-dim">
              runtime: {labs.available ? labs.runtime : <b style={{ color: 'var(--cy-yellow)' }}>not installed</b>}
            </span>
          )
        }
      >
        {labs && !labs.available && (
          <div className="cy-note warn" style={{ marginBottom: 10 }}>
            No container runtime was found on this server, so labs cannot start. Install Docker Desktop (Windows/macOS)
            or Docker Engine / Podman (Linux), then press Refresh. Labs bind to 127.0.0.1 only and are added to your
            approved scope automatically.
            <button className="cy-btn sm" style={{ marginLeft: 8 }} onClick={reload}>
              Refresh
            </button>
          </div>
        )}
        <div className="hack-options">
          {(labs?.labs || []).map((l) => (
            <div className="hack-opt" key={l.id} style={{ cursor: 'default', flexDirection: 'column' }}>
              <div className="cy-row" style={{ width: '100%' }}>
                <b style={{ flex: 1 }}>{l.name}</b>
                <St s={l.running ? 'running' : l.exists ? 'stopped' : 'not created'} />
              </div>
              <small>{l.desc}</small>
              <small className="mono">{l.image}</small>
              <div className="cy-row">
                {!l.exists ? (
                  <button
                    className="cy-btn sm primary"
                    disabled={!labs.available || !!busy}
                    onClick={() => act(l.id, 'create')}
                  >
                    {busy === l.id + 'create' ? <Loader2 size={13} className="spin" /> : <Play size={13} />} Create
                  </button>
                ) : (
                  <>
                    {l.running ? (
                      <button className="cy-btn sm amber" disabled={!!busy} onClick={() => act(l.id, 'stop')}>
                        <Square size={13} /> Stop
                      </button>
                    ) : (
                      <button className="cy-btn sm green" disabled={!!busy} onClick={() => act(l.id, 'start')}>
                        <Play size={13} /> Start
                      </button>
                    )}
                    <button className="cy-btn sm" disabled={!!busy} onClick={() => act(l.id, 'reset')}>
                      <RotateCcw size={13} /> Reset
                    </button>
                    <button className="cy-btn sm red" disabled={!!busy} onClick={() => act(l.id, 'destroy')}>
                      <Trash2 size={13} /> Destroy
                    </button>
                  </>
                )}
                {l.url && l.running && (
                  <a className="cy-btn sm ghost" href={l.url} target="_blank" rel="noreferrer">
                    <ExternalLink size={13} /> Open
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      </Panel>
      <div className="cy-grid wide" style={{ marginTop: 14 }}>
        <Panel
          title="Analysis toolkit (runs locally on the server; input is never executed)"
          icon={Wand2}
          className="glow"
        >
          <div className="cy-row" style={{ marginBottom: 10 }}>
            {TOOLS.map(({ id, label, icon: Icon }) => (
              <button key={id} className={`cy-btn sm ${tool === id ? 'primary' : 'ghost'}`} onClick={() => setTool(id)}>
                <Icon size={13} /> {label}
              </button>
            ))}
          </div>
          <Toolkit key={tool} tool={tool} />
        </Panel>
        <Panel title="Lab rules" icon={FlaskConical}>
          <ul className="cy-small cy-dim" style={{ paddingLeft: 18, lineHeight: 1.7 }}>
            <li>Web labs publish their port on 127.0.0.1 only — never on your LAN.</li>
            <li>Shell labs (Ubuntu, Kali) run on an internal network with no internet egress.</li>
            <li>Each container is limited to 1 CPU, 1 GB RAM and 512 processes, with no-new-privileges.</li>
            <li>Only containers labelled by Autopilot are ever started, stopped or destroyed.</li>
            <li>
              Test labs from <b>⚡ HACK</b> using the “Practice labs (this machine)” target with the lab URL (for
              example a Web Application test with <code>http://127.0.0.1:PORT/</code>).
            </li>
            <li>Metasploitable and full VMs are not managed here; run them in an isolated hypervisor network.</li>
          </ul>
          <button className="cy-btn sm" onClick={() => go('cyber-academy')}>
            Practise with CTF challenges
          </button>
        </Panel>
      </div>
    </CyberFrame>
  )
}

function Toolkit({ tool }) {
  const [text, setText] = useState('')
  const [mode, setMode] = useState('b64d')
  const [out, setOut] = useState(null)
  const [busy, setBusy] = useState(false)
  const run = async (file) => {
    setBusy(true)
    try {
      if (tool === 'filehash') {
        const form = new FormData()
        form.append('file', file)
        setOut(await api('/api/cyber/toolkit-file/hash', { method: 'POST', form }))
      } else {
        setOut(await api(`/api/cyber/toolkit/${tool}`, { method: 'POST', json: { text, mode } }))
      }
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy(false)
    }
  }
  if (tool === 'filehash')
    return (
      <div className="cy-form">
        <label className="cy-field">
          Choose a file to hash (SHA-256, SHA-1, MD5, SHA-512, entropy)
          <input className="cy-input" type="file" onChange={(e) => e.target.files?.[0] && run(e.target.files[0])} />
        </label>
        {busy && <Loader2 className="spin" size={16} />}
        {out && (
          <pre className="cy-console" style={{ height: 'auto' }}>
            {JSON.stringify(out, null, 2)}
          </pre>
        )}
      </div>
    )
  const placeholder = {
    password: 'Type a password to test (sent over HTTPS, never stored or logged)',
    hash: 'Paste a hash or a JWT',
    encode: 'Text to encode / decode',
    ioc: 'Paste a threat report, email or log — indicators are extracted',
    phishing: 'Paste the FULL original email including headers (Show original / View source)',
    logs: 'Paste auth.log, access.log or Windows event exports',
  }[tool]
  return (
    <div className="cy-form">
      {tool === 'password' ? (
        <input
          className="cy-input mono"
          type="password"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={placeholder}
          autoComplete="new-password"
        />
      ) : (
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} />
      )}
      <div className="cy-row">
        {tool === 'encode' && (
          <select value={mode} onChange={(e) => setMode(e.target.value)} style={{ width: 'auto' }}>
            <option value="b64d">Base64 decode</option>
            <option value="b64e">Base64 encode</option>
            <option value="hexd">Hex decode</option>
            <option value="hexe">Hex encode</option>
            <option value="rot13">ROT13</option>
            <option value="hash">Hash (md5/sha1/sha256/sha512)</option>
          </select>
        )}
        <button className="cy-btn primary" disabled={busy || !text} onClick={() => run()}>
          {busy ? <Loader2 size={14} className="spin" /> : <Play size={14} />} Analyse
        </button>
      </div>
      {out && <ToolOutput tool={tool} out={out} />}
    </div>
  )
}

function ToolOutput({ tool, out }) {
  if (tool === 'password')
    return (
      <div>
        <div className="cy-row">
          <span
            className="cy-big"
            style={{ color: ['#f43f5e', '#fb923c', '#facc15', '#22e58b', '#4f8cff'][out.score] }}
          >
            {out.label}
          </span>
          <span className="cy-dim">
            {out.entropy_bits} bits · offline crack ≈ {out.crack_time}
          </span>
        </div>
        <div className="cy-bar" style={{ margin: '6px 0' }}>
          <i style={{ width: `${(out.score + 1) * 20}%` }} />
        </div>
        <ul className="cy-small">
          {out.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </div>
    )
  if (tool === 'hash')
    return (
      <div>
        {out.candidates.map((c) => (
          <div key={c.type} className="cy-item">
            <b className="grow">{c.type}</b>
            <span className="tag">hashcat -m {c.hashcat_mode}</span>
          </div>
        ))}
        {out.note && <div className="cy-note">{out.note}</div>}
        {out.jwt && (
          <pre
            className="cy-console"
            style={{ height: 'auto' }}
          >{`header:  ${out.jwt.header}\npayload: ${out.jwt.payload}`}</pre>
        )}
      </div>
    )
  if (tool === 'encode')
    return (
      <pre className="cy-console" style={{ height: 'auto' }}>
        {out.output}
      </pre>
    )
  if (tool === 'ioc')
    return (
      <pre className="cy-console" style={{ height: 'auto' }}>
        {Object.keys(out.iocs).length
          ? Object.entries(out.iocs)
              .map(([k, v]) => `${k}: ${v.join(', ')}`)
              .join('\n')
          : `single value: ${JSON.stringify(out.single)}`}
      </pre>
    )
  return (
    <div>
      {tool === 'phishing' && (
        <div className="cy-row" style={{ marginBottom: 8 }}>
          <span
            className="cy-big"
            style={{ color: out.summary.risk >= 50 ? '#f43f5e' : out.summary.risk >= 20 ? '#facc15' : '#22e58b' }}
          >
            {out.summary.risk}
          </span>
          <span>
            <b>{out.summary.verdict}</b>
            <br />
            <small className="cy-dim">
              {out.summary.from} · “{out.summary.subject}” · {out.summary.links} link(s)
            </small>
          </span>
        </div>
      )}
      {tool === 'logs' && (
        <div className="cy-small cy-dim" style={{ marginBottom: 8 }}>
          {out.summary.lines} lines · matches {JSON.stringify(out.summary.matches)}
        </div>
      )}
      {out.findings.map((f, i) => (
        <FindingCard
          key={i}
          f={{
            ...f,
            attack: (f.attack || '')
              .split(',')
              .filter(Boolean)
              .map((id) => ({ id, name: '' })),
            status: 'analysis',
          }}
          open={i === 0}
        />
      ))}
    </div>
  )
}

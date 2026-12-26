import {
  AlertTriangle,
  Bot,
  ChevronDown,
  ChevronRight,
  Eye,
  File as FileIcon,
  FilePlus2,
  Folder,
  Loader2,
  RefreshCw,
  Save,
  Send,
  Terminal as TerminalIcon,
  Trash2,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { autopilot, isRunning } from '../../lib/autopilot'
import { toast } from '../../lib/toast'

function buildTree(files) {
  const root = { dirs: {}, files: [] }
  for (const f of files) {
    const parts = f.path.split('/')
    let node = root
    for (const dir of parts.slice(0, -1)) {
      node.dirs[dir] = node.dirs[dir] || { dirs: {}, files: [] }
      node = node.dirs[dir]
    }
    node.files.push(f)
  }
  return root
}

/** The project's code: explorer, editor, live preview, terminal, AI assistant and problems. */
export function CodeWorkspace({ project, reload }) {
  const p = project
  const [files, setFiles] = useState(null)
  const [path, setPath] = useState('')
  const [content, setContent] = useState('')
  const [saved, setSaved] = useState('')
  const [fileInfo, setFileInfo] = useState(null)
  const [side, setSide] = useState(p.preview ? 'preview' : 'terminal')
  const [busy, setBusy] = useState('')
  const dirty = content !== saved

  const loadFiles = useCallback(
    () =>
      autopilot
        .files(p.id)
        .then(setFiles)
        .catch((e) => toast.err(e)),
    [p.id],
  )
  useEffect(() => {
    loadFiles()
  }, [loadFiles])
  const running = isRunning(p)
  useEffect(() => {
    if (!running) return undefined
    const t = setInterval(() => !document.hidden && loadFiles(), 3000)
    return () => clearInterval(t)
  }, [running, loadFiles])

  const open = useCallback(
    async (next) => {
      if (dirty && !window.confirm(`Discard unsaved changes to ${path}?`)) return
      try {
        const r = await autopilot.read(p.id, next)
        setPath(next)
        setFileInfo(r)
        setContent(r.content)
        setSaved(r.content)
      } catch (e) {
        toast.err(e)
      }
    },
    [dirty, path, p.id],
  )
  useEffect(() => {
    if (!path && files?.length) {
      const first =
        files.find((f) => /(^|\/)(index\.html|App\.jsx|main\.py|server\.js|README\.md)$/.test(f.path)) || files[0]
      open(first.path)
    }
  }, [files, path, open])

  async function save() {
    if (!path || !dirty) return
    setBusy('save')
    try {
      await autopilot.write(p.id, path, content)
      setSaved(content)
      toast.ok(`Saved ${path}`)
      loadFiles()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }

  async function newFile() {
    const name = window.prompt('New file path (for example src/components/Card.jsx)')
    if (!name) return
    try {
      await autopilot.write(p.id, name.trim(), '')
      await loadFiles()
      setPath('')
      await open(name.trim())
    } catch (e) {
      toast.err(e)
    }
  }

  async function removeFile() {
    if (!path || !window.confirm(`Delete ${path}?`)) return
    try {
      await autopilot.del(p.id, path)
      setPath('')
      setContent('')
      setSaved('')
      toast.ok('File deleted')
      loadFiles()
    } catch (e) {
      toast.err(e)
    }
  }

  const tree = useMemo(() => buildTree(files || []), [files])
  return (
    <div className="ap-ide">
      <aside className="ap-explorer" aria-label="Files">
        <div className="ap-ide-head">
          <b>Files</b>
          <span>
            <button className="ap-icon-btn" onClick={newFile} title="New file" aria-label="New file">
              <FilePlus2 size={14} />
            </button>
            <button className="ap-icon-btn" onClick={loadFiles} title="Refresh" aria-label="Refresh files">
              <RefreshCw size={14} />
            </button>
          </span>
        </div>
        {!files ? (
          <p className="muted small">Loading…</p>
        ) : !files.length ? (
          <p className="muted small">No files yet. Start the Autopilot or add a file.</p>
        ) : (
          <TreeNode node={tree} depth={0} current={path} open={open} />
        )}
      </aside>

      <section className="ap-editor">
        <div className="ap-ide-head">
          <b className="ap-path">
            {path || 'No file open'}
            {dirty && (
              <span className="ap-dirty" title="Unsaved changes">
                {' '}
                ●
              </span>
            )}
          </b>
          <span>
            {path && (
              <button className="ap-icon-btn danger" onClick={removeFile} title="Delete file" aria-label="Delete file">
                <Trash2 size={14} />
              </button>
            )}
            <button className="btn sm primary" onClick={save} disabled={!dirty || busy === 'save'}>
              {busy === 'save' ? <Loader2 size={13} className="ap-spin" /> : <Save size={13} />} Save
            </button>
          </span>
        </div>
        {fileInfo?.binary ? (
          <p className="muted ap-pad">Binary file ({fileInfo.size} bytes): not editable here.</p>
        ) : (
          <Editor value={content} onChange={setContent} onSave={save} disabled={!path} />
        )}
        {fileInfo?.truncated && <p className="ap-fine ap-pad">Only the first 400 KB are shown.</p>}
      </section>

      <section className="ap-sidepanel">
        <div className="ap-tabs small" role="tablist" aria-label="Tools">
          {p.preview && (
            <button role="tab" aria-selected={side === 'preview'} onClick={() => setSide('preview')}>
              <Eye size={13} /> Preview
            </button>
          )}
          <button role="tab" aria-selected={side === 'terminal'} onClick={() => setSide('terminal')}>
            <TerminalIcon size={13} /> Terminal
          </button>
          <button role="tab" aria-selected={side === 'ai'} onClick={() => setSide('ai')}>
            <Bot size={13} /> AI assistant
          </button>
          <button role="tab" aria-selected={side === 'problems'} onClick={() => setSide('problems')}>
            <AlertTriangle size={13} /> Problems
            {p.plan?.verification?.errors?.length ? ` (${p.plan.verification.errors.length})` : ''}
          </button>
        </div>
        {side === 'preview' && <Preview project={p} />}
        {side === 'terminal' && <Terminal project={p} onDone={loadFiles} />}
        {side === 'ai' && (
          <Assistant
            project={p}
            onChanged={async (changed) => {
              await loadFiles()
              await reload()
              if (changed.includes(path)) {
                const r = await autopilot.read(p.id, path)
                setContent(r.content)
                setSaved(r.content)
              }
            }}
          />
        )}
        {side === 'problems' && <Problems project={p} open={open} />}
      </section>
    </div>
  )
}

function TreeNode({ node, depth, current, open }) {
  const [closed, setClosed] = useState({})
  return (
    <ul className="ap-tree" style={{ '--depth': depth }}>
      {Object.keys(node.dirs)
        .sort()
        .map((d) => (
          <li key={d}>
            <button className="ap-tree-dir" onClick={() => setClosed((c) => ({ ...c, [d]: !c[d] }))}>
              {closed[d] ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
              <Folder size={13} /> {d}
            </button>
            {!closed[d] && <TreeNode node={node.dirs[d]} depth={depth + 1} current={current} open={open} />}
          </li>
        ))}
      {node.files
        .slice()
        .sort((a, b) => a.path.localeCompare(b.path))
        .map((f) => (
          <li key={f.path}>
            <button className={`ap-tree-file${current === f.path ? ' on' : ''}`} onClick={() => open(f.path)}>
              <FileIcon size={13} /> {f.path.split('/').pop()}
            </button>
          </li>
        ))}
    </ul>
  )
}

function Editor({ value, onChange, onSave, disabled }) {
  const gutter = useRef(null)
  const lines = useMemo(() => value.split('\n').length, [value])
  return (
    <div className="ap-code">
      <pre className="ap-gutter" ref={gutter} aria-hidden="true">
        {Array.from({ length: lines }, (_, i) => i + 1).join('\n')}
      </pre>
      <textarea
        className="ap-textarea"
        value={value}
        disabled={disabled}
        spellCheck={false}
        aria-label="Code editor"
        onChange={(e) => onChange(e.target.value)}
        onScroll={(e) => {
          if (gutter.current) gutter.current.scrollTop = e.target.scrollTop
        }}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault()
            onSave()
          } else if (e.key === 'Tab') {
            e.preventDefault()
            const t = e.target
            const { selectionStart: s, selectionEnd: end } = t
            onChange(value.slice(0, s) + '  ' + value.slice(end))
            requestAnimationFrame(() => {
              t.selectionStart = t.selectionEnd = s + 2
            })
          }
        }}
      />
    </div>
  )
}

function Preview({ project }) {
  const [src, setSrc] = useState('')
  const [error, setError] = useState('')
  const [nonce, setNonce] = useState(0)
  useEffect(() => {
    let alive = true
    autopilot
      .previewUrl(project.id)
      .then((r) => {
        if (!alive) return
        setSrc(r.url)
        setError('')
      })
      .catch((e) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [project.id, nonce, project.updated_at])
  return (
    <div className="ap-preview">
      <div className="ap-row">
        <button className="btn sm" onClick={() => setNonce((n) => n + 1)}>
          <RefreshCw size={13} /> Reload
        </button>
        {src && (
          <a className="btn sm ghost" href={src} target="_blank" rel="noreferrer noopener">
            Open in new tab
          </a>
        )}
      </div>
      {error ? (
        <p className="muted small">{error}</p>
      ) : src ? (
        <iframe
          key={`${src}-${nonce}`}
          title="Live preview"
          src={src}
          sandbox="allow-scripts allow-forms allow-modals allow-popups"
        />
      ) : (
        <p className="muted small">Loading preview…</p>
      )}
    </div>
  )
}

function Terminal({ project, onDone }) {
  const [cmd, setCmd] = useState('')
  const [out, setOut] = useState([])
  const [busy, setBusy] = useState(false)
  const box = useRef(null)
  const stack = project.stack || ''
  const quick = stack.startsWith('python')
    ? ['python -m pytest -q', 'pip install -r requirements.txt', 'python --version']
    : stack === 'static-web'
      ? ['node --check app.js', 'node --version']
      : ['npm install', stack === 'react-vite' ? 'npm run build' : 'npm test', 'node --version']
  async function run(command) {
    const c = (command ?? cmd).trim()
    if (!c) return
    setBusy(true)
    setOut((o) => [...o, { kind: 'cmd', text: `$ ${c}` }])
    setCmd('')
    try {
      const r = await autopilot.exec(project.id, c)
      setOut((o) => [
        ...o,
        { kind: r.ok ? 'out' : 'err', text: r.output || '(no output)' },
        { kind: 'meta', text: `exit ${r.exit_code} · ${(r.duration_ms / 1000).toFixed(1)} s` },
      ])
      onDone?.()
    } catch (e) {
      setOut((o) => [...o, { kind: 'err', text: e.message }])
    } finally {
      setBusy(false)
      requestAnimationFrame(() => box.current?.scrollTo?.({ top: box.current.scrollHeight }))
    }
  }
  if (!project.can_exec)
    return (
      <p className="muted small ap-pad">
        Your role cannot run commands on this server (permission autopilot.exec: Super Admin, Admin or Developer). You
        can still edit files, and the Autopilot verifies with static checks.
      </p>
    )
  return (
    <div className="ap-term">
      <div className="ap-term-out" ref={box} aria-live="polite">
        {!out.length && (
          <p className="ap-term-hint">
            Runs in the project folder on the server. Allowed: python, pip, pytest, node, npm. One command at a time.
          </p>
        )}
        {out.map((l, i) => (
          <pre key={i} className={`t-${l.kind}`}>
            {l.text}
          </pre>
        ))}
        {busy && (
          <pre className="t-meta">
            <Loader2 size={12} className="ap-spin" /> running…
          </pre>
        )}
      </div>
      <div className="ap-row ap-quick">
        {quick.map((q) => (
          <button key={q} className="btn sm ghost" disabled={busy} onClick={() => run(q)}>
            {q}
          </button>
        ))}
      </div>
      <form
        className="ap-term-in"
        onSubmit={(e) => {
          e.preventDefault()
          run()
        }}
      >
        <span aria-hidden="true">$</span>
        <input
          value={cmd}
          onChange={(e) => setCmd(e.target.value)}
          placeholder="python -m pytest -q"
          aria-label="Command"
          disabled={busy}
        />
        <button className="btn sm primary" disabled={busy || !cmd.trim()}>
          Run
        </button>
      </form>
    </div>
  )
}

function Assistant({ project, onChanged }) {
  const [msg, setMsg] = useState('')
  const [log, setLog] = useState([])
  const [busy, setBusy] = useState(false)
  async function send() {
    const text = msg.trim()
    if (text.length < 2) return
    setBusy(true)
    setLog((l) => [...l, { who: 'you', text }])
    setMsg('')
    try {
      const r = await autopilot.aiEdit(project.id, text)
      setLog((l) => [...l, { who: 'ai', text: r.reply, changed: r.changed }])
      if (r.changed.length) await onChanged(r.changed)
    } catch (e) {
      setLog((l) => [...l, { who: 'ai', text: e.message, error: true }])
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="ap-chat">
      <div className="ap-chat-log" aria-live="polite">
        {!log.length && (
          <p className="ap-term-hint">
            Ask for a change in plain words: “add a pricing section”, “validate the email field”, “fix the failing
            test”. The AI edits the files directly; save a checkpoint first for big changes.
          </p>
        )}
        {log.map((m, i) => (
          <div key={i} className={`ap-msg ${m.who}${m.error ? ' err' : ''}`}>
            <p>{m.text}</p>
            {m.changed?.length > 0 && <small>Changed: {m.changed.join(', ')}</small>}
          </div>
        ))}
        {busy && (
          <div className="ap-msg ai">
            <Loader2 size={13} className="ap-spin" /> Working on it…
          </div>
        )}
      </div>
      <form
        className="ap-term-in"
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
      >
        <input
          value={msg}
          onChange={(e) => setMsg(e.target.value)}
          placeholder="Describe the change"
          aria-label="Message to the AI"
          disabled={busy || isRunning(project)}
        />
        <button
          className="btn sm primary"
          disabled={busy || msg.trim().length < 2 || isRunning(project)}
          aria-label="Send"
        >
          <Send size={13} />
        </button>
      </form>
    </div>
  )
}

function Problems({ project, open }) {
  const v = project.plan?.verification
  if (!v) return <p className="muted small ap-pad">No checks have run yet. Use Run tests.</p>
  const items = [...(v.errors || []).map((t) => ({ t, err: true })), ...(v.warnings || []).map((t) => ({ t }))]
  if (!items.length) return <p className="ap-pad ap-ok">{v.summary}</p>
  return (
    <ul className="ap-problems">
      {items.map((it, i) => {
        const m = it.t.match(/^([^:\s`]+\.[a-z0-9]+):(\d+)/i)
        return (
          <li key={i} className={it.err ? 'err' : 'warn'}>
            {m ? (
              <button onClick={() => open(m[1])}>
                <code>{m[1]}</code>:{m[2]}
              </button>
            ) : null}
            <pre>{m ? it.t.slice(m[0].length + 1).trim() : it.t}</pre>
          </li>
        )
      })}
    </ul>
  )
}

// ALTRON's other pages: voice, automation, memory, the health of the system, the log, security and settings.
import {
  Ban,
  Brain,
  Check,
  Download,
  Loader2,
  OctagonX,
  Pencil,
  Play,
  Power,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { onPc } from '../../lib/computer'
import { toast } from '../../lib/toast'
import '../jarvis/jarvis.css'
import '../jarvis/pcintel.css'
import { ConversationPanel } from '../jarvis/Behaviour'
import { RulesView } from '../jarvis/PcControl'
import { VoiceCenter } from '../jarvis/VoiceCenter'
import { guessKind } from '../Memory'
import { dropRoutine, routines } from '../open-ultron/ultronSay'
import { Access, usePermission } from './Access'
import { VoiceBanner } from './Brain'
import { Speed } from './Speed'

const when = (iso) =>
  new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function Switch({ on, onChange, label, children, disabled }) {
  return (
    <div className="al-switch">
      <div>
        <b>{label}</b>
        {children && <small>{children}</small>}
      </div>
      <button role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}>
        {on ? 'On' : 'Off'}
      </button>
    </div>
  )
}

const useMic = () => usePermission('microphone')
const MIC = { granted: 'Allowed in this browser', denied: 'Blocked in this browser', prompt: 'The browser will ask' }

// ---------------------------------------------------------------- voice
export function VoiceRoom({ jv, prefs, updatePrefs, status, handsFree, setHandsFree, stt, owner, onOwner }) {
  return (
    <div className="al-stack">
      <div className="al-voice-top">
        <VoiceBanner />
        <section className="al-card">
          <h3>How you talk to ALTRON</h3>
          <Switch label="Always listen for “Hey ALTRON”" on={handsFree} onChange={setHandsFree} disabled={!stt}>
            {stt ? 'Only while this page is open. The state line always shows when I listen.' : 'Needs Chrome or Edge.'}
          </Switch>
          <Switch label="Answer only my voice" on={owner} onChange={onOwner}>
            You read three sentences once. Your voice print stays in this browser.
          </Switch>
        </section>
      </div>
      <VoiceCenter jv={jv} prefs={prefs} updatePrefs={updatePrefs} status={status} name="ALTRON" />
      <ConversationPanel prefs={prefs} updatePrefs={updatePrefs} name="ALTRON" />
    </div>
  )
}

// ---------------------------------------------------------------- spoken automations (above the scheduled ones)
export function Routines({ run, fill, changed }) {
  const [, again] = useState(0)
  const list = routines()
  return (
    <section className="al-card" data-changed={changed}>
      <h3>One phrase, several steps</h3>
      {!list.length && <p className="al-sub">Nothing yet. Say: when I say movie time, volume 40 and open YouTube.</p>}
      <ul className="al-list">
        {list.map((r) => (
          <li key={r.say}>
            <span>
              <b>{r.say}</b> <small>{r.what}</small>
            </span>
            <button onClick={() => run(r.say)}>
              <Play size={14} /> Run
            </button>
            <button onClick={() => (dropRoutine(r.say), again((n) => n + 1))} aria-label={`Delete ${r.say}`}>
              <Trash2 size={14} />
            </button>
          </li>
        ))}
      </ul>
      <button onClick={() => fill('When I say movie time, volume 40 and open YouTube')}>Make a new one</button>
    </section>
  )
}

// ---------------------------------------------------------------- memory
const KINDS = {
  fact: 'Fact',
  preference: 'Preference',
  instruction: 'Rule to follow',
  project: 'Project',
  routine: 'Routine',
  result: 'Earlier result',
}
export function MemoryRoom({ prefs, updatePrefs, openGraph }) {
  const [rows, setRows] = useState(null)
  const [text, setText] = useState('')
  const [kind, setKind] = useState('') // of the new note; '' = ALTRON decides
  const [only, setOnly] = useState('') // the kind shown in the list
  const [q, setQ] = useState('')
  const [hits, setHits] = useState(null) // what the server found for q: { how, items }
  const [edit, setEdit] = useState(null)
  const [gone, setGone] = useState('')
  const [error, setError] = useState('')
  const load = useCallback(
    () =>
      api('/api/altron/memories').then(
        (r) => (setRows(r), setError('')),
        (e) => setError(e.message),
      ),
    [],
  )
  useEffect(() => void load(), [load])
  const act = async (work, said) => {
    try {
      const r = await work()
      if (said) toast.ok(typeof said === 'function' ? said(r) : said)
      await load()
      return true
    } catch (e) {
      toast.err(e)
      return false
    }
  }
  const json = (content) => ({ content, kind: kind || guessKind(content) || 'fact' })
  // by meaning on the server; while it answers, or when it cannot, by the letters typed
  useEffect(() => {
    const words = q.trim()
    setHits(null)
    if (words.length < 3) return undefined
    let on = true
    const t = setTimeout(
      () =>
        api(`/api/altron/memories/search?q=${encodeURIComponent(words)}`).then(
          (r) => on && setHits(r),
          () => {},
        ),
      350,
    )
    return () => ((on = false), clearTimeout(t))
  }, [q, rows])
  const found = hits?.items?.length
    ? hits.items.map((h) => (rows || []).find((m) => m.id === h.id)).filter(Boolean)
    : null
  const shown = (found || (rows || []).filter((m) => m.content.toLowerCase().includes(q.trim().toLowerCase()))).filter(
    (m) => !only || m.kind === only,
  )
  const used = Object.keys(KINDS).filter((k) => rows?.some((m) => m.kind === k))
  const save = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' }))
    Object.assign(document.createElement('a'), { href: url, download: 'altron-memory.json' }).click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <div className="al-stack">
      <section className="al-card">
        <h3>Tell ALTRON something to remember</h3>
        <form
          className="al-find big"
          onSubmit={async (e) => {
            e.preventDefault()
            if (
              await act(
                () => api('/api/altron/memories', { method: 'POST', json: json(text.trim()) }),
                'I will remember it.',
              )
            )
              setText('')
          }}
        >
          <Brain size={18} aria-hidden="true" />
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="For example: my office opens at 9"
            aria-label="Something to remember"
            maxLength={2000}
          />
          <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Kind of note">
            <option value="">Choose by itself</option>
            {Object.entries(KINDS).map(([k, name]) => (
              <option key={k} value={k}>
                {name}
              </option>
            ))}
          </select>
          <button className="al-primary" disabled={text.trim().length < 3}>
            Remember
          </button>
        </form>
        <p className="al-sub">
          You can also say “remember that …” or “remember my project is …”. Passwords and keys are refused. This memory
          belongs to ALTRON; JARVIS keeps its own.
        </p>
        <Switch
          label="Use my memory in answers"
          on={prefs.personalize !== false}
          onChange={(personalize) => updatePrefs({ personalize })}
        >
          When off, answers do not use these notes and nothing new is saved by voice.
        </Switch>
      </section>
      <section className="al-card">
        <header>
          <h3>What ALTRON remembers{rows ? ` (${rows.length})` : ''}</h3>
          <div className="al-row">
            <button
              onClick={() =>
                act(
                  () => api('/api/altron/memories/import', { method: 'POST' }),
                  (r) => (r.added ? `Copied ${r.added}.` : 'Nothing new to copy.'),
                )
              }
            >
              Copy from JARVIS
            </button>
            <button onClick={save} disabled={!rows?.length}>
              <Download size={15} /> Save as file
            </button>
            <button onClick={openGraph}>Memory map</button>
          </div>
        </header>
        {error && <p className="al-error">{error}</p>}
        {used.length > 1 && (
          <div className="al-row">
            {['', ...used].map((k) => (
              <button key={k} aria-pressed={only === k} onClick={() => setOnly(k)}>
                {KINDS[k] || 'All'}
              </button>
            ))}
          </div>
        )}
        {rows?.length > 1 && (
          <label className="al-find">
            <Search size={16} aria-hidden="true" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by what it is about"
              aria-label="Search the memory"
            />
          </label>
        )}
        {found && hits.how === 'meaning' && <p className="al-sub">Found by meaning, the closest first.</p>}
        {rows && !rows.length && <p className="al-sub">Nothing yet.</p>}
        <ul className="al-list">
          {shown.map((m) => (
            <li key={m.id}>
              {edit?.id === m.id ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault()
                    const body = { ...json(edit.content.trim()), kind: m.kind }
                    if (await act(() => api(`/api/altron/memories/${m.id}`, { method: 'PUT', json: body })))
                      setEdit(null)
                  }}
                >
                  <input
                    autoFocus
                    value={edit.content}
                    onChange={(e) => setEdit({ ...edit, content: e.target.value })}
                    aria-label="Change this note"
                  />
                  <button disabled={edit.content.trim().length < 3} aria-label="Save the change">
                    <Check size={15} />
                  </button>
                  <button type="button" onClick={() => setEdit(null)} aria-label="Leave it as it was">
                    <X size={15} />
                  </button>
                </form>
              ) : (
                <>
                  <span>
                    {m.content} <small>{KINDS[m.kind] || m.kind}</small>
                  </span>
                  {gone === m.id ? (
                    <>
                      <button onClick={() => act(() => api(`/api/altron/memories/${m.id}`, { method: 'DELETE' }))}>
                        Delete
                      </button>
                      <button onClick={() => setGone('')}>Keep</button>
                    </>
                  ) : (
                    <>
                      <button
                        onClick={() => setEdit({ id: m.id, content: m.content })}
                        aria-label={`Change: ${m.content}`}
                      >
                        <Pencil size={14} />
                      </button>
                      <button onClick={() => setGone(m.id)} aria-label={`Delete: ${m.content}`}>
                        <Trash2 size={14} />
                      </button>
                    </>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}

// ---------------------------------------------------------------- system monitor
export function MonitorRoom({ speed, enabled, reason, speak, listening, pc }) {
  const [s, setS] = useState(null)
  const [took, setTook] = useState(0)
  const [error, setError] = useState('')
  const mic = useMic()
  useEffect(() => {
    let on = true
    const read = async () => {
      if (document.hidden) return
      const t = performance.now()
      try {
        const r = await api('/api/altron/status')
        if (on) setS(r), setTook(performance.now() - t), setError('')
      } catch (e) {
        if (on) setError(e.message)
      }
    }
    void read()
    const t = setInterval(read, 10000)
    return () => ((on = false), clearInterval(t))
  }, [])
  const rows = s && [
    ['Server', !error, error || `Answers in ${Math.round(took)} ms`],
    ['Database', s.database.ok, `Answers in ${s.database.ms} ms`],
    ['AI brain', s.brain.ok, s.brain.detail],
    ['Voice engine', s.voice.ok, s.voice.detail],
    ['Microphone', mic !== 'denied', `${MIC[mic] || 'Unknown'}${listening ? ', listening now' : ', not listening'}`],
    ['PC agent', enabled, enabled ? `Connected, ${pc?.apps?.length || 0} quick apps` : reason],
    [
      'Automation',
      s.automation.ok,
      `${s.automation.detail}. ${s.automation.active} switched on, ${s.automation.scheduled} on a schedule`,
    ],
  ]
  return (
    <div className="al-stack">
      <Speed speed={speed} enabled={enabled} reason={reason} speak={speak} />
      <section className="al-card">
        <h3>ALTRON itself</h3>
        {!rows && <p className={error ? 'al-error' : 'al-sub'}>{error || 'Checking…'}</p>}
        <dl className="al-health">
          {(rows || []).map(([name, ok, text]) => (
            <div key={name} className={ok ? 'ok' : 'bad'}>
              <dt>{name}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  )
}

// ---------------------------------------------------------------- activity log
const LOG = [
  ['', 'Everything'],
  ['action', 'Actions'],
  ['answer', 'Answers'],
  ['approval', 'Questions'],
  ['security', 'Security'],
  ['failed', 'Failed'],
]
export function LogRoom({ openAudit }) {
  const [kind, setKind] = useState('')
  const [q, setQ] = useState('')
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [sure, setSure] = useState(false)
  const load = useCallback(
    () =>
      api(`/api/altron/log?kind=${kind}&q=${encodeURIComponent(q.trim())}`).then(
        (r) => (setRows(r), setError('')),
        (e) => setError(e.message),
      ),
    [kind, q],
  )
  useEffect(() => {
    const t = setTimeout(() => void load(), q ? 250 : 0)
    return () => clearTimeout(t)
  }, [load, q])
  return (
    <section className="al-card">
      <header>
        <h3>What ALTRON did</h3>
        <div className="al-row">
          <button onClick={load}>
            <RefreshCw size={15} /> Refresh
          </button>
          <button onClick={openAudit}>Account audit</button>
          {sure ? (
            <>
              <button
                onClick={() =>
                  api('/api/altron/log', { method: 'DELETE' }).then(
                    () => (setSure(false), load()),
                    (e) => toast.err(e),
                  )
                }
              >
                Delete all lines
              </button>
              <button onClick={() => setSure(false)}>Keep</button>
            </>
          ) : (
            <button onClick={() => setSure(true)} disabled={!rows?.length}>
              <Trash2 size={15} /> Clear
            </button>
          )}
        </div>
      </header>
      <div className="al-row">
        {LOG.map(([id, name]) => (
          <button key={id} aria-pressed={kind === id} onClick={() => setKind(id)}>
            {name}
          </button>
        ))}
        <label className="al-find">
          <Search size={16} aria-hidden="true" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search the log" />
        </label>
      </div>
      {error && <p className="al-error">{error}</p>}
      {rows && !rows.length && <p className="al-sub">No line here yet.</p>}
      <ul className="al-loglist">
        {(rows || []).map((r) => (
          <li key={r.id} className={r.ok ? '' : 'bad'}>
            <time>{when(r.created_at)}</time>
            <div>
              <b>{r.title}</b>
              {r.detail && <p>{r.detail.slice(0, 280)}</p>}
            </div>
            <small>
              {r.ok ? '' : 'Failed '}
              {r.ms ? `${(r.ms / 1000).toFixed(1)} s` : ''}
            </small>
          </li>
        ))}
      </ul>
    </section>
  )
}

// ---------------------------------------------------------------- security
export function SecurityRoom({ core, desk, enabled, reason, handsFree, setHandsFree, stopNow, open, go }) {
  const mic = useMic()
  const [halt, setHalt] = useState(null)
  const [busy, setBusy] = useState(false)
  const [sure, setSure] = useState(false)
  const look = useCallback(
    () =>
      api('/api/jarvis/hud').then(
        (h) => setHalt(h.halt || { on: false }),
        () => {},
      ),
    [],
  )
  useEffect(() => void look(), [look])
  const all = async (stop) => {
    setBusy(true)
    setSure(false)
    try {
      if (stop) {
        stopNow()
        await api('/api/control/emergency-stop', { method: 'POST', json: { reason: 'Emergency stop from ALTRON' } })
        if (enabled) await onPc('/terminal/stop', { method: 'POST' }).catch(() => {})
      } else await api('/api/control/resume', { method: 'POST' })
      await look()
    } catch (e) {
      toast.err(e.status === 403 ? 'Only an administrator can do that.' : e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="al-stack">
      <div className="al-cols even">
        <section className="al-card">
          <h3>Stop</h3>
          <div className="al-row">
            <button onClick={stopNow}>
              <Ban size={16} /> Stop what runs now
            </button>
            {halt?.on ? (
              <button className="al-primary" onClick={() => all(false)} disabled={busy}>
                {busy ? <Loader2 size={16} className="al-spin" /> : <Play size={16} />} Resume background work
              </button>
            ) : sure ? (
              <>
                <button className="al-danger" onClick={() => all(true)} disabled={busy}>
                  Yes, stop everything
                </button>
                <button onClick={() => setSure(false)}>Cancel</button>
              </>
            ) : (
              <button className="al-danger" onClick={() => setSure(true)} disabled={busy}>
                <OctagonX size={16} /> Emergency stop
              </button>
            )}
          </div>
          <p className="al-sub">
            {halt?.on
              ? `Everything is stopped${halt.by ? ` by ${halt.by}` : ''}. Nothing runs in the background until you resume it.`
              : 'The emergency stop also halts all automations, jobs and publishing of the whole app until you resume them.'}
          </p>
          <Switch label="ALTRON is switched on" on={!core.paused} onChange={(on) => core.change({ paused: !on })}>
            When off, it answers nothing and does nothing, by voice, by text or through the server.
          </Switch>
        </section>
        <section className="al-card">
          <h3>Microphone privacy</h3>
          <p>{MIC[mic] || 'The browser does not say whether the microphone is allowed.'}</p>
          <Switch label="Always listen for my name" on={handsFree} onChange={setHandsFree}>
            While off, the microphone opens only when you press it.
          </Switch>
          <p className="al-sub">
            Your browser turns speech into text. In Chrome and Edge that happens on their servers. I save the words of a
            request, never the sound.
          </p>
          <div className="al-row">
            <button onClick={() => go('approvals')}>
              <Check size={16} /> Waiting approvals
            </button>
            <button onClick={() => go('profile')}>
              <Power size={16} /> Sign-in and two-step check
            </button>
          </div>
        </section>
      </div>
      <Access desk={desk} enabled={enabled} handsFree={handsFree} open={open} go={go} />
      {enabled ? (
        <div className="pi">
          <RulesView desk={desk} name="ALTRON" />
        </div>
      ) : (
        <p className="al-need">{reason || 'The PC permissions show here when this PC is connected.'}</p>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- settings
const POLICY = [
  ['cloud_first', 'Cloud first', 'Best and fastest answers. The model on this PC helps out when the cloud fails.'],
  ['redacted', 'Cloud, without secrets', 'Passwords and keys are taken out before a message leaves.'],
  ['local_first', 'This PC first', 'The model on this PC answers, the cloud takes hard questions.'],
  ['local_only', 'Only this PC', 'Nothing goes to a cloud model. Needs Ollama on this PC.'],
]
export function SettingsRoom({ core, skin, setLook, mode, setMode, greetOn, setGreetOn, open, go }) {
  const [jarvis, setJarvis] = useState(null)
  useEffect(() => {
    api('/api/jarvis/settings').then(setJarvis, () => {})
  }, [])
  const policy = (v) =>
    api('/api/jarvis/settings', { method: 'PUT', json: { policy: v } }).then(setJarvis, (e) => toast.err(e))
  const pick = (items, value, onPick, label) => (
    <div className="al-picks" role="radiogroup" aria-label={label}>
      {items.map(([id, name, about]) => (
        <button key={id} role="radio" aria-checked={value === id} onClick={() => onPick(id)}>
          <b>{name}</b>
          <small>{about}</small>
        </button>
      ))}
    </div>
  )
  return (
    <div className="al-stack">
      <section className="al-card">
        <h3>Page</h3>
        {pick(
          [
            ['red', 'Red', 'Black and crimson, with the desk picture'],
            ['blue', 'Blue', 'Night blue, with your own photo'],
          ],
          skin,
          setLook,
          'Page',
        )}
        <h3>How ALTRON works</h3>
        {pick(
          [
            ['advisor', 'Advisor', 'Checks first, explains, and asks before it acts'],
            ['commander', 'Commander', 'Short answers, safe actions run straight away'],
          ],
          mode,
          setMode,
          'Operating mode',
        )}
        <Switch label="Greet me by voice" on={greetOn} onChange={setGreetOn} />
        <Switch
          label="Save my conversations"
          on={core.keep_history}
          onChange={(on) => core.change({ keep_history: on })}
        >
          When off, new questions stay only on this page until you close it.
        </Switch>
      </section>
      <section className="al-card">
        <h3>AI brain</h3>
        {jarvis ? (
          pick(POLICY, jarvis.policy, policy, 'Where answers are made')
        ) : (
          <p className="al-sub">Reading the setting…</p>
        )}
        <p className="al-sub">This choice also applies to JARVIS. The keys and models are kept under AI Models.</p>
        <div className="al-row">
          <button onClick={() => go('models')}>AI models and keys</button>
          <button onClick={() => open('voice')}>Voice</button>
          <button onClick={() => open('memory')}>Memory</button>
          <button onClick={() => open('security')}>Security</button>
          <button onClick={() => go('integrations')}>Connected accounts</button>
        </div>
      </section>
    </div>
  )
}

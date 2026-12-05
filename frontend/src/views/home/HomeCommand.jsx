// JARVIS command center on the home page: typed or spoken commands run on the real command API; anything that
// is not a control command is dispatched to the Central Orchestrator as a task. Sensitive wording asks first.
import {
  AppWindow,
  Bell,
  CalendarClock,
  Check,
  Command,
  FolderOpen,
  Gauge,
  Keyboard,
  ListTree,
  MessageSquare,
  Mic,
  MicOff,
  MousePointerClick,
  Send,
  ShieldAlert,
  Workflow,
  X,
} from 'lucide-react'
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { chatHandoff } from '../../lib/chatHandoff'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import { useSpeech } from '../../lib/useSpeech'
import { SENSITIVE } from './homeData'
import { Card, Empty, Pill, Spinner, ago, useLoad } from './kit'

const BOARD = [
  ['waiting', 'Waiting', 'off'],
  ['running', 'Running', 'info'],
  ['approval', 'Requires approval', 'warn'],
  ['completed', 'Completed', 'ok'],
  ['failed', 'Failed', 'bad'],
]

export const HomeCommand = forwardRef(function HomeCommand(
  { go, confirm, automations, onFiles, openConversation },
  ref,
) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [results, setResults] = useState([])
  const [tab, setTab] = useState('running')
  const input = useRef(null)
  const [cc, reloadCC] = useLoad('/api/command-center', { every: 8 })
  const [approvals, reloadApprovals] = useLoad('/api/approvals?status=pending', { every: 15 })
  const [log, reloadLog] = useLoad('/api/control/timeline?limit=12', { every: 20 })
  const [notes] = useLoad('/api/notifications', { every: 30 })
  const speech = useSpeech((t, final) => {
    setText(t)
    if (final) void run(t, 'voice')
  })
  useImperativeHandle(ref, () => ({ focus: () => input.current?.focus() }))
  useEffect(() => {
    let timer = null
    const again = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        void reloadCC()
        void reloadApprovals()
        void reloadLog()
      }, 600)
    }
    const offs = ['job', 'notification'].map((t) => live.on(t, again))
    return () => {
      clearTimeout(timer)
      offs.forEach((off) => off())
    }
  }, [reloadCC, reloadApprovals, reloadLog])

  const push = (r) => setResults((x) => [{ id: `${Date.now()}`, at: new Date().toISOString(), ...r }, ...x].slice(0, 6))

  async function run(raw, source = 'text') {
    const cmd = raw.trim()
    if (!cmd || busy) return
    if (SENSITIVE.test(cmd)) {
      const ok = await confirm({
        title: 'Run this command?',
        icon: ShieldAlert,
        confirm: 'Run it',
        body: (
          <>
            <p>This command may change or send something:</p>
            <blockquote>{cmd}</blockquote>
            <p className="jh-muted">
              Tools that act outside JARVIS still stop for your approval before they run, but nothing starts without
              this confirmation.
            </p>
          </>
        ),
      })
      if (!ok) {
        push({ text: cmd, status: 'cancelled', message: 'Cancelled — nothing was sent.' })
        return
      }
    }
    setBusy(true)
    setText('')
    try {
      const out = await api('/api/command', {
        method: 'POST',
        json: { text: cmd, source, tz_offset_minutes: -new Date().getTimezoneOffset() },
      })
      if (out.run_chat) {
        const job = await api('/api/fleet/dispatch', { method: 'POST', json: { text: cmd } })
        push({
          text: cmd,
          status: 'running',
          message: `Sent to the Central Orchestrator as task “${job.title}”. It plans the work and asks before risky steps.`,
          job,
        })
      } else {
        push({ text: cmd, status: out.ok ? 'completed' : 'failed', message: out.message || 'Done.', out })
        if (out.navigate) {
          const target = out.navigate
          setTimeout(
            () => (target === 'workspace' && out.conversation_id ? openConversation(out.conversation_id) : go(target)),
            600,
          )
        }
      }
      void reloadCC()
      void reloadLog()
    } catch (e) {
      push({ text: cmd, status: 'failed', message: e.message })
    } finally {
      setBusy(false)
    }
  }

  const decide = async (a, approved) => {
    const ok = await confirm({
      title: approved ? 'Approve this action?' : 'Deny this action?',
      danger: !approved,
      confirm: approved ? 'Approve' : 'Deny',
      body: (
        <>
          <p>
            <b>{a.tool}</b> requested by {a.agent || 'the assistant'} · risk {a.risk}
          </p>
          {a.reason && <p>{a.reason}</p>}
          <pre className="jh-pre">{JSON.stringify(a.arguments, null, 2).slice(0, 800)}</pre>
        </>
      ),
    })
    if (!ok) return
    try {
      await api(`/api/approvals/${a.id}/decision`, { method: 'POST', json: { approved } })
      toast.ok(approved ? 'Approved — the action runs now.' : 'Denied.')
      void reloadApprovals()
      void reloadCC()
    } catch (e) {
      toast.err(e)
    }
  }

  const lists = {
    waiting: cc?.pending || [],
    running: cc?.active || [],
    approval: approvals || [],
    completed: cc?.completed || [],
    failed: cc?.failed || [],
  }
  const count = {
    waiting: (cc?.counts?.queued || 0) + (cc?.counts?.paused || 0),
    running: cc?.counts?.running || 0,
    approval: approvals?.length ?? cc?.pending_approvals ?? 0,
    completed: cc?.counts?.completed || 0,
    failed: (cc?.counts?.failed || 0) + (cc?.counts?.cancelled || 0),
  }
  const desktop = typeof window !== 'undefined' && 'copilotDesktop' in window
  const chips = [
    [
      'Voice commands',
      Mic,
      speech.sttSupported,
      speech.sttSupported ? 'Use the mic button' : 'This browser has no speech recognition',
    ],
    ['Text commands', Keyboard, true, 'Type in the box above'],
    ['Task execution', ListTree, true, 'Runs on the real task queue'],
    ['Browser automation', MousePointerClick, false, 'No browser-automation integration is connected'],
    ['App launching', AppWindow, desktop, desktop ? 'Desktop app connected' : 'Needs the JARVIS desktop app'],
    ['File operations', FolderOpen, true, 'Open the file manager', onFiles],
    ['System monitoring', Gauge, true, 'Live readings above', () => scrollTo('jh-monitor')],
    ['Workflows', Workflow, true, 'Open automation', () => go('jobs')],
    ['Scheduled tasks', CalendarClock, true, 'Open background tasks', () => go('jobs')],
    ['Notifications', Bell, true, 'Delivered in the bell menu'],
  ]
  const halted = cc?.halt?.on

  return (
    <Card
      id="jh-command"
      title="Command center"
      icon={Command}
      sub="Tell JARVIS what to do — control commands run instantly, everything else becomes an orchestrated task"
      actions={
        <button className="jh-btn ghost sm" onClick={() => go('command')}>
          Full command center
        </button>
      }
    >
      {halted && (
        <p className="jh-error" role="alert">
          <ShieldAlert size={15} aria-hidden="true" /> Emergency stop is on — new tasks wait until an administrator
          resumes the system.
        </p>
      )}
      <form
        className="jh-command"
        onSubmit={(e) => {
          e.preventDefault()
          void run(text)
        }}
      >
        <Command size={17} aria-hidden="true" />
        <input
          ref={input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Tell JARVIS what you want to accomplish..."
          aria-label="Command"
          maxLength={4000}
        />
        {speech.sttSupported && (
          <button
            type="button"
            className={`jh-icon-btn ${speech.listening ? 'live' : ''}`}
            onClick={() => (speech.listening ? speech.stop() : speech.start())}
            aria-pressed={speech.listening}
            aria-label={speech.listening ? 'Stop voice command' : 'Speak a command'}
            data-tip={speech.listening ? 'Listening…' : 'Voice command'}
          >
            {speech.listening ? <MicOff size={17} /> : <Mic size={17} />}
          </button>
        )}
        <button className="jh-btn primary" disabled={!text.trim() || busy}>
          {busy ? <Spinner /> : <Send size={15} aria-hidden="true" />} Run
        </button>
      </form>
      <div className="jh-examples">
        {[
          'What is the status?',
          'Remind me to call the bank tomorrow at 10am',
          'Pause all',
          'Retry failed',
          'Open knowledge',
        ].map((ex) => (
          <button key={ex} className="jh-chip" onClick={() => setText(ex)}>
            {ex}
          </button>
        ))}
      </div>
      {results.length > 0 && (
        <ul className="jh-results" aria-live="polite">
          {results.map((r) => (
            <li key={r.id} className={r.status}>
              <div>
                <b>{r.text}</b>
                <span>{r.message}</span>
              </div>
              <div className="jh-row">
                <Pill
                  tone={
                    r.status === 'completed'
                      ? 'ok'
                      : r.status === 'running'
                        ? 'info'
                        : r.status === 'failed'
                          ? 'bad'
                          : 'off'
                  }
                >
                  {r.status === 'cancelled' ? 'Cancelled' : r.status[0].toUpperCase() + r.status.slice(1)}
                </Pill>
                {r.job && (
                  <button
                    className="jh-btn sm ghost"
                    onClick={() => {
                      chatHandoff.put({ text: r.text, send: true })
                      go('workspace')
                    }}
                  >
                    <MessageSquare size={13} aria-hidden="true" /> Ask in chat instead
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="jh-board" role="tablist" aria-label="Task status">
        {BOARD.map(([id, label, tone]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={`jh-board-tab ${tab === id ? 'on' : ''}`}
            onClick={() => setTab(id)}
          >
            <Pill tone={tone}>{label}</Pill>
            <b>{count[id]}</b>
          </button>
        ))}
      </div>
      <div className="jh-board-list" role="tabpanel">
        {!cc ? (
          <p className="jh-muted">Loading…</p>
        ) : lists[tab].length === 0 ? (
          <p className="jh-muted">Nothing {BOARD.find((b) => b[0] === tab)[1].toLowerCase()} right now.</p>
        ) : tab === 'approval' ? (
          <ul>
            {lists.approval.map((a) => (
              <li key={a.id}>
                <div>
                  <b>{a.tool}</b>
                  <small className="jh-muted">
                    {a.agent || 'assistant'} · risk {a.risk} · {ago(a.created_at)}
                  </small>
                </div>
                {a.agent?.startsWith('ma-') ? (
                  <button
                    className="jh-btn sm"
                    onClick={() => {
                      sessionStorage.setItem('mac.page', 'approvals')
                      go('agent-control')
                    }}
                  >
                    Review in control center
                  </button>
                ) : (
                  <div className="jh-row">
                    <button className="jh-btn sm primary" onClick={() => decide(a, true)}>
                      <Check size={13} aria-hidden="true" /> Approve
                    </button>
                    <button className="jh-btn sm" onClick={() => decide(a, false)}>
                      <X size={13} aria-hidden="true" /> Deny
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <ul>
            {lists[tab].map((j) => (
              <li key={j.id}>
                <div>
                  <b>{j.title}</b>
                  <small className="jh-muted">
                    {j.agent || 'auto'} · {j.status}
                    {j.finished_at
                      ? ` · finished ${ago(j.finished_at)}`
                      : j.started_at
                        ? ` · started ${ago(j.started_at)}`
                        : ` · created ${ago(j.created_at)}`}
                    {j.error ? ` · ${j.error.slice(0, 120)}` : ''}
                  </small>
                </div>
                {j.status === 'running' && <span className="jh-indeterminate small" aria-hidden="true" />}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="jh-split">
        <div>
          <h3>What the command center can do here</h3>
          <ul className="jh-capchips">
            {chips.map(([label, Icon, ok, why, fn]) => (
              <li key={label}>
                <button
                  className={`jh-capchip ${ok ? 'ok' : 'off'}`}
                  onClick={fn || (() => toast.ok(`${label}: ${why}`))}
                  title={why}
                >
                  <Icon size={14} aria-hidden="true" />
                  <span>{label}</span>
                  <small>{ok ? 'Ready' : 'Not connected'}</small>
                </button>
              </li>
            ))}
          </ul>
          <h3>Scheduled tasks</h3>
          {!automations ? (
            <p className="jh-muted">Loading…</p>
          ) : automations.length === 0 ? (
            <p className="jh-muted">No scheduled workflows yet.</p>
          ) : (
            <ul className="jh-mini">
              {automations.slice(0, 4).map((w) => (
                <li key={w.id}>
                  <span>{w.name}</span>
                  <small className="jh-muted">
                    {w.enabled ? (w.next_run_at ? `next ${ago(w.next_run_at)}` : w.trigger) : 'paused'}
                  </small>
                </li>
              ))}
            </ul>
          )}
          <h3>Notifications</h3>
          {!notes ? (
            <p className="jh-muted">Loading…</p>
          ) : notes.length === 0 ? (
            <p className="jh-muted">No notifications.</p>
          ) : (
            <ul className="jh-mini">
              {notes.slice(0, 4).map((n) => (
                <li key={n.id} className={n.read ? '' : 'unread'}>
                  <span>{n.title}</span>
                  <small className="jh-muted">{ago(n.created_at)}</small>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <h3>Execution log</h3>
          {!log ? (
            <p className="jh-muted">Loading…</p>
          ) : log.length === 0 ? (
            <Empty title="No activity yet">Commands, tasks and approvals appear here as they happen.</Empty>
          ) : (
            <ol className="jh-log">
              {log.map((e) => (
                <li key={e.id}>
                  <time>{new Date(e.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
                  <code>{e.event}</code>
                  <span>{e.detail}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </Card>
  )
})

function scrollTo(id) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

// The Super Brain page: its five parts with what each really has, the ten steps of the last request, and habits worth
// an automation. The twelve specialists are on the AI Agents page.
import {
  ArrowRight,
  Check,
  CircleAlert,
  HeartHandshake,
  Layers,
  Lightbulb,
  Minus,
  Network,
  Send,
  ShieldCheck,
  Workflow,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { TOPIC_LABEL } from './logic'

const offset = () => -new Date().getTimezoneOffset()

/** A page's picture with its name on it. */
export function Banner({ img, alt, title, children }) {
  return (
    <header className={`al-banner al-banner-${img}`}>
      <img
        src={`/images/altron-${img}.webp`}
        srcSet={`/images/altron-${img}-720.webp 720w, /images/altron-${img}.webp 1400w`}
        sizes="(max-width: 700px) 100vw, 1000px"
        alt={alt}
      />
      <div>
        <h2 className="al-title">{title}</h2>
        <p>{children}</p>
      </div>
    </header>
  )
}

function useBrain() {
  const [b, setB] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let on = true
    api(`/api/altron/brain?offset=${offset()}`).then(
      (r) => on && setB(r),
      (e) => on && setError(e.message),
    )
    return () => {
      on = false
    }
  }, [])
  return [b, error]
}

const n = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

const PARTS = [
  {
    id: 'reasoning',
    name: 'Advanced reasoning',
    icon: Workflow,
    about: 'Breaks a request into steps, compares ways to do it and picks the model that fits.',
    now: (p, b) => (p.ok ? b.model || 'The model on this PC' : 'No AI model is connected yet'),
  },
  {
    id: 'emotion',
    name: 'Emotional intelligence',
    icon: HeartHandshake,
    about: 'Reads the tone of your words and answers shorter, calmer or kinder. It is a guess, never a claim.',
    now: () => 'Reads every request, sends nothing extra anywhere',
  },
  {
    id: 'context',
    name: 'Context intelligence',
    icon: Layers,
    about: 'Brings the notes, the conversation and the project that belong to your request.',
    now: (p) => (p.ok ? `${n(p.notes, 'note')}, ${n(p.turns, 'saved answer')}` : 'Memory is switched off'),
  },
  {
    id: 'prediction',
    name: 'Predictive intelligence',
    icon: Lightbulb,
    about: 'Finds what you repeat and offers to automate it. It never runs a guess by itself.',
    now: (p) => (p.found ? `${n(p.found, 'suggestion')} below` : 'No habit found yet'),
  },
  {
    id: 'checking',
    name: 'Self-verification',
    icon: ShieldCheck,
    about: 'Checks the result of each action and reports a failure as a failure.',
    now: (p) => `${n(p.ran, 'action')} written down, ${p.failed} failed`,
  },
]

const TONE = {
  tired: 'sounded tired',
  frustrated: 'sounded frustrated',
  stressed: 'sounded under pressure',
  sad: 'sounded sad',
  confused: 'sounded unsure',
  happy: 'sounded pleased',
}

/** The ten steps of one request, from what was really recorded: [name, state, words]. */
export function trace(x, { keep = true, agents = [] } = {}) {
  const r = x.reading || {}
  const failed = (x.results || []).filter((y) => !y.ok).length
  const acted = x.results?.length || 0
  const quick = x.quick !== undefined
  const agent = agents.find((a) => a.id === r.agent)?.name
  const feel = [
    r.tone && `your words ${TONE[r.tone]}`,
    r.urgent && 'urgent',
    r.length && (r.length === 'short' ? 'short answer wanted' : 'detailed answer wanted'),
  ].filter(Boolean)
  const saw = [
    ...(x.investigated || []),
    r.notes && n(r.notes, 'note from memory', 'notes from memory'),
    r.project && 'your project',
  ].filter(Boolean)
  const end = x.bad || failed ? 'fail' : 'done'
  return [
    ['Understand', 'done', [TOPIC_LABEL[x.topic], ...feel].filter(Boolean).join(', ')],
    ['Collect context', saw.length ? 'done' : 'skip', saw.join(', ') || 'Nothing needed'],
    [
      'Choose the tool',
      'done',
      quick ? 'Done directly, without an AI model' : [agent, x.model].filter(Boolean).join(', '),
    ],
    ['Make a plan', x.tasks?.length ? 'done' : 'skip', x.tasks?.length ? n(x.tasks.length, 'step') : 'One step'],
    [
      'Ask permission',
      x.allowed === undefined ? 'skip' : x.allowed ? 'done' : 'fail',
      x.allowed === undefined ? 'Nothing that needs a yes' : x.allowed ? 'You said yes' : 'You said no',
    ],
    [
      'Work side by side',
      x.summary?.parallel > 1 ? 'done' : 'skip',
      x.summary?.parallel > 1 ? `${x.summary.parallel} at the same time` : 'Not needed',
    ],
    ['Watch the work', 'done', x.ms || x.quick ? `${((x.ms || x.quick) / 1000).toFixed(1)} s` : 'Followed to the end'],
    [
      'Check the result',
      acted || x.tasks?.length || quick ? end : 'skip',
      acted
        ? failed
          ? `${failed} of ${acted} failed`
          : `${n(acted, 'action')} confirmed`
        : x.tasks?.length
          ? `${x.summary?.done ?? 0} of ${x.tasks.length} completed`
          : quick
            ? x.bad
              ? 'It did not work'
              : 'The program reported back'
            : 'An answer, nothing was changed',
    ],
    ['Report', x.reply ? 'done' : 'fail', x.reply ? 'On screen' : 'No answer came'],
    ['Save', keep ? 'done' : 'skip', keep ? 'In this conversation' : 'Saving is off in Settings'],
  ]
}

const MARK = { done: Check, fail: CircleAlert, skip: Minus }

export function BrainRoom({ last, keep, fill, send }) {
  const [b, error] = useBrain()
  return (
    <div className="al-stack">
      <Banner img="brain" alt="A glowing red brain inside a network of light" title="Super Brain">
        Five parts work around the AI model before, during and after every request.
      </Banner>
      {error && <p className="al-error">{error}</p>}
      <ul className="al-parts">
        {PARTS.map((p) => (
          <li key={p.id} className={b && !b.parts[p.id].ok ? 'off' : ''}>
            <p.icon size={22} aria-hidden="true" />
            <b>{p.name}</b>
            <span>{p.about}</span>
            <small>{b ? p.now(b.parts[p.id], b) : 'Reading…'}</small>
          </li>
        ))}
      </ul>
      <div className="al-cols even">
        <section className="al-card">
          <h3>Your last request, step by step</h3>
          {last?.done ? (
            <>
              <p>“{last.q}”</p>
              <ol className="al-trace">
                {trace(last, { keep, agents: b?.agents }).map(([name, state, words]) => {
                  const Icon = MARK[state]
                  return (
                    <li key={name} className={state}>
                      <Icon size={16} aria-label={{ done: 'Done', fail: 'Failed', skip: 'Not needed' }[state]} />
                      <b>{name}</b>
                      <span>{words}</span>
                    </li>
                  )
                })}
              </ol>
            </>
          ) : (
            <p className="al-sub">{last ? 'Working on it…' : 'Ask something below and its ten steps show here.'}</p>
          )}
        </section>
        <section className="al-card">
          <h3>What I could do for you</h3>
          {b && !b.items.length && !b.next && (
            <p className="al-sub">
              Nothing yet. When you do the same thing on three days, I suggest one phrase for it here.
            </p>
          )}
          {b?.next && (
            <div className="al-tip">
              <p>Usually this comes next: “{b.next}”.</p>
              <button onClick={() => send(b.next)}>Do it now</button>
            </div>
          )}
          {(b?.items || []).map((x) => (
            <div key={x.text} className="al-tip">
              <p>{x.text}</p>
              <button onClick={() => (x.ask ? send(x.ask) : fill(x.fill))}>{x.offer}</button>
            </div>
          ))}
          <h3>Try saying</h3>
          <div className="al-row">
            {['Continue my project', 'Handle my daily tasks', 'Prepare my work environment'].map((t) => (
              <button key={t} onClick={() => send(t)}>
                {t}
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}

/** The twelve specialists and the orchestrator that picks among them. */
export function Team({ open, onTask }) {
  const [b, error] = useBrain()
  const [who, setWho] = useState('') // '' = the orchestrator chooses
  const [task, setTask] = useState('')
  const [busy, setBusy] = useState(false)
  const chosen = b?.agents.find((a) => a.id === who)
  const give = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      await api('/api/fleet/tasks', {
        method: 'POST',
        json: { agent: chosen?.fleet || 'ma-orchestrator', prompt: task.trim(), title: task.trim().slice(0, 80) },
      })
      setTask('')
      toast.ok('The task has started. You can follow it on this page.')
      onTask()
    } catch (err) {
      toast.err(err)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Banner img="agents" alt="A glowing core with lines of light to many panels" title="AI Agents">
        Twelve specialists. The orchestrator picks the right ones, or you choose.
      </Banner>
      <form className="al-card" onSubmit={give}>
        <h3>{chosen ? `Task for the ${chosen.name}` : 'Task for the whole team'}</h3>
        <div className="al-find big">
          <Network size={18} aria-hidden="true" />
          <input
            id="al-team-task"
            value={task}
            onChange={(e) => setTask(e.target.value)}
            placeholder="For example: compare three invoicing tools for a small shop"
            aria-label="Task for the agents"
            maxLength={4000}
          />
          <button className="al-primary" disabled={busy || task.trim().length < 4}>
            <Send size={16} /> Start
          </button>
        </div>
        {chosen && (
          <button type="button" onClick={() => setWho('')}>
            Let the orchestrator choose
          </button>
        )}
      </form>
      {error && <p className="al-error">{error}</p>}
      <ul className="al-team">
        {(b?.agents || []).map((a) => (
          <li key={a.id}>
            <button
              aria-pressed={a.fleet ? who === a.id : undefined}
              onClick={() => {
                if (a.page) return open(a.page)
                setWho(a.id)
                document.getElementById('al-team-task')?.focus()
              }}
            >
              <b>{a.name}</b>
              <span>{a.about}</span>
              <small>
                {a.page ? (
                  <>
                    Opens its page <ArrowRight size={13} />
                  </>
                ) : a.working ? (
                  `${n(a.working, 'task')} now`
                ) : a.done + a.failed ? (
                  `${a.done} done, ${a.failed} failed in 30 days`
                ) : (
                  'Ready'
                )}
              </small>
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

export const VoiceBanner = () => (
  <Banner img="voice" alt="A red microphone inside rings of light" title="Voice Intelligence">
    Say “Hey ALTRON” and your request. Say “stop” at any moment.
  </Banner>
)
export const PcBanner = () => (
  <Banner img="pc" alt="A control room with a digital head on a large screen" title="PC Intelligence">
    Apps, windows, files, sound and commands on this PC. Anything risky asks first.
  </Banner>
)

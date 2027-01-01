// One question and its answer, and the list of saved conversations beside them.
import { Check, Copy, MessageSquarePlus, Network, Pencil, RefreshCw, Search, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Markdown } from '../../components/Markdown'
import { toast } from '../../lib/toast'
import { AGENT_TOPICS, nextStep, TOPIC_LABEL, withoutNextStep } from './logic'
import { TaskBoard } from './TaskBoard'

export function Turn({ x, busy, onAgents, onAgain, onRemove }) {
  const copy = () =>
    navigator.clipboard.writeText(x.reply).then(
      () => toast.ok('Copied'),
      () => toast.err('The browser did not allow copying.'),
    )
  return (
    <div className="al-turn">
      <div className="al-you">
        <Search size={13} /> {x.q}
        <small>{x.quick ? `${(x.quick / 1000).toFixed(1)} s` : TOPIC_LABEL[x.topic]}</small>
      </div>
      <div className={`al-reply ${x.bad ? 'bad' : ''}`}>
        {x.reply ? (
          <Markdown
            streaming={!x.done}
            text={x.tasks?.length ? x.reply.split('\n')[0] : x.quick === undefined ? withoutNextStep(x.reply) : x.reply}
          />
        ) : (
          <span className="al-dim">{x.done ? 'No answer.' : 'Working on it…'}</span>
        )}
        <TaskBoard tasks={x.tasks} summary={x.summary} />
        {x.sources?.length ? (
          <ol className="al-sources">
            {x.sources.map((src, i) => (
              <li key={src.n ?? i}>
                {src.url ? (
                  <a href={src.url} target="_blank" rel="noreferrer">
                    [{src.n ?? i + 1}] {src.title}
                  </a>
                ) : (
                  src.title
                )}
              </li>
            ))}
          </ol>
        ) : null}
        {x.results.map((r, j) => (
          <div key={j} className={`al-result ${r.ok ? 'ok' : 'bad'}`}>
            {r.ok ? <Check size={13} /> : <X size={13} />} {r.action}: {r.text}
            {r.items?.length ? (
              <ul>
                {r.items.map((it) => (
                  <li key={it.name}>
                    {it.name} <small>{it.meta}</small>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ))}
        {x.done && x.quick === undefined && <Report x={x} onAgents={() => onAgents(x)} />}
        {x.done && x.reply && (
          <div className="al-turn-acts">
            <button onClick={copy}>
              <Copy size={14} /> Copy
            </button>
            {x.quick === undefined && !x.results.length && (
              <button onClick={() => onAgain(x)} disabled={busy}>
                <RefreshCw size={14} /> Answer again
              </button>
            )}
            {onRemove && (
              <button onClick={() => onRemove(x)} aria-label="Remove this question and answer">
                <Trash2 size={14} /> Remove
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/** The closing report: what was asked, investigated and done, what failed, and the next step. */
function Report({ x, onAgents }) {
  const ok = x.results.filter((r) => r.ok).length
  const failed = x.results.length - ok
  const next = nextStep(x.reply)
  return (
    <dl className="al-report">
      <dt>Requested</dt>
      <dd>
        {x.q}
        {x.doc ? ` (with ${x.doc})` : ''}
      </dd>
      <dt>Investigated</dt>
      <dd>{x.investigated.length ? x.investigated.join(' · ') : 'Nothing needed: answered from knowledge'}</dd>
      <dt>Actions</dt>
      <dd>
        {x.results.length
          ? `${ok} succeeded${failed ? `, ${failed} failed` : ''}`
          : 'None performed — nothing was changed on your PC or accounts'}
      </dd>
      {next && (
        <>
          <dt>Next step</dt>
          <dd className="al-next">{next}</dd>
        </>
      )}
      {AGENT_TOPICS.has(x.topic) && (
        <dd className="al-report-actions">
          {x.agentTask ? (
            <span>
              <Check size={13} /> Assigned to the agent team
            </span>
          ) : (
            <button onClick={onAgents}>
              <Network size={14} /> Hand this to the agent team
            </button>
          )}
        </dd>
      )}
    </dl>
  )
}

const day = (iso) => new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short' })

export function ChatList({ chats, busy, keep }) {
  const { chats: rows, id, load, error } = chats
  const [q, setQ] = useState('')
  const [edit, setEdit] = useState(null) // { id, title }
  const [gone, setGone] = useState('') // the one that waits for "yes, delete"
  const first = useRef(true)
  useEffect(() => {
    const t = setTimeout(() => void load(q.trim()), first.current ? 0 : 250)
    first.current = false
    return () => clearTimeout(t)
  }, [q, load])
  const act = (p) => p.catch((e) => toast.err(e))
  return (
    <aside className="al-chats" aria-label="Saved conversations">
      <button className="al-primary" onClick={chats.fresh} disabled={busy}>
        <MessageSquarePlus size={16} /> New conversation
      </button>
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search conversations"
        aria-label="Search conversations"
      />
      {error && <p className="al-error">{error}</p>}
      {!keep && <p className="al-sub">Saving is off in Settings. New questions are not kept.</p>}
      {rows && !rows.length && (
        <p className="al-sub">{q ? 'No conversation with these words.' : 'What you ask is saved here.'}</p>
      )}
      <ul>
        {(rows || []).map((c) => (
          <li key={c.id} className={c.id === id ? 'on' : ''}>
            {edit?.id === c.id ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void act(chats.rename(c.id, edit.title).then(() => setEdit(null)))
                }}
              >
                <input
                  autoFocus
                  value={edit.title}
                  maxLength={120}
                  onChange={(e) => setEdit({ ...edit, title: e.target.value })}
                  aria-label="Name of the conversation"
                />
                <button type="submit" disabled={!edit.title.trim()} aria-label="Save the name">
                  <Check size={15} />
                </button>
                <button type="button" onClick={() => setEdit(null)} aria-label="Keep the old name">
                  <X size={15} />
                </button>
              </form>
            ) : gone === c.id ? (
              <div className="al-chats-ask">
                <span>Delete it for good?</span>
                <button onClick={() => (setGone(''), act(chats.remove(c.id)))}>Delete</button>
                <button onClick={() => setGone('')}>Keep</button>
              </div>
            ) : (
              <>
                <button className="al-chats-open" disabled={busy} onClick={() => act(chats.open(c.id))} title={c.title}>
                  {c.title}
                  <small>{day(c.updated_at)}</small>
                </button>
                <button onClick={() => setEdit({ id: c.id, title: c.title })} aria-label={`Rename ${c.title}`}>
                  <Pencil size={14} />
                </button>
                <button onClick={() => setGone(c.id)} disabled={busy} aria-label={`Delete ${c.title}`}>
                  <Trash2 size={14} />
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </aside>
  )
}

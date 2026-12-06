// Pipeline: start a package and watch the agents work on it. Each card is a real step of the backend state
// machine (understanding → … → validating → your approval), lit by the package's own stage and stage log.
import {
  BadgeCheck,
  Ban,
  ChevronRight,
  ListTree,
  Loader2,
  Pause,
  Play,
  Rocket,
  RotateCcw,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react'
import { useState } from 'react'
import { timeAgo } from '../../lib/agents'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { PackageDetail } from './PackageDetail'
import { agentNote, agentStates, AGENTS, DECIDE, LABELS, LANG_NAME, LANGS, StageChip, usePackage } from './shared'

const STATE_TEXT = {
  done: 'Done',
  active: 'Working',
  paused: 'Paused',
  failed: 'Stopped',
  pending: 'Waiting',
  skipped: 'Not requested',
}

export function Pipeline({ packages, openId, setOpenId, reload, onStart, starting, status, profile, onTab }) {
  const current = openId || packages[0]?.id
  return (
    <div className="cs-col">
      <NewPackage onStart={onStart} starting={starting} llm={status.llm.available} profile={profile} />
      {packages.length === 0 ? (
        <p className="cs-dim">No packages yet. Start one above, or pick a scored topic in Opportunities.</p>
      ) : (
        <div className="cs-pk">
          <ul className="cs-pk-list" aria-label="Content packages">
            {packages.map((p) => (
              <li key={p.id}>
                <button className={p.id === current ? 'on' : ''} onClick={() => setOpenId(p.id)}>
                  <b>{p.title || p.topic}</b>
                  <span className="cs-pk-meta">
                    <StageChip stage={p.stage} />
                    <small>
                      v{p.version} · {LANG_NAME[p.language] || p.language}
                      {p.quality_score != null ? ` · QA ${p.quality_score}` : ''}
                    </small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <PackageView key={current} id={current} reload={reload} onTab={onTab} onDeleted={() => setOpenId(null)} />
        </div>
      )}
    </div>
  )
}

function NewPackage({ onStart, starting, llm, profile }) {
  const [f, setF] = useState({ topic: '', language: profile.language || 'en', full: true, instructions: '' })
  return (
    <form
      className="cs-card cs-new"
      onSubmit={(e) => {
        e.preventDefault()
        onStart({ ...f, topic: f.topic.trim() }).then((ok) => ok && setF({ ...f, topic: '', instructions: '' }))
      }}
    >
      <div className="cs-row">
        <label className="cs-grow">
          <span className="sr-only">Topic</span>
          <input
            value={f.topic}
            onChange={(e) => setF({ ...f, topic: e.target.value })}
            placeholder="Topic, e.g. build an AI agent in Python"
            minLength={2}
            maxLength={200}
            required
          />
        </label>
        <select aria-label="Language" value={f.language} onChange={(e) => setF({ ...f, language: e.target.value })}>
          {LANGS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <label className="cs-check">
          <input type="checkbox" checked={f.full} onChange={(e) => setF({ ...f, full: e.target.checked })} /> Full
          production
        </label>
        <button className="btn primary" disabled={!llm || Boolean(starting) || f.topic.trim().length < 2}>
          {starting ? <Loader2 size={15} className="cs-spin" /> : <Rocket size={15} aria-hidden="true" />}
          {starting ? 'Starting…' : 'Start agents'}
        </button>
      </div>
      <input
        className="cs-input"
        aria-label="Notes for the agents (optional)"
        value={f.instructions}
        onChange={(e) => setF({ ...f, instructions: e.target.value })}
        maxLength={2000}
        placeholder="Notes for the agents (optional): angle, audience level, what to include or avoid"
      />
      <p className="cs-dim">
        {llm
          ? 'Research → plan → script → edit → ' +
            (f.full ? 'voice, thumbnail and both videos → ' : '') +
            'QA → waits for your approval. Nothing is published.'
          : 'Writing scripts needs a language model: set LLM_PROVIDER on the server.'}
      </p>
    </form>
  )
}

function PackageView({ id, reload, onTab, onDeleted }) {
  const { p, setP, live, error } = usePackage(id, () => reload())
  const [busy, setBusy] = useState('')
  const [notes, setNotes] = useState('')
  const [showRegen, setShowRegen] = useState(false)
  if (error && !p) return <div className="alert">{error}</div>
  if (!p) return <p className="cs-dim">Loading package…</p>

  const control = async (action, json) => {
    setBusy(action)
    try {
      const d = await api(`/api/creator/packages/${p.id}/${action}`, { method: 'POST', json: json || {} })
      setP(d)
      if (d.message) toast.ok(d.message)
      reload()
    } catch (e) {
      toast.err(e)
    } finally {
      setBusy('')
    }
  }
  const remove = async () => {
    if (!window.confirm('Delete this package and its media? Drafts already created in Social stay.')) return
    try {
      await api(`/api/creator/packages/${p.id}`, { method: 'DELETE' })
      onDeleted()
      reload()
    } catch (e) {
      toast.err(e)
    }
  }
  const states = agentStates(p)
  const canRetry = ['failed', 'cancelled'].includes(p.stage)
  const canRegen = !live && p.content?.title && p.stage !== 'published'

  return (
    <article className="cs-pv" aria-label={`Package: ${p.topic}`}>
      <header className="cs-card cs-pv-head">
        <div>
          <p className="cs-eyebrow">
            {p.topic} · {LANG_NAME[p.language] || p.language} · {p.full ? 'full production' : 'script only'}
          </p>
          <h2>{p.content?.title || p.topic}</h2>
          <p className="cs-dim">
            Version {p.version} · started {timeAgo(p.created_at)}
            {p.score != null && ` · opportunity score ${p.score}`}
          </p>
        </div>
        <StageChip stage={p.stage} />
      </header>

      <section className="cs-card" aria-label="Agents">
        <ol className="cs-agents">
          {AGENTS.map((a, i) => {
            const st = states[i]
            const note = agentNote(p, a)
            const Icon = a.icon
            return (
              <li key={a.id} className={`cs-agent ${st}`}>
                <div className="cs-agent-card">
                  <span className="cs-agent-icon" aria-hidden="true">
                    {st === 'active' && a.id !== 'approval' ? (
                      <Loader2 size={18} className="cs-spin" />
                    ) : (
                      <Icon size={18} />
                    )}
                  </span>
                  <b>{a.name}</b>
                  <small className="cs-agent-does">{a.does}</small>
                  <span className={`cs-agent-state ${st}`}>
                    {a.id === 'approval' && st === 'active' ? LABELS[p.stage] : STATE_TEXT[st]}
                  </span>
                  {note && st !== 'pending' && (
                    <small className="cs-agent-note" title={note.detail}>
                      {note.detail}
                    </small>
                  )}
                </div>
                {i < AGENTS.length - 1 && (
                  <span className={`cs-link ${states[i] === 'done' ? 'lit' : ''}`} aria-hidden="true" />
                )}
              </li>
            )
          })}
        </ol>

        {p.error && <p className="alert">{p.error}</p>}
        <div className="cs-row cs-controls">
          {live && (
            <button className="btn sm" disabled={Boolean(busy)} onClick={() => control('pause')}>
              <Pause size={14} aria-hidden="true" /> Pause
            </button>
          )}
          {p.stage === 'paused' && !live && (
            <button className="btn primary sm" disabled={Boolean(busy)} onClick={() => control('resume')}>
              <Play size={14} aria-hidden="true" /> Resume
            </button>
          )}
          {(live || p.stage === 'paused') && (
            <button className="btn ghost danger sm" disabled={Boolean(busy)} onClick={() => control('cancel')}>
              <Ban size={14} aria-hidden="true" /> Cancel
            </button>
          )}
          {canRetry && (
            <button className="btn primary sm" disabled={Boolean(busy)} onClick={() => control('retry')}>
              <RotateCcw size={14} aria-hidden="true" /> Retry from{' '}
              {LABELS[p.resume_from]?.toLowerCase() || 'the start'}
            </button>
          )}
          {canRegen && (
            <button
              className="btn sm"
              disabled={Boolean(busy)}
              onClick={() => setShowRegen((v) => !v)}
              aria-expanded={showRegen}
            >
              <Wand2 size={14} aria-hidden="true" /> Regenerate…
            </button>
          )}
          {DECIDE.has(p.stage) && (
            <button className="btn primary sm" onClick={() => onTab('approvals', p.id)}>
              <BadgeCheck size={14} aria-hidden="true" /> Review in Approval Center <ChevronRight size={14} />
            </button>
          )}
          {!live && (
            <button className="btn ghost danger sm" onClick={remove}>
              <Trash2 size={14} aria-hidden="true" /> Delete
            </button>
          )}
        </div>
        {showRegen && canRegen && (
          <form
            className="cs-regen"
            onSubmit={(e) => {
              e.preventDefault()
              if (p.stage === 'approved' && !window.confirm('Regenerating withdraws the current approval. Continue?'))
                return
              control('regenerate', { instructions: notes }).then(() => setShowRegen(false))
            }}
          >
            <input
              className="cs-input"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={2000}
              placeholder="What should change? e.g. simpler words, add a real example, shorter intro"
              aria-label="Notes for the new version"
            />
            <button className="btn primary sm" disabled={Boolean(busy)}>
              <Sparkles size={14} aria-hidden="true" /> Write version {p.version + 1}
            </button>
          </form>
        )}
        <details className="cs-log">
          <summary>
            <ListTree size={14} aria-hidden="true" /> Activity log ({p.stage_log.length})
          </summary>
          <ol>
            {[...p.stage_log].reverse().map((l, n) => (
              <li key={n} className={l.level}>
                <time dateTime={l.at}>{new Date(l.at).toLocaleTimeString()}</time>
                <b>{l.agent}</b>
                <span>{l.detail}</span>
              </li>
            ))}
          </ol>
        </details>
      </section>

      <PackageDetail key={`${p.id}`} p={p} setP={setP} live={live} reload={reload} />
    </article>
  )
}

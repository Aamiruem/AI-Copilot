import {
  Archive,
  ArchiveRestore,
  Bot,
  Check,
  Download,
  FileText,
  Loader2,
  MailOpen,
  Mail,
  Search,
  Trash2,
  UserRound,
  Voicemail,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, download, getBlob } from '../../lib/api'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import { PageHeader } from '../../components/PageHeader'
import { CALL_LABEL, CALL_TONE, Chip, duration } from '../support/shared'
import { CATEGORY_LABEL, CategoryChip, LANG_NAME, OUTCOME_LABEL, SENTIMENT_TONE, callerName, fmtDate } from './common'
import { FollowUpRow } from './FollowUps'
import './assistant.css'

const BOXES = [
  ['inbox', 'Inbox'],
  ['unread', 'Unread'],
  ['voicemail', 'Voicemail'],
  ['archived', 'Archived'],
  ['all', 'All'],
]
const EMPTY = {
  q: '',
  category: '',
  outcome: '',
  direction: '',
  language: '',
  sentiment: '',
  date_from: '',
  date_to: '',
}

/** Every call, searchable: filters, bulk actions, CSV export, and a full record per call. */
export function CallHistory({ box: initialBox, go }) {
  const [box, setBox] = useState(initialBox || 'inbox')
  const [f, setF] = useState(EMPTY)
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [picked, setPicked] = useState([])
  const [open, setOpen] = useState(null)

  const params = new URLSearchParams({ ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), box, page })
  const qs = params.toString()
  const load = useCallback(() => {
    api(`/api/call-assistant/calls?${qs}`)
      .then((d) => {
        setData(d)
        setError('')
      })
      .catch((e) => setError(e.message))
  }, [qs])
  useEffect(() => {
    load()
    return live.on('support_call', load)
  }, [load])
  useEffect(() => setBox(initialBox || 'inbox'), [initialBox])
  useEffect(() => {
    const t = setTimeout(() => setF((x) => (x.q === q ? x : { ...x, q })), 300)
    return () => clearTimeout(t)
  }, [q])
  useEffect(() => {
    setPage(1)
    setPicked([])
  }, [f, box])

  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const filtered = Object.entries(f).some(([k, v]) => v && k !== 'q') || f.q

  async function bulk(action) {
    if (action === 'delete' && !window.confirm(`Delete ${picked.length} call(s), their transcripts and recordings?`))
      return
    try {
      const r = await api('/api/call-assistant/calls/bulk', { method: 'POST', json: { ids: picked, action } })
      toast.ok(`${r.done} call(s) updated`)
      if (r.note) toast.err(r.note)
      setPicked([])
      load()
    } catch (e) {
      toast.err(e)
    }
  }

  const items = data?.items || []
  const allPicked = items.length > 0 && items.every((c) => picked.includes(c.id))
  return (
    <div className="page ca">
      <PageHeader id="assistant-history" cards={false}>
        <button
          className="btn ghost sm"
          onClick={() => download(`/api/call-assistant/calls/export.csv?${qs}`, 'calls.csv').catch((e) => toast.err(e))}
        >
          <Download size={14} /> Export CSV
        </button>
      </PageHeader>
      <div className="seg ca-boxes" role="tablist" aria-label="Call folders">
        {BOXES.map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={box === id}
            className={box === id ? 'on' : ''}
            onClick={() => setBox(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <section className="panel ca-filters">
        <label className="ca-search">
          <Search size={15} />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search name, number, words said, order ID…"
            aria-label="Search calls"
          />
        </label>
        <select aria-label="Category" value={f.category} onChange={(e) => set({ category: e.target.value })}>
          <option value="">All categories</option>
          {Object.entries(CATEGORY_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select aria-label="Outcome" value={f.outcome} onChange={(e) => set({ outcome: e.target.value })}>
          <option value="">All outcomes</option>
          {Object.entries(OUTCOME_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select aria-label="Direction" value={f.direction} onChange={(e) => set({ direction: e.target.value })}>
          <option value="">In & out</option>
          <option value="inbound">Incoming</option>
          <option value="outbound">Outgoing</option>
        </select>
        <select aria-label="Language" value={f.language} onChange={(e) => set({ language: e.target.value })}>
          <option value="">All languages</option>
          {Object.entries(LANG_NAME).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select aria-label="Sentiment" value={f.sentiment} onChange={(e) => set({ sentiment: e.target.value })}>
          <option value="">Any mood</option>
          <option value="positive">Positive</option>
          <option value="neutral">Neutral</option>
          <option value="negative">Negative</option>
        </select>
        <input
          type="date"
          aria-label="From date"
          value={f.date_from}
          onChange={(e) => set({ date_from: e.target.value })}
        />
        <input type="date" aria-label="To date" value={f.date_to} onChange={(e) => set({ date_to: e.target.value })} />
        {filtered && (
          <button
            className="btn ghost sm"
            onClick={() => {
              setQ('')
              setF(EMPTY)
            }}
          >
            <X size={14} /> Clear
          </button>
        )}
      </section>

      {picked.length > 0 && (
        <div className="ca-bulkbar" role="toolbar" aria-label="Bulk actions">
          <b>{picked.length} selected</b>
          <button className="btn ghost sm" onClick={() => void bulk('read')}>
            <MailOpen size={14} /> Mark read
          </button>
          <button className="btn ghost sm" onClick={() => void bulk('unread')}>
            <Mail size={14} /> Mark unread
          </button>
          {box === 'archived' ? (
            <button className="btn ghost sm" onClick={() => void bulk('unarchive')}>
              <ArchiveRestore size={14} /> Restore
            </button>
          ) : (
            <button className="btn ghost sm" onClick={() => void bulk('archive')}>
              <Archive size={14} /> Archive
            </button>
          )}
          <button className="btn danger sm" onClick={() => void bulk('delete')}>
            <Trash2 size={14} /> Delete
          </button>
        </div>
      )}

      {error && <div className="alert">{error}</div>}
      <div className={`ca-history ${open ? 'with-detail' : ''}`}>
        <section className="panel">
          {data === null ? (
            <div className="skeleton" style={{ height: 240 }} />
          ) : items.length === 0 ? (
            <div className="empty-state">
              <Voicemail size={26} />
              <p>
                {filtered ? 'No calls match these filters.' : 'No calls here yet. Real calls appear as they happen.'}
              </p>
            </div>
          ) : (
            <table className="ca-table">
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="Select all on this page"
                      checked={allPicked}
                      onChange={() => setPicked(allPicked ? [] : items.map((c) => c.id))}
                    />
                  </th>
                  <th>Caller</th>
                  <th>Category</th>
                  <th>Outcome</th>
                  <th>When</th>
                  <th>Length</th>
                </tr>
              </thead>
              <tbody>
                {items.map((c) => (
                  <tr key={c.id} className={`${c.read ? '' : 'unread'} ${open === c.id ? 'on' : ''}`}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select call from ${callerName(c)}`}
                        checked={picked.includes(c.id)}
                        onChange={() =>
                          setPicked((p) => (p.includes(c.id) ? p.filter((x) => x !== c.id) : [...p, c.id]))
                        }
                      />
                    </td>
                    <td>
                      <button className="ca-rowbtn" onClick={() => setOpen(c.id)}>
                        <b>{callerName(c)}</b>
                        <small className="muted">
                          {c.direction === 'inbound' ? 'Incoming' : 'Outgoing'}
                          {c.mode === 'browser' && ' · test'} · {LANG_NAME[c.language] || c.language}
                          {c.intent && ` · ${c.intent}`}
                        </small>
                        {c.last_line && <small className="ca-last">{c.last_line}</small>}
                      </button>
                    </td>
                    <td>
                      <CategoryChip value={c.category} />
                      {c.urgency === 'high' && <Chip tone="red">urgent</Chip>}
                    </td>
                    <td>
                      {c.outcome ? (
                        <Chip>{OUTCOME_LABEL[c.outcome] || c.outcome}</Chip>
                      ) : (
                        <Chip tone={CALL_TONE[c.status]}>{CALL_LABEL[c.status] || c.status}</Chip>
                      )}
                      {c.voicemail && <Chip tone="violet">voicemail</Chip>}
                    </td>
                    <td className="small">{fmtDate(c.created_at)}</td>
                    <td className="mono small">{duration(c.duration_seconds)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {data && data.pages > 1 && (
            <div className="ca-pager">
              <button className="btn ghost sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Previous
              </button>
              <span className="small muted">
                Page {data.page} of {data.pages} · {data.total} calls
              </span>
              <button className="btn ghost sm" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>
                Next
              </button>
            </div>
          )}
        </section>
        {open && (
          <CallRecord
            id={open}
            onClose={() => setOpen(null)}
            onChanged={load}
            openLive={() => go?.('support-calls', open)}
          />
        )}
      </div>
    </div>
  )
}

/** One call: structured summary, extracted details, recording, transcript, follow-ups and what the system did. */
export function CallRecord({ id, onClose, onChanged, openLive }) {
  const [c, setC] = useState(null)
  const [audio, setAudio] = useState('')
  const [loadingAudio, setLoadingAudio] = useState(false)
  const urlRef = useRef('')
  const load = useCallback(() => {
    api(`/api/call-assistant/calls/${id}`)
      .then(setC)
      .catch((e) => toast.err(e))
  }, [id])
  useEffect(() => {
    setC(null)
    setAudio('')
    load()
  }, [load])
  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    },
    [id],
  )

  async function play() {
    setLoadingAudio(true)
    try {
      const blob = await getBlob(`/api/call-assistant/calls/${id}/recording`)
      urlRef.current = URL.createObjectURL(blob)
      setAudio(urlRef.current)
    } catch (e) {
      toast.err(e)
    } finally {
      setLoadingAudio(false)
    }
  }
  async function removeRecording() {
    if (!window.confirm('Delete this recording permanently (also at Twilio)?')) return
    try {
      setC(await api(`/api/call-assistant/calls/${id}/recording`, { method: 'DELETE' }))
      setAudio('')
      toast.ok('Recording deleted')
    } catch (e) {
      toast.err(e)
    }
  }
  async function removeCall() {
    if (!window.confirm('Delete this call, its transcript and recording?')) return
    try {
      await api(`/api/call-assistant/calls/${id}`, { method: 'DELETE' })
      toast.ok('Call deleted')
      onClose()
      onChanged()
    } catch (e) {
      toast.err(e)
    }
  }

  if (!c) return <aside className="panel ca-detail skeleton" style={{ minHeight: 300 }} />
  const s = c.summary_data
  const ents = s?.entities || {}
  const entityRows = [
    ['Order / reference IDs', ents.order_ids],
    ['Amounts', ents.amounts],
    ['Dates mentioned', ents.dates],
    ['Phone numbers', ents.phones],
    ['Emails', ents.emails],
    ['Complaints', ents.complaints],
    ['Promises made', ents.promises],
  ].filter(([, v]) => v?.length)
  const isLive = ['initiating', 'ringing', 'connected', 'in_conversation', 'on_hold'].includes(c.status)
  return (
    <aside className="panel ca-detail stack" aria-label="Call details">
      <div className="panel-head">
        <div>
          <h3>{callerName(c)}</h3>
          <p className="muted small" style={{ margin: 0 }}>
            {c.direction === 'inbound' ? 'Incoming' : 'Outgoing'} · {fmtDate(c.created_at)} ·{' '}
            {duration(c.duration_seconds)} · {LANG_NAME[c.language] || c.language}
          </p>
        </div>
        <button className="icon-btn" aria-label="Close details" onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      <div className="row wrap" style={{ gap: 6 }}>
        <CategoryChip value={c.category} />
        {c.sentiment && <Chip tone={SENTIMENT_TONE[c.sentiment]}>{c.sentiment}</Chip>}
        {c.outcome && <Chip>{OUTCOME_LABEL[c.outcome] || c.outcome}</Chip>}
        {c.routing && <Chip tone="blue">route: {c.routing}</Chip>}
      </div>
      {isLive && (
        <button className="btn primary sm" onClick={openLive}>
          Open live call controls
        </button>
      )}

      {s ? (
        <dl className="ca-summary">
          <dt>Reason</dt>
          <dd>{s.reason || '—'}</dd>
          <dt>Problem</dt>
          <dd>{s.problem}</dd>
          <dt>What the AI did</dt>
          <dd>
            <ul>
              {s.ai_action.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </dd>
          <dt>Status</dt>
          <dd>{s.status}</dd>
          {s.requirements?.length > 0 && (
            <>
              <dt>Requirements</dt>
              <dd>{s.requirements.join('; ')}</dd>
            </>
          )}
          {s.pending_actions?.length > 0 && (
            <>
              <dt>Still to do</dt>
              <dd>{s.pending_actions.join('; ')}</dd>
            </>
          )}
          {s.follow_up && (
            <>
              <dt>Follow-up</dt>
              <dd>{s.follow_up}</dd>
            </>
          )}
        </dl>
      ) : (
        c.summary && <p className="small pre">{c.summary}</p>
      )}
      {s && (
        <p className="muted small" style={{ margin: 0 }}>
          {s.generated_by === 'rules'
            ? 'Summary built from the call records (no AI model connected).'
            : 'Reason and problem phrased by the AI model; actions and status come from the records.'}
        </p>
      )}

      {entityRows.length > 0 && (
        <div className="ca-entities">
          <h4>Details mentioned</h4>
          {entityRows.map(([label, values]) => (
            <div key={label}>
              <small className="muted">{label}</small>
              <div className="row wrap" style={{ gap: 4 }}>
                {values.map((v) => (
                  <code key={v}>{v}</code>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="ca-recording">
        <h4>Recording</h4>
        {c.recording.available ? (
          <>
            {audio ? (
              <audio controls src={audio} autoPlay />
            ) : (
              <button className="btn ghost sm" onClick={() => void play()} disabled={loadingAudio}>
                {loadingAudio && <Loader2 size={14} className="spin" />} Play recording
                {c.recording.seconds ? ` (${duration(c.recording.seconds)})` : ''}
              </button>
            )}
            <button className="btn ghost sm ca-danger-text" onClick={() => void removeRecording()}>
              <Trash2 size={14} /> Delete recording
            </button>
          </>
        ) : (
          <p className="muted small" style={{ margin: 0 }}>
            {c.recording.status === 'deleted'
              ? 'Deleted.'
              : c.recording.status === 'stopped'
                ? 'The caller asked not to be recorded.'
                : c.recording.status === 'in-progress'
                  ? 'Recording in progress.'
                  : 'Not recorded.'}
          </p>
        )}
      </div>

      {c.followups?.length > 0 && (
        <div className="stack">
          <h4>Follow-ups</h4>
          {c.followups.map((f) => (
            <FollowUpRow key={f.id} f={f} onChanged={load} />
          ))}
        </div>
      )}
      {c.actions?.length > 0 && (
        <div>
          <h4>System log</h4>
          <ul className="ca-log">
            {c.actions.map((a, i) => (
              <li key={i}>
                <Check size={12} /> {a}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div>
        <h4>Transcript</h4>
        {c.transcript.length === 0 ? (
          <p className="muted small">No transcript (nothing was said, or it was deleted by your retention rule).</p>
        ) : (
          <ol className="transcript">
            {c.transcript.map((t, i) => (
              <li key={i} className={t.role}>
                {t.role === 'agent' ? <Bot size={14} /> : <UserRound size={14} />}
                <p>{t.text}</p>
              </li>
            ))}
          </ol>
        )}
      </div>
      <div className="row wrap" style={{ gap: 6 }}>
        <button
          className="btn ghost sm"
          onClick={() =>
            download(`/api/call-assistant/calls/${id}/transcript.txt`, `call-${id.slice(0, 8)}.txt`).catch((e) =>
              toast.err(e),
            )
          }
        >
          <FileText size={14} /> Download transcript
        </button>
        {!isLive && (
          <button className="btn danger sm" onClick={() => void removeCall()}>
            <Trash2 size={14} /> Delete call
          </button>
        )}
      </div>
    </aside>
  )
}

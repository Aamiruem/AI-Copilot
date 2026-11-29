// Incident Response Center: Detect → Analyse → Contain → Respond → Recover → Closed, with playbook checklists,
// a timeline of every action, notes and linked evidence (findings).
import { ArrowRight, Brain, CheckSquare, Plus, RefreshCcw, Search, ShieldCheck, Siren, Square, Zap } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { CyberFrame, FindingCard, Panel, Sev, ago, useCyberData } from './shared'

const STAGE_ICON = {
  detect: Search,
  analyse: Brain,
  contain: ShieldCheck,
  respond: Zap,
  recover: RefreshCcw,
  closed: CheckSquare,
}

export function CyberIncidents({ go, initialIncident }) {
  const { data, reload } = useCyberData('/api/cyber/incidents')
  const [sel, setSel] = useState(initialIncident || null)
  const [stage, setStage] = useState('')
  useEffect(() => {
    if (!sel && data?.items?.length) setSel(data.items[0].id)
  }, [data, sel])
  const items = (data?.items || []).filter((i) => !stage || i.stage === stage)
  return (
    <CyberFrame view="cyber-incidents" go={go} title="Incident response center">
      <Panel title="Response pipeline" icon={Siren} className="glow-cyan">
        <div className="cy-pipeline">
          {(data?.stages || []).map((s, i) => {
            const Icon = STAGE_ICON[s]
            const n = data.by_stage[s] || 0
            return (
              <div key={s} className="cy-row" style={{ gap: 6 }}>
                <button
                  className={`pipe-step ${stage === s || (n && !stage && s !== 'closed') ? 'on' : ''}`}
                  onClick={() => setStage(stage === s ? '' : s)}
                >
                  <span className="ic">
                    <Icon size={20} />
                    {n > 0 && <em>{n}</em>}
                  </span>
                  <span style={{ textTransform: 'capitalize' }}>{s}</span>
                </button>
                {i < data.stages.length - 1 && <ArrowRight size={18} className="pipe-arrow" />}
              </div>
            )
          })}
        </div>
      </Panel>
      <div className="cy-grid" style={{ gridTemplateColumns: 'minmax(280px, 380px) minmax(0, 1fr)', marginTop: 14 }}>
        <div className="cy-col">
          <NewIncident
            playbooks={data?.playbooks || []}
            onCreated={(i) => {
              setSel(i.id)
              void reload()
            }}
          />
          <Panel title={`Incidents (${items.length})`} icon={Siren}>
            {items.length === 0 ? (
              <div className="cy-empty">
                No incidents{stage ? ` in ${stage}` : ''}. Open one from a finding or above.
              </div>
            ) : (
              <div className="cy-list">
                {items.map((i) => (
                  <div
                    key={i.id}
                    className="cy-item click"
                    onClick={() => setSel(i.id)}
                    style={sel === i.id ? { background: 'rgba(79,140,255,.1)' } : undefined}
                  >
                    <Sev s={i.severity} />
                    <div className="grow">
                      <div className="t">{i.title}</div>
                      <div className="s">
                        <span className={`stage-chip ${i.stage}`}>{i.stage}</span> · {i.progress}% tasks ·{' '}
                        {ago(i.created_at)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
        {sel ? (
          <IncidentDetail key={sel} id={sel} stages={data?.stages || []} onChange={reload} go={go} />
        ) : (
          <div className="cy-empty">Select an incident.</div>
        )}
      </div>
    </CyberFrame>
  )
}

function NewIncident({ playbooks, onCreated }) {
  const [f, setF] = useState({ title: '', severity: 'medium', playbook: '', summary: '' })
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const submit = async (e) => {
    e.preventDefault()
    try {
      const i = await api('/api/cyber/incidents', { method: 'POST', json: { ...f, playbook: f.playbook || null } })
      toast.ok('Incident opened')
      setF({ title: '', severity: 'medium', playbook: '', summary: '' })
      onCreated(i)
    } catch (err) {
      toast.err(err)
    }
  }
  return (
    <Panel title="Open an incident" icon={Plus} className="glow">
      <form className="cy-form" onSubmit={submit}>
        <input
          className="cy-input"
          required
          minLength={3}
          value={f.title}
          onChange={set('title')}
          placeholder="What happened?"
        />
        <div className="cy-row">
          <select value={f.severity} onChange={set('severity')} style={{ flex: 1 }}>
            {['critical', 'high', 'medium', 'low'].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <select value={f.playbook} onChange={set('playbook')} style={{ flex: 1 }}>
            <option value="">playbook: auto</option>
            {playbooks.map((p) => (
              <option key={p} value={p}>
                {p.replace('_', ' ')}
              </option>
            ))}
          </select>
        </div>
        <textarea
          value={f.summary}
          onChange={set('summary')}
          placeholder="Summary (optional)"
          style={{ minHeight: 60, fontFamily: 'inherit' }}
        />
        <button className="cy-btn primary">
          <Plus size={14} /> Open incident
        </button>
      </form>
    </Panel>
  )
}

function IncidentDetail({ id, stages, onChange, go }) {
  const [i, setI] = useState(null)
  const [note, setNote] = useState('')
  const load = async () => {
    try {
      setI(await api(`/api/cyber/incidents/${id}`))
    } catch (e) {
      toast.err(e)
    }
  }
  useEffect(() => {
    void load()
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps
  const patch = async (body) => {
    try {
      setI(await api(`/api/cyber/incidents/${id}`, { method: 'PATCH', json: body }))
      onChange()
    } catch (e) {
      toast.err(e)
    }
  }
  if (!i) return <div className="cy-empty">Loading incident…</div>
  const idx = stages.indexOf(i.stage)
  return (
    <div className="cy-col">
      <Panel title={i.title} icon={Siren} className="glow-cyan" right={<Sev s={i.severity} />}>
        <div className="steps" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
          {stages.map((s, k) => (
            <button
              key={s}
              className={`cy-btn sm ${s === i.stage ? 'primary' : k < idx ? 'green' : 'ghost'}`}
              onClick={() => s !== i.stage && patch({ stage: s })}
              style={{ textTransform: 'capitalize' }}
            >
              {s}
            </button>
          ))}
        </div>
        <dl className="kv">
          <dt>Playbook</dt>
          <dd>{i.playbook.replace('_', ' ')}</dd>
          <dt>Assignee</dt>
          <dd>
            <input
              className="cy-input"
              defaultValue={i.assignee}
              onBlur={(e) => e.target.value !== i.assignee && patch({ assignee: e.target.value })}
            />
          </dd>
          <dt>Opened</dt>
          <dd>
            {new Date(i.created_at).toLocaleString()}
            {i.closed_at && ` · closed ${new Date(i.closed_at).toLocaleString()}`}
          </dd>
          <dt>Summary</dt>
          <dd>{i.summary || '—'}</dd>
        </dl>
        <div className="cy-bar" style={{ marginTop: 10 }}>
          <i style={{ width: `${i.progress}%` }} />
        </div>
        <small className="cy-dim">{i.progress}% of playbook tasks done</small>
      </Panel>
      <div className="cy-grid two">
        <Panel title="Playbook checklist" icon={CheckSquare}>
          {stages.slice(0, -1).map((s) => (
            <div key={s} style={{ marginBottom: 8 }}>
              <b className={`stage-chip ${s}`}>{s}</b>
              {i.checklist.map((c, k) =>
                c.stage === s ? (
                  <button
                    key={k}
                    className="cy-check"
                    style={{
                      background: 'none',
                      border: 0,
                      color: 'inherit',
                      cursor: 'pointer',
                      padding: '4px 0',
                      textAlign: 'left',
                    }}
                    onClick={() => patch({ toggle: k })}
                  >
                    {c.done ? <CheckSquare size={15} color="#22e58b" /> : <Square size={15} />}
                    <span style={c.done ? { textDecoration: 'line-through', opacity: 0.7 } : undefined}>{c.text}</span>
                  </button>
                ) : null,
              )}
            </div>
          ))}
        </Panel>
        <Panel title="Timeline" icon={RefreshCcw}>
          <form
            className="cy-row"
            onSubmit={(e) => {
              e.preventDefault()
              if (note.trim()) void patch({ note }).then(() => setNote(''))
            }}
          >
            <input
              className="cy-input"
              style={{ flex: 1 }}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Add a note…"
            />
            <button className="cy-btn sm primary">Add</button>
          </form>
          <div className="cy-scroll" style={{ marginTop: 8 }}>
            {[...i.timeline].reverse().map((t, k) => (
              <div key={k} className="cy-item" style={{ alignItems: 'flex-start' }}>
                <span className="tag">{t.kind}</span>
                <div className="grow">
                  <div style={{ fontSize: 13 }}>{t.text}</div>
                  <div className="s">
                    {t.actor} · {new Date(t.t).toLocaleString()}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </Panel>
      </div>
      <Panel title={`Evidence (${i.findings.length})`} icon={ShieldCheck}>
        {i.findings.length === 0 ? (
          <div className="cy-empty">No linked findings. Open incidents from a finding to attach its evidence.</div>
        ) : (
          i.findings.map((f) => <FindingCard key={f.id} f={f} />)
        )}
        <button className="cy-btn sm ghost" onClick={() => go('cyber-vulns')}>
          Browse findings
        </button>
      </Panel>
    </div>
  )
}

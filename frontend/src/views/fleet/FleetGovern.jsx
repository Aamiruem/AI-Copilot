// Tool Registry, Permission Manager, Approval Center and Activity Logs.
import { CheckCircle2, Clock, History, KeyRound, Lock, ScrollText, ShieldAlert, Wrench, XCircle } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ACCESS, LEVELS, ago, detailPairs, fleetApi, iconFor, pad2, stamp, until } from '../../lib/fleet'
import { live } from '../../lib/live'
import { toast } from '../../lib/toast'
import { ActionButton, AgentAvatar, Empty, ErrorNote, Modal, Section, Skeleton, Tone } from './ui'

function useLoad(loader, deps = []) {
  const [value, setValue] = useState(null)
  const [error, setError] = useState(null)
  const load = useCallback(async () => {
    try {
      setValue(await loader())
      setError(null)
    } catch (e) {
      setError(e)
    }
  }, deps) // eslint-free project: deps are explicit at each call site
  useEffect(() => {
    load()
  }, [load])
  return [value, load, error]
}

// ------------------------------------------------------------------ tool registry
export function ToolsPage({ go }) {
  const [reg, load, error] = useLoad(() => fleetApi.tools())
  const [history, setHistory] = useState(null)
  const [q, setQ] = useState('')
  const cats = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!reg) return []
    if (!s) return reg.categories
    return reg.categories
      .map((c) => ({
        ...c,
        tools: c.tools.filter((t) => `${t.name} ${t.description}`.toLowerCase().includes(s)),
      }))
      .filter((c) => c.tools.length || c.label.toLowerCase().includes(s))
  }, [reg, q])
  const openHistory = async (t) => {
    setHistory({ tool: t, rows: null })
    try {
      setHistory({ tool: t, rows: await fleetApi.toolHistory(t.name) })
    } catch (e) {
      toast.err(e)
      setHistory(null)
    }
  }
  return (
    <div className="mac-page">
      <div className="mac-page-head">
        <div>
          <h2>Tool registry</h2>
          <p className="mac-muted">
            Every tool the agents can call, by category, with who may use it, its permission level, whether it is
            connected on this server, and how often it ran for you. <Lock size={12} aria-hidden="true" /> Locked tools
            always wait for your approval.
          </p>
        </div>
      </div>
      <div className="mac-filters">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a tool" aria-label="Find a tool" />
      </div>
      <ErrorNote error={error} onRetry={load} />
      {!reg ? (
        <Skeleton rows={5} />
      ) : (
        <div className="mac-cats">
          {cats.map((c) => {
            const Icon = iconFor(c.icon)
            return (
              <Section
                key={c.id}
                title={c.label}
                icon={Icon}
                actions={
                  <Tone tone={c.connected ? 'green' : 'gray'}>
                    {c.connected ? 'Connected' : c.tools.length ? 'Not configured' : 'No integration'}
                  </Tone>
                }
              >
                {c.note && <p className="mac-muted small">{c.note}</p>}
                {c.tools.length === 0 ? (
                  <p className="mac-muted small">No agent tool exists in this category on this server.</p>
                ) : (
                  <ul className="mac-tools">
                    {c.tools.map((t) => (
                      <li key={t.name}>
                        <div className="mac-tool-head">
                          <code>
                            {t.locked && <Lock size={11} aria-label="Locked" />} {t.name}
                          </code>
                          <Tone tone={t.available ? 'green' : 'orange'} title={t.detail}>
                            {t.available ? 'Available' : 'Unavailable'}
                          </Tone>
                          <Tone tone={t.locked ? 'red' : t.permission_level === 'read' ? 'blue' : 'orange'}>
                            {t.locked ? 'Locked' : t.permission_level === 'read' ? 'Read-only' : 'Restricted'}
                          </Tone>
                        </div>
                        <p>{t.description}</p>
                        <small className="mac-muted">{t.detail}</small>
                        <div className="mac-tool-agents">
                          {t.agents.length === 0 ? (
                            <span className="mac-muted small">No agent is assigned this tool.</span>
                          ) : (
                            t.agents.map((a) => (
                              <button
                                key={a.id}
                                className={`mac-tag a-${a.access}`}
                                onClick={() => go('agent', a.id)}
                                title={ACCESS[a.access].label}
                              >
                                {pad2(a.number)} {a.name}
                              </button>
                            ))
                          )}
                        </div>
                        <button className="mac-link small" onClick={() => openHistory(t)}>
                          <History size={12} aria-hidden="true" /> {t.executions} execution
                          {t.executions === 1 ? '' : 's'} — history
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            )
          })}
        </div>
      )}
      {history && (
        <Modal title={`Execution history · ${history.tool.name}`} onClose={() => setHistory(null)} wide>
          {!history.rows ? (
            <Skeleton rows={3} height={30} />
          ) : history.rows.length === 0 ? (
            <Empty title="Never run for you yet" />
          ) : (
            <table className="mac-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Agent</th>
                  <th>Outcome</th>
                </tr>
              </thead>
              <tbody>
                {history.rows.map((r, i) => {
                  const kv = Object.fromEntries(detailPairs(r.detail))
                  return (
                    <tr key={i}>
                      <td>{stamp(r.created_at)}</td>
                      <td>{r.actor}</td>
                      <td>
                        {r.event === 'tool.denied' ? (
                          <Tone tone="red">Refused</Tone>
                        ) : (
                          <Tone tone={kv.ok === 'True' ? 'green' : 'red'}>{kv.ok === 'True' ? 'OK' : 'Error'}</Tone>
                        )}{' '}
                        {kv.ms && <small className="mac-muted">{kv.ms} ms</small>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </Modal>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ permission manager
export function PermissionsPage({ go, confirm, reload }) {
  const [perm, load, error] = useLoad(() => fleetApi.permissions())
  const [agentId, setAgentId] = useState('ma-orchestrator')
  const [form, setForm] = useState({ tool: '', access: 'approval', hours: '', reason: '' })
  const [allTools, setAllTools] = useState([])
  useEffect(() => {
    fleetApi
      .tools()
      .then((r) => setAllTools(r.categories.flatMap((c) => c.tools.map((t) => t.name))))
      .catch(() => setAllTools([]))
  }, [])
  if (error) return <ErrorNote error={error} onRetry={load} />
  if (!perm) return <Skeleton rows={5} />
  const agent = perm.agents.find((a) => a.id === agentId)
  const can = perm.can_manage
  const live_ = perm.overrides.filter((p) => p.live)
  const setLevel = async (level) => {
    await fleetApi.configure(agentId, { level })
    load()
    reload()
  }
  const submit = async () => {
    await fleetApi.grant({
      agent_id: agentId,
      tool: form.tool,
      access: form.access,
      hours: form.hours ? Number(form.hours) : null,
      reason: form.reason,
    })
    setForm({ tool: '', access: 'approval', hours: '', reason: '' })
    load()
    reload()
  }
  const toolChoices =
    form.access === 'grant' ? allTools.filter((t) => !agent.role_tools.includes(t)) : agent.tools.map((t) => t.name)
  return (
    <div className="mac-page">
      <div className="mac-page-head">
        <div>
          <h2>Permission manager</h2>
          <p className="mac-muted">
            Role-based tool access for each agent, enforced when the tool is called. Grants outside an agent's role are
            always temporary; every change is audited and can be revoked.
          </p>
        </div>
      </div>
      {!can && (
        <p className="mac-note">
          <KeyRound size={14} aria-hidden="true" /> You can review permissions. Changing them needs the agents.manage
          permission (admin, developer or operator).
        </p>
      )}
      <div className="mac-perm">
        <ul className="mac-perm-agents" aria-label="Agents">
          {perm.agents.map((a) => (
            <li key={a.id}>
              <button className={a.id === agentId ? 'on' : ''} onClick={() => setAgentId(a.id)}>
                <AgentAvatar agent={a} size={24} />
                <span>
                  {pad2(a.number)} {a.name}
                </span>
                {a.level !== 'standard' && <Tone tone="orange">{LEVELS[a.level].label}</Tone>}
              </button>
            </li>
          ))}
        </ul>
        <div className="mac-perm-body">
          <Section
            title={`${pad2(agent.number)} · ${agent.name}`}
            actions={
              <button className="mac-btn sm" onClick={() => go('agent', agent.id)}>
                Open agent
              </button>
            }
          >
            <h4 className="mac-sub">Access level</h4>
            <div className="mac-radio row" role="radiogroup" aria-label="Access level">
              {Object.entries(LEVELS).map(([id, l]) => (
                <label key={id} className={agent.level === id ? 'on' : ''}>
                  <input
                    type="radio"
                    name="perm-level"
                    checked={agent.level === id}
                    disabled={!can}
                    onChange={() => setLevel(id).catch(toast.err)}
                  />
                  <span>
                    <b>{l.label}</b>
                    <small>{l.hint}</small>
                  </span>
                </label>
              ))}
            </div>
            <h4 className="mac-sub">Effective tools</h4>
            {agent.tools.length === 0 ? (
              <p className="mac-muted small">No tools: guidance only.</p>
            ) : (
              <table className="mac-table">
                <thead>
                  <tr>
                    <th>Tool</th>
                    <th>Access</th>
                    <th>Source</th>
                    <th>Expires</th>
                  </tr>
                </thead>
                <tbody>
                  {agent.tools.map((t) => (
                    <tr key={t.name}>
                      <td>
                        {t.locked && <Lock size={12} aria-label="Locked" />} <code>{t.name}</code>
                      </td>
                      <td>
                        <Tone tone={ACCESS[t.access].tone}>{ACCESS[t.access].label}</Tone>
                      </td>
                      <td>{t.source}</td>
                      <td>
                        {t.expires_at ? until(t.expires_at) : t.preapproved_until ? until(t.preapproved_until) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {can && (
              <>
                <h4 className="mac-sub">Add an override</h4>
                <div className="mac-inline-form">
                  <select
                    value={form.access}
                    onChange={(e) => setForm({ ...form, access: e.target.value, tool: '' })}
                    aria-label="Override type"
                  >
                    <option value="approval">Require approval</option>
                    <option value="preapproved">Pre-approve (temporary)</option>
                    <option value="deny">Revoke tool</option>
                    <option value="grant">Grant extra tool (temporary)</option>
                  </select>
                  <select
                    value={form.tool}
                    onChange={(e) => setForm({ ...form, tool: e.target.value })}
                    aria-label="Tool"
                  >
                    <option value="">Choose a tool…</option>
                    {toolChoices.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                  <select
                    value={form.hours}
                    onChange={(e) => setForm({ ...form, hours: e.target.value })}
                    aria-label="Duration"
                  >
                    <option value="">
                      {form.access === 'grant' || form.access === 'preapproved' ? 'Duration…' : 'Until revoked'}
                    </option>
                    <option value={1}>1 hour</option>
                    <option value={8}>8 hours</option>
                    <option value={24}>24 hours</option>
                    <option value={168}>7 days</option>
                  </select>
                  <input
                    value={form.reason}
                    onChange={(e) => setForm({ ...form, reason: e.target.value })}
                    placeholder="Reason (audit log)"
                    maxLength={300}
                  />
                  <ActionButton className="primary sm" disabled={!form.tool} onAction={submit} ok="Permission updated">
                    Apply
                  </ActionButton>
                </div>
              </>
            )}
          </Section>
        </div>
      </div>
      <Section title="Overrides and audit trail" icon={History}>
        {perm.overrides.length === 0 ? (
          <p className="mac-muted">No overrides yet: every agent has exactly the tools of its role.</p>
        ) : (
          <div className="mac-table-wrap">
            <table className="mac-table">
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Tool</th>
                  <th>Override</th>
                  <th>By</th>
                  <th>Expires</th>
                  <th>State</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {perm.overrides.map((p) => (
                  <tr key={p.id} className={p.live ? '' : 'dim'}>
                    <td>{perm.agents.find((a) => a.id === p.agent_id)?.name || p.agent_id}</td>
                    <td>
                      <code>{p.tool}</code>
                    </td>
                    <td>
                      {p.access}
                      {p.reason && <small className="mac-muted block">{p.reason}</small>}
                    </td>
                    <td>{p.granted_by}</td>
                    <td>{p.expires_at ? until(p.expires_at) : 'never'}</td>
                    <td>
                      {p.revoked_at ? (
                        <Tone tone="gray">Revoked {ago(p.revoked_at)}</Tone>
                      ) : p.live ? (
                        <Tone tone="green">Active</Tone>
                      ) : (
                        <Tone tone="gray">Expired</Tone>
                      )}
                    </td>
                    <td>
                      {can && p.live && (
                        <ActionButton
                          className="sm danger"
                          onAction={async () => {
                            const ok = await confirm({
                              title: 'Revoke this override?',
                              body: `${p.access} on ${p.tool} stops applying immediately.`,
                              confirm: 'Revoke',
                              danger: true,
                            })
                            if (!ok) return
                            await fleetApi.revoke(p.id)
                            load()
                            reload()
                          }}
                        >
                          Revoke
                        </ActionButton>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mac-muted small">
          Locked tools (always need approval):{' '}
          {perm.locked_tools.map((t) => (
            <code key={t}>{t} </code>
          ))}
        </p>
      </Section>
    </div>
  )
}

// ------------------------------------------------------------------ approval center
export function ApprovalsPage({ me, reload, confirm }) {
  const [tab, setTab] = useState('pending')
  const [rows, load, error] = useLoad(() => fleetApi.approvals(tab === 'pending' ? 'pending' : ''), [tab])
  useEffect(() => live.on('notification', load), [load])
  const decide = async (a, decision, hours) => {
    if (decision === 'temporary') {
      const ok = await confirm({
        title: `Pre-approve ${a.tool} for ${hours} hour${hours === 1 ? '' : 's'}?`,
        body: `This request runs now, and ${a.agent_name} may use ${a.tool} without asking until the period ends. You can revoke it in the Permission Manager.`,
        confirm: 'Approve for period',
      })
      if (!ok) return null
    }
    const r = await fleetApi.decide(a.id, { decision, hours })
    load()
    reload()
    toast.ok(decision === 'deny' ? 'Denied — the action did not run.' : `Approved: ${r.status}`)
    return r
  }
  const list = tab === 'pending' ? rows : rows?.filter((a) => a.status !== 'pending')
  return (
    <div className="mac-page">
      <div className="mac-page-head">
        <div>
          <h2>Approval center</h2>
          <p className="mac-muted">
            When an agent asks for a locked or approval-gated tool, its operation pauses here. Nothing runs until you
            decide. Approving runs exactly the action shown; the result goes back to the task.
          </p>
        </div>
      </div>
      <div className="mac-seg" role="tablist" aria-label="Approvals">
        {[
          ['pending', 'Pending'],
          ['history', 'History'],
        ].map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'on' : ''}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <ErrorNote error={error} onRetry={load} />
      {!list ? (
        <Skeleton rows={3} height={140} />
      ) : list.length === 0 ? (
        <Empty icon={ShieldAlert} title={tab === 'pending' ? 'Nothing is waiting for you' : 'No decisions yet'}>
          {tab === 'pending' ? 'Agents only stop here when a tool needs your explicit approval.' : null}
        </Empty>
      ) : (
        <div className="mac-approvals">
          {list.map((a) => {
            const Icon = iconFor(a.agent_icon)
            return (
              <article key={a.id} className={`mac-approval st-${a.status}`}>
                <header>
                  <span className="mac-avatar" aria-hidden="true">
                    <Icon size={18} />
                  </span>
                  <div>
                    <b>
                      {a.agent_number ? `Agent ${pad2(a.agent_number)} · ` : ''}
                      {a.agent_name}
                    </b>
                    <small>
                      requests <code>{a.tool}</code> · {ago(a.created_at)}
                      {a.task ? ` · task “${a.task.title}”` : ''}
                    </small>
                  </div>
                  <Tone tone={a.locked ? 'red' : 'orange'}>
                    {a.locked && <Lock size={11} aria-hidden="true" />} {a.locked ? 'Locked tool' : `${a.risk} risk`}
                  </Tone>
                </header>
                <dl className="mac-approval-facts">
                  <div>
                    <dt>Why it is needed</dt>
                    <dd>{a.reason}</dd>
                  </div>
                  <div>
                    <dt>Intended action</dt>
                    <dd>
                      <pre>{JSON.stringify(a.arguments, null, 2)}</pre>
                    </dd>
                  </div>
                  <div>
                    <dt>Potential consequences</dt>
                    <dd>{a.consequence}</dd>
                  </div>
                  {a.status !== 'pending' && (
                    <div>
                      <dt>Decision</dt>
                      <dd>
                        <Tone tone={a.status === 'executed' ? 'green' : a.status === 'rejected' ? 'gray' : 'red'}>
                          {a.status === 'executed' ? <CheckCircle2 size={12} /> : <XCircle size={12} />} {a.status}
                        </Tone>{' '}
                        {a.decided_at && <small className="mac-muted">{stamp(a.decided_at)}</small>}
                        {a.result && <pre>{a.result.slice(0, 1500)}</pre>}
                      </dd>
                    </div>
                  )}
                </dl>
                {a.status === 'pending' && (
                  <footer>
                    <ActionButton className="primary" icon={CheckCircle2} onAction={() => decide(a, 'once')}>
                      Approve once
                    </ActionButton>
                    {a.can_preapprove && me.can_manage && (
                      <>
                        <ActionButton icon={Clock} onAction={() => decide(a, 'temporary', 1)}>
                          Approve for 1 hour
                        </ActionButton>
                        <ActionButton icon={Clock} onAction={() => decide(a, 'temporary', 24)}>
                          Approve for 24 hours
                        </ActionButton>
                      </>
                    )}
                    <ActionButton className="danger" icon={XCircle} onAction={() => decide(a, 'deny')}>
                      Deny
                    </ActionButton>
                    {a.locked && (
                      <small className="mac-muted">Locked tools can only be approved one call at a time.</small>
                    )}
                  </footer>
                )}
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ activity logs
export function LogsPage({ data }) {
  const [agent, setAgent] = useState('')
  const [q, setQ] = useState('')
  const [level, setLevel] = useState('')
  const [query, setQuery] = useState('')
  const [rows, load, error] = useLoad(
    () =>
      fleetApi.logs(`?${new URLSearchParams({ limit: '300', ...(agent && { agent }), ...(query && { q: query }) })}`),
    [agent, query],
  )
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 350)
    return () => clearTimeout(t)
  }, [q])
  const shown = (rows || []).filter((r) => !level || r.level === level)
  const download = () => {
    const blob = new Blob([JSON.stringify(shown, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `agent-logs-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(a.href)
  }
  return (
    <div className="mac-page">
      <div className="mac-page-head">
        <div>
          <h2>Activity logs</h2>
          <p className="mac-muted">
            Tool executions, refusals, approvals, task assignments and every configuration change, from the audit log.
          </p>
        </div>
        <button className="mac-btn" onClick={download} disabled={!shown.length}>
          Export JSON
        </button>
      </div>
      <div className="mac-filters">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search events"
          aria-label="Search events"
        />
        <select value={agent} onChange={(e) => setAgent(e.target.value)} aria-label="Agent">
          <option value="">All agents</option>
          {(data?.agents || []).map((a) => (
            <option key={a.id} value={a.id}>
              {pad2(a.number)} {a.name}
            </option>
          ))}
        </select>
        <select value={level} onChange={(e) => setLevel(e.target.value)} aria-label="Level">
          <option value="">All levels</option>
          <option value="info">Info</option>
          <option value="warning">Warning</option>
          <option value="error">Error</option>
        </select>
        <button className="mac-btn sm" onClick={load}>
          Refresh
        </button>
      </div>
      <ErrorNote error={error} onRetry={load} />
      {!rows ? (
        <Skeleton rows={6} height={30} />
      ) : shown.length === 0 ? (
        <Empty icon={ScrollText} title="No matching log entries" />
      ) : (
        <div className="mac-table-wrap">
          <table className="mac-table mac-log-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Level</th>
                <th>Event</th>
                <th>Actor</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id}>
                  <td>{stamp(r.created_at)}</td>
                  <td>
                    <Tone tone={r.level === 'error' ? 'red' : r.level === 'warning' ? 'orange' : 'gray'}>
                      {r.level}
                    </Tone>
                  </td>
                  <td>
                    <code>{r.event}</code>
                  </td>
                  <td>{data?.agents?.find((a) => a.id === r.actor)?.name || r.actor}</td>
                  <td className="mac-clip">{r.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mac-muted small">
        <Wrench size={12} aria-hidden="true" /> Showing up to 300 entries; use search and filters to narrow down.
      </p>
    </div>
  )
}

// No-code automations: WHEN a trigger happens, IF the conditions match, THEN run the actions. Rules are saved
// disabled; rules that message customers need an explicit confirmation to enable. Each save is a version you can
// restore, "Test" shows what would happen for a real customer without changing anything, and every run is logged.
import { History, Play, Plus, Power, Save, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Chip, Empty, label, when } from './shared'

const PARAM_LABEL = {
  owner: 'Owner',
  priority: 'Priority',
  tag: 'Tag',
  title: 'Title',
  body: 'Message',
  due_hours: 'Due in (hours)',
  template: 'Approved template name',
  language: 'Language',
  params: 'Parameters (separate with |)',
  text: 'Reply text',
  lifecycle: 'Lifecycle',
  temperature: 'Temperature',
}
const CHOICES = {
  priority: ['critical', 'high', 'medium', 'low'],
  lifecycle: ['lead', 'prospect', 'customer', 'inactive'],
  temperature: ['hot', 'warm', 'cold'],
}
const RUN_TONE = { ok: 'green', partial: 'amber', failed: 'red', skipped: '', test: 'violet' }

function blank(cat) {
  return { name: '', trigger: cat.triggers[0].id, conditions: [], actions: [{ type: 'notify', title: '' }] }
}

function Editor({ cat, initial, onSaved, onCancel }) {
  const [r, setR] = useState(() => JSON.parse(JSON.stringify(initial || blank(cat))))
  const [busy, setBusy] = useState(false)
  const trig = cat.triggers.find((t) => t.id === r.trigger) || cat.triggers[0]
  const setCond = (i, k, v) => setR({ ...r, conditions: r.conditions.map((c, j) => (j === i ? { ...c, [k]: v } : c)) })
  const setAct = (i, k, v) => setR({ ...r, actions: r.actions.map((a, j) => (j === i ? { ...a, [k]: v } : a)) })
  const save = async (e) => {
    e.preventDefault()
    setBusy(true)
    const body = {
      ...r,
      actions: r.actions.map((a) =>
        a.type === 'send_template' && typeof a.params === 'string'
          ? {
              ...a,
              params: a.params
                .split('|')
                .map((x) => x.trim())
                .filter(Boolean),
            }
          : a,
      ),
    }
    try {
      const out = initial?.id
        ? await api(`/api/crm/automations/${initial.id}`, { method: 'PUT', json: body })
        : await api('/api/crm/automations', { method: 'POST', json: body })
      toast.ok(initial?.id ? `Saved as version ${out.version}.` : 'Saved (disabled until you enable it).')
      onSaved()
    } catch (err) {
      toast.err(err.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="crm-card crm-rule" onSubmit={(e) => void save(e)} aria-label="Automation rule">
      <label>
        Name
        <input required value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} />
      </label>
      <fieldset>
        <legend>When</legend>
        <select
          aria-label="Trigger"
          value={r.trigger}
          onChange={(e) => setR({ ...r, trigger: e.target.value, conditions: [] })}
        >
          {cat.triggers.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
      </fieldset>
      <fieldset>
        <legend>If (all must match)</legend>
        {r.conditions.length === 0 && <span className="crm-sub">Always.</span>}
        {r.conditions.map((c, i) => (
          <div className="crm-row" key={i}>
            <select aria-label="Field" value={c.field} onChange={(e) => setCond(i, 'field', e.target.value)}>
              {trig.fields.map((f) => (
                <option key={f} value={f}>
                  {label(f)}
                </option>
              ))}
            </select>
            <select aria-label="Comparison" value={c.op} onChange={(e) => setCond(i, 'op', e.target.value)}>
              {cat.ops.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
            {c.op !== 'exists' && (
              <input
                aria-label="Value"
                value={Array.isArray(c.value) ? c.value.join(', ') : (c.value ?? '')}
                onChange={(e) => setCond(i, 'value', e.target.value)}
                placeholder={c.op === 'in' ? 'a, b, c' : 'value'}
              />
            )}
            <button
              type="button"
              className="btn sm ghost"
              aria-label="Remove condition"
              onClick={() => setR({ ...r, conditions: r.conditions.filter((_, j) => j !== i) })}
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
        ))}
        <button
          type="button"
          className="btn sm ghost"
          onClick={() =>
            setR({ ...r, conditions: [...r.conditions, { field: trig.fields[0], op: 'contains', value: '' }] })
          }
        >
          <Plus size={13} aria-hidden="true" /> Condition
        </button>
      </fieldset>
      <fieldset>
        <legend>Then</legend>
        {r.actions.map((a, i) => {
          const spec = cat.actions.find((x) => x.id === a.type)
          return (
            <div className="crm-rule-action" key={i}>
              <div className="crm-row">
                <select
                  aria-label="Action"
                  value={a.type}
                  onChange={(e) =>
                    setR({ ...r, actions: r.actions.map((x, j) => (j === i ? { type: e.target.value } : x)) })
                  }
                >
                  {cat.actions.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.label}
                    </option>
                  ))}
                </select>
                {spec?.external && <Chip tone="amber">messages the customer</Chip>}
                <button
                  type="button"
                  className="btn sm ghost"
                  aria-label="Remove action"
                  onClick={() => setR({ ...r, actions: r.actions.filter((_, j) => j !== i) })}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </div>
              {spec?.params.map((p) => (
                <label key={p}>
                  {PARAM_LABEL[p] || p}
                  {CHOICES[p] ? (
                    <select value={a[p] || ''} onChange={(e) => setAct(i, p, e.target.value)}>
                      <option value="">Choose…</option>
                      {CHOICES[p].map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      value={Array.isArray(a[p]) ? a[p].join(' | ') : (a[p] ?? '')}
                      onChange={(e) => setAct(i, p, e.target.value)}
                    />
                  )}
                </label>
              ))}
            </div>
          )
        })}
        <button
          type="button"
          className="btn sm ghost"
          onClick={() => setR({ ...r, actions: [...r.actions, { type: 'notify' }] })}
        >
          <Plus size={13} aria-hidden="true" /> Action
        </button>
        <p className="crm-note">Text can use {cat.placeholders.join(', ')}.</p>
      </fieldset>
      <div className="crm-row">
        <button className="btn sm primary" disabled={busy}>
          <Save size={14} aria-hidden="true" /> Save
        </button>
        <button type="button" className="btn sm ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}

function Runs({ id }) {
  const [rows, setRows] = useState(null)
  useEffect(() => {
    api(`/api/crm/automations/runs?automation_id=${id}`)
      .then(setRows)
      .catch(() => setRows([]))
  }, [id])
  if (!rows) return <p className="crm-empty">Loading runs…</p>
  if (!rows.length) return <Empty>No runs yet.</Empty>
  return (
    <ol className="crm-runs" aria-label="Execution log">
      {rows.slice(0, 20).map((x) => (
        <li key={x.id}>
          <span className="crm-sub">{when(x.created_at)}</span> <Chip tone={RUN_TONE[x.status]}>{x.status}</Chip>{' '}
          <span className="crm-sub">v{x.version}</span>
          <ul>
            {x.detail.map((d, i) => (
              <li key={i} className={d.status === 'failed' ? 'crm-overdue' : ''}>
                {label(d.action)}: {d.detail}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  )
}

function Rule({ a, cat, reload }) {
  const [edit, setEdit] = useState(false)
  const [panel, setPanel] = useState('')
  const [test, setTest] = useState(null)
  const [customer, setCustomer] = useState('')
  const [customers, setCustomers] = useState([])
  const act = async (path, json, ok) => {
    try {
      const r = await api(`/api/crm/automations/${a.id}/${path}`, { method: 'POST', json })
      if (ok) toast.ok(ok)
      reload()
      return r
    } catch (e) {
      if (e.status === 428 && window.confirm(e.message)) return act(path, { ...json, confirm: true }, ok)
      toast.err(e.message)
      return null
    }
  }
  const runTest = async () => {
    const r = await act('test', { customer_id: customer })
    if (r) setTest(r)
  }
  const openTest = () => {
    setPanel(panel === 'test' ? '' : 'test')
    if (!customers.length)
      api('/api/crm/customers')
        .then(setCustomers)
        .catch(() => setCustomers([]))
  }
  const remove = async () => {
    if (!window.confirm(`Delete "${a.name}" and its history?`)) return
    try {
      await api(`/api/crm/automations/${a.id}`, { method: 'DELETE' })
      reload()
    } catch (e) {
      toast.err(e.message)
    }
  }
  if (edit)
    return <Editor cat={cat} initial={a} onSaved={() => (setEdit(false), reload())} onCancel={() => setEdit(false)} />
  return (
    <li className="crm-card crm-rule-card">
      <div className="crm-row crm-between">
        <div>
          <strong>{a.name}</strong> <span className="crm-sub">v{a.version}</span>
          <div className="crm-sub">
            When: {a.trigger_label}
            {a.conditions.length > 0 &&
              ` · if ${a.conditions.map((c) => `${label(c.field)} ${c.op} ${c.value ?? ''}`).join(' and ')}`}{' '}
            · then {a.actions.map((x) => label(x.type)).join(', ')}
          </div>
        </div>
        <div className="crm-row">
          <Chip tone={a.enabled ? 'green' : ''}>{a.enabled ? 'on' : 'off'}</Chip>
          {a.external && <Chip tone="amber">messages customers</Chip>}
          <span className="crm-sub">
            {a.runs} run(s){a.success_rate !== null && ` · ${Math.round(a.success_rate * 100)}% ok`}
          </span>
        </div>
      </div>
      <div className="crm-row">
        <button
          className="btn sm"
          onClick={() => void act('enable', { enabled: !a.enabled }, a.enabled ? 'Disabled.' : 'Enabled.')}
        >
          <Power size={13} aria-hidden="true" /> {a.enabled ? 'Disable' : 'Enable'}
        </button>
        <button className="btn sm ghost" onClick={() => setEdit(true)}>
          Edit
        </button>
        <button className="btn sm ghost" onClick={openTest} aria-expanded={panel === 'test'}>
          <Play size={13} aria-hidden="true" /> Test
        </button>
        <button className="btn sm ghost" onClick={() => setPanel(panel === 'runs' ? '' : 'runs')}>
          Runs
        </button>
        <button className="btn sm ghost" onClick={() => setPanel(panel === 'versions' ? '' : 'versions')}>
          <History size={13} aria-hidden="true" /> Versions
        </button>
        <button className="btn sm ghost" onClick={() => void remove()} aria-label={`Delete ${a.name}`}>
          <Trash2 size={13} aria-hidden="true" />
        </button>
      </div>
      {panel === 'test' && (
        <div className="crm-stack">
          <div className="crm-row">
            <label className="sr-only" htmlFor={`crm-test-${a.id}`}>
              Test with customer
            </label>
            <select id={`crm-test-${a.id}`} value={customer} onChange={(e) => setCustomer(e.target.value)}>
              <option value="">Without a customer</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name || c.phone_masked}
                </option>
              ))}
            </select>
            <button className="btn sm" onClick={() => void runTest()}>
              Run test (changes nothing)
            </button>
          </div>
          {test && (
            <ul className="crm-mini" aria-live="polite">
              {test.detail.map((d, i) => (
                <li key={i}>{d.detail}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {panel === 'runs' && <Runs id={a.id} />}
      {panel === 'versions' && (
        <ul className="crm-mini">
          {[...a.versions].reverse().map((v) => (
            <li key={v.version}>
              v{v.version} · {when(v.saved_at)} · {v.saved_by}{' '}
              {v.version !== a.version && (
                <button
                  className="crm-linkbtn"
                  onClick={() =>
                    void act('restore', { version: v.version }, `Restored v${v.version} as a new version.`)
                  }
                >
                  Restore
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

export function Automations() {
  const [cat, setCat] = useState(null)
  const [rows, setRows] = useState(null)
  const [adding, setAdding] = useState(false)
  const load = useCallback(
    () =>
      api('/api/crm/automations')
        .then(setRows)
        .catch((e) => toast.err(e.message)),
    [],
  )
  useEffect(() => {
    api('/api/crm/automations/catalog')
      .then(setCat)
      .catch((e) => toast.err(e.message))
    void load()
  }, [load])
  if (!cat || !rows) return <p className="crm-empty">Loading automations…</p>
  return (
    <div className="crm-stack">
      <div className="crm-row crm-between">
        <p className="crm-note">
          Rules run once per event and never trigger each other. Messages to customers go only to opted-in customers,
          inside the 24-hour window or as approved templates.
        </p>
        <button className="btn sm primary" onClick={() => setAdding(true)} disabled={adding}>
          <Plus size={14} aria-hidden="true" /> New rule
        </button>
      </div>
      {adding && (
        <Editor
          cat={cat}
          onSaved={() => {
            setAdding(false)
            void load()
          }}
          onCancel={() => setAdding(false)}
        />
      )}
      {rows.length === 0 && !adding && (
        <Empty>
          No automations yet. Example: when a lead is created, if service contains “website”, tag it and create a call
          task.
        </Empty>
      )}
      <ul className="crm-stack">
        {rows.map((a) => (
          <Rule key={`${a.id}-${a.version}`} a={a} cat={cat} reload={() => void load()} />
        ))}
      </ul>
    </div>
  )
}

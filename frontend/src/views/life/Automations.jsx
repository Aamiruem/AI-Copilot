// Automations: each one is independently enabled, timed, tested ("Run now") and audited.
import { History, Loader2, Play, Workflow } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { AGENT_HUE, Banner, timeAgo } from './hub'
import { Empty, Section, useLife } from './shared'

export function Automations({ version }) {
  const { data, error, reload } = useLife('/api/life/automations', version)
  const [busy, setBusy] = useState('')
  const patch = async (a, body) => {
    try {
      await api(`/api/life/automations/${a.key}`, { method: 'PATCH', json: body })
      reload()
    } catch (e) {
      toast.err(e.message)
    }
  }
  const runNow = async (a) => {
    setBusy(a.key)
    try {
      const r = await api(`/api/life/automations/${a.key}/run`, { method: 'POST' })
      const msg = `${a.name}: ${r.run.result}`
      if (r.run.status === 'failed') toast.err(msg)
      else toast.ok(msg)
      reload()
    } catch (e) {
      toast.err(e.message)
    } finally {
      setBusy('')
    }
  }

  if (error) return <p className="lf-note warn">{error}</p>
  const list = data?.automations || []
  return (
    <div className="lfx-page">
      <Banner
        src="/images/automation-platform"
        alt="An automation platform dashboard with connected workflow steps"
        eyebrow="Automations"
        title={`${list.filter((a) => a.enabled).length} of ${list.length} automations on`}
      >
        <p>
          They only read your records and notify you: none of them sends, pays, posts or deletes anything. The pause
          switch on Control stops all of them.
        </p>
      </Banner>
      {data?.paused?.paused && (
        <p className="lf-note warn">JARVIS is paused: automations are skipped until you resume.</p>
      )}

      <div className="lfx-autos">
        {!data ? (
          <Empty>Loading…</Empty>
        ) : (
          list.map((a) => (
            <article
              key={a.key}
              className={`lfx-auto${a.enabled ? ' on' : ''}`}
              style={{ '--hue': AGENT_HUE[a.agent] }}
            >
              <header>
                <Workflow size={16} aria-hidden="true" />
                <h3>{a.name}</h3>
                {a.kind !== 'request' && (
                  <label className="lfx-switch">
                    <input
                      type="checkbox"
                      checked={a.enabled}
                      onChange={(e) => void patch(a, { enabled: e.target.checked })}
                      aria-label={`${a.name} ${a.enabled ? 'on' : 'off'}`}
                    />
                    <span aria-hidden="true" />
                  </label>
                )}
              </header>
              <p>{a.does}</p>
              <dl>
                <dt>Trigger</dt>
                <dd>{a.trigger}</dd>
                {a.kind === 'daily' && (
                  <>
                    <dt>Time</dt>
                    <dd>
                      <input
                        type="time"
                        value={a.at}
                        onChange={(e) => e.target.value && void patch(a, { at: e.target.value })}
                        aria-label={`${a.name} time`}
                      />
                    </dd>
                  </>
                )}
                <dt>Last run</dt>
                <dd>
                  {a.last_run_at ? (
                    <>
                      <span
                        className={`lfx-badge ${a.last_status === 'failed' ? 'bad' : a.last_status === 'ok' ? 'ok' : 'muted'}`}
                      >
                        {a.last_status}
                      </span>{' '}
                      {timeAgo(a.last_run_at)} · {a.runs} runs
                    </>
                  ) : (
                    'never'
                  )}
                </dd>
              </dl>
              {a.last_result && <p className="lfx-fine">{a.last_result}</p>}
              <button className="btn sm" onClick={() => void runNow(a)} disabled={busy === a.key}>
                {busy === a.key ? <Loader2 size={13} className="lf-spin" /> : <Play size={13} aria-hidden="true" />} Run
                now
              </button>
            </article>
          ))
        )}
      </div>

      <Section title="Audit trail" icon={History}>
        {!data?.history?.length ? (
          <Empty>No runs yet. Press “Run now” on any automation to test it.</Empty>
        ) : (
          <table className="lf-table lfx-audit">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Automation</th>
                <th scope="col">Trigger</th>
                <th scope="col">Status</th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              {data.history.map((h) => (
                <tr key={h.id}>
                  <td>{timeAgo(h.created_at)}</td>
                  <td>{h.name}</td>
                  <td>{h.trigger}</td>
                  <td>
                    <span className={`lfx-badge ${h.status === 'failed' ? 'bad' : h.status === 'ok' ? 'ok' : 'muted'}`}>
                      {h.status}
                    </span>
                  </td>
                  <td className="lfx-audit-res">{h.result}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
    </div>
  )
}

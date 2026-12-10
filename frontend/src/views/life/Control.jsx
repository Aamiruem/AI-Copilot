// Control: you stay in control. Pause switch (emergency stop), approvals waiting for you, the three permission
// levels, the V1 readiness checklist and the release acceptance tests, run for real.
import { CheckCircle2, Circle, FlaskConical, Loader2, Power, ShieldCheck, ShieldHalf } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Banner, LevelBadge, RunCard, StatusBadge, timeAgo } from './hub'
import { Empty, Section, useLife } from './shared'

export function Control({ version, refresh }) {
  const { data, error, reload } = useLife('/api/life/control', version)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState('')
  const [tests, setTests] = useState(null)
  const done = () => {
    reload()
    refresh()
  }
  const pause = async (on) => {
    setBusy('pause')
    try {
      const r = await api('/api/life/control/pause', { method: 'POST', json: { paused: on, reason } })
      toast.ok(
        on
          ? `JARVIS paused.${r.cancelled ? ` ${r.cancelled} waiting approval${r.cancelled > 1 ? 's' : ''} cancelled.` : ''}`
          : 'JARVIS resumed.',
      )
      setReason('')
      done()
    } catch (e) {
      toast.err(e.message)
    } finally {
      setBusy('')
    }
  }
  const runTests = async () => {
    setBusy('tests')
    try {
      setTests(await api('/api/life/control/tests', { method: 'POST' }))
    } catch (e) {
      toast.err(e.message)
    } finally {
      setBusy('')
    }
  }

  if (error) return <p className="lf-note warn">{error}</p>
  const p = data?.paused || {}
  const ready = data?.readiness || []
  return (
    <div className="lfx-page">
      <Banner
        src="/images/life-computer"
        alt="A desktop showing an AI agent working in an editor and terminal with an approval panel, and a phone mirroring the session"
        eyebrow="Supervision"
        title="You stay in control"
        position="center top"
      >
        <p>Review and approve actions before they run. Every action is logged. The pause switch stops everything.</p>
      </Banner>

      <section className={`lfx-stop${p.paused ? ' on' : ''}`} aria-label="Emergency stop">
        <Power size={28} aria-hidden="true" />
        <div>
          <strong>{p.paused ? 'JARVIS is paused' : 'JARVIS is active'}</strong>
          <span className="lf-sub">
            {p.paused
              ? p.global
                ? 'The system-wide emergency stop is on (an admin turns it off in Control Center).'
                : `Reason: ${p.reason || 'none given'}. Agents execute nothing and automations are skipped.`
              : 'Pausing cancels every approval that is waiting and stops agents and automations.'}
          </span>
        </div>
        {!p.global &&
          (p.paused ? (
            <button className="btn primary" onClick={() => void pause(false)} disabled={busy === 'pause'}>
              Resume JARVIS
            </button>
          ) : (
            <>
              <label className="sr-only" htmlFor="lfx-reason">
                Reason
              </label>
              <input
                id="lfx-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Reason (optional)"
                maxLength={200}
              />
              <button className="btn danger" onClick={() => void pause(true)} disabled={busy === 'pause'}>
                <Power size={14} aria-hidden="true" /> Emergency stop
              </button>
            </>
          ))}
      </section>

      <Section title={`Waiting for your approval (${data?.pending?.length || 0})`} icon={ShieldCheck}>
        {!data?.pending?.length ? (
          <Empty>Nothing is waiting. Level-2 requests (emails, opening apps, moving or deleting) appear here.</Empty>
        ) : (
          <div className="lfx-stack">
            {data.pending.map((r) => (
              <RunCard key={r.id} run={r} onChange={done} />
            ))}
          </div>
        )}
      </Section>

      <div className="lfx-two">
        <Section
          title={`JARVIS V1 — ${ready.filter((x) => x.done).length}/${ready.length} completed`}
          icon={CheckCircle2}
        >
          <ul className="lfx-check-list">
            {ready.map((x) => (
              <li key={x.id} className={x.done ? 'done' : ''}>
                {x.done ? <CheckCircle2 size={16} aria-label="Done" /> : <Circle size={16} aria-label="Not yet" />}
                <span>
                  <b>{x.label}</b>
                  <small>{x.detail}</small>
                </span>
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Permission levels" icon={ShieldHalf}>
          <div className="lfx-levels compact">
            {(data?.levels || []).map((l) => (
              <div key={l.level} className={`lfx-lvl l${l.level}`}>
                <LevelBadge level={l.level} />
                <strong>{l.name}</strong>
                <span className="lf-sub">{l.rule}</span>
              </div>
            ))}
          </div>
        </Section>
      </div>

      <Section
        title="Acceptance tests"
        icon={FlaskConical}
        action={
          <button className="btn sm primary" onClick={() => void runTests()} disabled={busy === 'tests'}>
            {busy === 'tests' ? <Loader2 size={13} className="lf-spin" /> : <FlaskConical size={13} />} Run tests
          </button>
        }
      >
        {!tests ? (
          <Empty>
            Runs the release checks for real: language and intent recognition, planning, memory, tasks, PC control,
            approvals, blocking and the stop switch.
          </Empty>
        ) : (
          <>
            <p className="lf-sub">
              {tests.passed} passed · {tests.failed} failed · {tests.skipped} not available here
            </p>
            <table className="lf-table">
              <thead>
                <tr>
                  <th scope="col">Test</th>
                  <th scope="col">Expected result</th>
                  <th scope="col">Result</th>
                  <th scope="col">Detail</th>
                </tr>
              </thead>
              <tbody>
                {tests.tests.map((t) => (
                  <tr key={t.name}>
                    <td>{t.name}</td>
                    <td>{t.expected}</td>
                    <td>
                      <span className={`lfx-badge ${t.state === 'pass' ? 'ok' : t.state === 'fail' ? 'bad' : 'muted'}`}>
                        {t.state}
                      </span>
                    </td>
                    <td className="lfx-audit-res">{t.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </Section>

      <Section title="Decided actions" icon={ShieldCheck}>
        {!data?.decided?.length ? (
          <Empty>No approval decisions yet.</Empty>
        ) : (
          <ul className="lfx-runs">
            {data.decided.map((r) => (
              <li key={r.id}>
                <span className="lfx-runs-text">
                  <b>{r.plan?.summary || r.text}</b>
                  <small>
                    {r.agent_name} · {timeAgo(r.updated_at)}
                  </small>
                </span>
                <LevelBadge level={r.level} />
                <StatusBadge status={r.status} />
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  )
}

import { AlertTriangle, Ban, CheckCircle2, Circle, Loader2, ShieldAlert, Wrench, XCircle } from 'lucide-react'
import { agentColor, agentIcon } from '../lib/agents'
import { PHASES } from '../lib/events'
export function TracePanel({ trace, onOpenApprovals }) {
  const phaseIndex = trace.phase ? PHASES.indexOf(trace.phase) : -1
  const idle = !trace.runId
  return (
    <div className="trace">
      <div className="pipeline">
        {PHASES.map((p, i) => {
          const state = trace.done ? 'done' : i < phaseIndex ? 'done' : i === phaseIndex ? 'active' : ''
          return (
            <div key={p} className={`phase ${state}`}>
              <span className="dot" />
              <span>{p}</span>
            </div>
          )
        })}
      </div>

      {idle ? (
        <div className="trace-empty">
          <Circle size={26} strokeWidth={1.2} />
          <p>Send a task to watch the orchestrator understand, plan, delegate, execute and verify it live.</p>
        </div>
      ) : (
        <>
          <div className="trace-meta">
            <span>
              {trace.provider}
              {trace.model && trace.model !== 'none' ? ` · ${trace.model}` : ''}
            </span>
            {trace.done && (
              <span className={trace.status === 'completed' ? 'ok' : 'bad'}>
                {trace.status} {trace.durationMs != null && `· ${(trace.durationMs / 1000).toFixed(1)}s`}
              </span>
            )}
          </div>
          {trace.intent && <p className="trace-intent">{trace.intent}</p>}

          <h4 className="trace-h">Plan {trace.source && <em>via {trace.source}</em>}</h4>
          <ol className="trace-steps">
            {trace.steps.map((s) => {
              const Icon = agentIcon(s.agent)
              return (
                <li key={s.index} className={s.status}>
                  <span className="step-icon" style={{ color: agentColor(s.agent), borderColor: agentColor(s.agent) }}>
                    <Icon size={14} />
                  </span>
                  <div>
                    <b>{s.agent}</b>
                    <p>{s.task}</p>
                  </div>
                  <span className="step-state">
                    {s.status === 'running' ? (
                      <Loader2 size={14} className="spin" />
                    ) : s.status === 'done' ? (
                      <CheckCircle2 size={14} />
                    ) : null}
                  </span>
                </li>
              )
            })}
            {trace.steps.length === 0 && (
              <li className="queued">
                <p>Planning…</p>
              </li>
            )}
          </ol>

          <h4 className="trace-h">
            Tool calls <em>{trace.tools.length}</em>
          </h4>
          <div className="trace-tools">
            {trace.tools.length === 0 && <p className="muted small">No tools used yet.</p>}
            {trace.tools.map((t) => (
              <div key={t.key} className={`tool-row ${t.status}`}>
                <span className="tool-ico">
                  {t.status === 'running' && <Loader2 size={13} className="spin" />}
                  {t.status === 'ok' && <Wrench size={13} />}
                  {t.status === 'failed' && <XCircle size={13} />}
                  {t.status === 'approval' && <ShieldAlert size={13} />}
                  {t.status === 'denied' && <Ban size={13} />}
                </span>
                <div className="tool-main">
                  <div>
                    <b>{t.tool}</b>{' '}
                    <span className="muted">
                      by {t.agent}
                      {t.ms != null && ` · ${t.ms} ms`}
                    </span>
                  </div>
                  {t.args && Object.keys(t.args).length > 0 && (
                    <code className="tool-args">{JSON.stringify(t.args)}</code>
                  )}
                  {t.status === 'approval' && (
                    <button className="link-btn" onClick={onOpenApprovals}>
                      <AlertTriangle size={12} /> Review in Approvals
                    </button>
                  )}
                  {t.preview && <pre className="tool-out">{t.preview}</pre>}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

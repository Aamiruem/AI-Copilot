import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Circle,
  GitFork,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Wrench,
  XCircle,
} from 'lucide-react'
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

          <h4 className="trace-h">
            Plan {trace.source && <em>via {trace.source}</em>}
            {trace.parallel && (
              <span className="chip cyan tiny">
                <GitFork size={10} /> parallel
              </span>
            )}
          </h4>
          <ol className="trace-steps">
            {trace.steps.map((s) => {
              const Icon = agentIcon(s.agent)
              return (
                <li key={s.index} className={s.status}>
                  <span className="step-icon" style={{ color: agentColor(s.agent), borderColor: agentColor(s.agent) }}>
                    <Icon size={14} />
                  </span>
                  <div>
                    <b>
                      {s.agent}
                      {s.id && <em className="step-id"> {s.id}</em>}
                    </b>
                    <p>{s.task}</p>
                    {s.dependsOn?.length > 0 && <small className="muted">after {s.dependsOn.join(', ')}</small>}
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

          {trace.review && (
            <div className={`review ${trace.review.verdict}`}>
              <b>
                <ShieldCheck size={13} /> QA review: {trace.review.verdict}
              </b>
              {trace.review.issues.length > 0 && (
                <ul>
                  {trace.review.issues.map((i) => (
                    <li key={i}>{i}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {(trace.messages?.length > 0 || trace.usage) && (
            <p className="muted small">
              {trace.messages?.length || 0} agent message(s)
              {trace.usage && trace.usage.prompt_tokens + trace.usage.completion_tokens > 0
                ? ` · ${(trace.usage.prompt_tokens + trace.usage.completion_tokens).toLocaleString()} tokens`
                : ''}
              {trace.usage?.est_cost ? ` · ≈${trace.usage.est_cost}` : ''}
            </p>
          )}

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

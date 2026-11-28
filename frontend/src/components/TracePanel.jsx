import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Circle,
  Clock,
  GitFork,
  HelpCircle,
  Loader2,
  LifeBuoy,
  ShieldAlert,
  ShieldCheck,
  Target,
  Wrench,
  XCircle,
} from 'lucide-react'
import { agentColor, agentIcon } from '../lib/agents'
import { PHASES, STATUS_LABEL, runStatus } from '../lib/events'
import { useI18n } from '../lib/i18n'

const STATUS_TONE = {
  pending: '',
  planning: 'violet',
  running: 'cyan',
  approval: 'amber',
  completed: 'green',
  failed: 'red',
  cancelled: 'red',
  needs_input: 'amber',
}

function StatusChip({ status }) {
  const { t } = useI18n()
  if (!status) return null
  return <span className={`chip tiny ${STATUS_TONE[status] || ''}`}>{t(STATUS_LABEL[status])}</span>
}

function StepIcon({ status }) {
  if (status === 'running') return <Loader2 size={14} className="spin" />
  if (status === 'completed') return <CheckCircle2 size={14} />
  if (status === 'approval') return <ShieldAlert size={14} />
  if (status === 'failed' || status === 'cancelled') return <XCircle size={14} />
  return <Clock size={14} />
}

export function TracePanel({ trace, onOpenApprovals }) {
  const { t } = useI18n()
  const phaseIndex = trace.phase ? PHASES.indexOf(trace.phase) : -1
  const idle = !trace.runId
  const status = runStatus(trace)
  const u = trace.understanding
  const a = trace.analysis
  return (
    <div className="trace">
      <div className="pipeline" role="list" aria-label="Problem-solving steps">
        {PHASES.map((p, i) => {
          const state =
            trace.done && trace.status !== 'needs_clarification'
              ? 'done'
              : i < phaseIndex
                ? 'done'
                : i === phaseIndex
                  ? trace.done
                    ? 'waiting'
                    : 'active'
                  : ''
          return (
            <div key={p} role="listitem" className={`phase ${state}`} aria-current={state === 'active' || undefined}>
              <span className="dot" />
              <span>{t(p)}</span>
            </div>
          )
        })}
      </div>

      {idle ? (
        <div className="trace-empty">
          <Circle size={26} strokeWidth={1.2} />
          <p>
            {t(
              'Send a task to watch AAMIR AI receive, understand, clarify, analyze, plan, delegate, execute, verify, deliver and improve — live.',
            )}
          </p>
        </div>
      ) : (
        <>
          <div className="trace-meta">
            <span>
              {trace.provider}
              {trace.model && trace.model !== 'none' ? ` · ${trace.model}` : ''}
            </span>
            <span className="row" style={{ gap: 6 }}>
              <StatusChip status={status} />
              {trace.done && trace.durationMs != null && (
                <span className="muted">{(trace.durationMs / 1000).toFixed(1)}s</span>
              )}
            </span>
          </div>

          {trace.safety && (
            <div className="review revise" role="status">
              <b>
                <LifeBuoy size={13} /> {t('Safety notice added')}
              </b>
            </div>
          )}

          {u && (
            <div className="trace-understanding">
              {(u.intent || trace.intent) && <p className="trace-intent">{u.intent || trace.intent}</p>}
              <div className="row wrap" style={{ gap: 6 }}>
                <span className="chip tiny violet" title={t('Domain')}>
                  <Target size={10} /> {u.domain}
                </span>
                <span
                  className={`chip tiny ${u.urgency === 'emergency' ? 'red' : u.urgency === 'high' ? 'amber' : ''}`}
                  title={t('Urgency')}
                >
                  {t('Urgency')}: {u.urgency}
                </span>
                <span className="chip tiny" title={t('Complexity')}>
                  {t('Complexity')}: {u.complexity}
                </span>
              </div>
            </div>
          )}

          {trace.questions?.length > 0 && (
            <div className="review revise">
              <b>
                <HelpCircle size={13} /> {t('Clarifying questions')}
              </b>
              <ol>
                {trace.questions.map((q) => (
                  <li key={q}>{q}</li>
                ))}
              </ol>
            </div>
          )}

          {a && (a.root_cause || a.constraints?.length > 0 || a.dependencies?.length > 0) && (
            <div className="trace-analysis">
              {a.root_cause && (
                <p>
                  <b>{t('Root cause')}:</b> {a.root_cause}
                </p>
              )}
              {a.constraints?.length > 0 && (
                <p>
                  <b>{t('Constraints')}:</b> {a.constraints.join(' · ')}
                </p>
              )}
              {a.dependencies?.length > 0 && (
                <p>
                  <b>{t('Dependencies')}:</b> {a.dependencies.join(' · ')}
                </p>
              )}
            </div>
          )}

          {!(trace.done && trace.status === 'needs_clarification') && (
            <>
              <h4 className="trace-h">
                {t('Plan')} {trace.source && <em>via {trace.source}</em>}
                {trace.parallel && (
                  <span className="chip cyan tiny">
                    <GitFork size={10} /> {t('parallel')}
                  </span>
                )}
              </h4>
              <ol className="trace-steps">
                {trace.steps.map((s) => {
                  const Icon = agentIcon(s.agent)
                  return (
                    <li key={s.index} className={s.status}>
                      <span
                        className="step-icon"
                        style={{ color: agentColor(s.agent), borderColor: agentColor(s.agent) }}
                      >
                        <Icon size={14} />
                      </span>
                      <div>
                        <b>
                          {s.agent}
                          {s.id && <em className="step-id"> {s.id}</em>}
                        </b>
                        <p>{s.task}</p>
                        <span className="row wrap" style={{ gap: 6, marginTop: 4 }}>
                          <StatusChip status={s.status} />
                          {s.dependsOn?.length > 0 && (
                            <small className="muted">after {s.dependsOn.join(', ')}</small>
                          )}
                          {s.ms != null && <small className="muted">{(s.ms / 1000).toFixed(1)}s</small>}
                        </span>
                      </div>
                      <span className="step-state" aria-hidden="true">
                        <StepIcon status={s.status} />
                      </span>
                    </li>
                  )
                })}
                {trace.steps.length === 0 && (
                  <li className="pending">
                    <p>{t('Orchestrator is planning…')}</p>
                  </li>
                )}
              </ol>
            </>
          )}

          {trace.review && (
            <div className={`review ${trace.review.verdict}`}>
              <b>
                <ShieldCheck size={13} /> {t('QA review')}: {trace.review.verdict}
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
            {t('Tool calls')} <em>{trace.tools.length}</em>
          </h4>
          <div className="trace-tools">
            {trace.tools.length === 0 && <p className="muted small">{t('No tools used yet.')}</p>}
            {trace.tools.map((tool) => (
              <div key={tool.key} className={`tool-row ${tool.status}`}>
                <span className="tool-ico">
                  {tool.status === 'running' && <Loader2 size={13} className="spin" />}
                  {tool.status === 'ok' && <Wrench size={13} />}
                  {tool.status === 'failed' && <XCircle size={13} />}
                  {tool.status === 'approval' && <ShieldAlert size={13} />}
                  {tool.status === 'denied' && <Ban size={13} />}
                </span>
                <div className="tool-main">
                  <div>
                    <b>{tool.tool}</b>{' '}
                    <span className="muted">
                      by {tool.agent}
                      {tool.ms != null && ` · ${tool.ms} ms`}
                    </span>
                  </div>
                  {tool.args && Object.keys(tool.args).length > 0 && (
                    <code className="tool-args">{JSON.stringify(tool.args)}</code>
                  )}
                  {tool.status === 'approval' && (
                    <button className="link-btn" onClick={onOpenApprovals}>
                      <AlertTriangle size={12} /> {t('Review in Approvals')}
                    </button>
                  )}
                  {tool.preview && <pre className="tool-out">{tool.preview}</pre>}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

import { AlertTriangle, KeyRound, MonitorOff, TerminalSquare } from 'lucide-react'

/** Why a desktop agent cannot run here (online site, computer control off, role), with the way to fix it. */
export function DeskGate({ access, error }) {
  if (error)
    return (
      <section className="panel dk-gate" role="alert">
        <AlertTriangle size={20} aria-hidden="true" />
        <div>
          <h3>Autopilot's backend did not answer</h3>
          <p className="muted">{error}</p>
        </div>
      </section>
    )
  if (!access || access.enabled) return null
  return (
    <section className="panel dk-gate" role="status">
      <MonitorOff size={20} aria-hidden="true" />
      <div>
        <h3>{access.hosted ? 'Open Autopilot on your PC' : 'Desktop agents are not available here'}</h3>
        <p className="muted">{access.reason}</p>
        {access.hosted && (
          <p className="muted">
            Use the <b>Autopilot</b> icon on your desktop (it opens http://127.0.0.1:5173). The online site cannot reach
            your computer.
          </p>
        )}
        {!access.flag && !access.hosted && (
          <p className="muted">
            <TerminalSquare size={14} aria-hidden="true" /> Set <code>JARVIS_ALLOW_COMPUTER_CONTROL=true</code> in
            backend/.env, then restart Autopilot.
          </p>
        )}
      </div>
    </section>
  )
}

/** The Gemini key line shared by both pages. */
export function KeyLine({ hasKey, go, what }) {
  return hasKey ? (
    <span className="dk-key on">
      <KeyRound size={14} aria-hidden="true" /> Uses Autopilot's Gemini key
    </span>
  ) : (
    <span className="dk-key">
      <KeyRound size={14} aria-hidden="true" /> {what} needs Gemini.{' '}
      <button className="btn ghost sm" onClick={() => go('models')}>
        Connect it on AI Models
      </button>
    </span>
  )
}

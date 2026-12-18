import { AlertTriangle, ExternalLink, KeyRound, MonitorOff, RefreshCw, TerminalSquare } from 'lucide-react'

const LOCAL_APP = 'http://127.0.0.1:5173/app'

/** Why a desktop agent cannot run from this page, with the way to fix it. */
export function DeskGate({ access, error, page, onRetry }) {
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

  let title = 'Desktop agents are not available here'
  let body = <p className="muted">{access.reason}</p>
  if (access.bridge) {
    title =
      access.bridge === 'down'
        ? 'Start Autopilot on this PC'
        : access.bridge === 'old'
          ? 'Update Autopilot on this PC'
          : 'Your PC did not allow this'
    body = (
      <>
        <p className="muted">
          {access.bridge === 'down' &&
            'The online site controls Jiwa and Freefall through Autopilot running on this computer (the PC bridge), and it is not answering. Start it with the Autopilot icon on your desktop, or run always-on\\install.ps1, then try again.'}
          {access.bridge === 'old' &&
            'The PC bridge on this computer is an older version without desktop agents. Run always-on\\install.ps1 in the project folder to update it, then try again.'}
          {access.bridge === 'error' && access.bridgeError}
        </p>
        {access.bridge === 'down' && (
          <p className="muted">
            If it is running, allow this site to reach your local network when the browser asks (padlock icon &gt; Site
            settings &gt; Local network access).
          </p>
        )}
        <div className="dk-gate-actions">
          {onRetry && (
            <button className="btn primary sm" onClick={onRetry}>
              <RefreshCw size={14} /> Try again
            </button>
          )}
          <a className="btn ghost sm" href={`${LOCAL_APP}/${page}`} target="_blank" rel="noreferrer">
            Open Autopilot on this PC <ExternalLink size={14} />
          </a>
        </div>
      </>
    )
  } else if (access.local && !access.flag) {
    body = (
      <>
        <p className="muted">{access.reason}</p>
        <p className="muted">
          <TerminalSquare size={14} aria-hidden="true" /> Set <code>JARVIS_ALLOW_COMPUTER_CONTROL=true</code> in
          backend/.env, then restart Autopilot.
        </p>
      </>
    )
  }
  return (
    <section className="panel dk-gate" role="status">
      <MonitorOff size={20} aria-hidden="true" />
      <div>
        <h3>{title}</h3>
        {body}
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
